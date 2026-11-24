import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

describe("project knowledge evidence", () => {
  beforeEach(() => {
    vi.resetModules()
    const values = new Map<string, string>()
    vi.stubGlobal("localStorage", { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) })
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it("searches saved notes and research only within the captured project", async () => {
    const { searchSavedKnowledge } = await import("../src/lib/project-knowledge")
    const { newCapture } = await import("../src/lib/daily-work")
    const response = searchSavedKnowledge({ projectId: "one", root: "" }, "Lagos launch", [
      { id: "decision", projectId: "one", type: "note", title: "Lagos launch", description: "Heading\n\nLaunch in Lagos.\nApproved.", status: "todo" },
      { id: "other-project", projectId: "two", type: "note", title: "Lagos launch", description: "Unrelated client", status: "todo" },
      { id: "task", projectId: "one", type: "task", title: "Lagos launch", status: "todo" },
    ], [newCapture({ id: "research", projectId: "one", title: "Research", text: "A launch is planned", url: "https://example.com", sourceKind: "url" })], "request")
    expect(response.results.map(result => result.sourceId)).toEqual(["note:decision", "capture:research"])
    expect(response.results[0]).toMatchObject({ line: 2, excerpt: "\nLaunch in Lagos.\nApproved." })
    expect(response.sourcesScanned).toBe(2)
    expect(response.filesScanned).toBe(0)
  })

  it("bounds input and ranks Unicode terms without regex interpolation", async () => {
    const { knowledgeTerms, searchSavedKnowledge } = await import("../src/lib/project-knowledge")
    expect(knowledgeTerms("Café CAFÉ إطلاق.*[x]")).toEqual(["café", "إطلاق"])
    expect(() => knowledgeTerms("a")).toThrow(/two/)
    expect(() => knowledgeTerms("é".repeat(257))).toThrow(/512/)
    const result = searchSavedKnowledge({ projectId: "p", root: "" }, "Café", Array.from({ length: 60 }, (_, i) => ({ id: `note-${i}`, projectId: "p", title: "Café", type: "note" as const, status: "todo" as const, description: "Useful source" })), [], "r")
    expect(result.results).toHaveLength(40)
    expect(result.sourcesScanned).toBe(60)
  })

  it("keeps saved source evidence local until the user attaches it", async () => {
    const { useProjects, projectFromDraft, emptyProjectDraft } = await import("../src/lib/projects")
    const { useDailyWork } = await import("../src/lib/daily-work")
    const { searchProjectKnowledge, knowledgeOwner, attachKnowledgeEvidence } = await import("../src/lib/project-knowledge")
    const project = projectFromDraft({ ...emptyProjectDraft, name: "Client" })
    useProjects.getState().saveProject(project)
    useProjects.getState().saveItem({ id: "n", projectId: project.id, type: "note", title: "Launch", description: "Launch is in Lagos", status: "todo" })
    const result = await searchProjectKnowledge(knowledgeOwner(project), "Lagos", "r", true)
    expect(useDailyWork.getState().captures).toHaveLength(0)
    const capture = await attachKnowledgeEvidence(knowledgeOwner(project), result.results[0])
    expect(capture.projectId).toBe(project.id)
    expect(capture.text).toContain("note:n")
    expect(useDailyWork.getState().selectedSourceIds).toContain(capture.id)
  })

  it("refuses a changed folder and does not redirect a result to another project", async () => {
    const { useProjects, projectFromDraft, emptyProjectDraft } = await import("../src/lib/projects")
    const { searchProjectKnowledge, knowledgeOwner, openKnowledgeEvidence } = await import("../src/lib/project-knowledge")
    const { useWorkbench } = await import("../src/lib/workbench")
    const original = projectFromDraft({ ...emptyProjectDraft, name: "One", rootPath: "C:/one" })
    useProjects.getState().saveProject(original)
    useProjects.getState().saveItem({ id: "n", projectId: original.id, type: "note", title: "Lagos", status: "todo" })
    const result = await searchProjectKnowledge(knowledgeOwner(original), "Lagos", "r", false)
    const second = projectFromDraft({ ...emptyProjectDraft, name: "Two" })
    useProjects.getState().saveProject(second)
    await openKnowledgeEvidence(knowledgeOwner(original), result.results[0])
    expect(useWorkbench.getState().documents).toHaveLength(0)
    useProjects.getState().saveProject({ ...original, rootPath: "C:/changed" })
    await expect(searchProjectKnowledge(knowledgeOwner(original), "Lagos", "r2", true)).rejects.toThrow(/changed/)
  })

  it("reports attachment storage failure without selecting invented evidence", async () => {
    const { useProjects, projectFromDraft, emptyProjectDraft } = await import("../src/lib/projects")
    const { useDailyWork } = await import("../src/lib/daily-work")
    const { attachKnowledgeEvidence, knowledgeOwner } = await import("../src/lib/project-knowledge")
    const project = projectFromDraft({ ...emptyProjectDraft, name: "Saved" })
    useProjects.getState().saveProject(project)
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("Storage full") } })
    await expect(attachKnowledgeEvidence(knowledgeOwner(project), { sourceId: "note:n", kind: "note", title: "Decision", line: 1, path: null, url: null, excerpt: "Lagos", score: 100 })).rejects.toThrow(/Storage full/)
    expect(useDailyWork.getState().captures).toHaveLength(0)
    expect(useDailyWork.getState().selectedSourceIds).toHaveLength(0)
  })
})
