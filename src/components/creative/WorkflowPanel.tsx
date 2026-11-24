import { useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Play, Square, RotateCcw, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { RunHistoryView } from "@/surfaces/console/RunHistoryView"
import { useCreative } from "@/lib/creative/store"
import { startStudioWorkflow, studioWorkflow, useWorkflow, workflowAction } from "@/lib/creative/workflow-store"
import type { RequestRun } from "@/lib/creative/workflow-native"
import { invokeCommand, isDesktop } from "@/lib/ipc"
import { StudioToolbar } from "./StudioToolbar"

function WorkflowHistory({ requestIds }: { requestIds: string[] }) {
  const runs = useQuery({ queryKey: ["studio-native-runs", ...requestIds], enabled: isDesktop,
    queryFn: async () => (await Promise.all(requestIds.map(requestId => invokeCommand<RequestRun | null>("get_request_run", { requestId })))).flatMap(result => result ? [result.run] : []) })
  return <RunHistoryView runs={runs.data ?? []} pending={runs.isPending} error={runs.error?.message} reload={async () => { await runs.refetch() }} />
}

export function WorkflowPanel({ select }: { select: (id: string) => void }) {
  const doc = useCreative(state => state.document)!, locked = useCreative(state => state.workflowLocked), saving = useCreative(state => state.busy)
  const { busy, preview, error } = useWorkflow()
  const [retry, setRetry] = useState(false), [reset, setReset] = useState(false), [confirmation, setConfirmation] = useState(""), [history, setHistory] = useState(false)
  const run = doc.workflow, step = run?.steps.find(step => step.status !== "completed"), node = doc.graph.nodes.find(node => node.id === step?.nodeId)
  useEffect(() => { setConfirmation("") }, [preview?.id, preview?.diff])
  const status = run?.status, red = preview?.tier.toLowerCase() === "red"
  const retryable = step && ["failed", "interrupted", "cancelled"].includes(step.status)
  const action = (fn: () => Promise<void>) => { void workflowAction(fn) }
  return <section className="studio-workflow" aria-label="Workflow execution">
    <StudioToolbar>
      {(!run || status === "completed") && <Button size="sm" variant="outline" disabled={busy || saving || !isDesktop} onClick={() => action(startStudioWorkflow)}><Play size={14} />Run workflow</Button>}
      {run && status !== "completed" && <Button size="sm" variant="outline" disabled={busy || saving || !isDesktop} onClick={() => action(() => studioWorkflow.resume())}><RotateCcw size={14} />{status === "approval" ? "Refresh preview" : "Resume workflow"}</Button>}
      {retryable && <Button size="sm" variant="outline" disabled={busy || saving || !isDesktop} onClick={() => setRetry(true)}>Retry step</Button>}
      {run && status !== "completed" && status !== "cancelled" && <Button size="sm" variant="ghost" disabled={!isDesktop} onClick={() => action(() => studioWorkflow.cancel())}><Square size={14} />Cancel workflow</Button>}
      {run && ["cancelled", "interrupted", "failed"].includes(run.status) && <Button size="sm" variant="ghost" disabled={busy || saving || !isDesktop} onClick={() => setReset(true)}>Clear checkpoint</Button>}
      <span className="studio-hint" role="status">{run ? `${run.steps.filter(step => step.status === "completed").length}/${run.steps.length} steps complete · ${busy ? "Working" : status === "running" ? "Ready to resume" : status}` : isDesktop ? "Run connected steps with the selected project provider." : "Edit here. Run workflows in the Windows app."}</span>
    </StudioToolbar>
    {run && <details className="studio-workflow-plan"><summary>Workflow steps{node ? ` · ${node.name}` : ""}</summary><ol>{run.steps.map(step => <li key={step.nodeId}><button type="button" onClick={() => select(step.nodeId)} aria-current={node?.id === step.nodeId ? "step" : undefined}><span>{doc.graph.nodes.find(node => node.id === step.nodeId)?.name ?? "Removed step"}</span><small>{step.status}</small></button></li>)}</ol></details>}
    {status === "review" && node && <div className="studio-workflow-review"><h3>Review before continuing</h3><p>{node.prompt || "Review the connected outputs, then approve them for the next step."}</p>{doc.graph.edges.filter(edge => edge.target === node.id).map(edge => { const source = doc.graph.nodes.find(node => node.id === edge.source)!; return <details key={source.id} open><summary>{source.name}</summary><pre>{source.output}</pre></details> })}<Button variant="outline" disabled={busy || !isDesktop} onClick={() => action(() => studioWorkflow.approveReview())}><ShieldCheck size={14} />Approve reviewed outputs</Button></div>}
    {status === "approval" && preview && <div className="studio-workflow-review"><h3>{red ? "Confirmation required" : "Review this action"}</h3><p>{preview.steps.map(step => step.description).join(" · ")}</p><pre>{preview.diff || preview.heard}</pre>{red ? <label>Type confirm to approve<input aria-label="Type confirm to approve" value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="off" /></label> : <p className="studio-hint">This preview expires after eight seconds. Expired actions are not executed.</p>}<Button variant="outline" disabled={busy || !isDesktop || (red && confirmation.trim().toLowerCase() !== "confirm")} onClick={() => action(() => studioWorkflow.confirm())}>{red ? "Confirm action" : "Go ahead"}</Button></div>}
    {(error || step?.error) && <p role="alert" className="studio-error">{error || step?.error}</p>}
    {locked && <p className="studio-hint">Inputs are held while the workflow runs. Cancel to edit. Results and file undo receipts are retained.</p>}
    {run?.steps.some(step => step.attempts.length) && <details onToggle={event => setHistory(event.currentTarget.open)}><summary>Native runs and file undo</summary>{history && <WorkflowHistory requestIds={run.steps.flatMap(step => step.attempts.map(attempt => attempt.requestId))} />}</details>}
    <Dialog open={retry} onOpenChange={setRetry}><DialogContent><DialogHeader><DialogTitle>Retry {node?.name ?? "this step"}?</DialogTitle><DialogDescription>Review the native run and affected files first. This step may have partially executed. FRIDAY checks for a completed result before submitting a new request; earlier completed steps are kept.</DialogDescription></DialogHeader><DialogFooter><Button variant="ghost" onClick={() => setRetry(false)}>Keep reviewing</Button><Button variant="outline" onClick={() => { setRetry(false); action(() => studioWorkflow.retry()) }}>I reviewed the result · retry</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={reset} onOpenChange={setReset}><DialogContent><DialogHeader><DialogTitle>Clear the workflow checkpoint?</DialogTitle><DialogDescription>Review any partial file changes first. Node outputs stay available. The next run will use your current graph. Native history and file undo receipts remain in Run history.</DialogDescription></DialogHeader><DialogFooter><Button variant="ghost" onClick={() => setReset(false)}>Keep checkpoint</Button><Button variant="outline" onClick={() => { setReset(false); action(() => studioWorkflow.clearCheckpoint()) }}>I reviewed the changes · clear</Button></DialogFooter></DialogContent></Dialog>
  </section>
}
