import type { WorkMemoryEdge, WorkMemoryNode } from "./work-context-contract"

export interface WorkMemoryPosition3D {
  node: WorkMemoryNode
  x: number
  y: number
  z: number
  groupId: string
}
export interface WorkMemoryGroup3D {
  id: string
  title: string
  x: number
  y: number
  z: number
  count: number
}
export interface WorkMemoryLayout3D {
  positions: WorkMemoryPosition3D[]
  edges: WorkMemoryEdge[]
  groups: WorkMemoryGroup3D[]
  radius: number
}
export interface WorkMemoryCameraFit3D {
  target: { x: number; y: number; z: number }
  direction: { x: number; y: number; z: number }
  distance: number
}
export interface WorkMemoryLabelCandidate3D {
  id: string
  recordId?: string
  kind: "group" | "record"
  anchorX: number
  anchorY: number
  width: number
  height: number
  priority: number
  offsets: Array<{ x: number; y: number }>
}
export interface WorkMemoryLabelPlacement3D extends WorkMemoryLabelCandidate3D {
  x: number
  y: number
}
const compareIds = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0
function layer(node: WorkMemoryNode): number {
  if (node.kind === "project") return 0
  if (["conversation", "message", "harness-session"].includes(node.kind)) return 1
  return ["memory", "run", "harness-job", "artifact"].includes(node.kind) ? 3 : 2
}
function groupId(node: WorkMemoryNode): string {
  return node.kind === "project" ? `folder:${node.recordId}` : node.projectId ? `folder:${node.projectId}` : "personal"
}

/** Spatial grouping uses saved ownership only. It never infers or manufactures a relationship. */
export function layoutWorkMemory3D(nodes: readonly WorkMemoryNode[], edges: readonly WorkMemoryEdge[]): WorkMemoryLayout3D {
  const ordered = [...nodes].sort((left, right) => compareIds(left.id, right.id))
  const unique = new Map(ordered.map(node => [node.id, node]))
  const grouped = new Map<string, WorkMemoryNode[]>()
  for (const node of unique.values()) {
    const id = groupId(node)
    grouped.set(id, [...(grouped.get(id) || []), node])
  }
  const entries = [...grouped.entries()].sort(([left], [right]) => compareIds(left, right))
  const maxCount = Math.max(1, ...entries.map(([, records]) => records.length))
  const spacing = 52 + Math.sqrt(maxCount) * 14
  const columns = Math.ceil(Math.sqrt(entries.length || 1)), rows = Math.ceil(entries.length / columns)
  const groups: WorkMemoryGroup3D[] = [], positions: WorkMemoryPosition3D[] = []
  for (const [index, [id, records]] of entries.entries()) {
    const x = ((index % columns) - (columns - 1) / 2) * spacing
    const z = (Math.floor(index / columns) - (rows - 1) / 2) * spacing
    const project = records.find(node => node.kind === "project")
    groups.push({ id, title: project?.title || (id === "personal" ? "Personal work" : "Folder records"), x, y: -30, z, count: records.length })
    const leaves = records.filter(node => node.kind !== "project").sort((left, right) => layer(left) - layer(right) || compareIds(left.id, right.id))
    for (const node of records.filter(value => value.kind === "project")) positions.push({ node, groupId: id, x, y: 10, z })
    for (const [slot, node] of leaves.entries()) {
      const angle = slot * Math.PI * (3 - Math.sqrt(5))
      const distance = 15 + Math.sqrt(slot + 1) * 5.5
      positions.push({ node, groupId: id, x: x + Math.cos(angle) * distance, y: (layer(node) - 1.5) * 15 + (slot % 3 - 1) * 3, z: z + Math.sin(angle) * distance })
    }
  }
  positions.sort((left, right) => compareIds(left.node.id, right.node.id))
  return {
    positions, groups,
    edges: edges.filter(edge => unique.has(edge.source) && unique.has(edge.target)).sort((left, right) => compareIds(left.id, right.id)),
    radius: Math.max(36, ...positions.map(position => Math.hypot(position.x, position.y, position.z) + 12)),
  }
}

