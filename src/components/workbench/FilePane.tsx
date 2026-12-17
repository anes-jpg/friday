import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react"
import { useActiveTabStrip } from "./useActiveTabStrip"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { Pin, X, ArrowLeftRight, Download, Paperclip, Save, RotateCcw, Maximize2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { IntelligentUIRenderer } from "@/components/intelligent-ui/IntelligentUIRenderer"
import { useWorkbench, type WorkbenchDocument } from "@/lib/workbench"
import { attachDocument, downloadDocument, openBrowserFile, requestFileAction } from "@/lib/workbench-files"
import { invokeCommand } from "@/lib/ipc"
import { parseDelimited } from "@/lib/file-preview"
import "@/styles/document-workbench.css"

const MarkdownDocumentEditor = lazy(() => import("./MarkdownDocumentEditor"))

function MediaPreview({ document }: { document: WorkbenchDocument }) {
  const [url, setUrl] = useState("")
  const [error, setError] = useState("")
  useEffect(() => {
    let active = true
    let objectUrl = ""
    const read = document.path ? invokeCommand<number[]>("workbench_read_bytes", { path: document.path }) : Promise.resolve(Array.from(atob(document.content.split(",")[1] || ""), char => char.charCodeAt(0)))
    void read.then(bytes => {
      if (!active) return
      if (document.kind === "pdf" && new TextDecoder().decode(new Uint8Array(bytes.slice(0, 5))) !== "%PDF-") throw new Error("This file does not contain a valid PDF header.")
      objectUrl = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: document.kind === "pdf" ? "application/pdf" : `image/${document.title.split(".").at(-1)?.replace("jpg", "jpeg")}` }))
      setUrl(objectUrl)
    }).catch(failure => { if (active) setError(String(failure)) })
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [document.path, document.kind, document.title, document.content])
  if (error) return <p role="alert">{error}</p>
  if (!url) return <p role="status">Opening preview…</p>
  return document.kind === "pdf" ? <object className="wb-pdf" data={url} type="application/pdf" aria-label={document.title}><p>PDF preview is unavailable in this browser. <a href={url} download={document.title}>Download PDF</a></p></object> : <img className="wb-image" src={url} alt={document.title} onError={() => setError("This image could not be decoded.")} />
}

function DataPreview({ document }: { document: WorkbenchDocument }) {
  try {
    if (/\.json$/i.test(document.title)) return <pre>{JSON.stringify(JSON.parse(document.content), null, 2)}</pre>
    const rows = parseDelimited(document.content, /\.tsv$/i.test(document.title) ? "\t" : ",")
    return <><p>Preview: first 200 rows.</p><table><thead><tr>{rows[0]?.map((cell, index) => <th key={index}>{cell}</th>)}</tr></thead><tbody>{rows.slice(1).map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column}>{cell}</td>)}</tr>)}</tbody></table></>
  } catch (failure) { return <p role="alert" className="wb-error">{String(failure)} Open Source to inspect the file.</p> }
}

