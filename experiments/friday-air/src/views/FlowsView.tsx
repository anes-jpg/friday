import { useEffect, useRef, useState, type KeyboardEvent } from "react"
import { Dialog } from "radix-ui"
import { ArrowUpRight, Braces, Check, ChevronRight, CircleCheck, Download, FileOutput, FileText, GitBranch, Maximize2, Minus, PenLine, Play, Plus, RotateCcw, Save, ScanText, Search, SlidersHorizontal, Sparkles, Square, X } from "lucide-react"
import type { ViewProps } from "../types"
import { Badge, Button, IconButton } from "../ui"
import "./FlowsView.css"

type NodeKind = "input" | "research" | "context" | "model" | "output" | "review"
type FlowNode = { id: string; kind: NodeKind; title: string; description: string; prompt: string; model: string }
type WorkflowData = { version: 1; name: string; nodes: FlowNode[] }
type RunState = "idle" | "running" | "stopped" | "complete"
type InspectorTab = "settings" | "output"
type Edge = { from: string; to: string }

const STORAGE_KEY = "friday-air.workflow.v1"
const MODEL_OPTIONS = ["Claude Sonnet", "GPT-4.1", "GPT-4.1 mini", "Local model"]
const NODE_META = {
  input: { label: "Input", icon: FileText, hint: "The starting point for your flow" },
  research: { label: "Research", icon: ScanText, hint: "Find the details worth keeping" },
  context: { label: "Context", icon: Braces, hint: "A little direction goes a long way" },
  model: { label: "Generate", icon: Sparkles, hint: "Bring the pieces together" },
  output: { label: "Output", icon: FileOutput, hint: "Something ready for your review" },
  review: { label: "Review", icon: CircleCheck, hint: "Give the details a second look" },
}
const DEFAULT_NODES: FlowNode[] = [
  { id: "brief", kind: "input", title: "Product brief", description: "The idea we’re starting with", model: "", prompt: "Meet Friday Air: a quieter workspace for ideas, projects, and the little things that make a good day. Create a short product announcement for our community." },
  { id: "research", kind: "research", title: "Find the essentials", description: "Brief → three key themes", model: "GPT-4.1 mini", prompt: "Read the product brief. Pick out the audience, the useful change, and the three details that matter most. Stay within the supplied brief." },
  { id: "voice", kind: "context", title: "Brand voice", description: "Thoughtful. Clear. A little warm.", model: "", prompt: "Write like a thoughtful teammate. Use short sentences, concrete details, and a warm, conversational voice. Avoid hype and jargon." },
  { id: "write", kind: "model", title: "Write the story", description: "Turn the thinking into a draft", model: "Claude Sonnet", prompt: "Turn the brief and brand voice into a concise product announcement. Lead with the useful change. Keep it warm, specific, and under 150 words. Include a headline and one clear next step." },
  { id: "output", kind: "output", title: "Save a draft", description: "Markdown · ready for review", model: "", prompt: "Collect the announcement in a Markdown draft. Keep the headline, body, and next step together for a human to review." },
]
const SLOTS = [
  { x: 28, y: 184 }, { x: 280, y: 44 }, { x: 280, y: 324 },
  { x: 532, y: 184 }, { x: 784, y: 184 }, { x: 532, y: 364 }, { x: 784, y: 364 },
] as const
const PALETTE = [
  { key: "polish", title: "Polish the copy", description: "Make the draft sound like you.", section: "Think & create", kind: "model" as const, prompt: "Tighten the draft. Replace vague phrases with concrete language and preserve the original meaning." },
  { key: "summary", title: "Make a summary", description: "Keep the most useful parts.", section: "Think & create", kind: "model" as const, prompt: "Summarize the draft in three useful points, followed by one suggested next step." },
  { key: "review", title: "Quality check", description: "A second look before it leaves.", section: "Review & finish", kind: "review" as const, prompt: "Review the draft for clarity, unsupported claims, and the requested tone. List anything a person should check." },
  { key: "format", title: "Format for sharing", description: "Give the output a little structure.", section: "Review & finish", kind: "model" as const, prompt: "Format the draft with a short headline, readable paragraphs, and a clear closing action. Preserve the content." },
]

