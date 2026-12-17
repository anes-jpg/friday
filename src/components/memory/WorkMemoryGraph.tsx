import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from "react"
import { Box, ExternalLink, Focus, Map as MapIcon, Minus, Plus, RotateCcw } from "lucide-react"
import { cn } from "@/lib/utils"
import { workMemoryKindLabels } from "@/lib/work-context"
import type { WorkMemoryEdge, WorkMemoryNode } from "@/lib/work-context-contract"
import { layoutWorkMemory3D, resolveWorkMemoryGraphNode, stepWorkMemorySelection } from "@/lib/work-memory-layout3d"
import type { WorkMemorySceneHandle } from "./WorkMemoryScene3D"

const WorkMemoryScene3D = lazy(() => import("./WorkMemoryScene3D"))

const laneLabels = ["Folders", "Work & sources", "Conversations", "Memory & results"]
function lane(node: WorkMemoryNode): number {
  if (node.kind === "project") return 0
  if (["conversation", "message", "harness-session"].includes(node.kind)) return 2
  return ["memory", "run", "harness-job", "artifact"].includes(node.kind) ? 3 : 1
}
export function layoutWorkMemoryNodes(nodes: readonly WorkMemoryNode[]) {
  const counts = [0, 0, 0, 0]
  return nodes.map(node => {
    const column = lane(node), row = counts[column]++
    return { node, x: 24 + column * 260, y: 64 + row * 80 }
  })
}
export interface WorkMemoryGraphProps {
  nodes: WorkMemoryNode[]; edges: WorkMemoryEdge[]; selectedId?: string | null; onSelect: (id: string) => void
  onOpen?: (id: string) => void
}
export function WorkMemoryGraph(props: WorkMemoryGraphProps) {
  const { nodes, edges, selectedId, onSelect, onOpen } = props
  const [mode, setMode] = useState<"3d" | "2d">("3d"), [relatedOnly, setRelatedOnly] = useState(false), [unavailable, setUnavailable] = useState(false), [ready, setReady] = useState(false)
  const scene = useRef<WorkMemorySceneHandle>(null), region = useRef<HTMLDivElement>(null), navigator = useRef<HTMLDetailsElement>(null), hint = useId()
  const related = useMemo(() => new Set([selectedId, ...edges.filter(edge => edge.source === selectedId || edge.target === selectedId).flatMap(edge => [edge.source, edge.target])]), [edges, selectedId])
  const candidates = useMemo(() => relatedOnly && selectedId ? nodes.filter(node => related.has(node.id)) : nodes, [nodes, relatedOnly, selectedId, related])
  const selectedIndex = candidates.findIndex(node => node.id === selectedId), page = Math.max(0, Math.floor(selectedIndex / 64)), pages = Math.max(1, Math.ceil(candidates.length / 64))
  const batch = useMemo(() => candidates.slice(page * 64, (page + 1) * 64), [candidates, page])
  const layout = useMemo(() => layoutWorkMemory3D(batch, edges), [batch, edges])
  const selected = resolveWorkMemoryGraphNode(candidates, selectedId)
  const select = (id: string) => { if (resolveWorkMemoryGraphNode(candidates, id)) onSelect(id) }
  const open = (id: string | null | undefined) => { const current = resolveWorkMemoryGraphNode(candidates, id); if (current) onOpen?.(current.id) }
  const jump = (direction: number) => { const next = stepWorkMemorySelection(candidates, selectedId, direction); if (next) select(next) }
  return <div className="work-memory-graph-shell">
    <div className="work-memory-graph-view" role="group" aria-label="Work graph view"><div><button type="button" aria-pressed={mode === "3d"} onClick={() => { setUnavailable(false); setMode("3d") }}><Box size={14} />3D space</button><button type="button" aria-pressed={mode === "2d"} onClick={() => setMode("2d")}><MapIcon size={14} />2D map</button></div><span>Saved work · real connections</span></div>
    {mode === "2d" ? <WorkMemoryMap2D {...props} /> : <div className="work-memory-graph work-memory-graph-3d">
      <header className="work-memory-graph-tools"><div><strong>Work connections</strong><span>{candidates.length} records · {layout.edges.length} links in this view</span></div><div>
        <button type="button" aria-pressed={relatedOnly} disabled={!selectedId} onClick={() => setRelatedOnly(value => !value)} title="Show the selected record and its saved connections"><Focus size={14} />Related</button>
        <button type="button" aria-label="Focus selected work record" disabled={!selected || !ready || unavailable} onClick={() => selected && scene.current?.focus(selected.id)}><Focus size={14} />Focus</button>
        <button type="button" aria-label="Zoom out work graph" disabled={!ready || unavailable} onClick={() => scene.current?.zoom(-1)}><Minus size={14} /></button>
        <button type="button" aria-label="Reset work graph view" disabled={!ready || unavailable} onClick={() => scene.current?.reset()}><RotateCcw size={14} /></button>
        <button type="button" aria-label="Zoom in work graph" disabled={!ready || unavailable} onClick={() => scene.current?.zoom(1)}><Plus size={14} /></button>
      </div></header>
      <p id={hint} className="work-memory-graph-hint">Drag to orbit · Right-drag to pan · Wheel to zoom. Select to inspect; double-click to open. Arrow keys select, Enter opens, F focuses, 0 resets.</p>
      {unavailable ? <div className="work-memory-graph-empty" role="status"><strong>3D is unavailable on this display</strong><p>Your saved work is still available in the 2D map and record list.</p><button type="button" onClick={() => setMode("2d")}><MapIcon size={14} />Use 2D map</button></div> : <div ref={region} className="work-memory-scene-frame" tabIndex={0} role="group" aria-label="Interactive 3D work memory graph" aria-describedby={hint} onKeyDown={event => {
        if (event.target instanceof Element && event.target.closest("button, input, select")) return
        if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) { event.preventDefault(); if (event.shiftKey) scene.current?.orbit(event.key === "ArrowLeft" ? .15 : event.key === "ArrowRight" ? -.15 : 0, event.key === "ArrowUp" ? .15 : event.key === "ArrowDown" ? -.15 : 0); else jump(["ArrowRight", "ArrowDown"].includes(event.key) ? 1 : -1) }
        else if (event.key === "Enter") { event.preventDefault(); open(selectedId) }
        else if (event.key.toLowerCase() === "f" && selected) { event.preventDefault(); scene.current?.focus(selected.id) }
        else if (event.key === "0") { event.preventDefault(); scene.current?.reset() }
        else if (["+", "=", "-"].includes(event.key)) { event.preventDefault(); scene.current?.zoom(event.key === "-" ? -1 : 1) }
        else if (event.key === "Home" && candidates[0]) { event.preventDefault(); select(candidates[0].id) }
        else if (event.key === "End" && candidates.at(-1)) { event.preventDefault(); select(candidates.at(-1)!.id) }
      }}><Suspense fallback={<div className="work-memory-scene-loading" role="status">Preparing the 3D view…</div>}><WorkMemoryScene3D ref={scene} layout={layout} selectedId={selectedId} kindLabels={workMemoryKindLabels} onSelect={select} onOpen={open} onReady={() => setReady(true)} onUnavailable={() => setUnavailable(true)} /></Suspense><div className="work-memory-scene-guide" aria-hidden="true"><span>Folders · cubes</span><span>Memory · diamonds</span><span>Work & files · points</span></div></div>}
      <div className="work-memory-graph-selection" aria-live="polite"><div><strong>{selected?.title || "Select a work record"}</strong><span>{selected ? `${workMemoryKindLabels[selected.kind]}${!selected.available ? " · Source unavailable for context" : ""}` : "Choose a node or use the record navigator below."}</span></div><button type="button" disabled={!selected || !onOpen} onClick={() => open(selectedId)}><ExternalLink size={14} />Open source</button></div>
      <details ref={navigator} className="work-memory-graph-records"><summary>Record navigator · {batch.length} in this view</summary><div className="work-memory-graph-record-list" role="list" aria-label="Work graph record navigator">{batch.map((node, index) => <div key={node.id} role="listitem"><button type="button" tabIndex={selectedId === node.id || (!selectedId && index === 0) ? 0 : -1} data-record-id={node.id} aria-pressed={node.id === selectedId} onClick={() => select(node.id)} onDoubleClick={() => open(node.id)} onKeyDown={event => {
        if (["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(event.key)) {
          event.preventDefault(); const next = stepWorkMemorySelection(candidates, node.id, ["ArrowDown", "ArrowRight"].includes(event.key) ? 1 : -1)
          if (next) { select(next); requestAnimationFrame(() => navigator.current?.querySelector<HTMLButtonElement>(`[data-record-id="${CSS.escape(next)}"]`)?.focus()) }
        }
        if (event.key === "Enter" && onOpen) { event.preventDefault(); select(node.id); open(node.id) }
      }}><span>{node.title}</span><small>{workMemoryKindLabels[node.kind]}</small></button></div>)}</div></details>
      <ul className="sr-only" aria-label="Saved links in this view">{layout.edges.map(edge => <li key={edge.id}>{`${resolveWorkMemoryGraphNode(batch, edge.source)?.title} — ${edge.label} — ${resolveWorkMemoryGraphNode(batch, edge.target)?.title}`}</li>)}</ul>
      <footer className="work-memory-graph-footer"><span>{candidates.length > 64 ? "64 records per view. Use the list to browse every loaded record." : "Positions group saved folder ownership. Lines show saved relationships only."}</span>{pages > 1 && <div><button type="button" disabled={page === 0} onClick={() => select(candidates[(page - 1) * 64].id)}>Previous</button><span>{page + 1} / {pages}</span><button type="button" disabled={page + 1 >= pages} onClick={() => select(candidates[(page + 1) * 64].id)}>Next</button></div>}</footer>
    </div>}
  </div>
}

