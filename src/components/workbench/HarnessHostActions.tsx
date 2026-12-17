import { useEffect, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Check, ChevronDown, Clock3, Eye, History, RefreshCw, ShieldAlert, Undo2, X } from "lucide-react"
import { Button } from "../ui/button"
import { ChatWorkSteps } from "../chat/ChatWorkSteps"
import { fromPendingPlan } from "../../lib/chat-work-steps"
import { Input } from "../ui/input"
import { isDesktop } from "../../lib/ipc"
import type { DshSession, DshStatus } from "../../lib/dsh-harness"
import { canConfirmDshHostAction, canMutateDshHostAction, cancelDshHostAction, confirmDshHostAction, dshHostActionBelongsTo, dshHostActionIdentity, dshHostUndoReceipt, getDshHostActions, getDshHostOfficePreview, isDshHostActionTerminal, isDshHostOfficeAction, undoDshHostAction, type DshHostAction } from "../../lib/dsh-host-actions"
import { createDshOfficePreviewGate, dshOfficePreviewOwner, type DshOfficePreviewContent } from "../../lib/dsh-office-preview"
import "../../styles/dsh-host-actions.css"

interface Props { session: DshSession; runtime: DshStatus | undefined }
type Operation = "confirm" | "cancel" | "undo"
interface Notice { actionId: string; text: string; error: boolean }
const statusLabels: Record<string, string> = { awaiting_review: "Needs review", claimed: "Preparing", confirming: "Confirming", running: "Running", completed: "Completed", failed: "Failed", refused: "Refused", cancelled: "Cancelled", interrupted: "Interrupted" }
const readableStatus = (status: string) => statusLabels[status] || status.replaceAll("_", " ")
const json = (value: unknown) => JSON.stringify(value, null, 2) ?? "null"

