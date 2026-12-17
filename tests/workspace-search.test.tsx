import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { openSearchResult, WorkspaceSearchFeedback, type WorkspaceSearchResult } from "../src/components/work/WorkspaceSearch"
import { useFriday } from "../src/lib/store"
import { useWorkbench, emptyWorkbench } from "../src/lib/workbench"
import { useDailyWork } from "../src/lib/daily-work"
import { emptyProjectDraft, projectFromDraft, useProjects } from "../src/lib/projects"

describe("workspace search feedback", () => {
  it("shows a search error without claiming there were no matches", () => {
    const html = renderToStaticMarkup(<WorkspaceSearchFeedback query="design" hasResults={false} isFetching={false} error="Workspace database unavailable." />)
    expect(html).toContain('role="alert"')
    expect(html).toContain("Workspace database unavailable.")
    expect(html).not.toContain("No matching saved records.")
  })

  it("shows the empty state only when there is no error and no result", () => {
    const html = renderToStaticMarkup(<WorkspaceSearchFeedback query="missing" hasResults={false} isFetching={false} />)
    expect(html).toContain("No matching saved records.")
    expect(html).not.toContain('role="alert"')
  })
})

describe("workspace search navigation", () => {
  beforeEach(() => {
    const storage = new Map<string, string>()
    const memory = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) }
    vi.stubGlobal("localStorage", memory)
    vi.stubGlobal("sessionStorage", memory)
    useWorkbench.setState({ ...emptyWorkbench(), storageError: null })
    useWorkbench.getState().open({ id: "search-main", title: "Main draft.txt", kind: "text", content: "Main draft", saved: "Main saved", pane: "main", readOnly: false })
    useWorkbench.getState().open({ id: "search-side", title: "Side draft.txt", kind: "text", content: "Side draft", saved: "Side saved", pane: "side", readOnly: false })
    useFriday.setState({ tab: "home", activeThreadId: "source-thread", threads: [{ id: "source-thread", title: "Source", messages: [] }, { id: "result-thread", title: "Result", messages: [{ id: "result-message", role: "assistant", content: "Saved result", created_at: "2026-12-13T12:00:00Z" }] }] })
    useProjects.setState({ ready: true, loadError: null, activeId: null, projects: [], items: [] })
    useDailyWork.setState({ searchOpen: true, contextProjectId: undefined, selectedSourceIds: [], selectedTaskId: undefined })
  })
  afterEach(() => vi.unstubAllGlobals())

  it.each<WorkspaceSearchResult>([
    { source: "thread", kind: "thread", id: "result-thread", title: "Result conversation" },
    { source: "message", kind: "assistant", id: "result-message", threadId: "result-thread", title: "Saved result" },
  ])("reveals a $source result ahead of selected files and preserves their exact dirty drafts", result => {
    const documents = structuredClone(useWorkbench.getState().documents)
    sessionStorage.setItem("friday-open-message", "previous-message")
    openSearchResult(result)
    expect(useFriday.getState()).toMatchObject({ tab: "chat", activeThreadId: "result-thread" })
    expect(useWorkbench.getState().mainId).toBeNull()
    expect(useWorkbench.getState().sideId).toBe("search-side")
    expect(useWorkbench.getState().documents).toEqual(documents)
    expect(useDailyWork.getState().searchOpen).toBe(false)
    expect(sessionStorage.getItem("friday-open-message")).toBe(result.source === "message" ? "result-message" : null)
  })

  it.each([
    { label: "project B thread", result: { source: "thread", kind: "thread", id: "result-thread", projectId: "project-a", title: "Project B conversation" }, expectedProjectId: "project-b" },
    { label: "project B message", result: { source: "message", kind: "assistant", id: "result-message", threadId: "result-thread", projectId: "project-a", title: "Project B result" }, expectedProjectId: "project-b" },
    { label: "personal thread", result: { source: "thread", kind: "thread", id: "personal-thread", projectId: "project-a", title: "Personal conversation" }, expectedProjectId: undefined },
    { label: "personal message", result: { source: "message", kind: "assistant", id: "personal-message", threadId: "personal-thread", projectId: "project-a", title: "Personal result" }, expectedProjectId: undefined },
  ])("adopts saved context for a searched $label and preserves dirty file drafts", ({ result, expectedProjectId }) => {
    const source = { ...projectFromDraft({ ...emptyProjectDraft, name: "Project A" }), id: "project-a", threadId: "source-thread" }
    const destination = { ...projectFromDraft({ ...emptyProjectDraft, name: "Project B" }), id: "project-b", threadId: "result-thread" }
    useProjects.setState({ activeId: source.id, projects: [source, destination] })
    useFriday.setState(state => ({ threads: [...state.threads, { id: "personal-thread", title: "Personal", messages: [{ id: "personal-message", role: "assistant", content: "Personal result", created_at: "2026-12-13T12:00:00Z" }] }] }))
    useDailyWork.setState({ contextProjectId: source.id, selectedSourceIds: ["project-a-source"], selectedTaskId: "project-a-task" })
    const documents = structuredClone(useWorkbench.getState().documents)

    openSearchResult(result)

    expect(useDailyWork.getState().contextProjectId).toBe(expectedProjectId)
    expect(useDailyWork.getState().selectedSourceIds).toEqual([])
    expect(useDailyWork.getState().selectedTaskId).toBeUndefined()
    expect(useFriday.getState()).toMatchObject({ tab: "chat", activeThreadId: result.source === "thread" ? result.id : result.threadId })
    expect(useWorkbench.getState().documents).toEqual(documents)
    expect(useWorkbench.getState().mainId).toBeNull()
    expect(useWorkbench.getState().sideId).toBe("search-side")
  })
})