function WorkMemoryMap2D({ nodes, edges, selectedId, onSelect, onOpen }: WorkMemoryGraphProps) {
  const hint = useId(), [zoom, setZoom] = useState(1), [relatedOnly, setRelatedOnly] = useState(false)
  const svg = useRef<SVGSVGElement | null>(null), pendingFocus = useRef<string | null>(null)
  const related = useMemo(() => new Set([selectedId, ...edges.filter(edge => edge.source === selectedId || edge.target === selectedId).flatMap(edge => [edge.source, edge.target])]), [edges, selectedId])
  const candidates = relatedOnly && selectedId ? nodes.filter(node => related.has(node.id)) : nodes
  const pageCount = Math.max(1, Math.ceil(candidates.length / 64))
  const selectedIndex = candidates.findIndex(node => node.id === selectedId), page = selectedIndex < 0 ? 0 : Math.floor(selectedIndex / 64)
  const positions = useMemo(() => layoutWorkMemoryNodes(candidates.slice(page * 64, (page + 1) * 64)), [candidates, page])
  const byId = new Map(positions.map(position => [position.node.id, position]))
  const shownEdges = edges.filter(edge => byId.has(edge.source) && byId.has(edge.target))
  const height = Math.max(450, ...positions.map(position => position.y + 96))
  useEffect(() => {
    if (!pendingFocus.current) return
    const target = svg.current?.querySelector<SVGGElement>(`[data-record-id="${CSS.escape(pendingFocus.current)}"]`)
    if (target) { target.focus(); pendingFocus.current = null }
  }, [selectedId, page])
  const selectRelative = (id: string, direction: number) => {
    const index = candidates.findIndex(node => node.id === id)
    const next = candidates[Math.max(0, Math.min(candidates.length - 1, index + direction))]
    if (next) { pendingFocus.current = next.id; onSelect(next.id) }
  }
  return <div className="work-memory-graph" aria-label="Saved work relationships">
    <header className="work-memory-graph-tools"><div><strong>Work connections</strong><span>{candidates.length} records · {shownEdges.length} links in this view</span></div><div>
      <button type="button" aria-pressed={relatedOnly} disabled={!selectedId} onClick={() => setRelatedOnly(value => !value)} title="Show selected record and its direct connections"><Focus size={14} />Related</button>
      <button type="button" aria-label="Zoom out work graph" disabled={zoom <= .75} onClick={() => setZoom(value => Math.max(.75, value - .25))}><Minus size={14} /></button>
      <button type="button" aria-label="Reset work graph zoom" onClick={() => setZoom(1)}><RotateCcw size={13} /><span>{Math.round(zoom * 100)}%</span></button>
      <button type="button" aria-label="Zoom in work graph" disabled={zoom >= 1.5} onClick={() => setZoom(value => Math.min(1.5, value + .25))}><Plus size={14} /></button>
    </div></header>
    <p id={hint} className="work-memory-graph-hint">Connections come from saved folder, source and execution IDs. Select a record to inspect it. Arrow keys move between records.</p>
    <div className="work-memory-graph-scroll">
      {positions.length ? <svg ref={svg} className="work-memory-graph-svg" width={1040 * zoom} height={height * zoom} viewBox={`0 0 1040 ${height}`} role="group" aria-label="Work memory graph" aria-describedby={hint}>
        {laneLabels.map((label, index) => <text key={label} x={24 + index * 260} y="30" className="work-memory-lane-label">{label}</text>)}
        {shownEdges.map(edge => {
          const source = byId.get(edge.source)!, target = byId.get(edge.target)!
          const right = target.x >= source.x, x1 = source.x + (right ? 224 : 0), x2 = target.x + (right ? 0 : 224), y1 = source.y + 30, y2 = target.y + 30
          return <path key={edge.id} d={`M ${x1} ${y1} C ${x1 + (right ? 80 : -80)} ${y1}, ${x2 + (right ? -80 : 80)} ${y2}, ${x2} ${y2}`} className={cn("work-memory-edge", (edge.source === selectedId || edge.target === selectedId) && "is-selected")}><title>{`${source.node.title} — ${edge.label} — ${target.node.title}`}</title></path>
        })}
        {positions.map(({ node, x, y }, index) => <g key={node.id} role="button" tabIndex={selectedId === node.id || (!selectedId && index === 0) ? 0 : -1} data-record-id={node.id} aria-label={`${node.title}, ${workMemoryKindLabels[node.kind]}${!node.available ? ", unavailable for context" : ""}`} aria-pressed={selectedId === node.id}
          className={cn("work-memory-node", selectedId === node.id && "is-selected", !node.available && "is-unavailable")}
          onClick={() => onSelect(node.id)} onDoubleClick={() => onOpen?.(node.id)} onKeyDown={event => {
            if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(node.id) }
            if (["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(event.key)) { event.preventDefault(); selectRelative(node.id, ["ArrowRight", "ArrowDown"].includes(event.key) ? 1 : -1) }
            if (event.key === "Home" && candidates[0]) { event.preventDefault(); pendingFocus.current = candidates[0].id; onSelect(candidates[0].id) }
            if (event.key === "End" && candidates.at(-1)) { event.preventDefault(); pendingFocus.current = candidates.at(-1)!.id; onSelect(candidates.at(-1)!.id) }
          }}>
          <title>{`${node.title}\n${node.excerpt.slice(0, 300)}`}</title><rect x={x} y={y} width="224" height="60" rx="12" />
          <text x={x + 14} y={y + 23} className="work-memory-node-title">{node.title.length > 28 ? `${node.title.slice(0, 27)}…` : node.title}</text>
          <text x={x + 14} y={y + 43} className="work-memory-node-meta">{workMemoryKindLabels[node.kind]}{node.coreMemory ? " · Core" : node.status ? ` · ${node.status.slice(0, 17)}` : ""}</text>
          {node.coreMemory && <circle cx={x + 208} cy={y + 15} r="3" className="work-memory-core-dot" />}
        </g>)}
      </svg> : <div className="work-memory-graph-empty"><strong>No records in this view</strong><p>Try another search or turn off Related.</p></div>}
    </div>
    <footer className="work-memory-graph-footer"><span>{nodes.length > 64 ? "Up to 64 records are drawn at a time. The list includes every matching loaded record." : "Select a record to inspect it. Double-click to open its source."}</span>{onOpen && <button type="button" disabled={!selectedId} onClick={() => selectedId && onOpen(selectedId)}><ExternalLink size={14} />Open source</button>}{pageCount > 1 && <div><button type="button" disabled={page === 0} onClick={() => onSelect(candidates[(page - 1) * 64].id)}>Previous</button><span>{page + 1} / {pageCount}</span><button type="button" disabled={page + 1 >= pageCount} onClick={() => onSelect(candidates[(page + 1) * 64].id)}>Next</button></div>}</footer>
  </div>
}
