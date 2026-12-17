import { describe, expect, it } from "vitest"
import { fitWorkMemoryCamera3D, layoutWorkMemory3D, placeWorkMemoryLabels3D, resolveWorkMemoryGraphNode, stepWorkMemorySelection } from "../src/lib/work-memory-layout3d"
import type { WorkMemoryEdge, WorkMemoryKind, WorkMemoryNode } from "../src/lib/work-context-contract"

function record(id: string, kind: WorkMemoryKind, projectId: string | null = null): WorkMemoryNode {
  return { id: `${kind}:${id}`, recordId: id, kind, projectId, title: `Saved ${id}`, excerpt: "Actual content", status: null, updatedAt: null, contentBytes: 14, fingerprint: "a".repeat(64), available: true, contextEligible: true, coreMemory: false }
}
describe("work memory spatial layout", () => {
  it("keeps exact saved records and ownership while remaining stable under reordered input", () => {
    const nodes = [record("alpha", "project"), record("brief", "note", "alpha"), record("chat", "conversation", "alpha"), record("beta", "project"), record("file", "artifact", "beta"), record("decision", "memory")]
    const links: WorkMemoryEdge[] = [{ id: "saved-link", source: nodes[1].id, target: nodes[0].id, kind: "belongs_to", label: "In folder" }]
    const first = layoutWorkMemory3D(nodes, links), reordered = layoutWorkMemory3D([...nodes].reverse(), [...links].reverse())
    expect(reordered).toEqual(first)
    expect(first.positions.map(position => position.node).sort((a, b) => a.id.localeCompare(b.id))).toEqual([...nodes].sort((a, b) => a.id.localeCompare(b.id)))
    expect(first.positions.find(value => value.node.id === "note:brief")?.groupId).toBe("folder:alpha")
    expect(first.positions.find(value => value.node.id === "artifact:file")?.groupId).toBe("folder:beta")
    expect(first.positions.find(value => value.node.id === "memory:decision")?.groupId).toBe("personal")
    expect(first.groups.map(group => [group.id, group.count])).toEqual([["folder:alpha", 3], ["folder:beta", 2], ["personal", 1]])
    expect(first.edges).toEqual(links)
    expect(first.positions[0].node).toBe(nodes[4])
  })
  it("retains only actual links whose two endpoints are present", () => {
    const nodes = [record("folder", "project"), record("file", "artifact", "folder")]
    const links: WorkMemoryEdge[] = [{ id: "real", source: nodes[1].id, target: nodes[0].id, kind: "belongs_to", label: "Saved ownership" }, { id: "absent", source: nodes[1].id, target: "artifact:removed", kind: "uses_source", label: "Absent source" }]
    expect(layoutWorkMemory3D(nodes, links).edges).toEqual([links[0]])
    expect(layoutWorkMemory3D(nodes, []).edges).toEqual([])
  })
  it("bounds finite distinct positions at the rendered batch size and supports empty indexes", () => {
    const nodes = Array.from({ length: 64 }, (_, index) => record(String(index), index % 2 ? "artifact" : "task", index < 48 ? "folder" : null))
    const result = layoutWorkMemory3D(nodes, [])
    expect(new Set(result.positions.map(value => `${value.x}:${value.y}:${value.z}`)).size).toBe(64)
    expect(result.positions.every(value => [value.x, value.y, value.z].every(Number.isFinite) && Math.hypot(value.x, value.y, value.z) < result.radius)).toBe(true)
    expect(result.radius).toBeLessThan(300)
    expect(layoutWorkMemory3D([], [])).toEqual({ positions: [], groups: [], edges: [], radius: 36 })
  })
  it("fits the camera against the saved scene bounds at the actual viewport aspect", () => {
    const nodes = [record("alpha", "project"), ...Array.from({ length: 4 }, (_, index) => record(`a${index}`, "artifact", "alpha")), record("beta", "project"), ...Array.from({ length: 3 }, (_, index) => record(`b${index}`, "task", "beta")), record("personal", "memory")]
    const layout = layoutWorkMemory3D(nodes, [])
    const fit = fitWorkMemoryCamera3D(layout, 2.35)
    expect(Object.values(fit.target).every(Number.isFinite)).toBe(true)
    expect(fit.distance).toBeGreaterThan(32)
    const direction = fit.direction, forward = { x: -direction.x, y: -direction.y, z: -direction.z }
    const cross = (left: typeof forward, right: typeof forward) => ({ x: left.y * right.z - left.z * right.y, y: left.z * right.x - left.x * right.z, z: left.x * right.y - left.y * right.x })
    const normalize = (value: { x: number; y: number; z: number }) => { const length = Math.hypot(value.x, value.y, value.z); return { x: value.x / length, y: value.y / length, z: value.z / length } }
    const right = normalize(cross(forward, { x: 0, y: 1, z: 0 })), up = normalize(cross(right, forward)), tangent = Math.tan(48 * Math.PI / 360)
    const anchors = [...layout.positions, ...layout.groups]
    const projections = anchors.map(anchor => {
      const delta = { x: anchor.x - fit.target.x, y: anchor.y - fit.target.y, z: anchor.z - fit.target.z }
      const depth = fit.distance - (delta.x * direction.x + delta.y * direction.y + delta.z * direction.z)
      return { x: Math.abs(delta.x * right.x + delta.y * right.y + delta.z * right.z) / (depth * tangent * 2.35), y: Math.abs(delta.x * up.x + delta.y * up.y + delta.z * up.z) / (depth * tangent) }
    })
    expect(projections.every(point => point.x <= .78 && point.y <= .78)).toBe(true)
    expect(fit.distance).toBeLessThan(layout.radius * 2.7)
  })
  it("moves group and record captions apart and keeps higher-priority selections visible", () => {
    const candidates = [
      { id: "selected", recordId: "task:selected", kind: "record" as const, anchorX: 160, anchorY: 100, width: 220, height: 44, priority: 4, offsets: [{ x: 50, y: 80 }, { x: 50, y: 140 }] },
      { id: "other", recordId: "task:other", kind: "record" as const, anchorX: 160, anchorY: 100, width: 156, height: 44, priority: 1, offsets: [{ x: 50, y: 80 }, { x: 50, y: 20 }] },
      { id: "folder", kind: "group" as const, anchorX: 160, anchorY: 100, width: 120, height: 26, priority: -1, offsets: [{ x: 50, y: 80 }, { x: 8, y: 146 }] },
    ]
    const placed = placeWorkMemoryLabels3D(candidates, 320, 220)
    expect(placed.map(label => label.id)).toEqual(["selected", "other", "folder"])
    expect(placed[0].recordId).toBe("task:selected")
    expect(placed.every(label => label.x >= 8 && label.y >= 8 && label.x + label.width <= 312 && label.y + label.height <= 212)).toBe(true)
    for (let left = 0; left < placed.length; left++) for (let right = left + 1; right < placed.length; right++) {
      const a = placed[left], b = placed[right]
      expect(a.x + a.width + 7 <= b.x || b.x + b.width + 7 <= a.x || a.y + a.height + 7 <= b.y || b.y + b.height + 7 <= a.y).toBe(true)
    }
  })
  it("omits crowded low-priority labels rather than painting over other records", () => {
    const candidates = Array.from({ length: 3 }, (_, index) => ({ id: `record:${index}`, recordId: `task:${index}`, kind: "record" as const, anchorX: 100, anchorY: 90, width: 156, height: 44, priority: 3 - index, offsets: [{ x: 60, y: 70 }] }))
    expect(placeWorkMemoryLabels3D(candidates, 300, 180).map(label => label.id)).toEqual(["record:0"])
  })
  it("resolves open and selection against current IDs without crossing a removed or replaced record", () => {
    const first = record("first", "artifact", "alpha"), other = record("second", "artifact", "beta")
    expect(resolveWorkMemoryGraphNode([first, other], first.id)).toBe(first)
    expect(resolveWorkMemoryGraphNode([other], first.id)).toBeNull()
    const refreshed = { ...first, title: "Updated source", fingerprint: "b".repeat(64) }
    expect(resolveWorkMemoryGraphNode([refreshed, other], first.id)).toBe(refreshed)
    expect(resolveWorkMemoryGraphNode([first, other], "alpha")).toBeNull()
    expect(stepWorkMemorySelection([first, other], first.id, 1)).toBe(other.id)
    expect(stepWorkMemorySelection([first, other], other.id, 1)).toBe(other.id)
    expect(stepWorkMemorySelection([first, other], first.id, -1)).toBe(first.id)
    expect(stepWorkMemorySelection([], first.id, 1)).toBeNull()
  })
})
