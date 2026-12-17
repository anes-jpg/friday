import { useEffect, useState } from "react"
import { useFriday } from "@/lib/store"
import { isDesktop } from "@/lib/ipc"
import { Plus, Play, RefreshCw, Trash2 } from "lucide-react"
import { AutomationAgenda } from "./AutomationAgenda"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import "@/styles/automation-agenda.css"
import { ReminderEditor, ReminderHistory } from "./ReminderEditor"
import type { Automation } from "@/lib/types"
import { HarnessSchedules } from "./HarnessSchedules"

export function AutomationsTab() {
  const automations = useFriday((state) => state.automations)
  const [loading, setLoading] = useState(isDesktop)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [editingId, setEditingId] = useState<string | undefined>()
  const [historyId, setHistoryId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<Automation | null>(null)
  const [readError, setReadError] = useState<string | null>(null)
  const reload = async () => {
    setLoading(true); setError(null); setReadError(null)
    try { await useFriday.getState().loadAutomationsFromBackend() }
    catch (reason) { setReadError(String(reason)) }
    finally { setLoading(false) }
  }
  useEffect(() => {
    if (!isDesktop) return
    let disposed = false
    const refresh = () => useFriday.getState().loadAutomationsFromBackend().then(() => { if (!disposed) setReadError(null) }).catch((reason: unknown) => {
      if (!disposed) setReadError(String(reason))
    }).finally(() => { if (!disposed) setLoading(false) })
    void refresh()
    const timer = setInterval(() => { if (!document.hidden) void refresh() }, 15000)
    return () => { disposed = true; clearInterval(timer) }
  }, [])
  const action = async (id: string, operation: () => Promise<unknown>) => {
    setBusy(id); setError(null)
    try { await operation(); await useFriday.getState().loadAutomationsFromBackend() }
    catch (reason) { setError(String(reason)); await useFriday.getState().loadAutomationsFromBackend().catch(() => {}) }
    finally { setBusy(null) }
  }
  const enabled = automations.filter(item => item.enabled).length
  const status = !isDesktop ? "Windows app required" : readError ? (automations.length ? "Last saved snapshot" : "Schedules unavailable") : loading && !automations.length ? "Reading schedules…" : null
  const inspect = (id: string) => {
    const row = document.getElementById("automation-" + id)
    row?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: "nearest" })
  }
  return (
    <section className="automation-desk">
      <div className="automation-page">
        <header className="automation-heading">
          <div><h1>Automations</h1><p>Reminders and checks that run while FRIDAY is open.</p></div>
          <div className="automation-tools">
            <button type="button" className="quiet-action" aria-label="Refresh automations" disabled={!isDesktop || loading || busy !== null} onClick={() => void reload()}><RefreshCw size={16} /></button>
            <button type="button" className="primary-action" disabled={!isDesktop} onClick={() => { setError(null); setEditingId(undefined); setAdding(true) }}><Plus size={16} />New automation</button>
          </div>
        </header>
        {readError && <p role="alert" className="settings-notice is-error">Could not refresh schedules. {readError}</p>}
        {error && !adding && !deleting && <p role="alert" className="settings-notice is-error">{error}</p>}
        <div className="automation-layout">
          <div className="automation-planner">
            <AutomationAgenda automations={automations} status={status} onInspect={inspect} />
            <p>Each dot marks the next run of an enabled automation. Missed schedules run once when FRIDAY reopens.</p>
          </div>
          <section className="saved-automations" aria-labelledby="saved-automations-title">
            <header><h2 id="saved-automations-title">All automations</h2>{(!status || automations.length > 0) && <span>{enabled} enabled · {automations.length} saved</span>}</header>
            {!automations.length && <p role="status">{!isDesktop ? "Scheduled actions are available in the Windows app." : status ?? "No schedules yet. Create a reminder, check your system or record open windows."}</p>}
            {automations.map(auto => <article id={"automation-" + auto.id} tabIndex={-1} key={auto.id} aria-label={auto.name}>
              <header>
                <div><h3 dir="auto">{auto.name}</h3><p>{auto.actionSummary}</p></div>
                <div className="saved-toggle"><span>{auto.enabled ? "Enabled" : "Paused"}</span>
                  <button type="button" role="switch" aria-label={"Enable " + auto.name} aria-checked={auto.enabled} disabled={busy !== null || !isDesktop} className={auto.enabled ? "settings-switch is-on" : "settings-switch"} onClick={() => void action(auto.id, () => useFriday.getState().toggleAutomation(auto.id))}><span /></button>
                </div>
              </header>
              <p>{!auto.enabled ? "No upcoming run" : auto.next_run ? "Next · " + new Date(auto.next_run).toLocaleString() : "Schedule unavailable"}</p>
              <details><summary>Schedule and last attempt</summary>
                <p><code>{auto.triggerExpr}</code> · {auto.trigger.type === "cron" ? auto.trigger.tz : "Event"}</p>
                <p>{auto.last_run ? new Date(auto.last_run).toLocaleString() : "No attempts yet"}</p>
                {auto.lastResult && <pre>{auto.lastResult}</pre>}
              </details>
              <footer>
                <button type="button" className="quiet-action" disabled={busy !== null || !isDesktop || auto.lastResult === "Running"} onClick={() => { setEditingId(auto.id); setAdding(true) }}>Edit</button>
                <button type="button" className="quiet-action" disabled={!isDesktop} onClick={() => setHistoryId(auto.id)}>History</button>
                <button type="button" className="quiet-action" aria-label={"Run " + auto.name + " now"} disabled={busy !== null || !isDesktop || auto.lastResult === "Running"} onClick={() => void action(auto.id, () => useFriday.getState().runAutomationNow(auto.id))}><Play size={14} />{busy === auto.id ? "Working…" : "Run"}</button>
                <button type="button" className="quiet-action" aria-label={"Delete " + auto.name} disabled={busy !== null || !isDesktop || auto.lastResult === "Running"} onClick={() => { setError(null); setDeleting(auto) }}><Trash2 size={14} /></button>
              </footer>
            </article>)}
          </section>
        </div>
        <HarnessSchedules />
      </div>
      {adding && <ReminderEditor id={editingId} onClose={() => setAdding(false)} onSaved={reload} />}
      {historyId && <ReminderHistory id={historyId} onClose={() => setHistoryId(null)} />}
      {deleting && <Dialog open onOpenChange={open => { if (!open && busy === null) setDeleting(null) }}>
        <DialogContent showCloseButton={busy === null}>
          <DialogHeader><DialogTitle>Delete automation?</DialogTitle><DialogDescription>“{deleting.name}” will stop running. This cannot be undone.</DialogDescription></DialogHeader>
          {error && <p className="settings-notice is-error" role="alert">{error}</p>}
          <DialogFooter>
            <button type="button" className="quiet-action" disabled={busy !== null} onClick={() => setDeleting(null)}>Keep automation</button>
            <button type="button" className="primary-action" disabled={busy !== null} onClick={() => void action(deleting.id, async () => { await useFriday.getState().deleteAutomation(deleting.id); setDeleting(null) })}>Delete automation</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
    </section>
  )
}
export default AutomationsTab
