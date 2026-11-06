import { useEffect, useRef, useState } from "react"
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
  const [mode, setMode] = useState("preview")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [selection, setSelection] = useState("")
  const editor = useRef<HTMLTextAreaElement>(null)
  const dirty = document.content !== document.saved
  const save = async () => {
    if (!document.path) { downloadDocument(document); return }
    setBusy(true); setError("")
    try {
      const bytes = await invokeCommand<number[]>("workbench_read_bytes", { path: document.path })
      const disk = new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes))
      if (disk !== document.saved && disk !== document.content) throw new Error("The file changed on disk. Download your draft, then reopen the file to review those changes before saving.")
      if (disk === document.content) { useWorkbench.getState().update(document.id, { saved: disk }); return }
      await requestFileAction(`Save ${document.title}`, "fs.write", { path: document.path, content: document.content }, document.projectId)
    } catch (failure) { setError(String(failure)) }
    finally { setBusy(false) }
  }
  const verifySaved = async () => {
    setError("")
    try {
      const bytes = await invokeCommand<number[]>("workbench_read_bytes", { path: document.path })
      const disk = new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes))
      if (disk !== document.content) throw new Error("Disk content differs from this draft. Review the pending action in AI work; your draft is retained.")
      useWorkbench.getState().update(document.id, { saved: disk })
    } catch (failure) { setError(String(failure)) }
  }
  const attach = async () => { try { await attachDocument(document, selection); setError("") } catch (failure) { setError(String(failure)) } }
  const editablePreview = ["markdown", "openui", "data"].includes(document.kind)
  return <div className="wb-document" onKeyDown={event => { if ((event.ctrlKey || event.metaKey) && event.key === "s") { event.preventDefault(); void save() } }}>
    <div className="wb-file-actions">
      <span title={document.path}>{document.path || "Imported document"}{dirty ? " · Unsaved draft" : ""}</span>
      {editablePreview && <Tabs value={mode} onValueChange={setMode}><TabsList><TabsTrigger value="preview">Preview</TabsTrigger><TabsTrigger value="source">Source</TabsTrigger></TabsList></Tabs>}
      {!document.readOnly && <>
        <Button size="icon-sm" variant="ghost" title={selection ? "Attach selection" : "Attach to next request"} aria-label={selection ? "Attach selection" : "Attach file to next request"} onClick={() => void attach()}><Paperclip /></Button>
        <Button size="icon-sm" variant="ghost" title="Download draft" aria-label="Download draft" onClick={() => downloadDocument(document)}><Download /></Button>
        <Button size="sm" variant="outline" disabled={busy || (Boolean(document.path) && !dirty)} onClick={() => void save()}><Save />{busy ? "Preparing…" : document.path ? "Review save" : "Download"}</Button>
        {document.path && dirty && <Button size="icon-sm" variant="ghost" title="Check approved save on disk" aria-label="Check approved save on disk" onClick={() => void verifySaved()}><RotateCcw /></Button>}
      </>}
    </div>
    {error && <p role="alert" className="wb-error">{error}</p>}
    {document.readOnly ? <MediaPreview document={document} /> : mode === "preview" && document.kind === "openui" ? <div className="wb-preview"><IntelligentUIRenderer code={document.content} /></div> : mode === "preview" && document.kind === "data" ? <div className="wb-preview wb-markdown"><DataPreview document={document} /></div> : mode === "preview" && document.kind === "markdown" ? <div className="wb-preview wb-markdown"><ReactMarkdown remarkPlugins={[remarkGfm]}>{document.content}</ReactMarkdown></div> : <textarea ref={editor} aria-label={`Edit ${document.title}`} className="wb-editor" spellCheck={false} value={document.content} onChange={event => useWorkbench.getState().update(document.id, { content: event.target.value })} onSelect={() => { const element = editor.current; if (element) setSelection(element.value.slice(element.selectionStart, element.selectionEnd)) }} />}
  </div>
}

export function FilePane({ pane, children }: { pane: "main" | "side"; children?: React.ReactNode }) {
  const documents = useWorkbench(s => s.documents)
  const selectedId = useWorkbench(s => pane === "main" ? s.mainId : s.sideId)
  const [closing, setClosing] = useState<string | null>(null)
  const [dropError, setDropError] = useState("")
  const files = documents.filter(d => d.pane === pane).sort((a, b) => Number(b.pinned) - Number(a.pinned))
  const selected = files.find(d => d.id === selectedId)
  return <section className="wb-file-pane" data-workbench-pane={pane} aria-label={`${pane === "main" ? "Main" : "Split"} file pane`} onDragOver={event => { event.preventDefault() }} onDrop={event => {
    event.preventDefault(); event.stopPropagation()
    const tabId = event.dataTransfer.getData("application/friday-tab")
    if (tabId) { useWorkbench.getState().move(tabId, pane); return }
    void (async () => { try { for (const file of Array.from(event.dataTransfer.files)) await openBrowserFile(file, pane) } catch (failure) { setDropError(String(failure)) } })()
  }}>
    {files.length > 0 && <div className="wb-file-tabs" role="tablist" aria-label={`${pane} files`}>
      <button type="button" aria-label={`Maximize ${pane} pane`} onClick={() => useWorkbench.getState().configure({ maximized: useWorkbench.getState().layout.maximized === pane ? "none" : pane })}><Maximize2 size={12} /></button>
      {pane === "main" && <button type="button" role="tab" aria-selected={!selected} onClick={() => useWorkbench.getState().select("main", null)}>Workspace</button>}
      {files.map(file => <div className="wb-tab" key={file.id} draggable onDragStart={event => event.dataTransfer.setData("application/friday-tab", file.id)}>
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
