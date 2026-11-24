import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const { invoke, send, chat } = vi.hoisted(() => ({
  invoke: vi.fn(), send: vi.fn(),
  chat: { threads: [] as { id: string }[], createThread: vi.fn(), setActiveThread: vi.fn(), setTab: vi.fn() },
}))
vi.mock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: invoke }))
vi.mock("../src/lib/store", () => ({ useFriday: { getState: () => chat }, sendChatMessage: send }))

function deferred() {
  let finish: () => void = () => undefined
  const promise = new Promise<void>(resolve => { finish = resolve })
  return { promise, finish }
}

beforeEach(() => {
  vi.resetModules()
  invoke.mockReset().mockResolvedValue(undefined)
  send.mockReset().mockResolvedValue(undefined)
  chat.threads = [{ id: "conversation-one" }]
  chat.setActiveThread.mockReset(); chat.setTab.mockReset()
  chat.createThread.mockReset().mockImplementation(() => { chat.threads.push({ id: "created-conversation" }); return "created-conversation" })
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined, removeItem: () => undefined })
})
afterEach(() => vi.unstubAllGlobals())

async function setup(hasConversation = true) {
  const { useProjects, projectFromDraft, emptyProjectDraft } = await import("../src/lib/projects")
  const { useDailyWork } = await import("../src/lib/daily-work")
  const { useSettings, defaultSettings } = await import("../src/lib/settings")
  const request = await import("../src/lib/project-request")
  const original = { ...projectFromDraft({ ...emptyProjectDraft, name: "Original client", rootPath: "C:/original", expanded: true }), threadId: hasConversation ? "conversation-one" : undefined }
  const other = projectFromDraft({ ...emptyProjectDraft, name: "Different client", rootPath: "C:/other" })
  useProjects.setState({ projects: [original, other], activeId: original.id, ready: true, loadError: null, items: [
    { id: "original-note", projectId: original.id, type: "note", title: "Original source", status: "todo" },
    { id: "other-note", projectId: other.id, type: "note", title: "Other source", status: "todo" },
    { id: "original-task", projectId: original.id, type: "task", title: "Original task", status: "todo" },
    { id: "other-task", projectId: other.id, type: "task", title: "Other task", status: "todo" },
  ] })
  useDailyWork.setState({ ready: true, error: null, selectedSourceIds: ["original-note"], selectedTaskId: "original-task", contextProjectId: original.id })
  const settings = defaultSettings()
  settings.profiles.push({ ...settings.profiles[0], id: "other-provider", name: "Other provider", baseUrl: "https://other.example/v1" })
  useSettings.setState({ saved: settings, loaded: true })
  return { ...request, useProjects, useDailyWork, useSettings, original, other }
}

