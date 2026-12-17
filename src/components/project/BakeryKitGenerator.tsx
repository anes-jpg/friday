import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react"
import { ArrowUpRight, ChevronLeft, ChevronRight, Download, Layers3, Sparkles, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ColorChip } from "@/components/ui/color-picker"
import { BrandQualityReview } from "./BrandQualityReview"
import { BrandStudioResizer } from "./BrandStudioResizer"
import { downloadBlob } from "@/lib/creative/archive"
import { loadBrandAsset } from "@/lib/brand-board-assets"
import type { BrandBoard } from "@/lib/brand-board"
import type { DesignProfileSnapshot } from "@/lib/brand-design-profile"
import type { IdentityLogoSource } from "@/lib/brand-identity-kit"
import { bakerySvgDataUrl, BAKERY_DIRECTION_OPTIONS, buildBakeryKit, buildBakeryPreflight, exportBakeryKit, type BakeryKit, type BakeryKitInput } from "@/lib/bakery-kit"

interface BakeryKitGeneratorProps {
  recipe: BakeryKitInput
  designProfileSnapshot: DesignProfileSnapshot
  board: BrandBoard
  availableSlots: number
  inspectorWidth: number
  inspectorMaxWidth: number
  onInspectorWidthChange: (width: number) => void
  onImportLogo: (file: File) => void
  disabled?: boolean
  onRecipeChange: (recipe: BakeryKitInput) => boolean | void
  onApply: (kit: BakeryKit) => boolean | void
  onSaveApplications: (kit: BakeryKit) => Promise<string | null>
  onGenerate?: (recipe: BakeryKitInput) => void
  workflowSwitcher?: ReactNode
}

function originalLogoDataUrl(blob: Blob, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    const cleanup = () => signal.removeEventListener("abort", abort)
    const abort = () => { reader.abort(); cleanup(); reject(new DOMException("Cancelled", "AbortError")) }
    reader.onload = () => { cleanup(); typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("The original logo could not be read.")) }
    reader.onerror = () => { cleanup(); reject(new Error("The original logo could not be read.")) }
    if (signal.aborted) { abort(); return }
    signal.addEventListener("abort", abort, { once: true })
    reader.readAsDataURL(blob)
  })
}

