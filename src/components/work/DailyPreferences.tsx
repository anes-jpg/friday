import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react"
import { useDailyWork, type DailyPreferences as Preferences } from "@/lib/daily-work"
import { captureShortcutFromKey, validateCaptureShortcut, type CaptureShortcutStatus } from "@/lib/capture-shortcut"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"

type Editable = Pick<Preferences, "shortcut" | "timezone" | "restoreView">
const fields = (saved: Preferences): Editable => ({ shortcut: saved.shortcut, timezone: saved.timezone, restoreView: saved.restoreView })
function health(status: CaptureShortcutStatus) {
  if (status.phase === "global") return { title: "Global shortcut ready", description: `${status.shortcut} can open quick capture while you work in other Windows apps.` }
  if (status.phase === "local") return { title: "Available in this window", description: `${status.shortcut} works while FRIDAY is focused. System-wide shortcuts are managed in the Windows app’s main window.` }
  if (status.phase === "unavailable") return { title: "Shortcut unavailable outside FRIDAY", description: "Use quick capture from Home or the command palette. Retry the saved shortcut, or record a different one and save it." }
  if (status.phase === "paused") return { title: "Shortcut paused for recording", description: "Your saved binding will resume when recording ends. Recording alone does not save a new shortcut." }
  if (status.phase === "checking") return { title: "Checking shortcut", description: "Quick capture remains available from Home and the command palette." }
  return { title: "Shortcut not ready yet", description: "Opening your local workspace." }
}

