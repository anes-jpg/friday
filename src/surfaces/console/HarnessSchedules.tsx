import { useCallback, useEffect, useRef, useState } from "react"
import { Plus, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { isDesktop } from "@/lib/ipc"
import { deleteHarnessSchedule, harnessScheduleError, harnessTimingLabel, listHarnessSchedules, readHarnessManualRequests, retainHarnessManualRequest, runHarnessSchedule, setHarnessScheduleEnabled, settleHarnessManualRequest, type HarnessManualRequest, type HarnessScheduleRecord } from "@/lib/harness-schedules"
import { HarnessScheduleEditor } from "./HarnessScheduleEditor"
import { HarnessScheduleHistory } from "./HarnessScheduleHistory"
import "@/styles/harness-schedules.css"

export function HarnessSchedules() {
  const [schedules, setSchedules] = useState<HarnessScheduleRecord[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(isDesktop)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const [editor, setEditor] = useState<{ schedule?: HarnessScheduleRecord } | null>(null)
  const [history, setHistory] = useState<{ id: string; title: string } | null>(null)
  const [deleting, setDeleting] = useState<HarnessScheduleRecord | null>(null)
  const [pending, setPending] = useState<HarnessManualRequest[]>(readHarnessManualRequests)
  const mounted = useRef(true), request = useRef(0), lock = useRef(false)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; request.current++ } }, [])
  const load = useCallback(async () => {
    if (!isDesktop) return
    const token = ++request.current
    setLoading(true); setError("")
    try { const saved = await listHarnessSchedules(); if (mounted.current && token === request.current) { setSchedules(saved); setLoaded(true); setPending(readHarnessManualRequests()) } }
    catch (failure) { if (mounted.current && token === request.current) setError(harnessScheduleError(failure)) }
    finally { if (mounted.current && token === request.current) setLoading(false) }
  }, [])
  useEffect(() => {
    void load()
    const timer = setInterval(() => { if (!document.hidden && !lock.current) void load() }, 15_000)
    return () => { clearInterval(timer); request.current++ }
  }, [load])
  const update = (saved: HarnessScheduleRecord) => setSchedules(current => current.some(item => item.id === saved.id) ? current.map(item => item.id === saved.id && item.revision <= saved.revision ? saved : item) : [saved, ...current])
  async function toggle(schedule: HarnessScheduleRecord) {
    if (lock.current) return
    lock.current = true; request.current++; setLoading(false); setBusy(schedule.id); setError(""); setNotice("")
    try { const saved = await setHarnessScheduleEnabled(schedule, !schedule.enabled); if (mounted.current) { update(saved); setNotice(`${saved.definition.title}: ${saved.enabled ? "scheduled occurrences enabled" : "scheduled occurrences paused"}. Active occurrences keep their own Stop control in History.`) } }
    catch (failure) { if (mounted.current) setError(`${harnessScheduleError(failure)} Reload before another change. The current pause state is not confirmed.`) }
    finally { lock.current = false; if (mounted.current) setBusy(null) }
  }
  async function run(schedule: HarnessScheduleRecord) {
    if (lock.current) return
    lock.current = true; request.current++; setLoading(false); setBusy(schedule.id); setError(""); setNotice("")
    const retained = readHarnessManualRequests().find(item => item.id === schedule.id)
    const occurrence = retained ?? { id: schedule.id, expectedRevision: schedule.revision, requestId: crypto.randomUUID() }
    let submitted = false
    try {
      retainHarnessManualRequest(occurrence)
      if (mounted.current) setPending(readHarnessManualRequests())
      submitted = true
      const receipt = await runHarnessSchedule(occurrence)
      if (!mounted.current) return
      settleHarnessManualRequest(occurrence); setPending(readHarnessManualRequests())
      setNotice(`${receipt.duplicate ? "Existing" : "New"} manual occurrence acknowledged. This is admission, not completion. ${schedule.enabled ? "The recurrence cursor is unchanged." : "The schedule stays paused."} Inspect History for delivery and outcome.`)
      await load()
    } catch (failure) { if (mounted.current) { setPending(readHarnessManualRequests()); setError(`${harnessScheduleError(failure)}${submitted ? ` Run is unconfirmed. Request ${occurrence.requestId} is retained. Check History or explicitly check this same request; do not start a fresh occurrence.` : " Run was not submitted."}`) } }
    finally { lock.current = false; if (mounted.current) setBusy(null) }
  }
  async function remove(schedule: HarnessScheduleRecord) {
    if (lock.current) return
    lock.current = true; request.current++; setLoading(false); setBusy(schedule.id); setError("")
    try { await deleteHarnessSchedule(schedule); if (mounted.current) { setSchedules(current => current.filter(item => item.id !== schedule.id)); setDeleting(null); setNotice("Schedule deleted. Retained occurrence history keeps its captured conversation and result identities.") } }
    catch (failure) { if (mounted.current) setError(`${harnessScheduleError(failure)} Deletion is not confirmed. Reload before another change.`) }
    finally { lock.current = false; if (mounted.current) setBusy(null) }
  }
  return <section className="harness-schedules" aria-labelledby="harness-schedules-heading">
    <header><div><h2 id="harness-schedules-heading">Harness schedules</h2><p>Run prompts in captured conversations, or create conversations from a saved context.</p></div><div className="harness-schedule-actions"><Button type="button" variant="outline" aria-label="Reload Harness schedules" disabled={!isDesktop || loading || busy !== null} onClick={() => void load()}><RefreshCw size={16} />Reload</Button><Button type="button" variant="primary" disabled={!isDesktop || busy !== null || !loaded} onClick={() => setEditor({})}><Plus size={16} />New Harness schedule</Button></div></header>
    {!isDesktop && <p className="harness-schedule-note">Harness scheduling and its read-only planner preview require the Windows app.</p>}
    {error && <p role="alert" className="settings-notice is-error">{error}</p>}{notice && <p role="status" className="harness-schedule-note">{notice}</p>}
    {loading && !loaded && <p role="status" className="harness-schedule-note">Reading native Harness schedules…</p>}
    {loaded && schedules.length === 0 && <p className="harness-schedule-note">No Harness schedules saved. Choose a real saved conversation context to create one.</p>}
    <div className="harness-schedule-list">{schedules.map(schedule => {
      const manual = pending.find(item => item.id === schedule.id), destination = schedule.definition.destination
      const context = destination.kind === "session" ? destination.target.context : destination.create.context
      return <article className="harness-schedule-card" key={schedule.id}>
        <header><strong>{schedule.definition.title}</strong><span className="harness-schedule-state" data-active={schedule.activeAttemptId !== null}>{schedule.activeAttemptId ? "Occurrence active / unresolved" : schedule.enabled ? "Enabled" : "Paused"}</span></header>
        <dl className="harness-schedule-context"><dt>Timing</dt><dd>{harnessTimingLabel(schedule.definition.timing)}</dd><dt>Next due</dt><dd>{schedule.nextDueMs === null ? "No upcoming occurrence" : `${new Date(schedule.nextDueMs).toLocaleString()} · ${new Date(schedule.nextDueMs).toISOString()}`}{!schedule.enabled && <small>Paused — the due cursor is retained.</small>}</dd><dt>Destination</dt><dd>{destination.kind === "session" ? `Saved conversation ${destination.target.sessionId}` : destination.kind === "new_once" ? "Create once, then reuse the saved conversation" : "New conversation per occurrence"}</dd><dt>Provider / model</dt><dd>{context.provider} / {context.model}</dd><dt>Folder</dt><dd>{context.root ?? "Personal context"}</dd></dl>
        {schedule.blockedCode && <p className="harness-schedule-warning">Blocked: {schedule.blockedCode}. Inspect History and the captured context.</p>}
        {schedule.floorEndMs !== null && <p className="harness-schedule-note">Delivery floor until {new Date(schedule.floorEndMs).toLocaleString()}.</p>}
        {manual && <p className="harness-schedule-warning">Manual Run unconfirmed · request <code>{manual.requestId}</code>. The same identity will be used when you check it.</p>}
        <footer><Button type="button" variant="outline" disabled={busy !== null || schedule.activeAttemptId !== null || Boolean(manual)} onClick={() => setEditor({ schedule: structuredClone(schedule) })}>Edit</Button><Button type="button" variant="outline" onClick={() => setHistory({ id: schedule.id, title: schedule.definition.title })}>History</Button><Button type="button" variant="outline" disabled={busy !== null} onClick={() => void toggle(structuredClone(schedule))}>{schedule.enabled ? "Pause" : "Enable"}</Button><Button type="button" variant="outline" disabled={busy !== null || !manual && schedule.activeAttemptId !== null} onClick={() => void run(structuredClone(schedule))}>{busy === schedule.id ? "Working…" : manual ? "Check same Run request" : "Run once now"}</Button><Button type="button" variant="ghost" disabled={busy !== null || schedule.activeAttemptId !== null || Boolean(manual)} onClick={() => { setError(""); setDeleting(structuredClone(schedule)) }}>Delete</Button></footer>
      </article>
    })}</div>
    {pending.filter(item => !schedules.some(schedule => schedule.id === item.id)).map(item => <p key={item.id} className="harness-schedule-warning">Retained unconfirmed Run request for unavailable schedule <code>{item.id}</code> · <code>{item.requestId}</code>. <Button type="button" variant="outline" onClick={() => setHistory({ id: item.id, title: "Unavailable or deleted schedule" })}>Inspect retained history</Button></p>)}
    <p className="harness-schedule-note">While FRIDAY is open, missed recurring slots coalesce into one occurrence; the default delivery floor is 60 seconds. Manual Run keeps pause state and the recurrence cursor. Stop is available in History and currently affects the entire shared runtime.</p>
    {editor && <HarnessScheduleEditor key={editor.schedule?.id ?? "new"} schedule={editor.schedule} onClose={() => setEditor(null)} onSaved={async saved => { update(saved); await load() }} />}
    {history && <HarnessScheduleHistory key={history.id} id={history.id} title={history.title} onClose={() => setHistory(null)} />}
    {deleting && <Dialog open onOpenChange={open => { if (!open && busy === null) setDeleting(null) }}><DialogContent showCloseButton={busy === null}><DialogHeader><DialogTitle>Delete Harness schedule?</DialogTitle><DialogDescription>“{deleting.definition.title}” will stop scheduling new occurrences. This cannot be undone. Existing occurrence receipts remain in retained native history; deletion does not prove or stop any in-flight work.</DialogDescription></DialogHeader><DialogFooter><Button type="button" variant="ghost" disabled={busy !== null} onClick={() => setDeleting(null)}>Keep schedule</Button><Button type="button" variant="danger" disabled={busy !== null} onClick={() => void remove(deleting)}>Delete schedule</Button></DialogFooter></DialogContent></Dialog>}
  </section>
}