/** Fit saved node and ownership-group anchors to the actual viewport instead of a loose origin-centered sphere. */
export function fitWorkMemoryCamera3D(layout: Pick<WorkMemoryLayout3D, "positions" | "groups" | "radius">, aspect: number, fovDegrees = 48, fill = .78): WorkMemoryCameraFit3D {
  const anchors = [...layout.positions, ...layout.groups]
  const directionLength = Math.hypot(.65, .55, 1)
  const direction = { x: .65 / directionLength, y: .55 / directionLength, z: 1 / directionLength }
  if (!anchors.length) return { target: { x: 0, y: 0, z: 0 }, direction, distance: Math.max(44, layout.radius * 1.45) }

  const min = {
    x: Math.min(...anchors.map(anchor => anchor.x)),
    y: Math.min(...anchors.map(anchor => anchor.y)),
    z: Math.min(...anchors.map(anchor => anchor.z)),
  }
  const max = {
    x: Math.max(...anchors.map(anchor => anchor.x)),
    y: Math.max(...anchors.map(anchor => anchor.y)),
    z: Math.max(...anchors.map(anchor => anchor.z)),
  }
  const target = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 }
  const forward = { x: -direction.x, y: -direction.y, z: -direction.z }
  const cross = (left: typeof forward, right: typeof forward) => ({ x: left.y * right.z - left.z * right.y, y: left.z * right.x - left.x * right.z, z: left.x * right.y - left.y * right.x })
  const normalize = (value: { x: number; y: number; z: number }) => {
    const length = Math.hypot(value.x, value.y, value.z) || 1
    return { x: value.x / length, y: value.y / length, z: value.z / length }
  }
  const right = normalize(cross(forward, { x: 0, y: 1, z: 0 }))
  const up = normalize(cross(right, forward))
  const tangent = Math.tan(Math.max(1, Math.min(120, fovDegrees)) * Math.PI / 360)
  const horizontalTangent = tangent * Math.max(.4, aspect)
  const ndc = Math.max(.45, Math.min(.9, fill))
  const padding = 5
  let distance = 32
  for (const anchor of anchors) {
    const delta = { x: anchor.x - target.x, y: anchor.y - target.y, z: anchor.z - target.z }
    const depth = delta.x * direction.x + delta.y * direction.y + delta.z * direction.z
    const horizontal = Math.abs(delta.x * right.x + delta.y * right.y + delta.z * right.z)
    const vertical = Math.abs(delta.x * up.x + delta.y * up.y + delta.z * up.z)
    distance = Math.max(distance, depth + (horizontal + padding) / (horizontalTangent * ndc), depth + (vertical + padding) / (tangent * ndc), depth + padding + 18)
  }
  return { target, direction, distance }
}

/** Place canvas labels in priority order while keeping their click targets inside the viewport and apart. */
export function placeWorkMemoryLabels3D(candidates: readonly WorkMemoryLabelCandidate3D[], width: number, height: number, gap = 7): WorkMemoryLabelPlacement3D[] {
  if (width < 32 || height < 32) return []
  const occupied: WorkMemoryLabelPlacement3D[] = []
  const ordered = candidates.map((candidate, index) => ({ candidate, index })).sort((left, right) => right.candidate.priority - left.candidate.priority || left.index - right.index)
  for (const { candidate } of ordered) {
    const labelWidth = Math.min(candidate.width, width - 16), labelHeight = Math.min(candidate.height, height - 16)
    if (labelWidth < 1 || labelHeight < 1) continue
    for (const offset of candidate.offsets) {
      const x = Math.max(8, Math.min(width - labelWidth - 8, offset.x))
      const y = Math.max(8, Math.min(height - labelHeight - 8, offset.y))
      const overlaps = occupied.some(label => x < label.x + label.width + gap && x + labelWidth + gap > label.x && y < label.y + label.height + gap && y + labelHeight + gap > label.y)
      if (overlaps) continue
      occupied.push({ ...candidate, width: labelWidth, height: labelHeight, x, y })
      break
    }
  }
  return occupied
}

/** UI actions resolve against the current visible collection, never a cached mesh payload. */
export function resolveWorkMemoryGraphNode(nodes: readonly WorkMemoryNode[], id: string | null | undefined): WorkMemoryNode | null {
  return id ? nodes.find(node => node.id === id) || null : null
}
export function stepWorkMemorySelection(nodes: readonly WorkMemoryNode[], id: string | null | undefined, direction: number): string | null {
  if (!nodes.length) return null
  const index = nodes.findIndex(node => node.id === id)
  return nodes[Math.max(0, Math.min(nodes.length - 1, index < 0 ? 0 : index + direction))]?.id || null
}
