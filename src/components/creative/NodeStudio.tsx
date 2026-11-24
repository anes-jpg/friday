import { useMemo, useState } from "react"
import { ReactFlow, Background, Controls, Handle, Position, applyNodeChanges, type Node, type NodeProps } from "@xyflow/react"
import "@xyflow/react/dist/style.css"
import { Plus, ArrowUpRight, Copy, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { StudioToolbar } from "./StudioToolbar"
import { WorkflowPanel } from "./WorkflowPanel"
import { useCreative } from "@/lib/creative/store"
import { nodeKinds, type CreativeNode, type NodeKind } from "@/lib/creative/schema"
import { connectionIssue, invalidate, nodeRequest, removeGraphParts } from "@/lib/creative/graph"
import { sendChatMessage, useFriday } from "@/lib/store"
import { useProjects, flushProjects } from "@/lib/projects"
type FlowNode = Node<{ node: CreativeNode; execution?: string }, "step">
function StepNode({ data, selected }: NodeProps<FlowNode>) {
  const n = data.node
  return <article className="studio-step" data-selected={selected} data-execution={data.execution}><Handle type="target" position={Position.Left} /><span className="instrument-label">{n.kind}</span><strong>{n.name}</strong><p>{n.prompt || "Select to add instructions"}</p><small>{data.execution ?? (n.status === "ready" ? "Output available" : n.status === "stale" ? "Inputs changed · review again" : "Draft")}</small><Handle type="source" position={Position.Right} /></article>
}
const nodeTypes = { step: StepNode }
export function NodeStudio() {
  const doc = useCreative(s => s.document)!, edit = useCreative(s => s.edit)
  const locked = useCreative(s => s.workflowLocked)
  const [selected, setSelected] = useState<string | undefined>(doc.graph.nodes[0]?.id), [kind, setKind] = useState<NodeKind>("direction"), [issue, setIssue] = useState<string | null>(null)
  const current = doc.graph.nodes.find(n => n.id === selected)
  const nodes = useMemo<FlowNode[]>(() => doc.graph.nodes.map(node => ({ id: node.id, type: "step", position: node.position, data: { node, execution: locked ? doc.workflow?.steps.find(step => step.nodeId === node.id)?.status : undefined }, selected: node.id === selected })), [doc.graph.nodes, doc.workflow, selected, locked])
  const patch = (update: (node: CreativeNode) => CreativeNode) => { if (current) edit(d => ({ ...d, graph: invalidate({ ...d.graph, nodes: d.graph.nodes.map(n => n.id === current.id ? update(n) : n) }, current.id) })) }
  const add = (duplicate = false) => {
    const node: CreativeNode = duplicate && current ? { ...current, id: crypto.randomUUID(), name: `${current.name.slice(0, 108)} copy`, position: { x: current.position.x + 32, y: current.position.y + 192 }, status: "draft", output: "", outputRevision: undefined }
      : { id: crypto.randomUUID(), kind, name: kind[0].toUpperCase()+kind.slice(1), prompt: "", position: { x: doc.graph.nodes.length * 64, y: 320 }, status: "draft", output: "" }
    edit(d => ({ ...d, graph: { ...d.graph, nodes: [...d.graph.nodes, node] } })); setSelected(node.id)
  }
  const ask = async () => {
    if (!current || locked) return
    try { const owner=doc.id; if(useCreative.getState().busy)throw new Error("Wait for the current save before requesting this step."); await useCreative.getState().save(); const snapshot = useCreative.getState().document; const node = snapshot?.graph.nodes.find(n => n.id === current.id);
      if(!snapshot || snapshot.id !== owner || !node)throw new Error("This step changed while saving. Select it again.");
      const project=useProjects.getState().projects.find(p=>p.id === snapshot.projectId); if(snapshot.projectId && !project)throw new Error("The originating project is unavailable.");
      const friday=useFriday.getState(),threadId=project?.threadId && friday.threads.some(t=>t.id === project.threadId) ? project.threadId:friday.createThread(project?.name ?? snapshot.name);
      if(project && threadId !== project.threadId){useProjects.getState().saveProject({...project,threadId});await flushProjects()}
      friday.setActiveThread(threadId);friday.setTab("chat"); await sendChatMessage(nodeRequest(snapshot, node), true, { projectId: snapshot.projectId, threadId,providerProfileId:project?.providerId || undefined,sourceIds:[] })
    } catch (e) { setIssue(String(e)) }
  }
  return <div className="studio-editor"><WorkflowPanel select={setSelected} /><StudioToolbar><select aria-label="New step type" disabled={locked} value={kind} onChange={e => setKind(e.target.value as NodeKind)}>{nodeKinds.map(k => <option key={k}>{k}</option>)}</select><Button size="sm" variant="outline" disabled={locked || doc.graph.nodes.length >= 64} onClick={() => add()}><Plus size={14} />Add step</Button><span className="studio-hint">Connect outputs to inputs. Edits never execute.</span></StudioToolbar>
    <div className="studio-editor-grid"><div className="studio-canvas" aria-label="Workflow canvas"><ReactFlow<FlowNode> colorMode="dark" nodes={nodes} edges={doc.graph.edges} nodeTypes={nodeTypes} fitView minZoom={0.2} maxZoom={1.5} nodesDraggable={!locked} nodesConnectable={!locked} deleteKeyCode={locked ? null : ["Backspace", "Delete"]}
      onNodeClick={(_, n) => setSelected(n.id)} onNodesChange={changes => { const applied = applyNodeChanges(changes, nodes); if (changes.some(c => c.type === "position" || c.type === "remove")) edit(d => {const graph=removeGraphParts(d.graph,changes.filter(c=>c.type==="remove").map(c=>c.id),[]);return {...d,graph:{...graph,nodes:graph.nodes.map(node=>({...node,position:applied.find(n=>n.id===node.id)?.position ?? node.position}))}}}) }}
      onEdgesChange={changes => { if (changes.some(c => c.type === "remove")) edit(d => ({ ...d, graph: removeGraphParts(d.graph,[],changes.filter(c=>c.type==="remove").map(c=>c.id)) })) }}
      isValidConnection={c => !connectionIssue(doc.graph, c.source, c.target)} onConnect={c => { const issue = connectionIssue(doc.graph, c.source, c.target); setIssue(issue); if (!issue) edit(d => ({ ...d, graph: invalidate({ ...d.graph, edges: [...d.graph.edges, { id: crypto.randomUUID(), source: c.source, target: c.target }] }, c.target) })) }}><Background gap={24} size={1} /><Controls showInteractive={false} /></ReactFlow></div>
      <aside className="studio-inspector"><h3>Step inspector</h3>{current ? <><label>Name<input disabled={locked} value={current.name} maxLength={120} onChange={e => patch(n => ({ ...n, name: e.target.value || "Step" }))} /></label><label>Instructions<textarea readOnly={locked} rows={5} value={current.prompt} onChange={e => patch(n => ({ ...n, prompt: e.target.value }))} /></label><div className="studio-actions"><Button size="sm" variant="outline" disabled={locked || doc.graph.nodes.length >= 64} onClick={() => add(true)}><Copy size={14} />Branch</Button><Button size="sm" variant="ghost" disabled={locked} onClick={() => { edit(d => ({ ...d, graph: removeGraphParts(d.graph, [current.id], []) })); setSelected(undefined) }}><Trash2 size={14} />Delete</Button></div>
        {["web", "scene", "motion"].includes(current.kind) && <Button variant="outline" onClick={() => useCreative.setState({ view: current.kind as "web" | "scene" | "motion" })}>Open {current.kind === "scene" ? "3D" : current.kind} editor</Button>}
        <Button variant="outline" onClick={() => void ask()} disabled={locked || !current.prompt.trim()}><ArrowUpRight size={14} />Ask FRIDAY about this step</Button>
        <label>Reviewed output<textarea readOnly={locked} rows={6} value={current.output} onChange={e => patch(n => ({ ...n, output: e.target.value }))} /></label><Button variant="outline" disabled={locked || !current.output.trim()} onClick={() => edit(d => ({ ...d, graph: { ...d.graph, nodes: d.graph.nodes.map(n => n.id === current.id ? { ...n, status: "ready", outputRevision: d.revision } : n) } }))}>Accept this output</Button><p className="studio-hint">Workflow results are saved here. Use a Review step to approve results before downstream work. Manual edits mark dependent outputs stale.</p></> : <p>Select a step or add one.</p>}
        {issue && <p role="alert" className="studio-error">{issue}</p>}<details><summary>Connection types</summary><p>Brief → Direction → Website / 3D / Motion → Review → Export. Branches remain independent. A review can feed a new build step.</p></details></aside></div>
  </div>
}
