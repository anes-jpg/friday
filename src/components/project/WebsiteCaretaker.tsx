import { useEffect, useRef, useState } from "react"
import { CalendarClock, Globe, RefreshCw, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { WorkspaceCard, WorkspaceCardContent, WorkspaceCardHeader } from "@/components/workbench/WorkspaceCard"
import { isDesktop } from "@/lib/ipc"
import type { WorkspaceProject } from "@/lib/projects"
import { caretakerUrl, loadCaretaker, prepareCaretakerRepairs, runCaretaker, saveCaretaker, scheduleCaretaker, type CaretakerSnapshot } from "@/lib/website-caretaker"
import "@/styles/website-caretaker.css"

/** Extends FRIDAY's existing Watermelon card and shadcn form compositions. */
export function WebsiteCaretaker({ project }: { project: WorkspaceProject }) {
  const [data, setData] = useState<CaretakerSnapshot | null>(null)
  const [url, setUrl] = useState("")
  const [notice, setNotice] = useState("")
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [time, setTime] = useState("09:00")
  const [kind, setKind] = useState<"daily" | "weekdays">("weekdays")
  const [timezone, setTimezone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC")
  const epoch = useRef(0)
  const action = useRef(false)
  const apply = (next: CaretakerSnapshot) => {
    setData(next); setUrl(next.url || "")
    if (next.schedule) { setTime(next.schedule.time || "09:00"); setKind(next.schedule.kind === "daily" ? "daily" : "weekdays"); setTimezone(next.schedule.timezone) }
  }
  useEffect(() => {
    const generation = ++epoch.current
    action.current = false; setBusy(false); setData(null); setNotice(""); setUrl(""); setSelected(null)
    if (isDesktop) {
      void loadCaretaker(project.id).then(next => { if (epoch.current === generation) apply(next) }).catch(error => { if (epoch.current === generation) setNotice(String(error)) })
    }
    return () => { epoch.current++ }
  }, [project.id])
  const perform = async (work: () => Promise<void>) => {
    if (action.current) return
    const generation = epoch.current
    action.current = true; setBusy(true); setNotice("")
    try { await work() }
    catch (error) { if (epoch.current === generation) setNotice(error instanceof Error ? error.message : String(error)) }
    finally { if (epoch.current === generation) { action.current = false; setBusy(false) } }
  }
  const change = async (work: () => Promise<CaretakerSnapshot>, message: string) => {
    const generation = epoch.current
    const next = await work()
    if (epoch.current === generation) { apply(next); setNotice(message) }
  }
  const report = data?.reports.find(r => r.id === selected) || data?.reports[0]
  let unsaved = true
  try { unsaved = caretakerUrl(url) !== data?.url } catch { /* The save action reports URL validation. */ }
  const ready = isDesktop && data !== null && !busy
  return <section className="website-caretaker" aria-label="Website caretaker">
    <header className="caretaker-heading"><div><span className="instrument-label">After delivery</span><h3>Website Caretaker</h3><p>Check public pages, keep a report and prepare reviewed fixes.</p></div><Globe aria-hidden="true" size={24} /></header>
    {!isDesktop && <Alert><AlertDescription>Website checks, saved reports and schedules run in the Windows app.</AlertDescription></Alert>}
    {notice && <Alert role="status"><AlertDescription>{notice}</AlertDescription></Alert>}
    <WorkspaceCard><WorkspaceCardHeader><h4>Website to look after</h4><p>Checks cover the start page and up to 11 public links on the same origin. No sign-in cookies or credentials are sent.</p></WorkspaceCardHeader><WorkspaceCardContent>
      <form onSubmit={event => { event.preventDefault(); if (data) void perform(() => change(() => saveCaretaker(project.id, url, data.revision), "Website saved.")) }}>
        <FieldGroup><Field><FieldLabel htmlFor="caretaker-url">Website URL</FieldLabel><Input id="caretaker-url" type="url" required maxLength={2000} placeholder="https://your-client.example/" disabled={!ready} value={url} onChange={event => setUrl(event.target.value)} /></Field></FieldGroup>
        <div className="caretaker-actions"><Button type="submit" variant="outline" disabled={!ready || !unsaved}>Save website</Button><Button type="button" variant="outline" disabled={!ready || !data?.url || unsaved} onClick={() => void perform(async () => {
          if (!data?.url) return
          const generation = epoch.current, previous = data.reports[0]?.id
          await runCaretaker(project.id, data.url)
          const next = await loadCaretaker(project.id)
          if (epoch.current === generation) { apply(next); setSelected(null); setNotice(next.reports[0]?.id !== previous ? "Website report saved." : "No new report was saved. Open Activity for this check's result.") }
        })}><ShieldCheck data-icon="inline-start" />{busy ? "Working…" : "Check now"}</Button><Button type="button" variant="ghost" disabled={!isDesktop || busy} onClick={() => void perform(() => change(() => loadCaretaker(project.id), "Reports refreshed."))}><RefreshCw data-icon="inline-start" />Refresh</Button></div>
      </form>
      <p className="caretaker-scope">Page response timings describe HTTP requests, not user-perceived performance. JavaScript, mobile rendering, authenticated pages and form submissions are not tested. Use Stop in Activity to cancel a running check.</p>
    </WorkspaceCardContent></WorkspaceCard>
    <WorkspaceCard><WorkspaceCardHeader><h4>Recurring checks</h4><p>FRIDAY checks while the desktop app is running. Runs and failures remain in Automations history.</p></WorkspaceCardHeader><WorkspaceCardContent>
      <form onSubmit={event => { event.preventDefault(); if (data) void perform(() => change(() => scheduleCaretaker(project.id, data.revision, { kind, time, timezone, enabled: true }), "Website schedule saved.")) }}>
        <FieldGroup className="caretaker-schedule-fields"><Field><FieldLabel htmlFor="caretaker-kind">Repeat</FieldLabel><Select value={kind} disabled={!ready} onValueChange={value => setKind(value === "daily" ? "daily" : "weekdays")}><SelectTrigger id="caretaker-kind"><SelectValue /></SelectTrigger><SelectContent><SelectGroup><SelectItem value="weekdays">Weekdays</SelectItem><SelectItem value="daily">Every day</SelectItem></SelectGroup></SelectContent></Select></Field><Field><FieldLabel htmlFor="caretaker-time">Time</FieldLabel><Input id="caretaker-time" type="time" required value={time} disabled={!ready} onChange={event => setTime(event.target.value)} /></Field><Field><FieldLabel htmlFor="caretaker-timezone">Timezone</FieldLabel><Input id="caretaker-timezone" required maxLength={100} value={timezone} disabled={!ready} onChange={event => setTimezone(event.target.value)} /></Field></FieldGroup>
        <div className="caretaker-actions"><Button type="submit" variant="outline" disabled={!ready || !data?.url || unsaved}><CalendarClock data-icon="inline-start" />{data?.schedule?.enabled ? "Update schedule" : "Enable schedule"}</Button>{data?.schedule?.enabled && <Button type="button" variant="ghost" disabled={!ready} onClick={() => void perform(() => change(() => scheduleCaretaker(project.id, data.revision, { kind, time, timezone, enabled: false }), "Website schedule paused."))}>Pause schedule</Button>}</div>
      </form>
      {data?.schedule && <p className="caretaker-scope">{data.schedule.enabled ? "Enabled" : "Paused"}{data.schedule.nextRun ? ` · Next check ${new Date(data.schedule.nextRun * 1000).toLocaleString()}` : ""}</p>}
    </WorkspaceCardContent></WorkspaceCard>
    {data && !data.reports.length && <WorkspaceCard><WorkspaceCardContent><h4>No reports yet</h4><p>Save a website and run its first check to establish a baseline.</p></WorkspaceCardContent></WorkspaceCard>}
    {report && <WorkspaceCard><WorkspaceCardHeader><div className="caretaker-report-heading"><div><h4>{report.title || "Website report"}</h4><p>{new Date(report.checkedAt).toLocaleString()} · {report.checks.length} HTTP checks · {report.issues.length} findings</p></div><Select value={report.id} onValueChange={setSelected}><SelectTrigger aria-label="Saved report"><SelectValue /></SelectTrigger><SelectContent><SelectGroup>{data?.reports.map(item => <SelectItem key={item.id} value={item.id}>{new Date(item.checkedAt).toLocaleString()}</SelectItem>)}</SelectGroup></SelectContent></Select></div><p className="caretaker-url">{report.url}</p></WorkspaceCardHeader><WorkspaceCardContent>
      {report.limited && <Alert><AlertDescription>This report reached a time, page or form limit. It covers only the listed checks.</AlertDescription></Alert>}
      <div className="caretaker-delta"><span>{report.newIssues.length} {report.previousId ? "new findings" : "baseline findings"}</span><span>{report.resolvedIssues.length} no longer detected</span><span>{report.forms.length} forms found, unsubmitted</span></div>
      {report.issues.length ? <ul className="caretaker-findings">{report.issues.map(issue => <li key={issue.key}>{issue.message}</li>)}</ul> : <p>No findings in the checks performed. This is not a full browser or accessibility audit.</p>}
      {(report.hasDescription !== undefined || report.hasLanguage !== undefined || report.hasH1 !== undefined || report.imagesMissingAlt !== undefined) && <div className="caretaker-scope"><strong>Initial HTML checks</strong><p>{report.hasDescription ? "Meta description present" : "Meta description missing"} · {report.hasLanguage ? "Document language present" : "Document language missing"} · {report.hasH1 ? "H1 present" : "H1 missing"} · {report.imagesMissingAlt ?? 0} image(s) without an alt attribute</p><p>These checks inspect source markup only. They do not verify rendered accessibility or the meaning of alternative text.</p></div>}
      {report.resolvedIssues.length > 0 && <details><summary>No longer detected since the previous report</summary><ul className="caretaker-findings">{report.resolvedIssues.map((issue, index) => <li key={index}>{issue}</li>)}</ul></details>}
      <div className="caretaker-checks" role="table" aria-label="HTTP checks"><div className="caretaker-check" role="row"><strong role="columnheader">Page</strong><strong role="columnheader">HTTP</strong><strong role="columnheader">Time</strong></div>{report.checks.map(check => <div className="caretaker-check" role="row" key={check.url}><span role="cell">{check.url}{check.finalUrl !== check.url && <small>→ {check.finalUrl}</small>}{check.error && <small>{check.error}</small>}</span><span role="cell">{check.status ?? "Failed"}</span><span role="cell">{check.elapsedMs} ms</span></div>)}</div>
      {report.forms.length > 0 && <details><summary>Form metadata</summary><ul className="caretaker-findings">{report.forms.map((form, index) => <li key={index}>{form.method} · {form.action}</li>)}</ul><p>Actions are listed without query parameters. No form was submitted or validated.</p></details>}
      <div className="caretaker-actions"><Button type="button" variant="outline" disabled={!ready || !report.issues.length || !project.rootPath || report.url !== data?.url} onClick={() => void perform(async () => { await prepareCaretakerRepairs(project, report) })}>Prepare reviewed fixes</Button></div>{!project.rootPath && <p className="caretaker-scope">Attach the website's source folder to this project to prepare code fixes.</p>}
    </WorkspaceCardContent></WorkspaceCard>}
  </section>
}
