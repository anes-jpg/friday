import { useCallback, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { captureHarnessScheduleTarget, getHarnessScheduleHistory, harnessCleanupLabel, harnessDeliveryLabel, harnessExecutionLabel, harnessScheduleError, sameHarnessScheduleTarget, stopHarnessSchedule, type HarnessHistoryCursor, type HarnessScheduleRun } from "@/lib/harness-schedules"
import { getDshSession } from "@/lib/dsh-harness"
import { openHarnessSession } from "@/lib/work-navigation"
import "@/styles/harness-schedules.css"

export function harnessOccurrenceLabel(run: HarnessScheduleRun): string {
  if (run.trigger.kind === "manual") return "Manual occurrence"
  const decision = run.trigger.decision
  if (decision.coalescedCount === null) return decision.originalDueMs < decision.occurrenceAtMs ? "Scheduled · missed times combined into one run" : "Scheduled occurrence"
  return decision.coalescedCount > 0 ? `Scheduled · ${decision.coalescedCount} missed ${decision.coalescedCount === 1 ? "time" : "times"} skipped` : "Scheduled occurrence"
}
const instant = (value: number) => new Date(value).toLocaleString()

export function HarnessScheduleHistory({ id, title, onClose }: { id: string; title: string; onClose: () => void }) {
  const [runs, setRuns] = useState<HarnessScheduleRun[]>([])
  const [next, setNext] = useState<HarnessHistoryCursor | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [unavailable, setUnavailable] = useState(false)
  const [pruned, setPruned] = useState(false)
  const [stopping, setStopping] = useState<HarnessScheduleRun | null>(null)
  const [busy, setBusy] = useState(false)
  const [opening, setOpening] = useState<string | null>(null)
  const [stopUncertain, setStopUncertain] = useState<string | null>(null)
  const mounted = useRef(true), request = useRef(0), lock = useRef(false)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; request.current++ } }, [])
  const load = useCallback(async (before: HarnessHistoryCursor | null = null) => {
    const token = ++request.current
    setLoading(true); setError("")
    try {
      const page = await getHarnessScheduleHistory(id, before)
      if (!mounted.current || token !== request.current) return
      setRuns(current => {
        const combined = new Map((before ? [...current, ...page.items] : page.items).map(run => [run.key.attemptId, run]))
        return [...combined.values()].sort((a, b) => b.acceptedAtMs - a.acceptedAtMs || b.key.attemptId.localeCompare(a.key.attemptId))
      })
      setNext(page.next); if (!before) setStopUncertain(null)
      setUnavailable(page.earlierRecordsUnavailable); setPruned(page.earlierRecordsPruned); setLoaded(true)
    } catch (failure) { if (mounted.current && token === request.current) setError(harnessScheduleError(failure)) }
    finally { if (mounted.current && token === request.current) setLoading(false) }
  }, [id])
  useEffect(() => {
    void load()
    return () => { request.current++ }
  }, [load])
  async function open(run: HarnessScheduleRun) {
    setOpening(run.key.attemptId); setError("")
    try {
      const session = await getDshSession(run.target.sessionId, run.target.context.projectId)
      const target = captureHarnessScheduleTarget(session)
      if (!sameHarnessScheduleTarget(target, run.target)) throw new Error("The conversation’s saved context changed. This occurrence keeps its original target; it was not redirected.")
      if (mounted.current) openHarnessSession(target.sessionId)
    } catch (failure) { if (mounted.current) setError(`Captured conversation unavailable: ${harnessScheduleError(failure)}`) }
    finally { if (mounted.current) setOpening(null) }
  }
  async function stop(run: HarnessScheduleRun) {
    if (lock.current) return
    lock.current = true; request.current++; setLoading(false); setBusy(true); setError(""); setNotice("")
    try {
      const reply = await stopHarnessSchedule(run.key)
      if (!mounted.current) return
      setStopping(null)
      setNotice(`Stop request recorded. ${harnessCleanupLabel(reply)}. ${reply.runtimeWide ? "The shared runtime and its other conversations/jobs are included." : "No runtime-wide stop was required."}${reply.code ? ` ${reply.code}` : ""}`)
      await load()
    } catch (failure) { if (mounted.current) { setStopping(null); setStopUncertain(run.key.attemptId); setError(`${harnessScheduleError(failure)} Stop or cleanup is not confirmed. Refresh history before another control action.`) } }
    finally { lock.current = false; if (mounted.current) setBusy(false) }
  }
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}><DialogContent className="harness-schedule-dialog" showCloseButton={!busy}><DialogHeader><DialogTitle>Harness schedule history</DialogTitle><DialogDescription>{title}. Delivery, the AI turn’s outcome and runtime cleanup are recorded independently. A completed AI turn does not prove a requested real-world action succeeded.</DialogDescription></DialogHeader>
    <div className="harness-schedule-history-toolbar"><Button type="button" variant="outline" disabled={loading || busy} onClick={() => void load()}>{loading ? "Reading history…" : "Refresh history"}</Button><span>{runs.length} retained occurrences</span></div>
    {error && <p role="alert" className="settings-notice is-error">{error}</p>}{notice && <p role="status" className="harness-schedule-note">{notice}</p>}
    {!loaded && !error && <p role="status" className="harness-schedule-note">Reading native occurrence history…</p>}
    {loaded && !runs.length && <p className="harness-schedule-note">No retained occurrences. Saving a schedule does not run its prompt.</p>}
    <ol className="harness-schedule-history">{runs.map(run => <li key={run.key.attemptId}>
      <header><div><strong>{harnessExecutionLabel(run)}</strong><span>{harnessOccurrenceLabel(run)}</span></div><time dateTime={new Date(run.acceptedAtMs).toISOString()}>{instant(run.acceptedAtMs)}</time></header>
      <dl className="harness-schedule-context"><dt>Execution</dt><dd data-active={["submitting", "queued", "running"].includes(run.turn)}>{harnessExecutionLabel(run)}</dd><dt>Delivery</dt><dd>{harnessDeliveryLabel(run)}</dd><dt>Cleanup</dt><dd>{harnessCleanupLabel(run)}</dd><dt>Finished</dt><dd>{run.finishedAtMs === null ? "No durable terminal time" : instant(run.finishedAtMs)}</dd><dt>Conversation</dt><dd><code>{run.target.sessionId}</code><small>SDK {run.target.sdkSessionId}</small></dd><dt>Folder</dt><dd>{run.target.context.root ?? "Personal context"}</dd><dt>Provider / model</dt><dd>{run.target.context.provider} / {run.target.context.model}</dd></dl>
      {run.trigger.kind === "scheduled" && <p className="harness-schedule-note">Original due {instant(run.trigger.decision.originalDueMs)} · occurrence {instant(run.trigger.decision.occurrenceAtMs)}</p>}
      {run.code && <p className="harness-schedule-warning">Saved code: {run.code}</p>}
      {(run.delivery === "uncertain" || run.turn === "unknown") && <p className="harness-schedule-warning">This occurrence is uncertain. It will not be automatically replayed. Inspect the captured conversation before deciding whether to create a separate fresh occurrence.</p>}
      <details><summary>Exact occurrence evidence and prompt</summary><dl className="harness-schedule-context"><dt>Attempt</dt><dd>{run.key.attemptId}</dd><dt>Definition revision</dt><dd>{run.key.definitionRevision}</dd><dt>Snapshot</dt><dd><code>{run.key.snapshotSha256}</code></dd><dt>Runtime / generation</dt><dd>{run.runtimeOwner ? `${run.runtimeOwner.runtimeId} / ${run.runtimeOwner.hostGeneration}` : "No captured runtime owner"}</dd><dt>Native / SDK turn</dt><dd>{run.fridayTurnId ?? "Not recorded"} / {run.sdkTurn ?? "Not recorded"}</dd><dt>SDK message</dt><dd>{run.sdkMessageId ?? "Not acknowledged"}</dd><dt>Delivery group</dt><dd>{run.deliveryGroupId ?? "No group"}</dd>{run.trigger.kind === "manual" && <><dt>Manual request</dt><dd>{run.trigger.request_id}</dd></>}</dl><pre tabIndex={0}>{run.definition.prompt}</pre></details>
      <footer><Button type="button" variant="outline" disabled={opening !== null || busy} onClick={() => void open(run)}>{opening === run.key.attemptId ? "Checking conversation…" : "Open captured conversation"}</Button>{run.cleanup !== "joined" && (run.finishedAtMs === null || run.cleanup === "unconfirmed" || run.cleanup === "joining" || run.cleanup === "requested") && <Button type="button" variant="outline" disabled={busy || loading || stopUncertain !== null} onClick={() => { setError(""); setStopping(structuredClone(run)) }}>Stop / inspect cleanup</Button>}</footer>
      {stopping?.key.attemptId === run.key.attemptId && <div className="harness-schedule-warning"><p>Stop currently stops the entire captured Harness runtime, including other conversations and jobs sharing it. It requests cancellation and waits for native cleanup; a request alone does not confirm cleanup. A retired runtime owner may be unavailable.</p><div className="harness-schedule-actions"><Button type="button" variant="ghost" disabled={busy} onClick={() => setStopping(null)}>Keep running</Button><Button type="button" variant="danger" disabled={busy} onClick={() => void stop(run)}>{busy ? "Requesting stop…" : "Stop shared runtime"}</Button></div></div>}
    </li>)}</ol>
    {(unavailable || pruned) && <p className="harness-schedule-note">{pruned ? "Some earlier terminal records were pruned by retention. " : ""}{unavailable ? "Earlier records are unavailable. " : ""}Retained immutable identities are not proof of a missing outcome.</p>}
    <DialogFooter>{next && <Button type="button" variant="outline" disabled={loading || busy} onClick={() => void load(next)}>Load earlier occurrences</Button>}<Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Close</Button></DialogFooter>
  </DialogContent></Dialog>
}
