import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { dshGoalInputStopAcceptance } from "@/lib/dsh-goal-input-stop-capability"
import { dshGoalInputStopConfirmed, dshGoalInputStopSummary, getDshGoalInputStopJournal } from "@/lib/dsh-goal-input-stop"
import { inspectHarnessGoalVoiceStop, requestHarnessGoalVoiceStop } from "@/lib/harness-voice"
import type { DshGoalInputSubmit } from "@/lib/dsh-goal-inputs"
import type { UtteranceOwner } from "@/lib/store"

/** The original input owns this control; a sidebar selection never supplies authority. */
export function GoalInputStopControls({ owner, request }: { owner: UtteranceOwner; request: DshGoalInputSubmit }) {
  const journal = getDshGoalInputStopJournal()
  const snapshot = useSyncExternalStore(journal.subscribe, journal.getSnapshot, journal.getSnapshot)
  const entry = journal.entryForTicket(request, request.requestId)
  const confirmed = Boolean(entry && dshGoalInputStopConfirmed(entry))
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)
  const current = useRef({ owner, request }); current.current = { owner, request }
  useEffect(() => { setError(null); setBusy(false) }, [owner, request])
  const act = async () => {
    if (busy || !dshGoalInputStopAcceptance.available) return
    const captured = current.current
    setBusy(true); setError(null)
    try {
      if (entry) await inspectHarnessGoalVoiceStop(captured.owner)
      else await requestHarnessGoalVoiceStop(captured.owner)
    } catch (failure) {
      if (current.current.owner === captured.owner && current.current.request === captured.request) setError(String(failure))
    } finally {
      if (current.current.owner === captured.owner && current.current.request === captured.request) setBusy(false)
    }
  }
  const nativeReason = entry?.nativeUncertainty ?? entry?.receipt?.unconfirmedReason ?? entry?.receipt?.request.error
  return <section className="mt-3 space-y-2 rounded-2xl border border-[hsl(var(--line))] bg-[var(--content-plate)] p-3" aria-label="Stop original captured goal work">
    <p className="font-medium">Stop captured goal work</p>
    <p className="text-xs text-[hsl(var(--muted))]">Requests a stop for the entire original goal run, including its native actions. It does not undo saved changes.</p>
    <button type="button" className="quiet-action" disabled={!dshGoalInputStopAcceptance.available || busy || entry?.phase === "checking"} onClick={() => void act()}>
      {busy || entry?.phase === "checking" ? "Checking the original Stop…" : entry ? "Inspect original Stop" : "Stop captured goal work"}
    </button>
    {!dshGoalInputStopAcceptance.available && <p role="status" className="text-xs">{dshGoalInputStopAcceptance.reason}</p>}
    {entry && <div role="status" className="space-y-1 break-words text-xs">
      <p>{dshGoalInputStopSummary(entry)}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt>Stop request</dt><dd>{entry.receipt?.request.status ?? "Retained locally; native receipt unconfirmed"}</dd>
        <dt>Input sender</dt><dd>{entry.receipt?.senderClosed ? "Closed" : "Closure unconfirmed"}</dd>
        <dt>Native work</dt><dd>{entry.receipt?.workJoined ? "Joined" : "Completion unconfirmed"}</dd>
        <dt>Stop outcome</dt><dd>{confirmed ? "Captured goal work stopped" : "Not confirmed stopped"}</dd>
      </dl>
      {nativeReason && <p>Native uncertainty: {nativeReason.code} — {nativeReason.message}</p>}
      {entry.evidenceError && <p>Evidence conflict: {entry.evidenceError}</p>}
      {entry.lastError && <p>Latest check: {entry.lastError}</p>}
      {entry.firstError && entry.firstError !== entry.lastError && <p>Earlier uncertainty retained: {entry.firstError}</p>}
      <details><summary className="cursor-pointer">Original Stop identity</summary><p className="break-all">Input: {entry.capture.ticketId}</p><p className="break-all">Stop: {entry.capture.requestId}</p><p>Goal run: {entry.capture.runId}</p></details>
    </div>}
    {snapshot.persistenceError && <p role="alert" className="text-xs">Stop identity storage: {snapshot.persistenceError}</p>}
    {error && <p role="alert" className="text-xs">{error}</p>}
  </section>
}
