import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

describe("personal project workspaces", () => {
  let saved: Map<string, string>
  beforeEach(() => {
    vi.resetModules()
    saved = new Map()
    vi.stubGlobal("localStorage", { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) })
  })
  afterEach(() => { vi.unstubAllGlobals() })
  it("starts empty without demo projects or completed tasks", async () => {
    const { useProjects } = await import("../src/lib/projects")
    expect(useProjects.getState().projects).toEqual([])
    expect(useProjects.getState().items).toEqual([])
    expect(useProjects.getState().loadError).toBeNull()
  })
  it("keeps customization, tasks, and notes through reload, isolated by project", async () => {
    const { useProjects, projectFromDraft, emptyProjectDraft, buildProjectPrompt } = await import("../src/lib/projects")
    const first = projectFromDraft({ ...emptyProjectDraft, name: "Atlas", instructions: "Use DZD.", responseLanguage: "fr", contextLinks: "https://example.com" })
    const second = projectFromDraft({ ...emptyProjectDraft, name: "Second" })
    useProjects.getState().saveProject(first); useProjects.getState().saveProject(second)
    useProjects.getState().saveItem({ id: "task-one", projectId: first.id, type: "task", title: "Research stores", status: "todo" })
    expect(buildProjectPrompt(first, "Prepare a plan")).toContain("Reply in French.")
    vi.resetModules()
    const reloaded = (await import("../src/lib/projects")).useProjects.getState()
    expect(reloaded.projects.find(project => project.id === first.id)?.instructions).toBe("Use DZD.")
    expect(reloaded.items.filter(item => item.projectId === second.id)).toEqual([])
    expect(reloaded.items[0].status).toBe("todo")
  })
  it("preserves an empty legacy workspace rather than restoring seeded defaults", async () => {
    saved.set("friday_workspace_projects_v1", "[]"); saved.set("friday_workspace_items_v1", "[]")
    const { useProjects } = await import("../src/lib/projects")
    expect(useProjects.getState().projects).toEqual([])
  })
  it("restores Personal after a browser reload without discarding the previously selected project", async () => {
    const { useProjects, projectFromDraft, emptyProjectDraft } = await import("../src/lib/projects")
    const project = projectFromDraft({ ...emptyProjectDraft, name: "Atlas" })
    useProjects.getState().saveProject(project)
    useProjects.getState().select(null)
    vi.resetModules()
    const reloaded = (await import("../src/lib/projects")).useProjects.getState()
    expect(reloaded.activeId).toBeNull()
    expect(reloaded.projects).toEqual([project])
  })
  it("respects a native Personal selection even when a legacy browser project is still present", async () => {
    const project = { id: "atlas", name: "Atlas", created_at: "2026-12-14", updated_at: "2026-12-14" }
    saved.set("friday-project-workspace-v2", JSON.stringify({ version: 2, projects: [project], items: [], activeId: project.id }))
    const invoke = vi.fn(async (command: string) => command === "workspace_snapshot" ? { projects: [project], items: [], activeId: null } : true)
    vi.doMock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: invoke }))
    try {
      const { useProjects, flushProjects } = await import("../src/lib/projects")
      await useProjects.getState().hydrate()
      expect(useProjects.getState()).toMatchObject({ activeId: null, ready: true, loadError: null })
      useProjects.getState().select(project.id)
      useProjects.getState().select(null)
      await flushProjects()
      expect(invoke).toHaveBeenLastCalledWith("workspace_select", { id: null })
    } finally { vi.doUnmock("../src/lib/ipc") }
  })
  it("persists a new workspace and its starting tasks in one browser write and retries after a failure", async () => {
    const { createDurableProject, useProjects, projectFromDraft, emptyProjectDraft, presetItems } = await import("../src/lib/projects")
    const project = projectFromDraft({ ...emptyProjectDraft, name: "Cedar" })
    const tasks = presetItems(project.id, "research")
    const write = vi.spyOn(localStorage, "setItem").mockImplementationOnce(() => { throw new Error("No space") })
    await expect(createDurableProject(project, tasks, () => true)).rejects.toThrow("No space")
    expect(useProjects.getState()).toMatchObject({ projects: [], items: [], activeId: null, loadError: null })
    await createDurableProject(project, tasks, () => true)
    expect(write).toHaveBeenCalledTimes(2)
    vi.resetModules()
    const reloaded = (await import("../src/lib/projects")).useProjects.getState()
    expect(reloaded.projects).toEqual([project])
    expect(reloaded.items).toEqual(tasks)
    expect(reloaded.activeId).toBe(project.id)
  })
  it("rejects malformed setup tasks and conflicting records without changing saved data", async () => {
    const { createDurableProject, useProjects, projectFromDraft, emptyProjectDraft, presetItems } = await import("../src/lib/projects")
    const project = projectFromDraft({ ...emptyProjectDraft, name: "Cedar" })
    const tasks = presetItems(project.id, "personal")
    for (const invalid of [{ projectId: "other" }, { id: tasks[0].id }, { id: project.id }, { title: "界".repeat(334) }, { status: "done" as const }, { type: "note" as const }]) {
      await expect(createDurableProject(project, [tasks[0], { ...tasks[1], ...invalid }], () => true)).rejects.toThrow()
    }
    await createDurableProject(project, tasks, () => false)
    expect(saved.size).toBe(0)
    await createDurableProject(project, tasks, () => true)
    await expect(createDurableProject({ ...project, name: "Replacement" }, [], () => true)).rejects.toThrow(/already exists/)
    expect(useProjects.getState().projects).toEqual([project])
  })
  it("serializes native setup, keeps later changes and restores selection after navigation", async () => {
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    const invoke = vi.fn(async (command: string, _args: unknown) => {
      if (command === "workspace_create_project") await held
    })
    vi.doMock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: invoke }))
    try {
      const { createDurableProject, useProjects, projectFromDraft, emptyProjectDraft, presetItems, flushProjects } = await import("../src/lib/projects")
      const project = projectFromDraft({ ...emptyProjectDraft, name: "Cedar" })
      const tasks = presetItems(project.id, "personal")
      useProjects.setState({ ready: true })
      let ownsSetup = true
      const pending = createDurableProject(project, tasks, () => ownsSetup)
      await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("workspace_create_project", { project, tasks }))
      expect(useProjects.getState()).toMatchObject({ projects: [], activeId: null, items: [] })
      ownsSetup = false
      const note = { id: "kept", type: "note" as const, title: "Keep this", status: "todo" as const, projectId: "" }
      useProjects.getState().saveItem(note)
      release()
      await pending
      await flushProjects()
      expect(useProjects.getState()).toMatchObject({ projects: [project], activeId: null, items: [note, ...tasks] })
      expect(invoke.mock.calls.map(([command]) => command)).toEqual(["workspace_create_project", "workspace_select", "workspace_save"])
      expect(invoke.mock.calls[1][1]).toEqual({ id: null })
    } finally { vi.doUnmock("../src/lib/ipc") }
  })
  it("reports persistence failure without changing the in-memory project list", async () => {
    const { useProjects, projectFromDraft, emptyProjectDraft } = await import("../src/lib/projects")
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("Storage full") } })
    expect(() => useProjects.getState().saveProject(projectFromDraft({ ...emptyProjectDraft, name: "Unsaved" }))).toThrow("Storage full")
    expect(useProjects.getState().projects).toHaveLength(0)
  })
  it("refuses unsafe reference URLs before saving", async () => {
    const { projectFromDraft, emptyProjectDraft } = await import("../src/lib/projects")
    expect(() => projectFromDraft({ ...emptyProjectDraft, name: "Invalid", contextLinks: "javascript:alert(1)" })).toThrow(/HTTP/)
  })
  it("validates arbitrary languages at the field that needs attention", async () => {
    const { projectDraftIssue, projectFromDraft, emptyProjectDraft } = await import("../src/lib/projects")
    expect(projectDraftIssue({ ...emptyProjectDraft, name: "Research", responseLanguage: " " })?.field).toBe("responseLanguage")
    expect(projectDraftIssue({ ...emptyProjectDraft, name: "Research", responseLanguage: "x".repeat(81) })?.field).toBe("responseLanguage")
    expect(projectFromDraft({ ...emptyProjectDraft, name: "Research", responseLanguage: "Español" }).responseLanguage).toBe("Español")
    expect(projectFromDraft({ ...emptyProjectDraft, name: "بحث", responseLanguage: "العربية" }).responseLanguage).toBe("العربية")
    expect(projectDraftIssue({ ...emptyProjectDraft, name: "x".repeat(120) })).toBeUndefined()
  })
  it("persists project identity choices with backwards-compatible defaults", async () => {
    const { projectFromDraft, emptyProjectDraft } = await import("../src/lib/projects")
    const selected = projectFromDraft({ ...emptyProjectDraft, name: "Signal studio", projectIcon: "design", folderColor: "coral" })
    expect(selected.projectIcon).toBe("design")
    expect(selected.folderColor).toBe("coral")
    const legacy = projectFromDraft({ ...emptyProjectDraft, name: "Legacy" })
    expect(legacy.projectIcon).toBe("folder")
    expect(legacy.folderColor).toBe("auto")
  })
  it("preserves corrupt saved records and blocks overwriting them", async () => {
    const { emptyProjectDraft, projectFromDraft } = await import("../src/lib/projects")
    const project = projectFromDraft({ ...emptyProjectDraft, name: "Saved" })
    const data = JSON.stringify({ version: 2, activeId: project.id, projects: [{ ...project, contextLinks: ["javascript:alert(1)"] }], items: [] })
    saved.set("friday-project-workspace-v2", data)
    vi.resetModules()
    const store = (await import("../src/lib/projects")).useProjects.getState()
    expect(store.loadError).toContain("Existing records have been kept")
    expect(() => store.saveProject(project)).toThrow(/could not be read/)
    expect(saved.get("friday-project-workspace-v2")).toBe(data)
  })
})