describe("prepared project request ownership", () => {
  it("rejects a Builder callback whose captured folder no longer matches", async () => {
    const state = await setup()
    expect(() => state.captureProjectRequest(state.original.id, "Customize the scaffold", "C:/previous-folder")).toThrow(/folder changed/)
    expect(invoke).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })

  it("sends the reviewed project, provider, conversation, sources and task after selection changes", async () => {
    const state = await setup()
    const prepared = state.captureProjectRequest(state.original.id, "Write the launch script")
    state.useProjects.setState({ activeId: state.other.id })
    state.useDailyWork.setState({ selectedSourceIds: ["other-note"], selectedTaskId: "other-task", contextProjectId: state.other.id })
    state.useSettings.setState(current => ({ saved: { ...current.saved, activeProfileId: "other-provider" } }))
    await state.sendPreparedProjectRequest(prepared)
    expect(send).toHaveBeenCalledWith("Write the launch script", true, {
      projectId: state.original.id, expectedProjectRoot: "C:/original", providerProfileId: "primary",
      threadId: "conversation-one", sourceIds: ["original-note"], taskId: "original-task",
    })
    expect(prepared.projectName).toBe("Original client")
    expect(chat.createThread).not.toHaveBeenCalled()
    expect(invoke).not.toHaveBeenCalled()
  })

  it("passes an explicit absent task and empty source list without borrowing later selections", async () => {
    const state = await setup()
    state.useDailyWork.setState({ selectedSourceIds: [], selectedTaskId: undefined })
    const prepared = state.captureProjectRequest(state.original.id, "Start from the brief")
    state.useDailyWork.setState({ selectedSourceIds: ["other-note"], selectedTaskId: "original-task" })
    await state.sendPreparedProjectRequest(prepared)
    const context = send.mock.calls[0][2] as { sourceIds: string[]; taskId?: string }
    expect(context.sourceIds).toEqual([])
    expect(Object.hasOwn(context, "taskId")).toBe(true)
    expect(context.taskId).toBeUndefined()
  })

  it.each(["removed", "folder changed"])("stops before any conversation write when the project is %s during pending storage", async change => {
    const state = await setup(false)
    const prepared = state.captureProjectRequest(state.original.id, "Create a script")
    const wait = deferred()
    const { queueWorkspaceWrite } = await import("../src/lib/workspace-native")
    queueWorkspaceWrite(() => wait.promise, () => undefined)
    const operation = state.sendPreparedProjectRequest(prepared)
    const rejected = expect(operation).rejects.toThrow(change === "removed" ? /removed/ : /folder changed/)
    state.useProjects.setState(current => ({ projects: change === "removed" ? current.projects.filter(project => project.id !== state.original.id) : current.projects.map(project => project.id === state.original.id ? { ...project, rootPath: "C:/changed" } : project) }))
    wait.finish(); await rejected
    expect(chat.createThread).not.toHaveBeenCalled()
    expect(invoke).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })

  it("rechecks the project after its new conversation is saved", async () => {
    const state = await setup(false)
    const prepared = state.captureProjectRequest(state.original.id, "Create a script")
    const wait = deferred(); invoke.mockReturnValueOnce(wait.promise)
    const operation = state.sendPreparedProjectRequest(prepared)
    const rejected = expect(operation).rejects.toThrow(/folder changed/)
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("workspace_save", expect.objectContaining({ kind: "project" })))
    state.useProjects.setState(current => ({ projects: current.projects.map(project => project.id === state.original.id ? { ...project, rootPath: "C:/changed" } : project) }))
    wait.finish(); await rejected
    expect(state.useProjects.getState().projects.find(project => project.id === state.original.id)?.rootPath).toBe("C:/changed")
    expect(chat.setTab).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })

  it("does not dispatch a dialog that was closed while storage was pending", async () => {
    const state = await setup(false)
    const prepared = state.captureProjectRequest(state.original.id, "Create a script")
    const wait = deferred()
    const { queueWorkspaceWrite } = await import("../src/lib/workspace-native")
    queueWorkspaceWrite(() => wait.promise, () => undefined)
    let current = true
    const operation = state.sendPreparedProjectRequest(prepared, () => current)
    const rejected = expect(operation).rejects.toThrow(/closed or replaced/)
    current = false; wait.finish(); await rejected
    expect(chat.createThread).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })

  it.each(["provider", "conversation", "source", "task"])("requires a fresh review if the captured %s disappears or changes", async kind => {
    const state = await setup()
    const prepared = state.captureProjectRequest(state.original.id, "Create a script")
    if (kind === "provider") state.useSettings.setState(current => ({ saved: { ...current.saved, profiles: current.saved.profiles.map(profile => profile.id === "primary" ? { ...profile, baseUrl: "https://replacement.example/v1" } : profile) } }))
    if (kind === "conversation") chat.threads = []
    if (kind === "source" || kind === "task") state.useProjects.setState(current => ({ items: current.items.filter(item => item.id !== (kind === "source" ? "original-note" : "original-task")) }))
    await expect(state.sendPreparedProjectRequest(prepared)).rejects.toThrow(new RegExp(kind))
    expect(send).not.toHaveBeenCalled()
    expect(chat.createThread).not.toHaveBeenCalled()
  })

  it("creates a conversation only for its reviewed project and preserves newer harmless edits", async () => {
    const state = await setup(false)
    state.useProjects.setState(current => ({ projects: current.projects.map(project => project.id === state.original.id ? { ...project, rootPath: undefined } : project) }))
    const prepared = state.captureProjectRequest(state.original.id, "Plan the film")
    state.useProjects.setState(current => ({ activeId: state.other.id, projects: current.projects.map(project => project.id === state.original.id ? { ...project, directive: "Newer saved goal" } : project) }))
    await state.sendPreparedProjectRequest(prepared)
    const project = state.useProjects.getState().projects.find(project => project.id === state.original.id)
    expect(project?.directive).toBe("Newer saved goal")
    expect(project?.threadId).toBe("created-conversation")
    expect(state.useProjects.getState().projects.find(project => project.id === state.other.id)?.threadId).toBeUndefined()
    expect(send.mock.calls[0][2]).toMatchObject({ projectId: state.original.id, expectedProjectRoot: "", threadId: "created-conversation" })
  })
})