function isFlowNode(value: unknown): value is FlowNode {
  if (!value || typeof value !== "object") return false
  const node = value as Record<string, unknown>
  return typeof node.id === "string" && typeof node.kind === "string" && Object.hasOwn(NODE_META, node.kind)
    && [node.title, node.description, node.prompt, node.model].every(item => typeof item === "string")
}

function readWorkflow(): { workflow: WorkflowData; saved: boolean } {
  const fallback: WorkflowData = { version: 1, name: "Product launch story", nodes: DEFAULT_NODES.map(node => ({ ...node })) }
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null")
    if (!value || typeof value !== "object") return { workflow: fallback, saved: false }
    const data = value as Record<string, unknown>
    if (data.version !== 1 || typeof data.name !== "string" || !Array.isArray(data.nodes) || !data.nodes.every(isFlowNode)) return { workflow: fallback, saved: false }
    const nodes = data.nodes as FlowNode[]
    const validBase = DEFAULT_NODES.every(base => nodes.filter(node => node.id === base.id && node.kind === base.kind).length === 1)
    const validExtras = nodes.every(node => DEFAULT_NODES.some(base => base.id === node.id) || node.id.startsWith("extra-"))
    if (!validBase || !validExtras || nodes.length > 7 || new Set(nodes.map(node => node.id)).size !== nodes.length) return { workflow: fallback, saved: false }
    return { workflow: { version: 1, name: data.name.slice(0, 64), nodes }, saved: true }
  } catch { return { workflow: fallback, saved: false } }
}

function slotFor(node: FlowNode, nodes: FlowNode[]) {
  const base = DEFAULT_NODES.findIndex(item => item.id === node.id)
  return base >= 0 ? base : 5 + nodes.filter(item => item.id.startsWith("extra-")).findIndex(item => item.id === node.id)
}

function edgesFor(nodes: FlowNode[]): Edge[] {
  const finishing = ["write", ...nodes.filter(node => node.id.startsWith("extra-")).map(node => node.id), "output"]
  return [
    { from: "brief", to: "research" }, { from: "brief", to: "voice" },
    { from: "research", to: "write" }, { from: "voice", to: "write" },
    ...finishing.slice(1).map((id, index) => ({ from: finishing[index], to: id })),
  ]
}

function edgePath(edge: Edge, nodes: FlowNode[]) {
  const from = nodes.find(node => node.id === edge.from)
  const to = nodes.find(node => node.id === edge.to)
  if (!from || !to) return ""
  const start = SLOTS[slotFor(from, nodes)]
  const end = SLOTS[slotFor(to, nodes)]
  if (start.x === end.x) {
    const down = end.y > start.y
    const y1 = start.y + (down ? 132 : 0)
    const y2 = end.y + (down ? 0 : 132)
    return `M ${start.x + 102} ${y1} C ${start.x + 102} ${(y1 + y2) / 2}, ${end.x + 102} ${(y1 + y2) / 2}, ${end.x + 102} ${y2}`
  }
  return `M ${start.x + 204} ${start.y + 66} C ${start.x + 222} ${start.y + 66}, ${end.x - 38} ${end.y + 66}, ${end.x} ${end.y + 66}`
}

function previewFor(node: FlowNode) {
  if (node.kind === "input" || node.kind === "context") return node.prompt
  if (node.kind === "output") return "# A calmer place for your next idea\n\nFriday Air brings your conversations, projects, and creative work into one thoughtful space. Start with an idea. Give it a little structure. Make something that feels like you.\n\nTake a look around, and make room for your next good thing.\n\n— Example draft for this demo"
  return `${node.title}\n\n${node.kind === "review" ? "Review prepared" : "Example step completed"} with ${node.model || "the supplied context"}.\n\nInstructions used:\n${node.prompt}\n\nThis is a local preview. No model was contacted.`
}

