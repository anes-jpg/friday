import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { activeCommandRuns, commandRequestContext, commandResults, COMMAND_WORKFLOWS } from "../src/lib/command-center"
import { openCommandConversation } from "../src/surfaces/console/CommandCenter"
import { beginHomeRequest, homeConversation, selectHomeWorkspace } from "../src/lib/home-conversation"
import { useFriday } from "../src/lib/store"
import { emptyWorkbench, useWorkbench } from "../src/lib/workbench"
import { emptyProjectDraft, projectFromDraft, useProjects } from "../src/lib/projects"
import { useDailyWork } from "../src/lib/daily-work"
import type { WorkspaceProject } from "../src/lib/projects"
import type { Message, Thread } from "../src/lib/types"
import type { RunRecord } from "../src/lib/workspace-native"

const run = (id: string, status: string, time = 20): RunRecord => ({ id, request_id: null, thread_id: "thread-a", project_id: "project-a", provider_profile_id: null, utterance: `Request ${id}`, status, created_at: 10, updated_at: time })
const answer = (id: string, extra: Partial<Message> = {}): Message => ({ id, role: "assistant", content: "Useful output", show: "Useful output", created_at: "2026-11-16T12:00:00Z", ...extra })
const thread = (messages: Message[]): Thread => ({ id: "thread-a", title: "Client work", messages })

describe("command center evidence", () => {
  it("shows live runs and excludes terminal runs from active work", () => {
    expect(activeCommandRuns([run("failed", "failed"), run("complete", "completed"), run("old", "running", 10), run("review", "awaiting_confirmation", 30), run("queue", "queued", 20)]).map(value => value.id)).toEqual(["review", "queue", "old"])
  })
  it("does not present failed, cancelled or pending requests as finished outputs", () => {
    const blocked = answer("pending", { pendingPlan: { id: "plan", heard: "write", steps: [], current_step_index: 0, tier: "red", status: "awaiting_confirm", undoable: false } })
    expect(commandResults([run("f", "failed"), run("c", "cancelled")], [thread([blocked, answer("failed", { runId: "f" }), answer("stopped", { show: "### Request stopped\n\nConnection error" })])], [])).toEqual([])
  })
  it("keeps a completed run tied to its exact message and project", () => {
    const result = commandResults([run("done", "completed")], [thread([answer("owned", { runId: "done" }), answer("later", { runId: "later" })])], []).find(value => value.id === "run:done")
    expect(result).toMatchObject({ threadId: "thread-a", messageId: "owned", projectId: "project-a", kind: "Completed request" })
  })
  it.each(["failed", "cancelled", "interrupted"])("keeps %s plans out of Answers when their run is outside loaded history", status => {
    const stopped = answer(`stopped-${status}`, { runId: "outside-history", pendingPlan: { id: "stopped-plan", heard: "write", steps: [], current_step_index: 0, tier: "red", status, undoable: false } })
    expect(commandResults([], [thread([stopped])], [])).toEqual([])
  })
  it("retains a genuinely finished reviewed plan when its run is outside loaded history", () => {
    const finished = answer("finished-plan", { runId: "outside-history", pendingPlan: { id: "finished-plan", heard: "write", steps: [], current_step_index: 0, tier: "red", status: "done", undoable: true } })
    expect(commandResults([], [thread([finished])], [])[0]).toMatchObject({ messageId: "finished-plan", kind: "Answer" })
  })
  it("retains a completed run with missing loaded conversation through execution history", () => {
    expect(commandResults([run("done", "completed")], [], [])[0]).toMatchObject({ threadId: undefined, detail: "Open execution history for the recorded details." })
  })
  it("keeps incomplete tasks out and opens completed structured work in the correct editor", () => {
    const base = { projectId: "project-a", title: "Client work", description: "{\"private\":\"structured content\"}", type: "task" as const }
    const results = commandResults([], [], [{ ...base, id: "pending", status: "in-progress" }, { ...base, id: "done", status: "done", tag: "service-workspace-v1" }])
    expect(results).toHaveLength(1); expect(results[0]).toMatchObject({ itemId: "done", view: "delivery", kind: "Saved work" }); expect(results[0].detail).not.toContain("private")
  })
  it("captures explicit personal/project scope without inheriting selected source/task state", () => {
    const personal = commandRequestContext(undefined, "thread-a", "local-provider")
    expect(personal).toEqual({ projectId: undefined, threadId: "thread-a", providerProfileId: "local-provider", sourceIds: [], taskId: undefined, expectedProjectRoot: undefined })
    expect(Object.hasOwn(personal, "projectId")).toBe(true)
    const project = { id: "project-a", rootPath: "C:/Projects/A", providerId: "project-provider" } as WorkspaceProject
    const captured = commandRequestContext(project, "thread-a", "local-provider")
    project.id = "other"; project.rootPath = "C:/Projects/B"
    expect(captured).toMatchObject({ projectId: "project-a", threadId: "thread-a", providerProfileId: "project-provider", expectedProjectRoot: "C:/Projects/A", sourceIds: [], taskId: undefined })
  })
  it("launches only existing complete workflow surfaces", () => {
    expect(COMMAND_WORKFLOWS.map(value => value.view)).toEqual(["brand", "builder", "email", "delivery"])
  })
})