export function BakeryKitGenerator({ recipe, designProfileSnapshot, board, availableSlots, inspectorWidth, inspectorMaxWidth, onInspectorWidthChange, onImportLogo, disabled = false, onRecipeChange, onApply, onSaveApplications, onGenerate, workflowSwitcher }: BakeryKitGeneratorProps) {
  const id = useId()
  const { name, tagline, featuredBread, direction } = recipe
  const [selectedIndex, setSelectedIndex] = useState(0)
  const preview = useRef<HTMLElement>(null)
  const [exporting, setExporting] = useState(false)
  const [savingApplications, setSavingApplications] = useState(false)
  const [notice, setNotice] = useState("")
  const [error, setError] = useState("")
  const [original, setOriginal] = useState<{ key: string; source: IdentityLogoSource }>()
  const [logoError, setLogoError] = useState("")
  const logoInput = useRef<HTMLInputElement>(null)
  const alive = useRef(true)
  const logoKey = board.logo ? `${board.assetNamespace}:${board.logo.id}:${board.logo.sha256}` : ""
  const current = useRef({ recipe, logoKey })
  current.current = { recipe, logoKey }
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => {
    const abort = new AbortController()
    setLogoError("")
    if (board.logo) {
      const asset = board.logo
      void loadBrandAsset(board.assetNamespace, asset, abort.signal).then(async blob => {
        const [dataUrl, bytes] = await Promise.all([originalLogoDataUrl(blob, abort.signal), blob.arrayBuffer()])
        if (!abort.signal.aborted) setOriginal({ key: logoKey, source: { dataUrl, bytes: new Uint8Array(bytes), name: asset.name, mime: asset.mime } })
      }).catch(failure => { if (!abort.signal.aborted) setLogoError(failure instanceof Error ? failure.message : String(failure)) })
    }
    return () => abort.abort()
  }, [logoKey, board.assetNamespace])
  const readyLogo = logoKey && original?.key === logoKey ? original.source : undefined
  const previewReady = !logoKey || Boolean(readyLogo)
  const loadingLogo = Boolean(logoKey && !readyLogo && !logoError)
  const kit = useMemo(() => buildBakeryKit(recipe, readyLogo), [recipe, readyLogo])
  const total = kit.applications.length
  const selected = kit.applications[selectedIndex]
  const stepPreview = (offset: number) => setSelectedIndex(index => (index + offset + total) % total)
  const showPreview = (index: number) => {
    setSelectedIndex(index)
    preview.current?.focus({ preventScroll: true })
    preview.current?.scrollIntoView({ block: "start", inline: "nearest" })
  }
  const canSaveApplications = availableSlots >= kit.applications.length
  const locked = disabled || exporting || savingApplications || loadingLogo || Boolean(logoError)
  const named = Boolean(recipe.name.trim())

  const preflight = useMemo(() => named && previewReady ? buildBakeryPreflight(kit, undefined, designProfileSnapshot) : undefined, [named, previewReady, kit, designProfileSnapshot])

  const applyDirection = () => {
    if (locked || !named) return
    setError("")
    setNotice("")
    try {
      if (onApply(kit) !== false) setNotice("Bakery direction applied to the brand draft. Save the brand to keep this revision.")
      else setError("The direction was not applied. Your previous draft was kept.")
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
  }

  const saveApplications = async () => {
    if (locked || !named || !canSaveApplications) return
    setSavingApplications(true)
    setNotice("")
    setError("")
    const fingerprint = JSON.stringify(recipe), capturedLogo = logoKey
    try {
      const result = await onSaveApplications(kit)
      if (result && alive.current && fingerprint === JSON.stringify(current.current.recipe) && capturedLogo === current.current.logoKey) setNotice(result)
    } catch (failure) {
      if (alive.current) setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      if (alive.current) setSavingApplications(false)
    }
  }

  const exportKit = async () => {
    if (locked || !named) return
    setExporting(true)
    setNotice("")
    setError("")
    try {
      downloadBlob(exportBakeryKit(kit.input, kit.originalLogo, designProfileSnapshot), `bakery-kit-${kit.input.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "identity"}.zip`)
      setNotice(kit.originalLogo ? "Exported the supplied original logo, six editable SVG applications, offline guidelines, profile documents and preflight reports." : "Exported editable logo variants, three mark studies, six SVG applications, offline guidelines, profile documents and preflight reports.")
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setExporting(false)
    }
  }

  return <section className="bakery-kit-generator" aria-labelledby={id + "-title"} aria-busy={locked}>
    <h3 className="sr-only" id={id + "-title"}>Bakery identity system</h3>

    <div className="bakery-kit-workspace" data-inspector-width={inspectorWidth}>
      <div className="bakery-kit-showcase">
        <figure ref={preview} tabIndex={-1} className="bakery-kit-feature" data-direction={kit.direction.id} aria-labelledby={id + "-preview"}>
          <figcaption>
            <div id={id + "-preview"} className="bakery-kit-preview-title" aria-live="polite" aria-atomic="true">
              <strong>{selected.title}</strong>
              <span>{selectedIndex + 1} of {total} · {selected.subtitle}</span>
            </div>
            <div className="bakery-kit-preview-nav" role="group" aria-label="Browse bakery previews">
              <Button type="button" size="icon" variant="outline" aria-label="Previous bakery preview" disabled={disabled || !previewReady} onClick={() => stepPreview(-1)}><ChevronLeft aria-hidden="true" /></Button>
              <Button type="button" size="icon" variant="outline" aria-label="Next bakery preview" disabled={disabled || !previewReady} onClick={() => stepPreview(1)}><ChevronRight aria-hidden="true" /></Button>
            </div>
          </figcaption>
          {previewReady ? <img src={bakerySvgDataUrl(selected.svg)} alt={selected.alt} /> : <p role="status">{loadingLogo ? "Loading the saved original logo…" : "Restore the original logo to preview this kit."}</p>}
        </figure>
        <div className="bakery-kit-applications" role="group" aria-label="Choose a bakery application to preview">
          {kit.applications.map((application, index) => <button key={application.id} type="button" aria-pressed={selectedIndex === index} aria-label={`${index + 1}. ${application.title} — ${application.subtitle}`} disabled={disabled || !previewReady} onClick={() => showPreview(index)}>
            {previewReady && <img src={bakerySvgDataUrl(application.svg)} alt="" loading="lazy" />}
            <span><small>0{index + 1}</small><strong>{application.title}</strong></span>
          </button>)}
        </div>
      </div>

      <BrandStudioResizer className="bakery-kit-resizer" width={inspectorWidth} minWidth={280} maxWidth={inspectorMaxWidth} label="Resize bakery controls" onWidthChange={onInspectorWidthChange} />
      <aside className="bakery-kit-controls" data-direction={direction} aria-label="Bakery identity controls">
        {workflowSwitcher}
        <div className="bakery-kit-control-heading"><strong>Brand details</strong><small>Changes update all six previews.</small></div>
        <input ref={logoInput} className="sr-only" type="file" accept=".svg,.png,.jpg,.jpeg,.webp" aria-label={board.logo ? "Replace logo" : "Import logo"} disabled={locked} onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) onImportLogo(file) }} />
        <Button type="button" variant="outline" disabled={locked} onClick={() => logoInput.current?.click()}><Upload size={14} />{board.logo ? "Replace original logo" : "Import logo"}</Button>
        <label>Bakery name<input value={name} maxLength={48} autoComplete="off" onChange={event => onRecipeChange({ ...recipe, name: event.target.value })} disabled={disabled} /></label>
        <label>Brand line<input value={tagline} maxLength={80} autoComplete="off" onChange={event => onRecipeChange({ ...recipe, tagline: event.target.value })} disabled={disabled} /></label>
        <label>Featured bread<input value={featuredBread} maxLength={52} autoComplete="off" onChange={event => onRecipeChange({ ...recipe, featuredBread: event.target.value })} disabled={disabled} /></label>
        <div className="bakery-kit-directions"><span>Art direction</span>
          {BAKERY_DIRECTION_OPTIONS.map(option => <button type="button" key={option.id} data-direction-option={option.id} aria-pressed={direction === option.id} disabled={disabled} onClick={() => onRecipeChange({ ...recipe, direction: option.id })}>
            <span className="bakery-kit-swatches" aria-hidden="true">{[option.paper, option.ink, option.accent, option.leaf, option.honey].map((color, index) => <ColorChip key={index} value={color} />)}</span>
            <span><strong>{option.name}</strong><small>{option.note}</small></span>
          </button>)}
        </div>
        <div className="bakery-kit-palette"><span>Palette</span><div>{Object.entries({ Flour: kit.direction.paper, Ink: kit.direction.ink, Kiln: kit.direction.accent, Leaf: kit.direction.leaf, Honey: kit.direction.honey }).map(([label, color]) => <span key={label} title={`${label} ${color}`} aria-label={`${label} ${color}`}><ColorChip value={color} /><small>{label} · {color}</small></span>)}</div></div>
        <p className="bakery-kit-note">Six illustrative vector compositions for identity and client presentation; adapt them to verified packaging dimensions before production.</p>
        {readyLogo && <p className="bakery-kit-note">Your supplied logo keeps its original colors and proportions across all six applications. The exact source file is included in the kit.</p>}
        <BrandQualityReview report={preflight}
          pending={!named ? "Enter a bakery name" : logoError ? "Restore the original logo" : "Loading the original logo"}
          footnote="Check the logo, type and packaging dimensions against the final artwork before printing." />
        <div className="bakery-kit-actions">
          {onGenerate && <Button type="button" disabled={locked || !named} onClick={() => onGenerate(recipe)}>Create bakery deliverables<ArrowUpRight size={15} /></Button>}
          <Button type="button" variant="outline" disabled={locked || !named} onClick={applyDirection}><Sparkles size={15} />Apply direction</Button>
          <Button type="button" variant="outline" disabled={locked || !named || !canSaveApplications} onClick={() => void saveApplications()}><Layers3 size={15} />{savingApplications ? "Adding previews…" : "Add preview images to board"}</Button>
          <Button type="button" variant="outline" disabled={locked || !named} onClick={() => void exportKit()}><Download size={15} />Export complete kit</Button>
        </div>
        {!named && <p className="bakery-kit-slot-note">Enter a bakery name to apply, generate or export this kit.</p>}
        {logoError && <p className="project-error" role="alert">{logoError} Reimport the original logo in Board details to continue.</p>}
        {!canSaveApplications && <p className="bakery-kit-slot-note">{availableSlots} of 6 image slots free. Remove {kit.applications.length - availableSlots} existing application image{kit.applications.length - availableSlots === 1 ? "" : "s"} to save the full set.</p>}
        {notice && <p className="bakery-kit-feedback" role="status">{notice}</p>}
        {error && <p className="project-error" role="alert">{error}</p>}
      </aside>
    </div>
  </section>
}
