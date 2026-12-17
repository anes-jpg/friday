import { useEffect, useRef, useState } from "react"
import { Download, FolderOpen, Package, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { downloadBlob } from "@/lib/creative/archive"
import { importLocalMockupFiles, listLocalMockupTemplates, readLocalMockupTemplate, removeLocalMockupTemplate, saveLocalMockupTemplates } from "@/lib/local-mockup-templates"
import { checkMockupSignal, type LocalMockupTemplate } from "@/lib/mockup-template-files"

export function LocalMockupLibrary({ locked, hasArtwork, onPrepare, incomingFiles }: { locked: boolean; hasArtwork: boolean; onPrepare: (template: LocalMockupTemplate) => void; incomingFiles?: File[] }) {
  const [templates, setTemplates] = useState<LocalMockupTemplate[]>([]), [selected, setSelected] = useState("")
  const [busy, setBusy] = useState(false), [importing, setImporting] = useState(false), [notice, setNotice] = useState(""), [error, setError] = useState("")
  const input = useRef<HTMLInputElement>(null), operation = useRef<AbortController | null>(null), alive = useRef(false)
  const incoming = useRef<File[] | undefined>(undefined)
  const current = templates.find(item => item.id === selected) || templates[0]
  const refresh = async () => { const items = await listLocalMockupTemplates(); if (alive.current) setTemplates(items) }
  useEffect(() => {
    alive.current = true
    void refresh().catch(failure => { if (alive.current) setError(String(failure)) })
    return () => { alive.current = false; operation.current?.abort() }
  }, [])
  const run = async (work: (signal: AbortSignal) => Promise<string>, isImport = false) => {
    if (locked || operation.current) return
    const controller = new AbortController()
    operation.current = controller; setBusy(true); setImporting(isImport); setError(""); setNotice("")
    try { const message = await work(controller.signal); checkMockupSignal(controller.signal); if (alive.current) setNotice(message) }
    catch (failure) { if (alive.current) { if (controller.signal.aborted) setNotice("Import cancelled. Previously saved templates were kept."); else setError(failure instanceof Error ? failure.message : String(failure)) } }
    finally { if (operation.current === controller) operation.current = null; if (alive.current) { setBusy(false); setImporting(false) } }
  }
  const importFiles = (files: File[]) => void run(async signal => {
    setNotice("Reading your local templates…")
    const checked = await importLocalMockupFiles(files, signal, name => { if (alive.current && !signal.aborted) setNotice("Checking " + name + "…") })
    await saveLocalMockupTemplates(checked, signal)
    checkMockupSignal(signal)
    await refresh()
    if (alive.current && checked[0]) setSelected(checked[0].template.id)
    return checked.length + " PSD templates checked and saved locally. Identical files use one library entry."
  }, true)
  useEffect(() => {
    if (!locked && !operation.current && incomingFiles?.length && incoming.current !== incomingFiles) { incoming.current = incomingFiles; importFiles(incomingFiles) }
  }, [incomingFiles, locked])
  return <section className="local-mockup-library" aria-label="Your downloaded mockups" aria-busy={busy}>
    <header><div><strong>Your downloaded mockups</strong><p>Import the original PSDs or their ZIP once. Keep every scene here, then export a working kit with the selected PSD and your brand artwork.</p></div><span>{templates.length}/24 local templates</span></header>
    <div className="local-mockup-actions">
      <input ref={input} type="file" multiple accept=".psd,.zip" className="sr-only" aria-label="Choose local PSD templates or ZIP" disabled={locked || busy} onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ""; if (files.length) importFiles(files) }} />
      <button type="button" className="local-mockup-drop" disabled={locked || busy} onClick={() => input.current?.click()} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); event.stopPropagation(); const files = Array.from(event.dataTransfer.files); if (files.length) importFiles(files) }}><FolderOpen size={20} /><strong>Add a PSD scene</strong><span>Drop PSDs or their ZIP here, or click this label.</span></button>
      {busy && importing && <Button type="button" variant="outline" onClick={() => operation.current?.abort()}>Cancel import</Button>}
      {error && <Button type="button" variant="ghost" disabled={locked || busy} onClick={() => void run(async () => { await refresh(); return "Local library refreshed." })}>Retry library</Button>}
    </div>
    {templates.length > 0 && <>
      <label>Saved PSD scene<select aria-label="Saved PSD scene" value={current?.id || ""} disabled={locked || busy} onChange={event => setSelected(event.target.value)}>{templates.map(item => <option key={item.id} value={item.id}>{item.name} · {item.width} × {item.height}</option>)}</select></label>
      {current && <div className="local-mockup-selection"><span>{current.width} × {current.height} · {(current.bytes / 1024 / 1024).toFixed(1)} MiB · {current.depth}-bit PSD</span><div className="local-mockup-actions">
        <Button type="button" variant="outline" disabled={locked || busy || !hasArtwork} onClick={() => onPrepare(current)}><Package size={16} />Export working mockup kit</Button>
        <Button type="button" variant="outline" disabled={locked || busy} onClick={() => void run(async signal => { const file = await readLocalMockupTemplate(current.id, signal); checkMockupSignal(signal); downloadBlob(file.blob, "mockup-" + current.id.slice(0, 12) + ".psd"); return "Original PSD downloaded. Open it in your PSD editor." })}><Download size={16} />Download selected PSD</Button>
        <Button type="button" variant="ghost" disabled={locked || busy} onClick={() => void run(async () => { await removeLocalMockupTemplate(current.id); await refresh(); return "Template removed from this library. Your downloaded source file is unchanged." })}><X size={16} />Remove from library</Button>
      </div></div>}
    </>}
    {!hasArtwork && templates.length > 0 && <p>Add an original logo or artwork in Board details to prepare a working kit.</p>}
    {notice && <p role="status">{notice}</p>}{error && <p role="alert">{error}</p>}
    <small>Stored on this device, shared across projects. ZIPs up to 256 MiB; PSDs up to 128 MiB; library limit 512 MiB. Edit smart objects in a PSD editor, then import the finished images below. Working kits are for your own editing; source templates stay out of client image exports.</small>
  </section>
}