export function DailyPreferences({ focusShortcut }: { focusShortcut?: string }) {
  const saved = useDailyWork(state => state.preferences), status = useDailyWork(state => state.shortcutStatus)
  const recordingOwner = useDailyWork(state => state.shortcutRecording)
  const id = useId(), input = useRef<HTMLInputElement>(null), mounted = useRef(true)
  const [draft, setDraft] = useState<Editable>(() => fields(saved)), previousSaved = useRef(fields(saved))
  const [error, setError] = useState<{ field: "shortcut" | "timezone" | "save"; message: string } | null>(null)
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState(false), [recordError, setRecordError] = useState("")
  const beforeRecording = useRef(""), recorded = useRef(false)
  const recording = recordingOwner === id, copy = health(status), dirty = JSON.stringify(draft) !== JSON.stringify(fields(saved))
  const stopRecording = (cancel: boolean) => {
    if (useDailyWork.getState().shortcutRecording !== id) return
    if (cancel && recorded.current) setDraft(current => ({ ...current, shortcut: beforeRecording.current }))
    useDailyWork.setState({ shortcutRecording: undefined }); recorded.current = false; setRecordError("")
  }
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; if (useDailyWork.getState().shortcutRecording === id) useDailyWork.setState({ shortcutRecording: undefined }) } }, [id])
  useEffect(() => { if (focusShortcut) input.current?.focus() }, [focusShortcut])
  useEffect(() => {
    const next = fields(saved), previous = previousSaved.current; previousSaved.current = next
    setDraft(current => JSON.stringify(current) === JSON.stringify(previous) ? next : current)
  }, [saved.shortcut, saved.timezone, saved.restoreView])
  useEffect(() => {
    if (!recording) return
    const blur = () => stopRecording(true)
    window.addEventListener("blur", blur)
    return () => window.removeEventListener("blur", blur)
  }, [recording, id])
  const edit = (patch: Partial<Editable>) => { setDraft(current => ({ ...current, ...patch })); setNotice(false); setError(null) }
  const recordKey = (event: KeyboardEvent<HTMLFormElement>) => {
    if (!recording) return
    if (event.key === "Tab") { stopRecording(true); return }
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); stopRecording(true); input.current?.focus(); return }
    if (!recorded.current && event.target instanceof Element && !event.target.closest("[data-shortcut-recorder]")) { stopRecording(true); return }
    event.preventDefault(); event.stopPropagation()
    if (status.phase !== "paused" || recorded.current || ["Control", "Alt", "Shift"].includes(event.key)) return
    try { const shortcut = captureShortcutFromKey(event.nativeEvent); recorded.current = true; edit({ shortcut }); setRecordError(""); input.current?.focus() }
    catch (failure) { setRecordError(failure instanceof Error ? failure.message : String(failure)) }
  }
  const save = async () => {
    if (busy || recording) return
    setError(null); setNotice(false)
    try { validateCaptureShortcut(draft.shortcut) } catch (failure) { setError({ field: "shortcut", message: failure instanceof Error ? failure.message : String(failure) }); input.current?.focus(); return }
    try { new Intl.DateTimeFormat("en", { timeZone: draft.timezone }).format(new Date()) } catch { setError({ field: "timezone", message: "Choose a valid timezone, such as Africa/Lagos or UTC." }); return }
    setBusy(true)
    try { await useDailyWork.getState().savePreferences(draft); if (mounted.current) setNotice(true) }
    catch (failure) { if (mounted.current) setError({ field: "save", message: failure instanceof Error ? failure.message : String(failure) }) }
    finally { if (mounted.current) setBusy(false) }
  }
  return <section className="today-section"><h3>Daily workflow</h3>
    <section className="daily-shortcut-health" aria-label="Quick capture shortcut status" aria-busy={status.phase === "checking"}>
      <div role="status"><strong>{copy.title}</strong><p>{copy.description}</p></div>
      {status.phase === "unavailable" && <><details><summary>Technical details</summary><p>{status.message}</p></details><Button type="button" variant="outline" disabled={busy || Boolean(recordingOwner)} onClick={() => useDailyWork.setState(state => ({ shortcutRetry: state.shortcutRetry + 1 }))}>Retry saved shortcut</Button></>}
    </section>
    <form className="daily-preferences-form" onSubmit={event => { event.preventDefault(); void save() }} onKeyDownCapture={recordKey}
      onKeyUpCapture={event => { if (recording && recorded.current && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) stopRecording(false) }}
      onBlurCapture={event => { if (recording && !event.currentTarget.contains(event.relatedTarget)) stopRecording(true) }}>
      <fieldset className="daily-preferences-fields" disabled={busy}><FieldGroup>
        <Field><FieldLabel htmlFor="daily-shortcut">Quick capture shortcut</FieldLabel>
          <div className="daily-shortcut-row"><Input ref={input} id="daily-shortcut" value={draft.shortcut} maxLength={80} aria-invalid={error?.field === "shortcut"} aria-describedby={error?.field === "shortcut" ? "daily-shortcut-help daily-preferences-error" : "daily-shortcut-help"} onChange={event => edit({ shortcut: event.target.value })} />
            <Button type="button" variant="outline" data-shortcut-recorder className="daily-shortcut-recorder" aria-pressed={recording} onClick={() => {
              if (recording) { stopRecording(true); input.current?.focus() }
              else { beforeRecording.current = draft.shortcut; recorded.current = false; setRecordError(""); setNotice(false); useDailyWork.setState({ shortcutRecording: id }) }
            }}>{recording ? "Cancel recording" : "Record shortcut"}</Button></div>
          <p className="work-meta" id="daily-shortcut-help">Use Ctrl, Alt or Shift with a letter, Space or F1–F24, except the Windows-reserved F12. Record a shortcut, or type one such as Ctrl+Alt+Space. Save to apply it.</p>
          {recording && <p className="work-meta" role="status">{recordError || (recorded.current ? "Release the keys to finish. Save to apply your shortcut." : status.phase === "paused" ? "Press your shortcut. Escape cancels; Tab leaves recording." : status.phase === "unavailable" ? "The saved shortcut could not be paused. Cancel recording and review its status." : "Preparing the shortcut recorder…")}</p>}
        </Field>
        <Field><FieldLabel htmlFor="daily-timezone">Reminder timezone</FieldLabel><Input id="daily-timezone" value={draft.timezone} maxLength={120} aria-invalid={error?.field === "timezone"} aria-describedby={error?.field === "timezone" ? "daily-preferences-error" : undefined} onChange={event => edit({ timezone: event.target.value })} /></Field>
        <Field><FieldLabel htmlFor="daily-launch">Launch view</FieldLabel><select id="daily-launch" className="work-select" value={draft.restoreView ? "restore" : "today"} onChange={event => edit({ restoreView: event.target.value === "restore" })}><option value="today">Home command center</option><option value="restore">Restore previous view</option></select></Field>
      </FieldGroup></fieldset>
      {error && <p role="alert" id="daily-preferences-error">{error.message}</p>}
      {notice && <p role="status">Saved daily preferences. Shortcut availability is shown above.</p>}
      {dirty && !busy && <p className="work-meta">Unsaved daily preferences</p>}
      <Button type="submit" variant="outline" disabled={busy || recording}>{busy ? "Saving daily preferences…" : "Save daily preferences"}</Button>
    </form>
  </section>
}