describe("HQ conversation navigation", () => {
  beforeEach(() => {
    const storage = new Map<string, string>()
    const memory = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) }
    vi.stubGlobal("localStorage", memory)
    vi.stubGlobal("sessionStorage", memory)
    const source = { ...projectFromDraft({ ...emptyProjectDraft, name: "Project A" }), id: "project-a", threadId: "thread-a" }
    const destination = { ...projectFromDraft({ ...emptyProjectDraft, name: "Project B" }), id: "project-b", threadId: "thread-b" }
    useProjects.setState({ projects: [source, destination], items: [], activeId: source.id, ready: true, loadError: null })
    useDailyWork.setState({ contextProjectId: source.id, selectedSourceIds: ["project-a-source"], selectedTaskId: "project-a-task" })
    useWorkbench.setState({ ...emptyWorkbench(), storageError: null })
    useWorkbench.getState().open({ id: "hq-main", title: "Main draft.txt", kind: "text", content: "Main draft", saved: "Main saved", pane: "main", readOnly: false })
    useWorkbench.getState().open({ id: "hq-side", title: "Side draft.txt", kind: "text", content: "Side draft", saved: "Side saved", pane: "side", readOnly: false })
    useFriday.setState({ tab: "home", activeThreadId: source.threadId, threads: [
      { id: source.threadId, title: "Project A", messages: [answer("message-a")] },
      { id: destination.threadId, title: "Project B", messages: [answer("message-b", { projectId: source.id })] },
      { id: "personal-thread", title: "Personal", messages: [answer("personal-message")] },
    ], orb: "thinking", chatWork: { threadId: source.threadId, label: "Working on the original request" },
    utteranceOwner: { threadId: source.threadId, projectId: source.id, requestId: "request-a", runId: "run-a", messageId: "message-a", sourceIds: ["project-a-source"] } })
    sessionStorage.setItem("friday-open-message", "stale-message")
  })
  afterEach(() => vi.unstubAllGlobals())

  it.each(["missing", "archived"])("blocks %s projects without reassigning requests or drafts to Personal", state => {
    const { projects } = useProjects.getState()
    const projectId = state === "archived" ? "project-a" : "removed-project"
    useProjects.setState({ activeId: projectId, projects: projects.map(project => ({ ...project, status: "archived" as const })) })
    useFriday.setState({ activeThreadId: "personal-thread" })
    const before = useFriday.getState()
    const scope = homeConversation(projectId, useProjects.getState().projects, before.threads, before.activeThreadId)
    expect(scope.draftId).toBe(state === "archived" ? "thread-a" : "hq-project:removed-project")
    expect(() => beginHomeRequest()).toThrow(/archived|unavailable/)
    expect(() => selectHomeWorkspace(projectId)).toThrow(/archived|unavailable/)
    expect(useFriday.getState()).toBe(before)
    expect(useProjects.getState().activeId).toBe(projectId)
    expect(useDailyWork.getState().selectedTaskId).toBe("project-a-task")
  })

  it("rejects a pending Atlas send if another workspace took over its draft slot", () => {
    useProjects.setState({ activeId: "project-b" })
    expect(() => beginHomeRequest("thread-a")).toThrow(/workspace changed/)
    expect(useFriday.getState().activeThreadId).toBe("thread-a")
  })

  it.each([
    { label: "project queue conversation", threadId: "thread-b", messageId: undefined, projectId: "project-b" },
    { label: "project result or review", threadId: "thread-b", messageId: "message-b", projectId: "project-b" },
    { label: "personal queue conversation", threadId: "personal-thread", messageId: undefined, projectId: undefined },
    { label: "personal result or review", threadId: "personal-thread", messageId: "personal-message", projectId: undefined },
  ])("opens a $label with its saved context while preserving dirty files and the in-flight owner", ({ threadId, messageId, projectId }) => {
    const documents = structuredClone(useWorkbench.getState().documents)
    const owner = structuredClone(useFriday.getState().utteranceOwner)
    const work = structuredClone(useFriday.getState().chatWork)
    const utterance = structuredClone(useFriday.getState().utterance)

    openCommandConversation(threadId, messageId)

    expect(useDailyWork.getState().contextProjectId).toBe(projectId)
    expect(useDailyWork.getState().selectedSourceIds).toEqual([])
    expect(useDailyWork.getState().selectedTaskId).toBeUndefined()
    expect(useFriday.getState()).toMatchObject({ tab: "chat", activeThreadId: threadId, orb: "thinking" })
    expect(useFriday.getState().utteranceOwner).toEqual(owner)
    expect(useFriday.getState().chatWork).toEqual(work)
    expect(useFriday.getState().utterance).toEqual(utterance)
    expect(useWorkbench.getState().documents).toEqual(documents)
    expect(useWorkbench.getState().mainId).toBeNull()
    expect(useWorkbench.getState().sideId).toBe("hq-side")
    expect(sessionStorage.getItem("friday-open-message")).toBe(messageId || null)
  })

  it("opens History for an unavailable conversation without adopting an unverified context", () => {
    const owner = structuredClone(useFriday.getState().utteranceOwner)
    openCommandConversation("missing-thread", "missing-message")
    expect(useFriday.getState()).toMatchObject({ tab: "history", activeThreadId: "thread-a" })
    expect(useDailyWork.getState()).toMatchObject({ contextProjectId: "project-a", selectedSourceIds: ["project-a-source"], selectedTaskId: "project-a-task" })
    expect(useFriday.getState().utteranceOwner).toEqual(owner)
  })
})
