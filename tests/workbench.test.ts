import { describe, expect, it, beforeEach } from "vitest"
import { documentKind, emptyWorkbench, restoreWorkbench, useWorkbench } from "../src/lib/workbench"

describe("workspace session", () => {
  beforeEach(() => useWorkbench.setState({ ...emptyWorkbench(), storageError: null }))
  it("retains dirty drafts while switching and blocks accidental close", () => {
    const store = useWorkbench.getState()
    store.open({ id: "a", title: "a.txt", kind: "text", content: "old", pane: "side", readOnly: false })
    store.update("a", { content: "draft" })
    store.open({ id: "b", title: "b.txt", kind: "text", content: "other", pane: "side", readOnly: false })
    expect(store.close("a")).toBe(false)
    store.open({ id: "a", title: "a.txt", kind: "text", content: "stale disk", pane: "side", readOnly: false })
    expect(useWorkbench.getState().documents[0].content).toBe("draft")
    expect(useWorkbench.getState().sideId).toBe("a")
  })
  it("moves and reopens tabs without losing content", () => {
    const store = useWorkbench.getState()
    store.open({ id: "a", title: "a", kind: "text", content: "text", pane: "side", readOnly: false })
    store.move("a", "main")
    expect(useWorkbench.getState().sideId).toBeNull()
    expect(useWorkbench.getState().mainId).toBe("a")
    store.close("a"); store.reopen()
    expect(useWorkbench.getState().documents[0].pane).toBe("main")
  })
  it("restores valid tabs and repairs a stale selected id", () => {
    const restored = restoreWorkbench(JSON.stringify({ ...emptyWorkbench(), mainId: "missing" }))
    expect(restored.mainId).toBeNull()
    expect(() => restoreWorkbench('{"version":42}')).toThrow()
  })
  it("classifies supported file previews", () => {
    expect(documentKind("photo.PNG")).toBe("image")
    expect(documentKind("report.pdf")).toBe("pdf")
    expect(documentKind("answer.openui")).toBe("openui")
  })
})
