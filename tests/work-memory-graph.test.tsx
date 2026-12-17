import { describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { WorkMemoryGraph, layoutWorkMemoryNodes } from "../src/components/memory/WorkMemoryGraph"
import type { WorkMemoryKind, WorkMemoryNode } from "../src/lib/work-context-contract"

vi.mock("../src/lib/work-context", () => ({ workMemoryKindLabels: { project: "Folder", task: "Task", conversation: "Conversation", memory: "Memory" } }))
function node(kind: WorkMemoryKind, id: string): WorkMemoryNode {
  return { id: `${kind}:${id}`, recordId: id, kind, projectId: null, title: `Saved ${id}`, excerpt: "Actual saved source", status: null, updatedAt: null, contentBytes: 19, fingerprint: "a".repeat(64), available: true, contextEligible: true, coreMemory: false }
}
describe("work memory graph", () => {
  it("places real record types in stable lanes without creating records or connections", () => {
    const nodes = [node("project", "folder"), node("task", "task"), node("conversation", "thread"), node("memory", "decision"), node("task", "next")]
    const layout = layoutWorkMemoryNodes(nodes)
    expect(layout.map(value => [value.x, value.y])).toEqual([[24, 64], [284, 64], [544, 64], [804, 64], [284, 144]])
    expect(layout.map(value => value.node)).toEqual(nodes)
  })
  it("renders only saved links with keyboard-operable selected records", () => {
    const nodes = [node("project", "folder"), node("task", "task")]
    const html = renderToStaticMarkup(<WorkMemoryGraph nodes={nodes} edges={[{ id: "real", source: nodes[1].id, target: nodes[0].id, kind: "belongs_to", label: "In folder" }, { id: "missing", source: nodes[0].id, target: "missing", kind: "uses_source", label: "Not loaded" }]} selectedId={nodes[1].id} onSelect={() => {}} />)
    expect(html).toContain("Saved task — In folder — Saved folder")
    expect(html).not.toContain("Not loaded")
    expect(html).toContain('tabindex="0" data-record-id="task:task"')
    expect(html).toContain('aria-pressed="true"')
  })
  it("bounds rendering to 64 nodes while exposing pagination to retained records", () => {
    const html = renderToStaticMarkup(<WorkMemoryGraph nodes={Array.from({ length: 129 }, (_, index) => node("task", String(index)))} edges={[]} selectedId="task:64" onSelect={() => {}} />)
    expect(html.match(/data-record-id=/g)).toHaveLength(64)
    expect(html).toContain('data-record-id="task:64"')
    expect(html).not.toContain('data-record-id="task:0"')
    expect(html).toContain("2 / 3")
    expect(html).toContain("Previous")
    expect(html).toContain("Next")
  })
  it("defaults to interactive 3D while keeping actual records and source navigation accessible", () => {
    const nodes = [node("project", "launch"), { ...node("task", "release"), projectId: "launch", title: "Publish approved release", excerpt: "Open the saved source and review its full text." }]
    const html = renderToStaticMarkup(<WorkMemoryGraph nodes={nodes} edges={[{ id: "owns-release", source: nodes[1].id, target: nodes[0].id, kind: "belongs_to", label: "In folder" }]} selectedId={nodes[1].id} onSelect={() => {}} onOpen={() => {}} />)
    expect(html).toContain('aria-label="Work graph view"')
    expect(html).toContain('aria-pressed="true">')
    expect(html).toContain("Interactive 3D work memory graph")
    expect(html).toContain("Drag to orbit")
    expect(html).toContain("Open source")
    expect(html).toContain("Record navigator")
    expect(html).toContain("Publish approved release")
    expect(html).toContain("Publish approved release — In folder — Saved launch")
    expect(html).not.toContain("Sample node")
  })
})
