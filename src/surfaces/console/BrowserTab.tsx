import { useEffect, useState } from "react"
import { Globe, RefreshCw, MousePointerClick, MessageSquare, ExternalLink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription } from "@/components/ui/empty"
import { WorkspaceCard, WorkspaceCardHeader, WorkspaceCardContent } from "@/components/workbench/WorkspaceCard"
import { browserActionArgs, listBrowserSessions, openBrowserSession, readBrowserSession, type BrowserSession, type PageSnapshot } from "@/lib/browser-session"
import { useFriday, sendChatMessage } from "@/lib/store"
import { useDailyWork } from "@/lib/daily-work"
import { isDesktop } from "@/lib/ipc"
import { cn } from "@/lib/utils"
import "@/styles/browser-workspace.css"

export function BrowserTab() {
  const [url, setUrl] = useState("")
  const [sessions, setSessions] = useState<BrowserSession[]>([])
  const [label, setLabel] = useState("")
  const [snapshot, setSnapshot] = useState<PageSnapshot | null>(null)
  const [node, setNode] = useState<number | null>(null)
  const [value, setValue] = useState("")
  const [filter, setFilter] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState("")
  const selected = snapshot?.actions.find(control => control.node === node)
  const controls = snapshot?.actions.filter(control => `${control.label} ${control.role}`.toLowerCase().includes(filter.toLowerCase())) ?? []

  useEffect(() => {
    if (!isDesktop) return
    let disposed = false
    void listBrowserSessions().then(items => {
      if (!disposed) { setSessions(items); setLabel(items[0]?.label ?? "") }
    }).catch(reason => { if (!disposed) setError(String(reason)) })
    return () => { disposed = true }
  }, [])

  const open = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError(null)
    try {
      const opened = await openBrowserSession(url)
      setLabel(opened); setSnapshot(null); setNode(null)
      setSessions(await listBrowserSessions())
      setNotice("Page opened in a browser window. When it finishes loading, choose Read page.")
    } catch (reason) { setError(String(reason)) }
    finally { setBusy(false) }
  }
  const read = async () => {
    const target = label
    setBusy(true); setError(null); setSnapshot(null); setNode(null)
    try {
      const result = await readBrowserSession(target)
      setSnapshot(result); setFilter(""); setValue("")
      setSessions(await listBrowserSessions())
      setNotice("Page read. Select a control to prepare an action, or send this page to FRIDAY.")
    } catch (reason) { setError(String(reason)) }
    finally { setBusy(false) }
  }
  const stage = async () => {
    if (!snapshot || !selected) return
    setBusy(true); setError(null)
    try {
      const args = browserActionArgs(snapshot, selected, value)
      const projectId = useDailyWork.getState().contextProjectId
      const threadId = useFriday.getState().createThread(`Browser: ${selected.label}`)
      useFriday.getState().setTab("chat")
      await sendChatMessage(`Review ${selected.kind} on “${selected.label}” at ${snapshot.url}.`, false, {
        threadId, projectId, toolCall: { name: "browser.interact", args },
      })
    } catch (reason) { setError(String(reason)) }
    finally { setBusy(false) }
  }
  const ask = async () => {
    if (!snapshot) return
    setBusy(true); setError(null)
    try {
      const daily = useDailyWork.getState()
      await daily.hydrate()
      const id = crypto.randomUUID()
      await useDailyWork.getState().saveCapture({ id, title: snapshot.title || snapshot.url, text: snapshot.text, sourceKind: "url", url: snapshot.url, capturedAt: new Date().toISOString(), projectId: daily.contextProjectId, inbox: true })
      const threadId = useFriday.getState().createThread(snapshot.title || "Browser page")
      useFriday.getState().setTab("chat")
      await sendChatMessage(`Summarize this page and suggest useful next steps. Its browser window is ${snapshot.label}; use browser.read if you need current controls.`, false, { threadId, projectId: daily.contextProjectId, sourceIds: [id] })
    } catch (reason) { setError(String(reason)) }
    finally { setBusy(false) }
  }

  return <section className="browser-workspace">
    <header className="records-heading"><div><span className="instrument-label">FRIDAY / Browser</span><h1 className="page-heading">Work with a live page</h1><p>Read a page, choose a control, and review the action before it runs.</p></div><Globe aria-hidden="true" /></header>
    {!isDesktop && <p className="records-note">Open FRIDAY on Windows to use live browser windows.</p>}
    <form className="browser-address" onSubmit={event => void open(event)}>
      <Field><FieldLabel htmlFor="browser-address">Open a page</FieldLabel><Input id="browser-address" type="url" required value={url} onChange={event => setUrl(event.target.value)} placeholder="https://example.com" disabled={busy || !isDesktop} /></Field>
      <Button type="submit" variant="outline" disabled={busy || !isDesktop || !url.trim()}><ExternalLink data-icon="inline-start" />Open browser</Button>
    </form>
    <div className="browser-address"><Field><FieldLabel htmlFor="browser-window">Browser window</FieldLabel><select id="browser-window" className="work-select" value={label} disabled={busy || !sessions.length} onChange={event => { setLabel(event.target.value); setSnapshot(null); setNode(null); setNotice("") }}><option value="">Choose a window</option>{sessions.map(session => <option key={session.label} value={session.label}>{session.url}</option>)}</select></Field><Button variant="outline" disabled={busy || !label} onClick={() => void read()}><RefreshCw data-icon="inline-start" />{busy ? "Working…" : "Read page"}</Button></div>
    {error && <p className="settings-notice is-error" role="alert">{error}</p>}
    {notice && <p className="records-note" role="status">{notice}</p>}
    {snapshot ? <>
      <div className="browser-page-heading"><div><h2>{snapshot.title || "Untitled page"}</h2><p>{snapshot.url}</p></div><Button variant="outline" disabled={busy} onClick={() => void ask()}><MessageSquare data-icon="inline-start" />Ask FRIDAY about this page</Button></div>
      <div className="browser-grid">
        <WorkspaceCard><WorkspaceCardHeader><h3>Page controls</h3><p>{snapshot.actions.length} controls in the main page. Read again after navigating or changing the page.</p></WorkspaceCardHeader><WorkspaceCardContent>
          <Field><FieldLabel htmlFor="browser-control-search">Find a control</FieldLabel><Input id="browser-control-search" value={filter} onChange={event => setFilter(event.target.value)} placeholder="Search labels or field types" /></Field>
          <div className="browser-controls" role="list" aria-label="Live page controls">{controls.map(control => <div role="listitem" key={control.node}><button type="button" className={cn("browser-control", selected?.node === control.node && "is-selected")} disabled={control.disabled || busy} aria-pressed={selected?.node === control.node} onClick={() => { setNode(control.node); setValue(control.value) }}><span><strong>{control.label}</strong><small>{control.role} · {control.kind}{control.disabled ? " · unavailable" : ""}</small></span><span>#{control.node}</span></button></div>)}{!controls.length && <p className="records-note">No matching controls. Content inside embedded frames is not listed.</p>}</div>
        </WorkspaceCardContent></WorkspaceCard>
        <WorkspaceCard><WorkspaceCardHeader><h3>Prepare an action</h3><p>FRIDAY will show the target and request an explicit confirmation in Talk.</p></WorkspaceCardHeader><WorkspaceCardContent>{selected ? <FieldGroup><Field><FieldLabel>Selected control</FieldLabel><p>{selected.label} · {selected.kind}</p></Field>{selected.kind === "fill" && <Field><FieldLabel htmlFor="browser-value">New value</FieldLabel><Textarea id="browser-value" maxLength={10000} value={value} onChange={event => setValue(event.target.value)} /></Field>}{selected.kind === "select" && <Field><FieldLabel htmlFor="browser-choice">Choose an option</FieldLabel><select id="browser-choice" className="work-select" value={value} onChange={event => setValue(event.target.value)}>{selected.options.map(option => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}</select></Field>}<Button variant="outline" disabled={busy} onClick={() => void stage()}><MousePointerClick data-icon="inline-start" />Review {selected.kind}</Button><p className="records-note">Each page snapshot can be used for one action. Page changes require a fresh review.</p></FieldGroup> : <p className="records-note">Choose a control from the list.</p>}</WorkspaceCardContent></WorkspaceCard>
      </div>
      <WorkspaceCard><WorkspaceCardHeader><h3>Page text</h3><p>The text FRIDAY can use as a source.</p></WorkspaceCardHeader><WorkspaceCardContent><pre className="browser-page-text">{snapshot.text || "This page has no readable text yet."}</pre></WorkspaceCardContent></WorkspaceCard>
    </> : <Empty><EmptyHeader><EmptyTitle>Start with the page you want to work on</EmptyTitle><EmptyDescription>Open a page, complete any sign-in in its window, then return here and read it. Browser failures are shown here with their actual error.</EmptyDescription></EmptyHeader></Empty>}
  </section>
}
export default BrowserTab