function ReviewedOfficeSnapshot({ content }: { content: DshOfficePreviewContent }) {
  const [url, setUrl] = useState("")
  const [error, setError] = useState("")
  useEffect(() => {
    if (content.kind !== "pdf" && content.kind !== "png") return
    const objectUrl = URL.createObjectURL(new Blob([content.data], { type: content.snapshot.mediaType }))
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [content])
  return <figure className="dsh-host-office-preview">
    {error ? <p className="dsh-error" role="alert">{error}</p> : content.kind === "pdf" ? url && <object className="dsh-host-office-media" data={url} type="application/pdf" aria-label="Saved reviewed PDF output"><p>PDF preview is unavailable in this browser. The saved snapshot evidence is retained below.</p></object> : content.kind === "png" ? url && <img className="dsh-host-office-media" src={url} alt="Saved reviewed Office output" onError={() => setError("This saved image could not be decoded.")} /> : content.kind === "text" ? <><pre tabIndex={0} aria-label="Saved reviewed text output">{content.text?.slice(0, 200_000)}</pre>{(content.text?.length ?? 0) > 200_000 && <p className="dsh-host-note">Showing the first 200,000 characters. The hash covers the entire saved snapshot.</p>}</> : <p className="dsh-host-note">This Office format has no inline preview. Its exact saved snapshot evidence is retained below.</p>}
    <figcaption><strong>Reviewed output · {content.snapshot.stage}</strong><p className="dsh-host-note">Saved snapshot; the current file may differ. {content.snapshot.bytes.toLocaleString()} bytes · {content.snapshot.mediaType}</p><dl className="dsh-host-target"><dt>Destination</dt><dd>{content.snapshot.destination}</dd><dt>SHA-256</dt><dd><code>{content.snapshot.sha256}</code></dd></dl></figcaption>
  </figure>
}

function OfficeOutputPreview({ action, session, runtime, undone, disabled }: { action: DshHostAction; session: DshSession; runtime: DshStatus | undefined; undone: boolean; disabled: boolean }) {
  const identity = `${dshOfficePreviewOwner(action, session, runtime, undone)}:${dshHostActionIdentity(action)}`
  const gate = useRef(createDshOfficePreviewGate())
  gate.current.setOwner(identity)
  const [preview, setPreview] = useState<{ owner: string; content: DshOfficePreviewContent } | null>(null)
  const [loading, setLoading] = useState<string | null>(null)
  const [error, setError] = useState<{ owner: string; text: string } | null>(null)
  useEffect(() => {
    setPreview(null); setLoading(null); setError(null)
    return () => gate.current.invalidate(identity)
  }, [identity])
  const current = preview?.owner === identity ? preview : null
  const working = loading === identity
  const available = isDesktop && (action.status === "completed" && action.result?.allowed || action.status === "awaiting_review" && canMutateDshHostAction(action, session, runtime))
  async function open() {
    if (!available || working || disabled) return
    const capturedAction = { ...action }
    const capturedSession = { ...session }
    const request = gate.current.begin(identity)
    setLoading(identity); setError(null)
    try {
      const content = await getDshHostOfficePreview(capturedAction, capturedSession)
      if (gate.current.accepts(request)) setPreview({ owner: identity, content })
    } catch (failure) {
      if (gate.current.accepts(request)) setError({ owner: identity, text: failure instanceof Error ? failure.message : String(failure) })
    } finally { if (gate.current.accepts(request)) setLoading(null) }
  }
  function close() { gate.current.invalidate(); setPreview(null); setError(null); setLoading(null) }
  return <section className="dsh-host-result" aria-label={`Reviewed output for ${action.tool}`} aria-busy={working}>
    <header><Button type="button" size="sm" variant="outline" disabled={!available || working || disabled} onClick={() => void open()}><Eye size={14} aria-hidden="true" />{working ? "Opening saved preview…" : current ? "Refresh saved preview" : "Preview reviewed output"}</Button>{(current || working) && <Button type="button" size="sm" variant="ghost" onClick={close}>Close preview<X size={14} aria-hidden="true" /></Button>}</header>
    {error?.owner === identity && <p className="dsh-error" role="alert">{error.text}</p>}
    {current && <ReviewedOfficeSnapshot key={current.content.snapshot.sha256} content={current.content} />}
  </section>
}

function ActionCard({ action, session, runtime, busy, undone, notice, perform }: {
  action: DshHostAction; session: DshSession; runtime: DshStatus | undefined
  busy: { actionId: string; operation: Operation } | null; undone: boolean; notice: Notice | undefined
  perform: (action: DshHostAction, operation: Operation, confirmation?: string) => void
}) {
  const [confirmation, setConfirmation] = useState("")
  useEffect(() => setConfirmation(""), [action.plan?.id, action.runtimeId])
  const review = action.status === "awaiting_review"
  const pending = !isDshHostActionTerminal(action)
  const live = canMutateDshHostAction(action, session, runtime)
  const plan = action.plan
  const receipt = dshHostUndoReceipt(action)
  const working = busy?.actionId === action.id ? busy.operation : null
  const expired = plan?.expires_at !== null && plan?.expires_at !== undefined && plan.expires_at <= Date.now()
  return <article id={`dsh-host-action-${action.id}`} className="dsh-host-action" data-status={action.status} aria-label={`${action.tool} · ${readableStatus(action.status)}`} aria-busy={Boolean(working)}>
    <header><div><strong>{action.tool}</strong><span className="dsh-host-status">{review ? <ShieldAlert size={14} aria-hidden="true" /> : action.status === "completed" ? <Check size={14} aria-hidden="true" /> : <Clock3 size={14} aria-hidden="true" />}{readableStatus(action.status)}</span></div><time dateTime={new Date(action.updatedAt).toISOString()}>{new Date(action.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time></header>
    <dl className="dsh-host-target"><dt>Actor</dt><dd>{action.memberBindingId ? "Member" : "This lead"}<code>{action.sdkSessionId}</code></dd>{action.memberBindingId && <><dt>Member binding</dt><dd><code>{action.memberBindingId}</code></dd></>}<dt>Workspace</dt><dd>{action.root}</dd>{plan?.filename && <><dt>Exact target</dt><dd>{plan.filename}</dd></>}</dl>
    {plan && <section className="dsh-host-plan" aria-label={`Proposed change for ${action.tool}`}>
      <div className="dsh-host-plan-heading"><strong>Proposed change</strong><span data-tier={plan.tier}><ShieldAlert size={13} aria-hidden="true" />{plan.tier} review</span></div>
      <p>{plan.heard}</p>
      <ChatWorkSteps title="Action steps" compact steps={fromPendingPlan({ ...plan, status: review ? "awaiting_confirm" : action.status })} awaitingReview={review} />
      {plan.diff !== null && <div><strong className="dsh-host-field-label">Proposed diff</strong><pre tabIndex={0} aria-label={`Proposed diff for ${action.tool}`}>{plan.diff}</pre></div>}
      {plan.result_summary && <p>{plan.result_summary}</p>}
      {plan.expires_at !== null && <small>{expired ? "Review expired. Request a fresh plan before confirming." : `Review expires ${new Date(plan.expires_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`}</small>}
    </section>}
    <details className="dsh-host-data" open={review}><summary>Exact arguments<ChevronDown size={13} aria-hidden="true" /></summary><pre tabIndex={0} aria-label={`Arguments for ${action.tool}`}>{json(action.args)}</pre></details>
    {action.result && <section className="dsh-host-result" aria-label={`Result for ${action.tool}`}><header><strong>Result</strong><span>{action.result.allowed ? "Allowed" : "Not allowed"} · {action.result.duration_ms.toLocaleString()} ms</span></header><pre tabIndex={0} aria-label={`Output for ${action.tool}`}>{json(action.result.output)}</pre>{action.result.receipt_id && <p>Receipt <code>{action.result.receipt_id}</code></p>}</section>}
    {isDshHostOfficeAction(action) && <OfficeOutputPreview action={action} session={session} runtime={runtime} undone={undone} disabled={Boolean(busy)} />}
    {action.error && <p className="dsh-error" role="alert">{action.error}</p>}
    {pending && !live && <p className="dsh-host-note">Review and cancellation require this action’s connected runtime and session.</p>}
    {review && plan?.tier === "Red" && <label className="dsh-host-confirm-label">Type confirm to approve this exact change<Input aria-label={`Type confirm for ${action.tool}`} value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="off" spellCheck={false} disabled={!live || Boolean(busy) || expired} /></label>}
    <footer>
      {review && <Button type="button" size="sm" variant="primary" disabled={Boolean(busy) || !canConfirmDshHostAction(action, session, runtime, confirmation)} onClick={() => perform(action, "confirm", confirmation)}>{working === "confirm" ? "Confirming…" : "Confirm action"}<Check size={14} /></Button>}
      {pending && <Button type="button" size="sm" variant="outline" disabled={!live || Boolean(busy)} onClick={() => perform(action, "cancel")}><X size={14} />{working === "cancel" ? "Cancelling…" : "Cancel action"}</Button>}
      {receipt && !undone && <Button type="button" size="sm" variant="outline" disabled={!isDesktop || Boolean(busy)} onClick={() => perform(action, "undo")}><Undo2 size={14} />{working === "undo" ? "Undoing…" : "Undo this action"}</Button>}
      {undone && <span className="dsh-host-note"><Check size={14} aria-hidden="true" />Undo confirmed</span>}
    </footer>
    {notice && <p className={notice.error ? "dsh-error" : "dsh-host-note"} role={notice.error ? "alert" : "status"}>{notice.text}</p>}
    <details className="dsh-host-data dsh-host-identity"><summary>Action details<ChevronDown size={13} aria-hidden="true" /></summary><dl><dt>Action</dt><dd>{action.id}</dd><dt>Call</dt><dd>{action.callId}</dd>{action.runId && <><dt>Run</dt><dd>{action.runId}</dd></>}</dl></details>
  </article>
}

export function HarnessHostActions({ session, runtime }: Props) {
  const queryClient = useQueryClient()
  const identity = `${session.id}\0${session.projectId ?? ""}\0${session.sdkSessionId}`
  const current = useRef({ identity, epoch: 0, runtimeId: runtime?.runtimeId })
  if (current.current.identity !== identity) current.current = { identity, epoch: current.current.epoch + 1, runtimeId: runtime?.runtimeId }
  current.current.runtimeId = runtime?.runtimeId
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const [busy, setBusy] = useState<{ actionId: string; operation: Operation } | null>(null)
  const [notices, setNotices] = useState<Notice[]>([])
  const [undone, setUndone] = useState<string[]>([])
  const [historyOpen, setHistoryOpen] = useState(false)
  useEffect(() => { setBusy(null); setNotices([]); setUndone([]); setHistoryOpen(false) }, [identity])
  useEffect(() => { setBusy(null) }, [runtime?.runtimeId])
  const key = ["dsh-host-actions", session.id, session.projectId, session.sdkSessionId]
  const actions = useQuery({ queryKey: key, queryFn: () => getDshHostActions(session), enabled: isDesktop, refetchInterval: runtime?.running ? 1200 : false, refetchIntervalInBackground: false, retry: false })
  const owned = (actions.data || []).filter(action => dshHostActionBelongsTo(action, session))
  const active = owned.filter(action => !isDshHostActionTerminal(action)).sort((left, right) => Number(right.status === "awaiting_review") - Number(left.status === "awaiting_review") || left.createdAt - right.createdAt)
  const history = owned.filter(isDshHostActionTerminal).sort((left, right) => right.updatedAt - left.updatedAt)
  function perform(action: DshHostAction, operation: Operation, confirmation = "") {
    if (busy) return
    action = structuredClone(action)
    const captured = { ...session }
    const capturedRuntime = runtime ? { ...runtime } : undefined
    const epoch = current.current.epoch
    const isCurrent = () => mounted.current && current.current.identity === identity && current.current.epoch === epoch && (operation === "undo" || current.current.runtimeId === capturedRuntime?.runtimeId)
    setBusy({ actionId: action.id, operation })
    setNotices(values => values.filter(value => value.actionId !== action.id))
    void (async () => {
      try {
        if (operation === "undo") {
          const receipt = dshHostUndoReceipt(action)
          const result = await undoDshHostAction(action, captured)
          if (isCurrent()) { setUndone(values => [...values, `${action.id}:${receipt}`]); setNotices(values => [...values, { actionId: action.id, text: result, error: false }]); setHistoryOpen(true) }
        } else {
          const result = operation === "confirm" ? await confirmDshHostAction(action, captured, capturedRuntime, confirmation) : await cancelDshHostAction(action, captured, capturedRuntime)
          if (isCurrent()) {
            queryClient.setQueryData<DshHostAction[]>(["dsh-host-actions", captured.id, captured.projectId, captured.sdkSessionId], records => records?.map(record => dshHostActionIdentity(record) === dshHostActionIdentity(result) ? result : record))
            if (isDshHostActionTerminal(result)) setHistoryOpen(true)
          }
        }
        await queryClient.invalidateQueries({ queryKey: ["dsh-host-actions", captured.id, captured.projectId] })
      } catch (error) {
        if (isCurrent()) setNotices(values => [...values.filter(value => value.actionId !== action.id), { actionId: action.id, text: error instanceof Error ? error.message : String(error), error: true }])
      } finally { if (isCurrent()) setBusy(null) }
    })()
  }
  const card = (action: DshHostAction) => <ActionCard key={dshHostActionIdentity(action)} action={action} session={session} runtime={runtime} busy={busy} undone={undone.includes(`${action.id}:${dshHostUndoReceipt(action)}`)} notice={notices.find(value => value.actionId === action.id)} perform={perform} />
  return <section className="dsh-host-actions" aria-label="FRIDAY actions">
    <header><div><ShieldAlert size={15} aria-hidden="true" /><strong>FRIDAY actions</strong>{active.length > 0 && <span>{active.length} active</span>}</div><Button type="button" size="icon-sm" variant="ghost" aria-label="Refresh actions" disabled={actions.isFetching || !isDesktop} onClick={() => void actions.refetch()}><RefreshCw size={14} /></Button></header>
    {actions.isError && <p className="dsh-error" role="alert">Action history could not be loaded: {actions.error.message}</p>}
    {actions.isLoading && <p className="dsh-host-note">Loading saved actions…</p>}
    {!isDesktop && <p className="dsh-host-note">Action history is available in the Windows app.</p>}
    {active.length > 0 && <div className="dsh-host-active dsh-host-scroll" tabIndex={0} role="region" aria-label="Actions awaiting review or completion">{active.map(card)}</div>}
    <details className="dsh-host-history" open={historyOpen} onToggle={event => setHistoryOpen(event.currentTarget.open)}><summary><History size={14} aria-hidden="true" /><strong>Saved action history</strong><span>{history.length}</span><ChevronDown size={14} aria-hidden="true" /></summary><p className="dsh-host-note">Proposed changes, results and undo receipts stay with this session. Up to 200 recent actions.</p>{history.length ? <div className="dsh-host-scroll" tabIndex={0} role="region" aria-label="Saved action records">{history.map(card)}</div> : <p className="dsh-host-note">No completed actions recorded here yet.</p>}</details>
  </section>
}
