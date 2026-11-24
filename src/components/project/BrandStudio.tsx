import { useCallback, useEffect, useId, useRef, useState, type DragEvent } from "react"
import { Copy, Download, ImagePlus, Upload, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { ColorChip } from "@/components/ui/color-picker"
import { StudioToolbar } from "@/components/creative/StudioToolbar"
import { BRAND_BOARD_LAYOUTS, BRAND_BOARD_LAYOUT_NAMES, BRAND_BOARD_LAYOUT_DESCRIPTIONS, brandBoardDimensions, brandBoardMediaKey, brandBoardSchema, brandBoardTokens, brandColorRamp, BrandBoardMedia, exportBrandBoardPng, newBrandBoard, renderBrandBoard, type BrandBoard } from "@/lib/brand-board"
import { withBrandAssetImports, loadBrandAsset, type BrandAssetRole } from "@/lib/brand-board-assets"
import type { BrandKit } from "@/lib/brand-kit"
import { copySharedText } from "@/lib/capture-input"
import { downloadBlob } from "@/lib/creative/archive"
import { paletteColors } from "@/lib/color-picker"
import { SHADES } from "@/lib/color-picker"
import { BrandMockupStudio } from "./BrandMockupStudio"

const roles = ["logo", "screenshot", "texture", "customFont", "supportingFont"] as const
const labels: Record<BrandAssetRole, string> = { logo: "Logo", screenshot: "Mobile screenshot", texture: "Material image", customFont: "Primary font file", supportingFont: "Supporting font file", application: "Application image" }

export function BrandStudio({ projectId, value, onChange, disabled = false, onBusyChange }: { projectId: string; value: BrandKit; onChange: (value: BrandKit) => boolean | void; disabled?: boolean; onBusyChange: (busy: boolean) => void }) {
  const [initial] = useState(() => newBrandBoard(projectId, paletteColors(value.palette)[0]?.value.slice(0, 7) || "#46798c"))
  const board = value.board || initial
  const dimensions = brandBoardDimensions(board)
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState(""), [error, setError] = useState(""), [previewError, setPreviewError] = useState(""), [previewLoading, setPreviewLoading] = useState(true)
  const [mockupBusy, setMockupBusy] = useState(false)
  const mockupWork = useRef(false)
  const mockupBusyChange = useCallback((active: boolean) => { mockupWork.current = active; setMockupBusy(active); onBusyChange(active) }, [onBusyChange])
  const [scale, setScale] = useState<2 | 3>(2), [allShades, setAllShades] = useState(false), [hex, setHex] = useState(board.baseColor), [detail, setDetail] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null), operation = useRef<AbortController | undefined>(undefined), alive = useRef(true), current = useRef({ value, board, disabled })
  current.current = { value, board, disabled }
  const previewMedia = useRef<{ key: string; media: BrandBoardMedia } | null>(null)
  const mediaKey = brandBoardMediaKey(board), [previewRetry, setPreviewRetry] = useState(0)
  const id = useId(), nameInput = useRef<HTMLInputElement>(null), fontSelect = useRef<HTMLSelectElement>(null), colorInput = useRef<HTMLInputElement>(null)
  const fileInputs = useRef<Partial<Record<BrandAssetRole, HTMLInputElement | null>>>({})
  const locked = disabled || busy || mockupBusy
  const invalidHex = !/^#[0-9a-f]{6}$/i.test(hex)
  const ramp = brandColorRamp(board.baseColor)
  const applications = board.applications || []
  const layout = board.layout || "landscape"
  const missingVisuals = (layout === "portrait" || layout === "landscape"
    ? [[board.logo, "original logo"], [board.screenshot, "mobile screenshot"], [board.texture, "material image"]]
    : layout === "personal"
      ? [[board.logo, "original logo"]]
      : layout === "campaign"
        ? [[board.logo, "original logo"], [applications[0] || board.texture, "lead application image"], [applications[1] || board.screenshot, "supporting application image"], [applications[2], "third application image"], [applications[3], "fourth application image"]]
        : layout === "typography"
          ? [[applications[0] || board.texture || board.screenshot || board.logo, "application image"]]
          : [[board.logo, "original logo"], [applications[0] || board.screenshot, "digital application image"], [applications[1] || board.texture, "material application image"]]
  ).filter(([asset]) => !asset).map(([, label]) => label).join(", ")
  useEffect(() => { alive.current = true; return () => { alive.current = false; operation.current?.abort(); onBusyChange(false) } }, [onBusyChange])
  useEffect(() => { setHex(board.baseColor) }, [board.baseColor])
  useEffect(() => {
    const abort = new AbortController(), media = new BrandBoardMedia()
    previewMedia.current = null
    setPreviewError(""); setPreviewLoading(true)
    void media.load({ board: current.current.board, name: current.current.value.name }, loadBrandAsset, abort.signal).then(() => {
      if (!abort.signal.aborted && canvas.current) {
        renderBrandBoard(canvas.current, { board: current.current.board, name: current.current.value.name }, media)
        previewMedia.current = { key: mediaKey, media }; setPreviewLoading(false)
      }
    }).catch(failure => { if (!abort.signal.aborted) { setPreviewError(String(failure)); setPreviewLoading(false); if (canvas.current) canvas.current.width = canvas.current.width } })
    return () => { abort.abort(); if (previewMedia.current?.media === media) previewMedia.current = null; media.dispose() }
  }, [mediaKey, previewRetry])
  useEffect(() => {
    const loaded = previewMedia.current
    if (!canvas.current || loaded?.key !== mediaKey) return
    try { renderBrandBoard(canvas.current, { board, name: value.name }, loaded.media); setPreviewError("") }
    catch (failure) { setPreviewError(String(failure)); canvas.current.width = canvas.current.width }
  }, [board, value.name, mediaKey])
  const update = (next: BrandBoard) => {
    if (current.current.disabled || operation.current || mockupWork.current) return
    try { onChange({ ...current.current.value, board: brandBoardSchema.parse(next) }); setError("") }
    catch (failure) { setError(String(failure)) }
  }
  const run = async (work: (signal: AbortSignal) => Promise<string>) => {
    if (locked || operation.current || mockupWork.current) return
    const abort = new AbortController(); operation.current = abort; setBusy(true); onBusyChange(true); setError(""); setNotice("")
    try { const message = await work(abort.signal); if (alive.current && !abort.signal.aborted) setNotice(message) }
    catch (failure) { if (alive.current && (!abort.signal.aborted || failure instanceof AggregateError)) setError(failure instanceof Error ? failure.message : String(failure)) }
    finally { if (operation.current === abort) operation.current = undefined; if (alive.current) { setBusy(false); onBusyChange(false) } }
  }
  const importFile = (role: BrandAssetRole, file: File) => void run(async signal => withBrandAssetImports(signal, async (importAsset, publish) => {
    if (role === "application" && (current.current.board.applications?.length || 0) >= 6) throw new Error("This board has six application images. Remove one before importing another.")
    const captured = current.current, fingerprint = JSON.stringify(captured.value), asset = await importAsset(captured.board, role, file)
    if (signal.aborted || !alive.current || current.current.disabled || current.current.board.assetNamespace !== captured.board.assetNamespace || JSON.stringify(current.current.value) !== fingerprint) throw new Error("The brand changed during import. Reopen this board before importing again.")
    const next = brandBoardSchema.parse({ ...current.current.board, ...(role === "application" ? { applications: [...(current.current.board.applications || []), asset] } : { [role]: asset }), assetImports: captured.board.assetImports + 1, ...(role === "customFont" ? { font: "custom" } : {}), ...(role === "supportingFont" ? { supportingTypeface: file.name.replace(/\.(ttf|woff2)$/i, "") } : {}) })
    publish(() => onChange({ ...current.current.value, board: next }))
    return `${file.name} imported and checked. Save the brand to keep this board revision.`
  }))
  const drop = (event: DragEvent, role: BrandAssetRole) => {
    event.preventDefault()
    if (locked) return
    const files = event.dataTransfer.files
    if (files.length !== 1) { setError("Drop one file onto a board tile."); return }
    importFile(role, files[0])
  }
  const exportPng = () => void run(async signal => {
    const snapshot = { board: brandBoardSchema.parse(board), name: value.name }, factor = scale
    const blob = await exportBrandBoardPng(snapshot, loadBrandAsset, factor, signal)
    if (signal.aborted || !alive.current) throw new Error("Export cancelled")
    downloadBlob(blob, `brand-board-${factor}x.png`)
    const size = brandBoardDimensions(snapshot.board)
    return `Exported ${size.width * factor} × ${size.height * factor} PNG from this board snapshot.`
  })
  const copyTokens = (format: "css" | "json") => void run(async signal => {
    const tokens = brandBoardTokens(board)
    await copySharedText(tokens[format]); if (signal.aborted) return ""
    return `${format.toUpperCase()} design tokens copied.`
  })
  const downloadTokens = () => {
    const tokens = brandBoardTokens(board)
    downloadBlob(new Blob([tokens.css], { type: "text/css" }), "brand-theme.css")
    downloadBlob(new Blob([tokens.json], { type: "application/json" }), "brand-tokens.json")
  }
  const remove = (role: BrandAssetRole) => update({ ...board, [role]: undefined, ...(role === "customFont" ? { font: "Manrope" as const } : {}) })
  const focus = (role: "name" | "font" | "color" | BrandAssetRole) => {
    if (locked) return
    if (role === "name") nameInput.current?.focus()
    else if (role === "font") fontSelect.current?.focus()
    else if (role === "color") colorInput.current?.focus()
    else fileInputs.current[role]?.click()
  }
  return <section className="brand-studio" aria-label="Brand Studio" aria-busy={busy || mockupBusy || previewLoading} data-preview-state={previewLoading ? "loading" : previewError ? "error" : "ready"}>
    <div className="brand-studio-intro"><div><h4>Brand Studio</h4><p>A visual identity board for your next client handoff.</p></div><span className="service-status">{value.board ? "Brand draft" : "Preview concept"}</span></div>
    <StudioToolbar more={<><Button type="button" variant="ghost" disabled={locked || invalidHex} onClick={() => copyTokens("json")}>Copy JSON tokens</Button><Button type="button" variant="ghost" disabled={locked || invalidHex} onClick={downloadTokens}>Download CSS & JSON</Button></>}>
      <Button type="button" variant="ghost" aria-pressed={detail} onClick={() => setDetail(!detail)}>{detail ? "Fit board" : "View at 100%"}</Button>
      <label className="brand-export-scale">Composition<select aria-label="Board composition" value={board.layout || "landscape"} disabled={locked} onChange={event => update({ ...board, layout: event.target.value as NonNullable<BrandBoard["layout"]> })}>{BRAND_BOARD_LAYOUTS.map(layout => <option key={layout} value={layout}>{BRAND_BOARD_LAYOUT_NAMES[layout]}</option>)}</select></label>
      <label className="brand-export-scale">Export size<select aria-label="PNG export size" value={scale} disabled={locked} onChange={event => setScale(Number(event.target.value) as 2 | 3)}><option value="2">2× · {dimensions.width * 2} × {dimensions.height * 2}</option><option value="3">3× · {dimensions.width * 3} × {dimensions.height * 3}</option></select></label>
      <Button type="button" variant="outline" disabled={locked || invalidHex || previewLoading || Boolean(previewError)} onClick={exportPng}><Download size={16} />Export PNG</Button>
      <Button type="button" variant="ghost" disabled={locked || invalidHex} onClick={() => copyTokens("css")}><Copy size={16} />Copy CSS tokens</Button>
      {busy && <Button type="button" variant="ghost" onClick={() => { operation.current?.abort(); setNotice("Operation cancelled.") }}>Cancel</Button>}
    </StudioToolbar>
    <BrandMockupStudio value={value} board={board} disabled={disabled || busy} onChange={onChange} onBusyChange={mockupBusyChange} />
    <fieldset className="brand-layout-choices" disabled={locked}><legend>Layout families</legend>{BRAND_BOARD_LAYOUTS.map(layout => <button type="button" key={layout} data-layout={layout} aria-pressed={(board.layout || "landscape") === layout} onClick={() => update({ ...board, layout })}><span className="brand-layout-miniature" aria-hidden="true"><i /><i /><i /><i /></span><span><strong>{BRAND_BOARD_LAYOUT_NAMES[layout]}</strong><small>{BRAND_BOARD_LAYOUT_DESCRIPTIONS[layout]}</small></span></button>)}</fieldset>
    <div className="brand-studio-layout">
      <div className="brand-board-stage">
        <div hidden={Boolean(previewError)} className={"brand-board-scroll" + (detail ? " brand-board-scroll-detail" : "")} tabIndex={detail ? 0 : undefined} aria-label={detail ? "Full size brand board, scroll to inspect" : undefined}><figure data-layout={board.layout || "landscape"} className={"brand-board-figure" + (detail ? " brand-board-detail" : "")}><canvas ref={canvas} width={dimensions.width} height={dimensions.height} aria-label={`Brand identity board for ${value.name || "your brand"}. ${BRAND_BOARD_LAYOUT_NAMES[board.layout || "landscape"]}. Original media, typography and captured colors.`} />
          {["portrait", "landscape"].includes(board.layout || "landscape") && <div className="brand-board-hit-map">
            <button className="brand-board-hit brand-board-hit-device" type="button" aria-label="Upload mobile screenshot to board" disabled={locked} onClick={() => focus("screenshot")} onDragOver={event => event.preventDefault()} onDrop={event => drop(event, "screenshot")} />
            <button className="brand-board-hit brand-board-hit-emblem" type="button" aria-label="Upload logo to board" disabled={locked} onClick={() => focus("logo")} onDragOver={event => event.preventDefault()} onDrop={event => drop(event, "logo")} />
            <button className="brand-board-hit brand-board-hit-lockup" type="button" aria-label="Edit board wordmark" disabled={locked} onClick={() => focus("name")} />
            <button className="brand-board-hit brand-board-hit-type" type="button" aria-label="Edit board typography" disabled={locked} onClick={() => focus("font")} />
            <button className="brand-board-hit brand-board-hit-colors" type="button" aria-label="Edit board base color" disabled={locked} onClick={() => focus("color")} />
            <button className="brand-board-hit brand-board-hit-material" type="button" aria-label="Upload material image to board" disabled={locked} onClick={() => focus("texture")} onDragOver={event => event.preventDefault()} onDrop={event => drop(event, "texture")} />
          </div>}
        </figure></div>
        {!previewError && <p className="brand-board-caption">{["portrait", "landscape"].includes(board.layout || "landscape") ? "Drop a logo, screenshot or material image onto its tile. Click the wordmark, type or colors to edit." : "Edit this family's content and original assets in Board details. Application images keep their upload order."}</p>}
        {!previewError && missingVisuals && <p className="brand-board-caption">Concept preview · {missingVisuals} needed to fill this composition.</p>}
        {previewLoading && <p role="status" className="brand-board-caption">Preparing this board preview…</p>}
        {previewError && <div className="service-panel"><div role="alert"><strong>Board preview unavailable</strong><p className="brand-board-caption">{previewError}</p><p className="brand-board-caption">Your draft is kept. Retry the preview, or replace the unavailable original in Board details.</p></div><Button type="button" variant="outline" disabled={locked} onClick={() => setPreviewRetry(attempt => attempt + 1)}>Retry board preview</Button></div>}
      </div>
      <fieldset className="brand-studio-inspector" disabled={locked}>
        <legend>Board details</legend>
        <label htmlFor={id + "-name"}>Board wordmark<Input ref={nameInput} id={id + "-name"} value={value.name} maxLength={160} dir="auto" onChange={event => onChange({ ...value, name: event.target.value, board })} /></label>
        <label>Industry<Input value={board.industry} maxLength={120} dir="auto" onChange={event => update({ ...board, industry: event.target.value })} /></label>
        <label>Audience<Input value={board.audience || ""} maxLength={400} dir="auto" placeholder="Who this identity needs to reach" onChange={event => update({ ...board, audience: event.target.value })} /></label>
        <label>Brand personality<Input value={board.personality || ""} maxLength={400} dir="auto" placeholder="Distinct traits, positioning and tone" onChange={event => update({ ...board, personality: event.target.value })} /></label>
        <label>Mobile concept tagline<Input value={board.tagline} maxLength={200} dir="auto" onChange={event => update({ ...board, tagline: event.target.value })} /></label>
        <label>Supporting typeface name<Input value={board.supportingTypeface || ""} maxLength={120} dir="auto" placeholder="Optional font name" onChange={event => update({ ...board, supportingTypeface: event.target.value || undefined })} /></label>
        {board.supportingTypeface && !board.supportingFont && <p className="service-hint">The reference name is shown with a local fallback. Import its TTF/WOFF2 file to render the exact font and include the original in the handoff.</p>}
        <label htmlFor={id + "-color"}>Base color · 500<Input ref={colorInput} id={id + "-color"} value={hex} maxLength={7} spellCheck={false} aria-invalid={!/^#[0-9a-f]{6}$/i.test(hex)} onChange={event => { const next = event.target.value; setHex(next); if (/^#[0-9a-f]{6}$/i.test(next)) update({ ...board, baseColor: next.toLowerCase() }) }} /></label>
        {invalidHex && <p className="project-error" role="alert">Use a six-digit hex color, such as #46798c.</p>}
        <label>Typeface<select ref={fontSelect} value={board.font} onChange={event => update({ ...board, font: event.target.value as BrandBoard["font"] })}><option>Manrope</option><option>Archivo Black</option><option>Segoe UI</option>{board.customFont && <option value="custom">{board.customFont.name}</option>}</select></label>
        <label>Type specimen<Textarea value={board.specimen} maxLength={600} rows={3} dir="auto" onChange={event => update({ ...board, specimen: event.target.value })} /></label>
        <label>Screenshot fit<select value={board.screenshotFit} onChange={event => update({ ...board, screenshotFit: event.target.value as BrandBoard["screenshotFit"] })}><option value="cover">Fill screen</option><option value="contain">Show full image</option></select></label>
        <label>Logo appearance<select value={board.logoMode} onChange={event => update({ ...board, logoMode: event.target.value as BrandBoard["logoMode"] })}><option value="original">Original colors</option><option value="monochrome">Monochrome silhouette</option></select></label>
        {board.logo && <p className="service-hint">Use a light logo or choose monochrome for contrast on dark tiles.</p>}
        <div className="brand-studio-uploads">{roles.map(role => <div className="brand-studio-upload" key={role}>
          <label>{role === "customFont" || role === "supportingFont" ? <Upload size={14} /> : <ImagePlus size={14} />}{labels[role]}<input ref={node => { fileInputs.current[role] = node }} type="file" accept={role === "customFont" || role === "supportingFont" ? ".ttf,.woff2" : ".svg,.png,.jpg,.jpeg,.webp"} aria-label={"Import " + labels[role].toLowerCase()} onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) importFile(role, file) }} /></label>
          {board[role] && <div className="brand-studio-asset"><span dir="auto">{board[role]?.name}</span><Button type="button" variant="ghost" size="icon-sm" aria-label={"Remove " + labels[role].toLowerCase()} onClick={() => remove(role)}><X size={14} /></Button><Button type="button" variant="ghost" size="icon-sm" aria-label={"Download original " + labels[role].toLowerCase()} onClick={() => void run(async signal => { const asset = board[role]; if (!asset) return ""; const blob = await loadBrandAsset(board.assetNamespace, asset, signal); if (!signal.aborted) downloadBlob(blob, asset.name); return "Original asset exported." })}><Download size={14} /></Button></div>}
        </div>)}</div>
        <div className="brand-application-assets"><label><ImagePlus size={14} />Application images · up to six<input type="file" accept=".svg,.png,.jpg,.jpeg,.webp" aria-label="Import application image" disabled={locked || (board.applications?.length || 0) >= 6} onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) importFile("application", file) }} /></label><p className="brand-board-caption">Use your actual signage, packaging, stationery or device mockups. These are original images, retained separately from the board export.</p>{board.applications?.map((asset, index) => <div className="brand-studio-asset" key={asset.id}><span dir="auto">{index + 1}. {asset.name}</span><Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove application ${index + 1}`} onClick={() => update({ ...board, applications: board.applications?.filter(value => value.id !== asset.id) })}><X size={14} /></Button><Button type="button" variant="ghost" size="icon-sm" aria-label={`Download original application ${index + 1}`} onClick={() => void run(async signal => { const blob = await loadBrandAsset(board.assetNamespace, asset, signal); if (!signal.aborted) downloadBlob(blob, asset.name); return "Original application image exported." })}><Download size={14} /></Button></div>)}</div>
      </fieldset>
    </div>
    <div className="brand-studio-ramp"><Button type="button" variant="ghost" size="sm" aria-expanded={allShades} onClick={() => setAllShades(!allShades)}>{allShades ? "Show key colors" : "Show all 11 colors"}</Button><div>{(allShades ? SHADES : [50, 500, 950] as const).map(shade => <span key={shade}><ColorChip value={ramp[shade]} /><small>{shade}</small><code>{ramp[shade]}</code></span>)}</div></div>
    <p className="service-hint">Save and review the brand before using this revision in client work.</p>
    {notice && <p role="status" className="service-notice">{notice}</p>}{error && <p role="alert" className="project-error">{error}</p>}
  </section>
}
