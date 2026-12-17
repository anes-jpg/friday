import { useEffect, useRef, useState } from "react"
import { ArrowDownToLine, ArrowUpRight, Download, FileImage, Package, Upload, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { BrandBoard, BrandBoardAsset } from "@/lib/brand-board"
import { loadBrandAsset, sanitizeBrandSvg } from "@/lib/brand-board-assets"
import type { RealMockupSource } from "@/lib/brand-mockup-kit"
import { REAL_MOCKUP_SOURCES } from "@/lib/brand-mockup-sources"
import { isDesktop } from "@/lib/ipc"
import { LocalMockupLibrary } from "./LocalMockupLibrary"
import type { LocalMockupTemplate } from "@/lib/mockup-template-files"

export function ApplicationPreview({ namespace, asset }: { namespace: string; asset: BrandBoardAsset }) {
  const [preview, setPreview] = useState<{ url?: string; error?: string }>({})
  useEffect(() => {
    const controller = new AbortController()
    let url = ""
    setPreview({})
    void loadBrandAsset(namespace, asset, controller.signal).then(async blob => {
      const image = asset.mime === "image/svg+xml" ? new Blob([sanitizeBrandSvg(await blob.text())], { type: asset.mime }) : blob
      if (controller.signal.aborted) return
      url = URL.createObjectURL(image)
      setPreview({ url })
    }).catch(failure => { if (!controller.signal.aborted) setPreview({ error: failure instanceof Error ? failure.message : String(failure) }) })
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url) }
  }, [namespace, asset.id, asset.sha256, asset.bytes, asset.mime])
  if (preview.error) return <div className="real-mockup-thumbnail-message"><FileImage size={24} /><span>Preview unavailable</span><small>{preview.error}</small></div>
  return preview.url ? <img src={preview.url} alt={asset.name} onError={() => setPreview({ error: "Reimport the original image to restore this preview." })} /> : <div className="real-mockup-thumbnail-message"><FileImage size={24} /><span>Loading original…</span></div>
}