export default function FlowsView({ onNotify, onNavigate }: ViewProps) {
  const [initial] = useState(readWorkflow)
  const [workflow, setWorkflow] = useState(initial.workflow)
  const [saved, setSaved] = useState(initial.saved)
  const [selectedId, setSelectedId] = useState("write")
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("settings")
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [activeOption, setActiveOption] = useState(0)
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null)
  const [runState, setRunState] = useState<RunState>("idle")
  const [runStep, setRunStep] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [results, setResults] = useState<Record<string, string>>({})
  const [zoom, setZoom] = useState(80)
  const [autoFit, setAutoFit] = useState(true)
  const boardRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const startedAt = useRef(0)
  const runGeneration = useRef(0)
  const runSnapshot = useRef<FlowNode[]>([])
  const selected = workflow.nodes.find(node => node.id === selectedId) || workflow.nodes[0]
  const selectedMeta = NODE_META[selected.kind]
  const SelectedIcon = selectedMeta.icon
  const running = runState === "running"
  const currentRunNode = runSnapshot.current[runStep]
  const completedCount = Object.keys(results).length
  const extras = workflow.nodes.filter(node => node.id.startsWith("extra-"))
  const filteredOptions = PALETTE.filter(item => `${item.title} ${item.description} ${item.kind} ${item.section}`.toLowerCase().includes(query.toLowerCase()))
  const edges = edgesFor(workflow.nodes)

  useEffect(() => {
    if (!autoFit || !boardRef.current) return
    const board = boardRef.current
    const fit = () => { if (board.clientWidth) setZoom(Math.max(50, Math.min(100, Math.floor(Math.min((board.clientWidth - 32) / 1024, (board.clientHeight - 12) / 516) * 10) * 10))) }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(board)
    return () => observer.disconnect()
  }, [autoFit])

  useEffect(() => {
    if (!running) return
    const interval = window.setInterval(() => setElapsed(performance.now() - startedAt.current), 200)
    return () => window.clearInterval(interval)
  }, [running])

  useEffect(() => {
    if (!running) return
    const generation = runGeneration.current
    const timer = window.setTimeout(() => {
      if (generation !== runGeneration.current) return
      const node = runSnapshot.current[runStep]
      if (!node) return
      setResults(previous => ({ ...previous, [node.id]: previewFor(node) }))
      if (runStep + 1 < runSnapshot.current.length) setRunStep(runStep + 1)
      else {
        setRunState("complete")
        setElapsed(performance.now() - startedAt.current)
        setSelectedId("output")
        setInspectorTab("output")
        onNotify("Preview finished. Your example draft is ready to read.")
      }
    }, 1100)
    return () => window.clearTimeout(timer)
  }, [running, runStep, onNotify])

  function updateNode(patch: Partial<Pick<FlowNode, "title" | "prompt" | "model">>) {
    if (running) return
    setWorkflow(previous => ({ ...previous, nodes: previous.nodes.map(node => node.id === selected.id ? { ...node, ...patch } : node) }))
    setSaved(false)
    setRunState("idle")
    setResults({})
  }

  function startRun() {
    const invalid = workflow.nodes.find(node => !node.title.trim() || !node.prompt.trim())
    if (invalid) { setSelectedId(invalid.id); setInspectorTab("settings"); onNotify("Give each step a name and instructions before running it."); return }
    runGeneration.current += 1
    runSnapshot.current = ["brief", "research", "voice", "write", ...extras.map(node => node.id), "output"].flatMap(id => workflow.nodes.filter(node => node.id === id).map(node => ({ ...node })))
    startedAt.current = performance.now()
    setRunStep(0); setResults({}); setElapsed(0); setRunState("running")
  }

  function stopRun() {
    runGeneration.current += 1
    setElapsed(performance.now() - startedAt.current)
    setRunState("stopped")
    onNotify("Preview stopped. Completed steps are still available.")
  }

  function saveWorkflow() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(workflow)); setSaved(true); onNotify("Flow saved in this browser.") }
    catch { onNotify("Browser storage is unavailable. Download the flow to keep your changes.") }
  }

  function downloadWorkflow() {
    const file = new Blob([JSON.stringify({ ...workflow, mode: "demo", connections: edges }, null, 2)], { type: "application/json" })
    const url = URL.createObjectURL(file)
    const anchor = document.createElement("a")
    anchor.href = url
    anchor.download = `${workflow.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "friday-flow"}.json`
    document.body.append(anchor); anchor.click(); anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    onNotify("Workflow JSON downloaded.")
  }

  function addNode(item: typeof PALETTE[number]) {
    if (running || extras.length >= 2) return
    const node: FlowNode = { id: `extra-${crypto.randomUUID()}`, title: item.title, description: item.description, kind: item.kind, prompt: item.prompt, model: "GPT-4.1 mini" }
    setWorkflow(previous => ({ ...previous, nodes: [...previous.nodes, node] }))
    setSelectedId(node.id); setInspectorTab("settings"); setPaletteOpen(false); setSaved(false); setRunState("idle"); setResults({})
    onNotify(`${item.title} added before the output.`)
  }

  function paletteKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      if (filteredOptions.length) setActiveOption(index => (index + (event.key === "ArrowDown" ? 1 : -1) + filteredOptions.length) % filteredOptions.length)
    } else if (event.key === "Enter" && filteredOptions[activeOption]) { event.preventDefault(); addNode(filteredOptions[activeOption]) }
  }

  function inspectorKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return
    event.preventDefault()
    const next = event.key === "Home" ? "settings" : event.key === "End" ? "output" : inspectorTab === "settings" ? "output" : "settings"
    setInspectorTab(next)
    document.getElementById(`flows-${next}-tab`)?.focus()
  }

  function nodeStatus(node: FlowNode) {
    if (results[node.id]) return "complete"
    if (running && currentRunNode?.id === node.id) return "running"
    return "ready"
  }

  function renderNode(node: FlowNode, compact = false) {
    const meta = NODE_META[node.kind]
    const Icon = meta.icon
    return <button key={node.id} type="button" className={compact ? "flows-step" : "flows-node"} data-slot={slotFor(node, workflow.nodes)} data-kind={node.kind} data-selected={selected.id === node.id} data-status={nodeStatus(node)} aria-pressed={selected.id === node.id} aria-label={`Edit ${node.title}`} onClick={() => { setSelectedId(node.id); setInspectorTab("settings") }}>
      <span className="flows-node-top"><span className={`flows-node-icon flows-kind-${node.kind}`}><Icon size={16} /></span><span className="flows-node-kind">{meta.label}</span><span className="flows-node-status">{nodeStatus(node) === "complete" ? <Check size={13} /> : <span />}</span></span>
      <strong>{node.title || "Untitled step"}</strong><span className="flows-node-description">{node.model || node.description}</span>
      {!compact && <><span className="flows-port flows-port-in" /><span className="flows-port flows-port-out" /></>}
    </button>
  }

  return <section className="flows-view" ref={setPortalContainer} aria-label="Workflow studio">
    <header className="flows-page-header"><div><div className="flows-eyebrow"><GitBranch size={14} /> Flows</div><h1>A little structure.<br className="flows-mobile-break" /> More possibility.</h1><p>Connect your ideas. Let the good work flow.</p></div><Button tone="secondary" onClick={() => onNavigate("explore")}><Sparkles size={15} /> Browse templates <ArrowUpRight size={14} /></Button></header>

    <div className="flows-workspace">
      <div className="flows-workflow-bar"><div className="flows-workflow-name"><span className="flows-workflow-mark"><GitBranch size={18} /></span><div><label className="flows-sr-only" htmlFor="flows-name">Workflow name</label><input id="flows-name" value={workflow.name} maxLength={64} disabled={running} onChange={event => { setWorkflow(previous => ({ ...previous, name: event.target.value })); setSaved(false) }} onBlur={() => { if (!workflow.name.trim()) setWorkflow(previous => ({ ...previous, name: "Untitled flow" })) }} /><span><span className="flows-save-dot" data-saved={saved} />{saved ? "Saved in this browser" : "Personal draft"}<span className="flows-bar-dot">·</span>{workflow.nodes.length} steps</span></div></div><div className="flows-workflow-actions"><IconButton label="Download workflow JSON" onClick={downloadWorkflow}><Download size={16} /></IconButton><Button tone="quiet" onClick={saveWorkflow}><Save size={15} /> Save</Button><span className="flows-action-divider" />{running ? <Button tone="secondary" onClick={stopRun}><Square size={13} fill="currentColor" /> Stop preview</Button> : <Button tone="primary" onClick={startRun}><Play size={14} fill="currentColor" /> Run preview</Button>}</div></div>

      <div className="flows-editor">
        <div className="flows-canvas-column">
          <div className="flows-canvas-toolbar"><span><span className="flows-canvas-dot" />Workflow canvas</span><Badge tone="neutral">Demo · no model calls</Badge></div>
          <div className="flows-board" ref={boardRef} aria-label="Connected workflow nodes">
            <div className={`flows-plane-space flows-zoom-${zoom}`}><div className="flows-plane">
              <svg className="flows-dot-field" width="1024" height="516" aria-hidden="true"><defs><pattern id="flows-dots" x="0" y="0" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="0.7" /></pattern></defs><rect width="1024" height="516" fill="url(#flows-dots)" /></svg>
              <div className="flows-canvas-caption"><span>01 / PRODUCT LAUNCH</span><p>One brief. A story worth telling.</p></div>
              <div className="flows-node-group"><span>CREATE & FINISH</span></div>
              <svg className="flows-connections" width="1024" height="516" viewBox="0 0 1024 516" aria-hidden="true">{edges.map(edge => <path key={`${edge.from}-${edge.to}`} d={edgePath(edge, workflow.nodes)} data-selected={edge.to === selected.id || edge.from === selected.id} data-complete={Boolean(results[edge.from])} />)}</svg>
              {workflow.nodes.map(node => renderNode(node))}
              <span className="flows-branch-label flows-branch-label-top">Gather the good stuff</span><span className="flows-branch-label flows-branch-label-bottom">Keep it feeling like you</span>
            </div></div>
          </div>
          <div className="flows-mobile-steps" aria-label="Workflow steps">{[...DEFAULT_NODES.slice(0, 4).map(base => workflow.nodes.find(node => node.id === base.id)), ...extras, workflow.nodes.find(node => node.id === "output")].filter((node): node is FlowNode => Boolean(node)).map(node => renderNode(node, true))}</div>
          <div className="flows-canvas-controls"><Dialog.Root open={paletteOpen} onOpenChange={open => { setPaletteOpen(open); if (open) { setQuery(""); setActiveOption(0) } }}><Dialog.Trigger asChild><button ref={addRef} className="flows-add-node" type="button" disabled={running || extras.length >= 2}><Plus size={15} /> Add a step <span>{extras.length >= 2 ? "7 / 7" : "+"}</span></button></Dialog.Trigger><Dialog.Portal container={portalContainer}><Dialog.Overlay className="flows-palette-overlay" /><Dialog.Content className="flows-palette" onOpenAutoFocus={event => { event.preventDefault(); searchRef.current?.focus() }} onCloseAutoFocus={event => { event.preventDefault(); if (addRef.current && !addRef.current.disabled) addRef.current.focus(); else document.getElementById("flows-step-name")?.focus() }}><div className="flows-palette-heading"><div><Dialog.Title>Add a little possibility</Dialog.Title><Dialog.Description>Choose a step to place before your output.</Dialog.Description></div><Dialog.Close asChild><button type="button" aria-label="Close step palette"><X size={18} /></button></Dialog.Close></div><div className="flows-palette-search"><Search size={17} /><input ref={searchRef} role="combobox" aria-label="Find a workflow step" aria-expanded="true" aria-controls="flows-node-options" aria-activedescendant={filteredOptions[activeOption] ? `flows-option-${filteredOptions[activeOption].key}` : undefined} value={query} placeholder="What should happen next?" onChange={event => { setQuery(event.target.value); setActiveOption(0) }} onKeyDown={paletteKeyDown} /><kbd>esc</kbd></div><div className="flows-palette-results" id="flows-node-options" role="listbox" aria-label="Available workflow steps">{["Think & create", "Review & finish"].map(section => { const items = filteredOptions.filter(item => item.section === section); return items.length ? <div key={section} role="group" aria-label={section}><p>{section}</p>{items.map(item => { const Icon = NODE_META[item.kind].icon; const active = filteredOptions[activeOption]?.key === item.key; return <button type="button" role="option" aria-selected={active} id={`flows-option-${item.key}`} key={item.key} tabIndex={-1} onPointerMove={() => setActiveOption(filteredOptions.indexOf(item))} onClick={() => addNode(item)}><span><Icon size={18} /></span><span><strong>{item.title}</strong><small>{item.description}</small></span><ChevronRight size={16} /></button> })}</div> : null })}{!filteredOptions.length && <div className="flows-palette-empty"><Search size={22} /><strong>No matching steps</strong><span>Try “summary”, “review”, or “copy”.</span></div>}</div><footer>↑ ↓ to explore<span>↵ to add a step</span></footer></Dialog.Content></Dialog.Portal></Dialog.Root><div className="flows-zoom-controls"><IconButton label="Zoom out" disabled={zoom <= 50} onClick={() => { setAutoFit(false); setZoom(value => Math.max(50, value - 10)) }}><Minus size={14} /></IconButton><span>{zoom}%</span><IconButton label="Zoom in" disabled={zoom >= 110} onClick={() => { setAutoFit(false); setZoom(value => Math.min(110, value + 10)) }}><Plus size={14} /></IconButton><span className="flows-action-divider" /><IconButton label="Fit workflow to canvas" onClick={() => { setAutoFit(true); if (boardRef.current) setZoom(Math.max(50, Math.min(100, Math.floor(Math.min((boardRef.current.clientWidth - 32) / 1024, (boardRef.current.clientHeight - 12) / 516) * 10) * 10))) }}><Maximize2 size={14} /></IconButton></div></div>
          <div className="flows-run-strip"><span className={`flows-run-symbol flows-run-${runState}`}>{runState === "complete" ? <Check size={14} /> : running ? <Play size={12} fill="currentColor" /> : runState === "stopped" ? <Square size={11} /> : <GitBranch size={14} />}</span><div><strong role="status" aria-live="polite">{running ? `Previewing: ${currentRunNode?.title || "Starting"}` : runState === "complete" ? "Your example draft is ready" : runState === "stopped" ? "Preview stopped" : "Ready when you are"}</strong><span>{running || runState !== "idle" ? `${completedCount} of ${workflow.nodes.length} steps completed · ${(elapsed / 1000).toFixed(1)}s` : "Run a local preview to follow each step."}</span></div><div className="flows-progress-dots" aria-label={`${completedCount} completed steps`}>{workflow.nodes.map(node => <span key={node.id} data-state={nodeStatus(node)} />)}</div></div>
        </div>

        <aside className="flows-inspector" aria-label="Selected node inspector"><div className="flows-inspector-heading"><span><SlidersHorizontal size={15} /> Step details</span><span>{String(slotFor(selected, workflow.nodes) + 1).padStart(2, "0")}</span></div><div className="flows-inspector-identity"><span className={`flows-inspector-icon flows-kind-${selected.kind}`}><SelectedIcon size={22} /></span><Badge tone="neutral">{selectedMeta.label}</Badge><h2>{selected.title || "Untitled step"}</h2><p>{selectedMeta.hint}</p></div><div className="flows-inspector-tabs" role="tablist" aria-label="Step information" onKeyDown={inspectorKeyDown}><button type="button" role="tab" id="flows-settings-tab" aria-controls="flows-inspector-panel" aria-selected={inspectorTab === "settings"} tabIndex={inspectorTab === "settings" ? 0 : -1} onClick={() => setInspectorTab("settings")}><SlidersHorizontal size={13} /> Configure</button><button type="button" role="tab" id="flows-output-tab" aria-controls="flows-inspector-panel" aria-selected={inspectorTab === "output"} tabIndex={inspectorTab === "output" ? 0 : -1} onClick={() => setInspectorTab("output")}><FileText size={13} /> Output {results[selected.id] && <span className="flows-output-dot" />}</button></div><div className="flows-inspector-body" role="tabpanel" id="flows-inspector-panel" aria-labelledby={`flows-${inspectorTab}-tab`}>
          {inspectorTab === "settings" ? <><label className="flows-field"><span>Step name</span><input id="flows-step-name" aria-label="Step name" value={selected.title} disabled={running} maxLength={40} onChange={event => updateNode({ title: event.target.value })} /></label>{["model", "research", "review"].includes(selected.kind) && <label className="flows-field"><span>Model <span>For your preview</span></span><select aria-label="Step model" value={selected.model} disabled={running} onChange={event => updateNode({ model: event.target.value })}>{MODEL_OPTIONS.map(model => <option key={model}>{model}</option>)}</select></label>}<label className="flows-field flows-prompt-field"><span>{selected.kind === "input" ? "Your brief" : selected.kind === "context" ? "Voice & direction" : "Instructions"}<PenLine size={12} /></span><textarea aria-label="Step instructions" value={selected.prompt} disabled={running} maxLength={4000} onChange={event => updateNode({ prompt: event.target.value })} rows={8} /><small>{selected.prompt.length} characters<span>Plain language is perfect.</span></small></label><div className="flows-input-summary"><span><GitBranch size={13} /> Connected inputs</span><div>{edges.filter(edge => edge.to === selected.id).map(edge => <span key={edge.from}><span />{workflow.nodes.find(node => node.id === edge.from)?.title}</span>)}{selected.kind === "input" && <span><span />Manual trigger</span>}</div></div>{selected.id.startsWith("extra-") && <button type="button" className="flows-remove-step" disabled={running} onClick={() => { setWorkflow(previous => ({ ...previous, nodes: previous.nodes.filter(node => node.id !== selected.id) })); setSelectedId("write"); setSaved(false); setRunState("idle"); setResults({}); onNotify("Step removed. The flow is reconnected.") }}>Remove this step</button>}</> : results[selected.id] ? <div className="flows-result"><span><Check size={13} /> Example output</span><pre>{results[selected.id]}</pre><p>This preview uses sample content. Connect a model in a future version to generate your own.</p></div> : <div className="flows-output-empty"><FileText size={28} /><h3>A little space for the result.</h3><p>{running ? "This step’s example output will appear when it finishes." : "Run the preview to see what comes out of this step."}</p>{!running && <Button tone="secondary" onClick={startRun}><Play size={13} /> Run preview</Button>}</div>}
        </div><div className="flows-inspector-footer"><span><span /> {running ? "Preview in progress" : "All changes stay local"}</span><button type="button" onClick={() => onNavigate("assistant")}>Talk it through <ArrowUpRight size={13} /></button></div></aside>
      </div>
    </div>
    <footer className="flows-page-footer"><span><Sparkles size={14} /> Small steps, connected thoughtfully.</span><button type="button" disabled={running} onClick={() => { setWorkflow({ version: 1, name: "Product launch story", nodes: DEFAULT_NODES.map(node => ({ ...node })) }); setSelectedId("write"); setRunState("idle"); setResults({}); setSaved(false); onNotify("Example flow restored. Your saved copy stays in browser storage until you save again.") }}><RotateCcw size={13} /> Restore example</button></footer>
  </section>
}
