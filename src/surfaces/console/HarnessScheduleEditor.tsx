import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { listDshSessions, type DshSession } from "@/lib/dsh-harness"
import { isDesktop } from "@/lib/ipc"
import { useDailyWork } from "@/lib/daily-work"
import { captureHarnessScheduleTarget, harnessScheduleError, listHarnessSchedules, previewHarnessSchedule, saveHarnessSchedule, type HarnessDestination, type HarnessSchedulePreview, type HarnessScheduleRecord, type HarnessTiming } from "@/lib/harness-schedules"
import "@/styles/harness-schedules.css"

const timingOptions: [HarnessTiming["kind"], string][] = [["after", "After a delay"], ["at", "At a date and time"], ["every", "Every interval"], ["daily", "Daily"], ["weekly", "Weekly"], ["cron", "Cron · five fields"], ["rrule", "RRULE · advanced"]]
export function defaultHarnessTiming(kind: HarnessTiming["kind"], zone: string): HarnessTiming {
  switch (kind) {
    case "after": return { kind, after_seconds: 3600 }
    case "at": return { kind, at: { date: "", time: "09:00", time_zone: zone } }
    case "every": return { kind, every_seconds: 3600 }
    case "daily": return { kind, time: "09:00", time_zone: zone }
    case "weekly": return { kind, time: "09:00", time_zone: zone, weekdays: [1, 2, 3, 4, 5] }
    case "cron": return { kind, expression: "0 9 * * 1-5", time_zone: zone }
    case "rrule": return { kind, expression: "" }
  }
}
export function harnessTimingUnchanged(saved: HarnessScheduleRecord | undefined, timing: HarnessTiming): boolean {
  return Boolean(saved && JSON.stringify(saved.definition.timing) === JSON.stringify(timing))
}
function contextOf(destination: HarnessDestination) { return destination.kind === "session" ? destination.target.context : destination.create.context }
function TimingFields({ timing, setTiming, zone, setZone, disabled }: { timing: HarnessTiming; setTiming: (value: HarnessTiming) => void; zone: string; setZone: (value: string) => void; disabled: boolean }) {
  const timezone = (value: string) => {
    setZone(value)
    if (timing.kind === "daily" || timing.kind === "weekly" || timing.kind === "cron") setTiming({ ...timing, time_zone: value })
    if (timing.kind === "at" && typeof timing.at !== "string") setTiming({ ...timing, at: { ...timing.at, time_zone: value } })
  }
  const zoneValue = timing.kind === "daily" || timing.kind === "weekly" || timing.kind === "cron" ? timing.time_zone : timing.kind === "at" && typeof timing.at !== "string" ? timing.at.time_zone : zone
  return <>
    <label className="harness-schedule-field">Timing<select value={timing.kind} disabled={disabled} onChange={event => setTiming(defaultHarnessTiming(event.target.value as HarnessTiming["kind"], zone))}>{timingOptions.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
    {(timing.kind === "after" || timing.kind === "every") && <label className="harness-schedule-field">{timing.kind === "after" ? "Delay in seconds" : "Interval in seconds"}<Input type="number" min={1} step={1} required disabled={disabled} value={Number.isFinite(timing.kind === "after" ? timing.after_seconds : timing.every_seconds) ? timing.kind === "after" ? timing.after_seconds : timing.every_seconds : ""} onChange={event => setTiming(timing.kind === "after" ? { kind: "after", after_seconds: event.target.value === "" ? Number.NaN : Number(event.target.value) } : { kind: "every", every_seconds: event.target.value === "" ? Number.NaN : Number(event.target.value) })} /></label>}
    {timing.kind === "at" && <>
      <label className="harness-schedule-field">Date input<select value={typeof timing.at === "string" ? "offset" : "local"} disabled={disabled} onChange={event => setTiming({ kind: "at", at: event.target.value === "offset" ? "" : { date: "", time: "09:00", time_zone: zone } })}><option value="local">Local date with IANA timezone</option><option value="offset">ISO date with explicit UTC offset</option></select></label>
      {typeof timing.at === "string" ? <label className="harness-schedule-field">Date-time with offset<Input value={timing.at} placeholder="2026-12-03T09:00:00+01:00" required disabled={disabled} onChange={event => setTiming({ kind: "at", at: event.target.value })} /></label> : <div className="harness-schedule-pair"><label className="harness-schedule-field">Local date<Input type="date" value={timing.at.date} required disabled={disabled} onChange={event => { if (typeof timing.at !== "string") setTiming({ kind: "at", at: { ...timing.at, date: event.target.value } }) }} /></label><label className="harness-schedule-field">Local time<Input type="time" step={1} value={timing.at.time} required disabled={disabled} onChange={event => { if (typeof timing.at !== "string") setTiming({ kind: "at", at: { ...timing.at, time: event.target.value } }) }} /></label></div>}
    </>}
    {(timing.kind === "daily" || timing.kind === "weekly") && <label className="harness-schedule-field">Local time<Input type="time" step={1} value={timing.time} required disabled={disabled} onChange={event => setTiming({ ...timing, time: event.target.value })} /></label>}
    {timing.kind === "weekly" && <fieldset className="harness-schedule-weekdays" disabled={disabled}><legend>Weekdays</legend>{["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map((day, index) => <label key={day}><input type="checkbox" checked={timing.weekdays.includes(index + 1)} onChange={event => setTiming({ ...timing, weekdays: (event.target.checked ? [...timing.weekdays, index + 1] : timing.weekdays.filter(value => value !== index + 1)).sort((a, b) => a - b) })} />{day}</label>)}</fieldset>}
    {timing.kind === "cron" && <label className="harness-schedule-field">Five-field cron<Input value={timing.expression} required disabled={disabled} onChange={event => setTiming({ ...timing, expression: event.target.value })} /><small>Minute · hour · day of month · month · weekday. The native planner rejects seconds, macros and unsupported expressions.</small></label>}
    {timing.kind === "rrule" && <label className="harness-schedule-field">DTSTART and RRULE<Textarea value={timing.expression} required maxLength={16_384} rows={4} disabled={disabled} placeholder={"DTSTART;TZID=Africa/Lagos:20261203T090000\nRRULE:FREQ=DAILY;COUNT=5"} onChange={event => setTiming({ ...timing, expression: event.target.value })} /><small>Include the exact DTSTART and timezone or UTC start. Native validation decides supported rule combinations.</small></label>}
    {(timing.kind === "daily" || timing.kind === "weekly" || timing.kind === "cron" || timing.kind === "at" && typeof timing.at !== "string") && <label className="harness-schedule-field">IANA timezone<Input value={zoneValue} placeholder="Africa/Lagos" required disabled={disabled} onChange={event => timezone(event.target.value)} /><small>Local clock changes and invalid dates are handled by the native planner. Inspect the occurrences below.</small></label>}
  </>
}

export function HarnessScheduleEditor({ schedule, onClose, onSaved }: { schedule?: HarnessScheduleRecord; onClose: () => void; onSaved: (record: HarnessScheduleRecord) => Promise<void> }) {
  const [original, setOriginal] = useState(schedule ? structuredClone(schedule) : undefined)
  const [id] = useState(() => schedule?.id ?? crypto.randomUUID())
  const [title, setTitle] = useState(schedule?.definition.title ?? "")
  const [prompt, setPrompt] = useState(schedule?.definition.prompt ?? "")
  const [zone, setZone] = useState(useDailyWork.getState().preferences.timezone || "UTC")
  const [timing, setTiming] = useState<HarnessTiming>(() => schedule ? structuredClone(schedule.definition.timing) : defaultHarnessTiming("daily", zone))
  const [destination, setDestination] = useState<HarnessDestination | null>(() => schedule ? structuredClone(schedule.definition.destination) : null)
  const [destinationKind, setDestinationKind] = useState<HarnessDestination["kind"]>(schedule?.definition.destination.kind ?? "session")
  const [sourceId, setSourceId] = useState(schedule ? "saved" : "")
  const [preset, setPreset] = useState(schedule?.definition.destination.kind !== "session" ? schedule?.definition.destination.create.agentPreset ?? "" : "")
  const [enabled, setEnabled] = useState(schedule?.enabled ?? true)
  const [startWhenIdle, setStartWhenIdle] = useState(schedule?.definition.startWhenIdle ?? true)
  const [sessions, setSessions] = useState<DshSession[]>([])
  const [sessionsError, setSessionsError] = useState("")
  const [sessionsLoading, setSessionsLoading] = useState(isDesktop)
  const [busy, setBusy] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [preview, setPreview] = useState<{ timingKey: string; value: HarnessSchedulePreview } | null>(null)
  const [error, setError] = useState("")
  const [uncertain, setUncertain] = useState(false)
  const [reloading, setReloading] = useState(false)
  const mounted = useRef(true), operation = useRef(0), lock = useRef(false)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; operation.current++ } }, [])
  useEffect(() => {
    if (!isDesktop) return
    let disposed = false
    void listDshSessions(undefined, 500).then(value => { if (!disposed) setSessions(value) }).catch((failure: unknown) => { if (!disposed) setSessionsError(harnessScheduleError(failure)) }).finally(() => { if (!disposed) setSessionsLoading(false) })
    return () => { disposed = true }
  }, [])
  const timingKey = JSON.stringify(timing)
  const unchanged = harnessTimingUnchanged(original, timing)
  const currentPreview = preview?.timingKey === timingKey ? preview.value : null
  const available = sessions.filter(session => { try { captureHarnessScheduleTarget(session); return true } catch { return false } })
  const disabled = busy || reloading
  const updateTiming = (value: HarnessTiming) => { operation.current++; setPreviewing(false); setTiming(value); setError("") }
  function chooseDestination(kind: HarnessDestination["kind"], session?: DshSession) {
    setDestinationKind(kind); setError("")
    try {
      const savedTarget = sourceId === "saved" && original?.definition.destination.kind === "session" ? original.definition.destination.target : null
      const target = session ? captureHarnessScheduleTarget(session) : destination?.kind === "session" ? destination.target : savedTarget
      const context = target?.context ?? (destination ? contextOf(destination) : null)
      if (kind === "session") { if (target) setDestination({ kind, target }); else setDestination(null) }
      else if (context) setDestination({ kind, create: { context: structuredClone(context), agentPreset: preset === "" ? null : preset } })
    } catch (failure) { setDestination(null); setError(harnessScheduleError(failure)) }
  }
  async function inspectTiming() {
    const token = ++operation.current, captured = structuredClone(timing), capturedKey = timingKey
    setPreviewing(true); setError("")
    try { const value = await previewHarnessSchedule(captured, Date.now()); if (mounted.current && token === operation.current) setPreview({ timingKey: capturedKey, value }) }
    catch (failure) { if (mounted.current && token === operation.current) { setPreview(null); setError(harnessScheduleError(failure)) } }
    finally { if (mounted.current && token === operation.current) setPreviewing(false) }
  }
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current || uncertain) return
    if (!destination || destination.kind !== destinationKind) { setError("Choose a real saved conversation context for this destination."); return }
    if (!unchanged && !currentPreview) { setError("Preview this timing before saving."); return }
    lock.current = true; setBusy(true); setError("")
    const capturedDestination = structuredClone(destination)
    if (capturedDestination.kind !== "session") capturedDestination.create.agentPreset = preset === "" ? null : preset
    try {
      const saved = await saveHarnessSchedule({ id, expectedRevision: original?.revision ?? null, title, prompt, timing: structuredClone(timing), destination: capturedDestination, enabled, startWhenIdle, referenceTimeMs: currentPreview?.referenceTimeMs ?? Date.now() })
      if (!mounted.current) return
      setOriginal(saved)
      try { await onSaved(saved) } catch { /* Save is confirmed; list refresh is independent. */ }
      if (mounted.current) onClose()
    } catch (failure) { if (mounted.current) { setError(harnessScheduleError(failure)); setUncertain(true) } }
    finally { lock.current = false; if (mounted.current) setBusy(false) }
  }
  async function reload() {
    setReloading(true); setError("")
    try {
      const saved = (await listHarnessSchedules()).find(item => item.id === id)
      if (!mounted.current) return
      if (saved) { setOriginal(saved); setTitle(saved.definition.title); setPrompt(saved.definition.prompt); setTiming(structuredClone(saved.definition.timing)); setDestination(structuredClone(saved.definition.destination)); setDestinationKind(saved.definition.destination.kind); setSourceId("saved"); setPreset(saved.definition.destination.kind === "session" ? "" : saved.definition.destination.create.agentPreset ?? ""); setEnabled(saved.enabled); setStartWhenIdle(saved.definition.startWhenIdle); setPreview(null); setUncertain(false) }
      else if (!original) { setUncertain(false); setError("The complete native list has no saved schedule with this ID. Your draft is retained; preview and save when ready.") }
      else setError("This schedule is no longer present. Close this editor and inspect history before creating another.")
    } catch (failure) { if (mounted.current) setError(harnessScheduleError(failure)) }
    finally { if (mounted.current) setReloading(false) }
  }
  const context = destination ? contextOf(destination) : null
  return <Dialog open onOpenChange={open => { if (!open && !disabled) onClose() }}><DialogContent className="harness-schedule-dialog" showCloseButton={!disabled}><DialogHeader><DialogTitle>{original ? "Edit Harness schedule" : "New Harness schedule"}</DialogTitle><DialogDescription>Send the exact prompt through a saved Harness context. Saving validates the schedule and does not submit a prompt.</DialogDescription></DialogHeader>
    <form className="harness-schedule-form" onSubmit={event => void save(event)}>
      <div className="harness-schedule-fields">
        <label className="harness-schedule-field">Name<Input value={title} required maxLength={300} disabled={disabled || uncertain} onChange={event => setTitle(event.target.value)} /></label>
        <label className="harness-schedule-field">Exact prompt<Textarea value={prompt} required rows={5} maxLength={100_000} disabled={disabled || uncertain} onChange={event => setPrompt(event.target.value)} /><small>Whitespace and line breaks are preserved. Tools and sensitive actions still use FRIDAY’s native review controls.</small></label>
        <fieldset className="harness-schedule-group" disabled={disabled || uncertain}><legend>When to run</legend><TimingFields timing={timing} setTiming={updateTiming} zone={zone} setZone={setZone} disabled={disabled || uncertain} />
          {unchanged ? <div className="harness-schedule-preview"><strong>Saved timing retained</strong><p>{original?.nextDueMs === null ? "No upcoming occurrence. Saving unchanged timing will not restart an ended one-shot." : `Fixed next due: ${new Date(original?.nextDueMs ?? 0).toLocaleString()} · ${new Date(original?.nextDueMs ?? 0).toISOString()}`}</p><p>Title, prompt and destination edits preserve the current timing anchor and recurrence cursor.</p></div> : <div className="harness-schedule-preview"><Button type="button" variant="outline" disabled={previewing || disabled || uncertain || !isDesktop} onClick={() => void inspectTiming()}>{previewing ? "Checking native planner…" : "Preview upcoming occurrences"}</Button>{currentPreview && <><p>Read-only preview captured {new Date(currentPreview.referenceTimeMs).toLocaleString()} · {new Date(currentPreview.referenceTimeMs).toISOString()}. Save validates at native server time.</p><ol>{currentPreview.occurrences.map((occurrence, index) => <li key={`${occurrence.atMs}-${index}`}><span>{occurrence.local}{currentPreview.timeZone ? ` · ${currentPreview.timeZone}` : ""}</span><code>{occurrence.utc} UTC</code></li>)}</ol>{currentPreview.exhausted && <p>No further occurrences after the previewed dates.</p>}{!currentPreview.occurrences.length && !currentPreview.exhausted && <p>No upcoming date was returned. Saving remains unavailable.</p>}</>}</div>}
        </fieldset>
        <fieldset className="harness-schedule-group" disabled={disabled || uncertain}><legend>Conversation destination</legend>
          <label className="harness-schedule-field">Destination<select value={destinationKind} onChange={event => chooseDestination(event.target.value as HarnessDestination["kind"], available.find(session => session.id === sourceId))}><option value="session">Existing conversation</option><option value="new_once">Create one conversation once, then reuse it</option><option value="new">New conversation per occurrence</option></select></label>
          <label className="harness-schedule-field">{destinationKind === "session" ? "Saved conversation" : "Copy creation context from"}<select value={sourceId} onChange={event => { setSourceId(event.target.value); const selected = available.find(session => session.id === event.target.value); if (selected) chooseDestination(destinationKind, selected) }}><option value="" disabled>Choose a saved conversation</option>{sourceId === "saved" && <option value="saved">Retain captured saved context</option>}{available.map(session => <option key={session.id} value={session.id}>{session.name} · {session.provider} / {session.model}</option>)}</select><small>{sessionsLoading ? "Reading saved conversations…" : "Only available conversations with a complete native identity can supply context. A new destination does not reuse the source conversation’s messages."}</small></label>
          {sessionsError && <p role="alert" className="harness-schedule-warning">{sessionsError} The existing captured context is retained.</p>}
          {!sessionsLoading && !available.length && <p className="harness-schedule-note">Create a Harness conversation in the work dock first. This editor does not invent provider or folder identities.</p>}
          {context && <dl className="harness-schedule-context"><dt>Folder</dt><dd>{context.root ?? "Personal context · no project folder"}</dd><dt>Project</dt><dd>{context.projectId ?? "Personal"}</dd><dt>Runtime profile</dt><dd>{context.profile}</dd><dt>Provider / model</dt><dd>{context.provider} / {context.model}</dd></dl>}
          {destinationKind !== "session" && <label className="harness-schedule-field">Exact agent preset (optional)<Input value={preset} maxLength={200} onChange={event => setPreset(event.target.value)} /><small>Retained as requested. Native validation reports unsupported preset/provider combinations; a preset is never substituted with a provider.</small></label>}
        </fieldset>
        <label className="harness-schedule-check"><input type="checkbox" checked={enabled} disabled={disabled || uncertain} onChange={event => setEnabled(event.target.checked)} />Enable scheduled occurrences</label>
        <label className="harness-schedule-check"><input type="checkbox" checked={startWhenIdle} disabled={disabled || uncertain} onChange={event => setStartWhenIdle(event.target.checked)} />Start the saved runtime when idle</label>
        <p className="harness-schedule-note">FRIDAY must be open. Late recurring slots coalesce into one occurrence. Delivery has a default 60-second floor, even when the rule is more frequent. Manual Run creates a separate occurrence and keeps the saved recurrence and pause state.</p>
        {error && <p role="alert" className="settings-notice is-error">{error}</p>}
        {uncertain && <div className="harness-schedule-warning"><p>Save was not confirmed or the revision changed. Reload the native record before another save; this replaces the draft with the actual saved version if one exists.</p><Button type="button" variant="outline" disabled={disabled} onClick={() => void reload()}>{reloading ? "Reloading…" : "Reload saved version"}</Button></div>}
      </div>
      <DialogFooter><Button type="button" variant="ghost" disabled={disabled} onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" disabled={!isDesktop || disabled || uncertain || previewing || !title.trim() || !prompt.trim() || !destination || destination.kind !== destinationKind || !unchanged && (!currentPreview || !currentPreview.occurrences.length)}>{busy ? "Saving…" : "Save Harness schedule"}</Button></DialogFooter>
    </form>
  </DialogContent></Dialog>
}