/** Source and result workflow, adapted from Watermelon file-upload-2 without its simulated upload states. */
export function RealMockupLibrary({ board, locked, onPrepare, onPrepareLocal, onImport, onOpen, onDownload, onRemove, onExportSet, onShowBoard }: {
  board: BrandBoard
  locked: boolean
  onPrepare: (source: RealMockupSource) => void
  onPrepareLocal: (template: LocalMockupTemplate) => void
  onImport: (files: File[]) => void
  onOpen: (url: string) => void
  onDownload: (asset: BrandBoardAsset) => void
  onRemove: (asset: BrandBoardAsset) => void
  onExportSet: () => void
  onShowBoard: () => void
}) {
  const [selectedId, setSelectedId] = useState(REAL_MOCKUP_SOURCES[0]?.id || "")
  const [dragging, setDragging] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const selected = REAL_MOCKUP_SOURCES.find(item => item.id === selectedId) || REAL_MOCKUP_SOURCES[0]
  const applications = board.applications || []
  const canImport = !locked && applications.length < 6 && board.assetImports < 128
  const hasArtwork = Boolean(board.logo || board.screenshot || board.texture)
  if (!selected) return null
  return <div className="real-mockup-library">
    <div className="real-mockup-heading"><div><span className="service-eyebrow">Resource Boy collection</span><h4>Start with a proper mockup.</h4><p>Real stationery, packaging and signage templates. Add your design in a PSD editor, then bring the finished image into your brand kit.</p></div><span className="service-status">PSD smart objects</span></div>
    <LocalMockupLibrary locked={locked} hasArtwork={hasArtwork} onPrepare={onPrepareLocal} />
    <div className="real-mockup-steps">
      <section className="real-mockup-source" aria-label="Choose a real mockup">
        <span className="real-mockup-step">01 · Choose your scene</span>
        <label>Template<select aria-label="Real mockup template" value={selected.id} disabled={locked} onChange={event => setSelectedId(event.target.value)}>{REAL_MOCKUP_SOURCES.map(item => <option key={item.id} value={item.id}>{item.category} · {item.title}</option>)}</select></label>
        <div className="real-mockup-source-description"><strong>{selected.title}</strong><p>{selected.description}</p><small>{selected.creator} · {selected.format}</small></div>
        <a className="real-mockup-link" href={locked ? undefined : selected.url} target="_blank" rel="noopener noreferrer" aria-disabled={locked} onClick={event => { if (locked) event.preventDefault(); else if (isDesktop) { event.preventDefault(); onOpen(selected.url) } }}>View & download template<ArrowUpRight size={16} /></a>
        <a className="real-mockup-license" href={locked ? undefined : selected.licenseUrl} target="_blank" rel="noopener noreferrer" aria-disabled={locked} onClick={event => { if (locked) event.preventDefault(); else if (isDesktop) { event.preventDefault(); onOpen(selected.licenseUrl) } }}>Creator’s license<ArrowUpRight size={12} /></a>
      </section>
      <section className="real-mockup-handoff" aria-label="Prepare mockup artwork">
        <span className="real-mockup-step">02 · Apply your identity</span>
        <Package size={28} strokeWidth={1.5} aria-hidden="true" />
        <strong>Your originals, ready to place.</strong>
        <p>The artwork kit includes your original logo and images, brand colors, type notes and the selected template’s editing instructions.</p>
        <Button type="button" variant="outline" disabled={locked || !hasArtwork} onClick={() => onPrepare(selected)}><Download size={16} />Export artwork kit</Button>
        {!hasArtwork && <small>Import a logo or image in Board details first.</small>}
        <small>Open the PSD in Photoshop or a compatible editor and replace its design smart objects. FRIDAY does not edit PSD layers.</small>
      </section>
      <section className="real-mockup-import" aria-label="Import finished mockups" data-dragging={dragging && canImport} onDragOver={event => { event.preventDefault(); if (canImport) setDragging(true) }} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }} onDrop={event => { event.preventDefault(); setDragging(false); if (canImport) onImport(Array.from(event.dataTransfer.files)) }}>
        <span className="real-mockup-step">03 · Bring it into the kit</span>
        <Upload size={28} strokeWidth={1.5} aria-hidden="true" />
        <strong>Drop your finished images here.</strong>
        <p>Keep the scene’s real lighting, texture and shadows. Import the finished PNG, JPEG or WebP from your editor.</p>
        <input ref={input} type="file" multiple accept=".png,.jpg,.jpeg,.webp" aria-label="Choose finished mockup images" className="sr-only" disabled={!canImport} onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ""; if (files.length) onImport(files) }} />
        <Button type="button" variant="outline" disabled={!canImport} onClick={() => input.current?.click()}><ArrowDownToLine size={16} />Import finished mockups</Button>
        <small>{applications.length}/6 application slots used · Up to 12 MB per image, under 16 MP.</small>
      </section>
    </div>
    {applications.length > 0 && <section className="real-mockup-results" aria-label="Brand application gallery"><header><strong>Your application images</strong><span>Original files · {applications.length}/6</span></header><div className="real-mockup-result-actions"><Button type="button" variant="outline" disabled={locked || board.layout === "campaign"} onClick={onShowBoard}>Show images on board</Button><Button type="button" variant="outline" disabled={locked} onClick={onExportSet}><Package size={16} />Export finished set</Button></div><div className="real-mockup-result-grid">{applications.map((asset, index) => <figure key={`${board.assetNamespace}:${asset.id}`}>
      <ApplicationPreview namespace={board.assetNamespace} asset={asset} />
      <figcaption><span><strong>{index + 1}. {asset.name}</strong><small>{asset.width && asset.height ? `${asset.width} × ${asset.height} · ` : ""}{(asset.bytes / 1_000_000).toFixed(1)} MB</small></span><Button type="button" variant="ghost" size="icon-sm" disabled={locked} aria-label={`Download mockup original ${index + 1}`} onClick={() => onDownload(asset)}><Download size={14} /></Button><Button type="button" variant="ghost" size="icon-sm" disabled={locked} aria-label={`Remove mockup image ${index + 1}`} onClick={() => onRemove(asset)}><X size={14} /></Button></figcaption>
    </figure>)}</div><p>Application layouts use images in this order. Save the brand to keep your changes.</p></section>}
    <p className="real-mockup-footnote">Import your downloaded PSDs above, or follow a source link to its creator. A working kit includes your selected local PSD and artwork; the finished image export contains no source templates.</p>
  </div>
}