export function DocumentView({ document }: { document: WorkbenchDocument }) {
  const [mode, setMode] = useState(document.kind === "markdown" ? "document" : "preview")
  const [error, setError] = useState("")
  const [sourceNotice, setSourceNotice] = useState("")
  const [busy, setBusy] = useState(false)
  const [selection, setSelection] = useState("")
  const selectionDraft = useRef({ text: "", content: "" })
  const editor = useRef<HTMLTextAreaElement>(null)
  const operationPending = useRef(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => { if (selectionDraft.current.content !== document.content) { selectionDraft.current = { text: "", content: document.content }; setSelection("") } }, [document.content])
  const dirty = document.content !== document.saved

  const currentDocument = () => {
    const current = useWorkbench.getState().documents.find(candidate => candidate.id === document.id)
    if (!mounted.current || !current || current.path !== document.path || current.projectId !== document.projectId || current.kind !== document.kind || current.readOnly) throw new Error("This document is no longer open for editing. Its draft has been retained.")
    return current
  }
  const checkSnapshot = (snapshot: WorkbenchDocument, requireDraft = true) => {
    const current = currentDocument()
    if (current.saved !== snapshot.saved || (requireDraft && current.content !== snapshot.content)) throw new Error("The draft changed while preparing this action. Review the current draft and try again.")
    return current
  }
  const beginOperation = () => {
    if (operationPending.current || document.readOnly) return false
    operationPending.current = true
    setBusy(true); setError("")
    return true
  }
  const finishOperation = () => { operationPending.current = false; if (mounted.current) setBusy(false) }
  const reportError = (failure: unknown) => { if (mounted.current) setError(String(failure)) }
  const save = async () => {
    if (!beginOperation()) return
    try {
      const snapshot = currentDocument()
      if (!snapshot.path) { downloadDocument(snapshot); return }
      if (snapshot.content === snapshot.saved) return
      const bytes = await invokeCommand<number[]>("workbench_read_bytes", { path: snapshot.path })
      const disk = new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes))
      checkSnapshot(snapshot)
      if (disk !== snapshot.saved && disk !== snapshot.content) throw new Error("The file changed on disk. Download your draft, then reopen the file to review those changes before saving.")
      if (disk === snapshot.content) { useWorkbench.getState().update(snapshot.id, { saved: disk }); return }
      await requestFileAction(`Save ${snapshot.title}`, "fs.write", { path: snapshot.path, content: snapshot.content }, snapshot.projectId)
    } catch (failure) { reportError(failure) }
    finally { finishOperation() }
  }
  const verifySaved = async () => {
    if (!beginOperation()) return
    try {
      const snapshot = currentDocument()
      if (!snapshot.path) return
      const bytes = await invokeCommand<number[]>("workbench_read_bytes", { path: snapshot.path })
      const disk = new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes))
      checkSnapshot(snapshot, false)
      if (disk !== snapshot.content) throw new Error("Disk content differs from this draft. Review the pending action in AI work; your draft is retained.")
      // A newer edit stays dirty relative to the exact draft verified on disk.
      useWorkbench.getState().update(snapshot.id, { saved: disk })
    } catch (failure) { reportError(failure) }
    finally { finishOperation() }
  }
  const attach = async () => {
    if (!beginOperation()) return
    try {
      const snapshot = currentDocument()
      await attachDocument(snapshot, selectionDraft.current.content === snapshot.content ? selectionDraft.current.text : "")
    }
    catch (failure) { reportError(failure) }
    finally { finishOperation() }
  }
  const download = () => { try { downloadDocument(currentDocument()); setError("") } catch (failure) { reportError(failure) } }
  const captureSelection = useCallback((text: string) => {
    const current = useWorkbench.getState().documents.find(candidate => candidate.id === document.id)
    if (!current || current.path !== document.path || current.projectId !== document.projectId) return
    selectionDraft.current = { text, content: current.content }
    setSelection(text)
  }, [document.id, document.path, document.projectId])
  const changeMode = (next: string) => { selectionDraft.current.text = ""; setSelection(""); setSourceNotice(""); setMode(next) }
  const showSource = useCallback((reason: string) => { selectionDraft.current.text = ""; setSelection(""); setSourceNotice(reason); setMode("source") }, [])
  const editablePreview = ["markdown", "openui", "data"].includes(document.kind)
  return <div className="wb-document" data-friday-context-kind="document" data-friday-context-name={document.title} data-friday-context-path={document.path} data-friday-context-project-id={document.projectId} data-friday-context-document-id={document.id} data-friday-context-document-kind={document.kind} data-friday-context-pinned={document.pinned} onKeyDown={event => { if ((event.ctrlKey || event.metaKey) && event.key === "s") { event.preventDefault(); void save() } }}>
    <div className="wb-file-actions">
      <span title={document.path}>{document.path || "Imported document"}{dirty ? " · Unsaved draft" : ""}</span>
      {editablePreview && <Tabs value={mode} onValueChange={changeMode}><TabsList aria-label="Document view">{document.kind === "markdown" && <TabsTrigger value="document">Document</TabsTrigger>}<TabsTrigger value="preview">Preview</TabsTrigger><TabsTrigger value="source">Source</TabsTrigger></TabsList></Tabs>}
      {!document.readOnly && <>
        <Button size="icon-sm" variant="ghost" disabled={busy} title={selection ? "Attach selection" : "Attach to next request"} aria-label={selection ? "Attach selection" : "Attach file to next request"} onClick={() => void attach()}><Paperclip /></Button>
        <Button size="icon-sm" variant="ghost" title="Download draft" aria-label="Download draft" onClick={download}><Download /></Button>
        <Button size="sm" variant="outline" disabled={busy || (Boolean(document.path) && !dirty)} onClick={() => void save()}><Save />{busy ? "Preparing…" : document.path ? "Review save" : "Download"}</Button>
        {document.path && dirty && <Button size="icon-sm" variant="ghost" disabled={busy} title="Check approved save on disk" aria-label="Check approved save on disk" onClick={() => void verifySaved()}><RotateCcw /></Button>}
      </>}
    </div>
    {error && <p role="alert" className="wb-error">{error}</p>}
    {sourceNotice && <p role="status" className="wb-document-notice">{sourceNotice} Your original source is preserved below.</p>}
    {document.readOnly ? <MediaPreview document={document} /> : mode === "document" && document.kind === "markdown" ? <Suspense fallback={<p role="status" className="wb-document-notice">Opening document editor…</p>}><MarkdownDocumentEditor document={document} onSelection={captureSelection} onUnsupported={showSource} /></Suspense> : mode === "preview" && document.kind === "openui" ? <div className="wb-preview"><IntelligentUIRenderer code={document.content} /></div> : mode === "preview" && document.kind === "data" ? <div className="wb-preview wb-markdown"><DataPreview document={document} /></div> : mode === "preview" && document.kind === "markdown" ? <div className="wb-preview wb-markdown"><ReactMarkdown remarkPlugins={[remarkGfm]}>{document.content}</ReactMarkdown></div> : <textarea ref={editor} aria-label={`Edit ${document.title}`} className="wb-editor" spellCheck={false} value={document.content} onChange={event => { try { const current = currentDocument(); useWorkbench.getState().update(current.id, { content: event.target.value }); selectionDraft.current.text = ""; setSelection("") } catch (failure) { reportError(failure) } }} onSelect={() => { const element = editor.current; if (element) captureSelection(element.value.slice(element.selectionStart, element.selectionEnd)) }} />}
  </div>
}

