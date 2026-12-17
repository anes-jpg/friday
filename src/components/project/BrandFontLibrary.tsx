import { useEffect, useId, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { filterFontFamilies, readFontCatalog, type FontCatalog, type LibraryFamily, type LibraryFont } from "@/lib/font-library"
import { previewLibraryFont } from "@/lib/font-preview"

export function BrandFontLibrary({ disabled, onChoose }: { disabled: boolean; onChoose: (role: "customFont" | "supportingFont", family: LibraryFamily, font: LibraryFont) => void }) {
  const countId = useId()
  const [catalog, setCatalog] = useState<FontCatalog | null>(null), [error, setError] = useState(""), [retry, setRetry] = useState(0)
  const [query, setQuery] = useState(""), [subset, setSubset] = useState("all"), [selected, setSelected] = useState(""), [file, setFile] = useState("")
  const canvas = useRef<HTMLCanvasElement>(null), preview = useRef<AbortController | null>(null), releasePreview = useRef<(() => void) | null>(null)
  const [previewKey, setPreviewKey] = useState(""), [previewError, setPreviewError] = useState(""), [previewBusy, setPreviewBusy] = useState(false)
  useEffect(() => {
    const abort = new AbortController()
    setCatalog(null); setError("")
    void readFontCatalog(abort.signal).then(value => { if (!abort.signal.aborted) setCatalog(value) }).catch(failure => { if (!abort.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure)) })
    return () => { abort.abort() }
  }, [retry])
  const families = filterFontFamilies(catalog?.families || [], query, subset)
  const family = families.find(item => item.id === selected) || families[0]
  const font = family?.fonts.find(item => item.file === file) || family?.fonts.find(item => /regular/i.test(item.style)) || family?.fonts[0]
  const selectionKey = family && font ? `${family.id}/${font.file}/${font.sha256}` : ""
  useEffect(() => {
    setPreviewKey(""); setPreviewError(""); setPreviewBusy(false)
    return () => { preview.current?.abort(); preview.current = null; releasePreview.current?.(); releasePreview.current = null }
  }, [selectionKey])
  const showPreview = async () => {
    if (disabled || previewBusy || !canvas.current || !family || !font) return
    preview.current?.abort(); releasePreview.current?.(); releasePreview.current = null
    const abort = new AbortController(); preview.current = abort
    setPreviewKey(""); setPreviewError(""); setPreviewBusy(true)
    try {
      const dispose = await previewLibraryFont(canvas.current, family, font, abort.signal)
      if (abort.signal.aborted || preview.current !== abort) { dispose(); return }
      releasePreview.current = dispose; setPreviewKey(selectionKey)
    } catch (failure) { if (!abort.signal.aborted && preview.current === abort) setPreviewError(failure instanceof Error ? failure.message : String(failure)) }
    finally { if (!abort.signal.aborted && preview.current === abort) setPreviewBusy(false) }
  }
  return <section className="flex min-w-0 flex-col gap-4" aria-label="Installed font collection">
    <p className="service-hint">Choose a licensed original for this board. Fonts load when selected and remain with the project.</p>
    {!catalog && !error && <p role="status">Reading the local font collection…</p>}
    {error && <><p role="alert" className="project-error">{error}</p><Button type="button" variant="outline" disabled={disabled} onClick={() => setRetry(value => value + 1)}>Refresh font collection</Button></>}
    {catalog && <>
      <p className="service-hint">{catalog.families.length} families · {catalog.families.reduce((total, item) => total + item.fonts.length, 0)} font files · Open Font License</p>
      <label className="flex flex-col gap-2">Search fonts<Input value={query} maxLength={120} onChange={event => setQuery(event.target.value)} placeholder="Family, style or script" /></label>
      <label className="flex flex-col gap-2">Writing system<select aria-label="Writing system" value={subset} onChange={event => setSubset(event.target.value)}><option value="all">All writing systems</option><option value="arabic">Arabic</option><option value="latin">Latin / French</option><option value="cyrillic">Cyrillic</option><option value="greek">Greek</option><option value="devanagari">Devanagari</option></select></label>
      <label className="flex flex-col gap-2">Font family<select aria-label="Font family" size={7} value={family?.id || ""} onChange={event => { setSelected(event.target.value); setFile("") }} aria-describedby={countId}>{families.map(item => <option key={item.id} value={item.id}>{item.name} · {item.fonts.length} files</option>)}</select></label>
      <p id={countId} className="service-hint">{families.length} matching families</p>
      {!family && <p role="status">No fonts match this search.</p>}
      {family && font && <>
        <label className="flex flex-col gap-2">Font style<select aria-label="Font style" value={font.file} onChange={event => setFile(event.target.value)}>{family.fonts.map(item => <option key={item.file} value={item.file}>{item.style} · {item.fullName}</option>)}</select></label>
        <p className="service-hint">{family.category.replaceAll("_", " ").toLowerCase()} · {(font.bytes / 1024).toFixed(0)} KB · original TTF</p>
        <div className="flex flex-wrap gap-2"><Button type="button" variant="ghost" disabled={disabled || previewBusy} onClick={() => void showPreview()}>{previewBusy ? "Preparing preview…" : "Preview selected font"}</Button>{previewBusy && <Button type="button" variant="ghost" onClick={() => { preview.current?.abort(); setPreviewBusy(false) }}>Cancel font preview</Button>}</div>
        <canvas ref={canvas} width={640} height={208} hidden={previewKey !== selectionKey || !previewKey} className="w-full rounded-xl border border-[var(--color-edge)]" aria-label={`${family.name} ${font.style} font specimen`} />
        {previewError && <p role="alert" className="project-error">{previewError}</p>}
        <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" disabled={disabled} onClick={() => onChoose("customFont", family, font)}>Use as primary</Button><Button type="button" variant="outline" disabled={disabled} onClick={() => onChoose("supportingFont", family, font)}>Use as supporting</Button></div>
      </>}
    </>}
  </section>
}
