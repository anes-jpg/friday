import { useEffect, useRef, useState } from "react"
import { Globe, RefreshCw, MousePointerClick, MessageSquare, ExternalLink, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription } from "@/components/ui/empty"
import { WorkspaceCard, WorkspaceCardHeader, WorkspaceCardContent } from "@/components/workbench/WorkspaceCard"
import { browserActionArgs, browserDownloadArgs, chooseBrowserUpload, listBrowserSessions, openBrowserSession, readBrowserSession, type BrowserSession, type PageSnapshot, type UploadPreview } from "@/lib/browser-session"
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
  const [upload, setUpload] = useState<UploadPreview | null>(null)
  const [uploadProject, setUploadProject] = useState<string | undefined>()
  const [popupUrl, setPopupUrl] = useState("")
  const [downloadUrl, setDownloadUrl] = useState("")
  const [downloadName, setDownloadName] = useState("download")
  const lifetime = useRef(0)
  const selected = snapshot?.actions.find(control => control.node === node)
  const controls = snapshot?.actions.filter(control => `${control.label} ${control.role}`.toLowerCase().includes(filter.toLowerCase())) ?? []

  useEffect(() => {
    if (!isDesktop) return
    let disposed = false
    void listBrowserSessions().then(items => {
      if (!disposed) { setSessions(items); setLabel(items[0]?.label ?? "") }
    }).catch(reason => { if (!disposed) setError(String(reason)) })
    return () => { disposed = true; lifetime.current += 1 }
  }, [])

  const open = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError(null)
    try {
      const opened = await openBrowserSession(url)
      setLabel(opened); setSnapshot(null); setNode(null); setUpload(null)
      setSessions(await listBrowserSessions())
      setNotice("Page opened in a browser window. When it finishes loading, choose Read page.")
    } catch (reason) { setError(String(reason)) }
    finally { setBusy(false) }
  }
  const read = async () => {
    const target = label
    setBusy(true); setError(null); setSnapshot(null); setNode(null); setUpload(null)
    try {
      const result = await readBrowserSession(target)
      setSnapshot(result); setFilter(""); setValue(""); setPopupUrl("")
      setSessions(await listBrowserSessions())
      setNotice("Page read. Select a control to prepare an action, or send this page to FRIDAY.")
    } catch (reason) { setError(String(reason)) }
    finally { setBusy(false) }
  }
  const stage = async () => {
    if (!snapshot || !selected) return
    setBusy(true); setError(null)
    try {
      const projectId = useDailyWork.getState().contextProjectId
      if (selected.kind === "upload" && projectId !== uploadProject) throw new Error("The project changed after file selection. Choose the files again for this project.")
      const args = browserActionArgs(snapshot, selected, value, upload, popupUrl.trim())
      const threadId = useFriday.getState().createThread(`Browser: ${selected.label}`)
      useFriday.getState().setTab("chat")
      await sendChatMessage(`Review ${selected.kind} on “${selected.label}” at ${snapshot.url}.`, false, {
        threadId, projectId, toolCall: { name: "browser.interact", args },
      })
    } catch (reason) { setError(String(reason)) }
    finally { setBusy(false) }
  }
  const stageDownload = async () => {
    if (!snapshot) return
    setBusy(true); setError(null)
    try {
      const args = browserDownloadArgs(snapshot, downloadUrl, downloadName)
      const projectId = useDailyWork.getState().contextProjectId
      const threadId = useFriday.getState().createThread(`Download: ${downloadName}`)
      useFriday.getState().setTab("chat")
      await sendChatMessage(`Review downloading “${downloadName}” from ${downloadUrl}.`, false, { threadId, projectId, toolCall: { name: "browser.download", args } })
    } catch (reason) { setError(String(reason)) }
    finally { setBusy(false) }
  }
  const chooseFiles = async () => {
    if (!snapshot || selected?.kind !== "upload") return
    const projectId = useDailyWork.getState().contextProjectId, generation = lifetime.current
    setBusy(true); setError(null); setUpload(null)
    try {
      const result = await chooseBrowserUpload(snapshot, selected, projectId)
      if (generation !== lifetime.current) return
      if (projectId !== useDailyWork.getState().contextProjectId) throw new Error("The project changed during file selection. Select the files again.")
      setUpload(result); setUploadProject(projectId)
      setNotice(result ? "Files selected for review. Review upload to assign them to the page." : "File selection cancelled.")
    } catch (reason) { if (generation === lifetime.current) setError(String(reason)) }
    finally { if (generation === lifetime.current) setBusy(false) }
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
    <div className="browser-address"><Field><FieldLabel htmlFor="browser-window">Browser window</FieldLabel><select id="browser-window" className="work-select" value={label} disabled={busy || !sessions.length} onChange={event => { setLabel(event.target.value); setSnapshot(null); setNode(null); setUpload(null); setNotice("") }}><option value="">Choose a window</option>{sessions.map(session => <option key={session.label} value={session.label}>{session.url}</option>)}</select></Field><Button variant="outline" disabled={busy || !label} onClick={() => void read()}><RefreshCw data-icon="inline-start" />{busy ? "Working…" : "Read page"}</Button></div>
    {error && <p className="settings-notice is-error" role="alert">{error}</p>}
    {notice && <p className="records-note" role="status">{notice}</p>}
    {snapshot ? <>
      <div className="browser-page-heading"><div><h2>{snapshot.title || "Untitled page"}</h2><p>{snapshot.url}</p></div><Button variant="outline" disabled={busy} onClick={() => void ask()}><MessageSquare data-icon="inline-start" />Ask FRIDAY about this page</Button></div>
      <div className="browser-grid">
        <WorkspaceCard><WorkspaceCardHeader><h3>Page controls</h3><p>{snapshot.actions.length} controls in the page and readable frames. Read again after navigating or changing the page.</p>{snapshot.truncated && <p className="records-note">This page exceeds the inspection limit. Some controls or frames are omitted.</p>}</WorkspaceCardHeader><WorkspaceCardContent>
          <Field><FieldLabel htmlFor="browser-control-search">Find a control</FieldLabel><Input id="browser-control-search" value={filter} onChange={event => setFilter(event.target.value)} placeholder="Search labels or field types" /></Field>
          <div className="browser-controls" role="list" aria-label="Live page controls">{controls.map(control => <div role="listitem" key={control.node}><button type="button" className={cn("browser-control", selected?.node === control.node && "is-selected")} disabled={control.disabled || busy} aria-pressed={selected?.node === control.node} onClick={() => { setNode(control.node); setValue(control.value); setUpload(null); setPopupUrl("") }}><span><strong>{control.label}</strong><small>{control.role} · {control.kind}{control.frame && control.frame !== "main" ? ` · ${control.frame}` : ""}{control.disabled ? " · unavailable" : ""}</small></span><span>#{control.node}</span></button></div>)}{!controls.length && <p className="records-note">No matching controls. Read the page again after it finishes loading.</p>}</div>
        </WorkspaceCardContent></WorkspaceCard>
        <WorkspaceCard><WorkspaceCardHeader><h3>Prepare an action</h3><p>FRIDAY will show the target and request an explicit confirmation in Talk.</p></WorkspaceCardHeader><WorkspaceCardContent>{selected ? <FieldGroup>
          <Field><FieldLabel>Selected control</FieldLabel><p>{selected.label} · {selected.kind}</p>{selected.frame && selected.frame !== "main" && <p className="records-note">Embedded frame: {selected.frameUrl}</p>}</Field>
          {selected.kind === "fill" && <Field><FieldLabel htmlFor="browser-value">New value</FieldLabel><Textarea id="browser-value" maxLength={10000} value={value} onChange={event => setValue(event.target.value)} /></Field>}
          {selected.kind === "select" && <Field><FieldLabel htmlFor="browser-choice">Choose an option</FieldLabel><select id="browser-choice" className="work-select" value={value} onChange={event => setValue(event.target.value)}>{selected.options.map(option => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}</select></Field>}
          {selected.kind === "upload" && <Field><FieldLabel>Files for this page</FieldLabel><p className="records-note">{selected.multiple ? "Up to eight files" : "One file"}, 4 MB total. {selected.accept ? `The page requests ${selected.accept}.` : ""} Selected bytes are kept for ten minutes.</p><Button variant="outline" disabled={busy} onClick={() => void chooseFiles()}><Upload data-icon="inline-start" />Choose {selected.multiple ? "files" : "file"}</Button>{upload && <ul className="browser-upload-files">{upload.files.map((file, index) => <li key={`${file.sha256}-${index}`}><strong>{file.name}</strong><span>{file.size.toLocaleString()} bytes</span><code>SHA-256 {file.sha256}</code></li>)}</ul>}<p className="records-note">This action assigns the selected files. Check the page after any form submission.</p></Field>}
          {selected.kind === "click" && <Field><FieldLabel htmlFor="browser-popup">Expected popup address (optional)</FieldLabel><Input id="browser-popup" type="url" value={popupUrl} onChange={event=>setPopupUrl(event.target.value)} placeholder="https://example.com/new-window"/><p className="records-note">Leave empty to block popups. Review can open this exact address in a separate browser window. Pages that require communication with their opener need manual use.</p></Field>}
          <Button variant="outline" disabled={busy || (selected.kind === "upload" && !upload)} onClick={() => void stage()}><MousePointerClick data-icon="inline-start" />Review {selected.kind}</Button><p className="records-note">Each page snapshot can be used for one action. Page changes require a fresh review.</p>
        </FieldGroup> : <p className="records-note">Choose a control from the list.</p>}</WorkspaceCardContent></WorkspaceCard>
      </div>
      {Boolean(snapshot.frames?.length) && <WorkspaceCard><WorkspaceCardHeader><h3>Embedded frames</h3><p>Readable frames are included above. Frames from another site must be inspected in their own window or used manually.</p></WorkspaceCardHeader><WorkspaceCardContent><ul className="browser-upload-files">{snapshot.frames?.map(frame => <li key={frame.id}><strong>{frame.label} · {frame.status === "readable" ? "Controls included" : "Inspection unavailable"}</strong><span>{frame.url}</span>{frame.status !== "readable" && /^https?:\/\//.test(frame.url) && <Button variant="outline" disabled={busy} onClick={() => { setUrl(frame.url); setNotice("Frame address selected. Open browser to inspect this address in its own window.") }}><ExternalLink data-icon="inline-start" />Use frame address</Button>}</li>)}</ul></WorkspaceCardContent></WorkspaceCard>}
      <WorkspaceCard><WorkspaceCardHeader><h3>Download a file</h3><p>Review the exact address and saved filename. FRIDAY checks the completed bytes before showing a receipt.</p></WorkspaceCardHeader><WorkspaceCardContent><FieldGroup><Field><FieldLabel htmlFor="browser-download-url">Download address</FieldLabel><Input id="browser-download-url" type="url" value={downloadUrl} onChange={event=>setDownloadUrl(event.target.value)} placeholder="https://example.com/report.pdf"/></Field><Field><FieldLabel htmlFor="browser-download-name">Saved filename</FieldLabel><Input id="browser-download-name" value={downloadName} onChange={event=>setDownloadName(event.target.value)} maxLength={180}/></Field><Button variant="outline" disabled={busy || !downloadUrl.trim() || !downloadName.trim()} onClick={()=>void stageDownload()}>Review download</Button><p className="records-note">Up to 16 MB, 30 seconds. Files go into FRIDAY’s downloads folder and are never opened automatically. Read again before another action.</p></FieldGroup></WorkspaceCardContent></WorkspaceCard>
      {Boolean(snapshot.activity?.length) && <WorkspaceCard><WorkspaceCardHeader><h3>Browser results</h3><p>Recent popup and download evidence for this window.</p></WorkspaceCardHeader><WorkspaceCardContent><ul className="browser-upload-files">{snapshot.activity?.slice().reverse().map((event,index)=><li key={index}><strong>{event.kind} · {event.status}</strong>{event.url&&<span>{event.url}</span>}{event.error&&<p role="status">{event.error}</p>}{event.sha256&&<code>SHA-256 {event.sha256}</code>}{event.path&&<span>{event.path}</span>}{event.kind==="download"&&event.status==="blocked"&&event.url&&<Button variant="outline" disabled={busy} onClick={()=>setDownloadUrl(event.url || "")}>Use download address</Button>}{event.kind==="popup"&&event.status==="blocked"&&event.url&&<Button variant="outline" disabled={busy || selected?.kind!=="click"} onClick={()=>setPopupUrl(event.url || "")}>Use popup address</Button>}</li>)}</ul></WorkspaceCardContent></WorkspaceCard>}
      <WorkspaceCard><WorkspaceCardHeader><h3>Page text</h3><p>The text FRIDAY can use as a source.</p></WorkspaceCardHeader><WorkspaceCardContent><pre className="browser-page-text">{snapshot.text || "This page has no readable text yet."}</pre></WorkspaceCardContent></WorkspaceCard>
    </> : <Empty><EmptyHeader><EmptyTitle>Start with the page you want to work on</EmptyTitle><EmptyDescription>Open a page, complete any sign-in in its window, then return here and read it. Browser failures are shown here with their actual error.</EmptyDescription></EmptyHeader></Empty>}
  </section>
}
export default BrowserTab