export function FilePane({ pane, children, overview = false }: { pane: "main" | "side"; children?: React.ReactNode; overview?: boolean }) {
  const documents = useWorkbench(s => s.documents)
  const selectedId = useWorkbench(s => pane === "main" ? s.mainId : s.sideId)
  const [closing, setClosing] = useState<string | null>(null)
  const [dropError, setDropError] = useState("")
  const files = documents.filter(d => d.pane === pane).sort((a, b) => Number(b.pinned) - Number(a.pinned))
  useEffect(() => {
    const requestClose = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail
      if (typeof detail !== "object" || detail === null) return
      const documentId = (detail as Record<string, unknown>).documentId
      if (typeof documentId !== "string") return
      const current = useWorkbench.getState().documents.find(document => document.id === documentId)
      if (!current || current.pane !== pane) return
      if (!useWorkbench.getState().close(documentId)) setClosing(documentId)
    }
    window.addEventListener("friday:close-workbench-tab", requestClose)
    return () => window.removeEventListener("friday:close-workbench-tab", requestClose)
  }, [pane])
  const selected = overview ? undefined : files.find(d => d.id === selectedId)
  const tabs = useActiveTabStrip<HTMLDivElement>(overview || !files.length ? undefined : selected?.id ?? null)
  return <section className="wb-file-pane" data-workbench-pane={pane} aria-label={`${pane === "main" ? "Main" : "Split"} file pane`} onDragOver={event => { event.preventDefault() }} onDrop={event => {
    event.preventDefault(); event.stopPropagation()
    const tabId = event.dataTransfer.getData("application/friday-tab")
    if (tabId) { useWorkbench.getState().move(tabId, pane); return }
    void (async () => { try { for (const file of Array.from(event.dataTransfer.files)) await openBrowserFile(file, pane) } catch (failure) { setDropError(String(failure)) } })()
  }}>
    {!overview && files.length > 0 && <div ref={tabs} className="wb-file-tabs" role="tablist" aria-label={`${pane} files`}>
      <button type="button" aria-label={`Maximize ${pane} pane`} onClick={() => useWorkbench.getState().configure({ maximized: useWorkbench.getState().layout.maximized === pane ? "none" : pane })}><Maximize2 size={12} /></button>
      {pane === "main" && <button type="button" role="tab" aria-selected={!selected} onClick={() => useWorkbench.getState().select("main", null)}>Workspace</button>}
      {files.map(file => <div className="wb-tab" key={file.id} draggable data-friday-context-kind="document" data-friday-context-name={file.title} data-friday-context-path={file.path} data-friday-context-project-id={file.projectId} data-friday-context-document-id={file.id} data-friday-context-document-kind={file.kind} data-friday-context-pinned={file.pinned} onDragStart={event => event.dataTransfer.setData("application/friday-tab", file.id)}>
        <button type="button" role="tab" aria-selected={selectedId === file.id} onClick={() => useWorkbench.getState().select(pane, file.id)} title={file.path || file.title}>{file.pinned && <Pin size={12} />}{file.title}{file.content !== file.saved && " •"}</button>
        <button type="button" title={file.pinned ? "Unpin tab" : "Pin tab"} aria-label={`${file.pinned ? "Unpin" : "Pin"} ${file.title}`} onClick={() => useWorkbench.getState().update(file.id, { pinned: !file.pinned })}><Pin size={12} /></button>
        <button type="button" title="Move to other pane" aria-label={`Move ${file.title} to other pane`} onClick={() => useWorkbench.getState().move(file.id, pane === "main" ? "side" : "main")}><ArrowLeftRight size={12} /></button>
        <button type="button" aria-label={`Close ${file.title}`} onClick={() => { if (!useWorkbench.getState().close(file.id)) setClosing(file.id) }}><X size={12} /></button>
      </div>)}
    </div>}
    {dropError && <p className="wb-error" role="alert">{dropError}</p>}
    {selected && <DocumentView key={selected.id} document={selected} />}
    <div className="wb-route-host" hidden={Boolean(selected)}>{children}</div>
    <Dialog open={Boolean(closing)} onOpenChange={open => { if (!open) setClosing(null) }}><DialogContent><DialogHeader><DialogTitle>Keep this draft?</DialogTitle><DialogDescription>The file has unsaved changes. Keep editing or close the tab. A closed draft can be reopened from the workspace toolbar.</DialogDescription></DialogHeader><Button onClick={() => setClosing(null)}>Keep editing</Button><Button variant="outline" onClick={() => { if (closing) useWorkbench.getState().close(closing, true); setClosing(null) }}>Close and keep in recent tabs</Button></DialogContent></Dialog>
  </section>
}
