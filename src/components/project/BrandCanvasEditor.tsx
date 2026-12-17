import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react"
import { Pencil, Upload, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { brandBoardApplications, brandBoardDimensions, type BrandBoard, type BrandBoardAsset } from "@/lib/brand-board"
import { brandCanvasImageTarget, brandCanvasRegions, type BrandCanvasRegion, type BrandCanvasTarget } from "@/lib/brand-canvas"
import { readBrandCanvasPaste } from "@/lib/brand-canvas-paste"
import type { BrandKit } from "@/lib/brand-kit"
import type { LibraryFamily, LibraryFont } from "@/lib/font-library"
import type { LocalMockupTemplate } from "@/lib/mockup-template-files"
import { BrandFontLibrary } from "./BrandFontLibrary"
import { ApplicationPreview } from "./RealMockupLibrary"
import { LocalMockupLibrary } from "./LocalMockupLibrary"

type Props = {
  value: BrandKit; board: BrandBoard; locked: boolean
  onApply: (value: BrandKit) => boolean
  onImport: (target: BrandCanvasTarget, file: File, fingerprint: string) => void
  onReuse: (target: BrandCanvasTarget, asset: BrandBoardAsset) => void
  onFont: (role: "customFont" | "supportingFont", family: LibraryFamily, font: LibraryFont) => void
  onPreparePsd: (template: LocalMockupTemplate) => void
  onCancelOperation: () => void
}

function CanvasFields({ region, close, incomingFiles, ...props }: Props & { region: BrandCanvasRegion; close: (keepWork?: boolean) => void; incomingFiles?: File[] }) {
  const { board, value, locked } = props, target = region.target, media = brandCanvasImageTarget(target)
  const [draft, setDraft] = useState({ name: value.name, industry: board.industry, tagline: board.tagline, audience: board.audience || "", personality: board.personality || "", specimen: board.specimen, font: board.font, supportingTypeface: board.supportingTypeface || "", baseColor: board.baseColor })
  const [library, setLibrary] = useState(false), [psd, setPsd] = useState(Boolean(incomingFiles?.length)), [error, setError] = useState("")
  const input = useRef<HTMLInputElement>(null), pending = useRef<string | null>(null)
  const asset = media?.role === "application" ? brandBoardApplications(board)[media.slot || 0] : media ? board[media.role] : undefined
  const originals = [board.logo, board.screenshot, board.texture, ...(board.applications || [])].filter((item, index, all): item is BrandBoardAsset => Boolean(item) && all.findIndex(other => other?.id === item?.id) === index)
  const field = (key: keyof typeof draft, label: string, maxLength: number, multiline = false) => <label>{label}{multiline ? <Textarea aria-label={label} value={draft[key]} maxLength={maxLength} rows={3} dir="auto" disabled={locked} onChange={event => setDraft({ ...draft, [key]: event.target.value })} /> : <Input aria-label={label} value={draft[key]} maxLength={maxLength} dir="auto" disabled={locked} onChange={event => setDraft({ ...draft, [key]: event.target.value })} />}</label>
  const importFile = (file?: File) => {
    const fingerprint = pending.current
    pending.current = null
    if (file && fingerprint && !locked) props.onImport(target, file, fingerprint)
  }
  const apply = () => {
    if (locked) return
    if (target === "color" && !/^#[0-9a-f]{6}$/i.test(draft.baseColor)) { setError("Use a six-digit hex color."); return }
    let next = { ...board }
    let nextName = value.name
    if (target === "identity") { nextName = draft.name; next.industry = draft.industry }
    if (target === "context") next = { ...next, audience: draft.audience, personality: draft.personality, tagline: draft.tagline }
    if (target === "tagline") next.tagline = draft.tagline
    if (target === "font") next = { ...next, font: draft.font, specimen: draft.specimen }
    if (target === "supportingFont") next.supportingTypeface = draft.supportingTypeface || undefined
    if (target === "color") next.baseColor = draft.baseColor.toLowerCase()
    if (props.onApply({ ...value, name: nextName, board: next })) close()
  }
  return <div className="brand-canvas-fields">
    <header><strong>{region.label}</strong><Button type="button" variant="ghost" size="icon-sm" aria-label="Close canvas editor" onClick={() => close()}><X size={16} /></Button></header>
    {media ? <>
      <p>{asset ? asset.name : "No original image in this tile yet."}</p>
      <input ref={input} className="sr-only" type="file" accept=".svg,.png,.jpg,.jpeg,.webp" aria-label="Replace selected canvas image" disabled={locked} onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; importFile(file) }} />
      <Button data-canvas-primary type="button" variant="outline" disabled={locked} onClick={() => { pending.current = JSON.stringify(value); input.current?.click() }}><Upload size={16} />{asset ? "Replace this image" : "Add an image here"}</Button>
      <p>Paste an image or SVG with Ctrl+V while this editor is focused, or drop an image on its canvas tile.</p>
      {originals.length > 0 && <section className="brand-canvas-originals" aria-label="Use an existing original"><strong>Use an existing original</strong>{originals.map(original => <button type="button" key={original.id} disabled={locked} aria-label={"Use " + original.name + " in this tile"} onClick={() => props.onReuse(target, original)}><ApplicationPreview namespace={board.assetNamespace} asset={original} /><span>{original.name}</span></button>)}</section>}
      <Button type="button" variant="ghost" disabled={locked} aria-expanded={psd} onClick={() => setPsd(!psd)}>PSD templates & working kit</Button>
      {psd && <div><p>PSD sources stay separate from the board image. Prepare a working kit, edit its smart objects in your PSD editor, then drop the finished image on this tile.</p><LocalMockupLibrary locked={locked} hasArtwork={originals.length > 0} onPrepare={props.onPreparePsd} incomingFiles={incomingFiles} /></div>}
    </> : <form onSubmit={event => { event.preventDefault(); apply() }}>
      {target === "identity" && <>{field("name", "Wordmark text", 160)}{field("industry", "Industry label", 120)}</>}
      {target === "context" && <>{field("tagline", "Brand introduction", 200, true)}{field("audience", "Canvas audience", 400, true)}{field("personality", "Canvas personality", 400, true)}</>}
      {target === "tagline" && field("tagline", "Canvas tagline", 200, true)}
      {target === "font" && <><label>Canvas typeface<select aria-label="Canvas typeface" value={draft.font} disabled={locked} onChange={event => setDraft({ ...draft, font: event.target.value as BrandBoard["font"] })}><option>Manrope</option><option>Archivo Black</option><option>Segoe UI</option><option>Arial</option><option>Georgia</option><option>Courier New</option>{board.customFont && <option value="custom">{board.customFont.name}</option>}</select></label>{field("specimen", "Canvas specimen", 600, true)}</>}
      {target === "supportingFont" && field("supportingTypeface", "Supporting typeface label", 120)}
      {(target === "font" || target === "supportingFont") && <><Button type="button" variant="outline" disabled={locked} onClick={() => setLibrary(!library)}>Choose from installed fonts</Button>{library && <BrandFontLibrary disabled={locked} onChoose={(role, family, font) => { props.onFont(role, family, font); close(true) }} />}</>}
      {target === "color" && <><label>Pick a base color<input type="color" aria-label="Canvas color picker" value={/^#[0-9a-f]{6}$/i.test(draft.baseColor) ? draft.baseColor : board.baseColor} disabled={locked} onChange={event => setDraft({ ...draft, baseColor: event.target.value })} /></label>{field("baseColor", "Canvas base hex", 7)}<p>The board’s tonal scale follows this base color.</p></>}
      {error && <p role="alert">{error}</p>}
      <footer><Button type="button" variant="ghost" onClick={() => close()}>Cancel edit</Button><Button type="submit" disabled={locked}>Apply to canvas</Button></footer>
    </form>}
  </div>
}

export function BrandCanvasEditor(props: Props) {
  const [selected, setSelected] = useState<string | null>(null), [incoming, setIncoming] = useState<File[] | undefined>(), [dropError, setDropError] = useState("")
  const size = brandBoardDimensions(props.board), regions = brandCanvasRegions(props.board)
  const editor = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLButtonElement | null>(null), restoreAfterWork = useRef(false)
  const pastedFrom = useRef<HTMLElement | null>(null)
  useEffect(() => { if (!props.locked && restoreAfterWork.current) { restoreAfterWork.current = false; if (opener.current?.isConnected) opener.current.focus() } }, [props.locked])
  useEffect(() => { if (!props.locked && pastedFrom.current) { const target = pastedFrom.current; pastedFrom.current = null; if (target.isConnected && document.activeElement === document.body) target.focus() } }, [props.locked])
  const close = (keepWork = false) => { if (!keepWork) { props.onCancelOperation(); restoreAfterWork.current = props.locked }; setSelected(null); setIncoming(undefined) }
  const paste = (event: ClipboardEvent<HTMLElement>, region: BrandCanvasRegion) => {
    // Text fields, including PSD search, keep their normal editing shortcuts.
    if (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])')) return
    if (!brandCanvasImageTarget(region.target)) return
    event.preventDefault(); event.stopPropagation()
    if (props.locked) return
    const payload = event.clipboardData
    const result = readBrandCanvasPaste({ files: Array.from(payload.files), svg: payload.getData("image/svg+xml"), text: payload.getData("text/plain") })
    if ("error" in result) { setDropError(result.error); return }
    setDropError("")
    pastedFrom.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    props.onImport(region.target, result.file, JSON.stringify(props.value))
  }
  const drop = (event: DragEvent<HTMLButtonElement>, region: BrandCanvasRegion) => {
    event.preventDefault(); event.stopPropagation()
    if (props.locked || !brandCanvasImageTarget(region.target)) return
    setDropError("")
    const files = Array.from(event.dataTransfer.files)
    if (files.length && files.every(file => /\.(psd|zip)$/i.test(file.name))) { setIncoming(files); setSelected(region.id); return }
    if (files.length === 1) props.onImport(region.target, files[0], JSON.stringify(props.value))
    else setDropError("Drop one image on the selected tile, or a PSD / ZIP collection.")
  }
  return <><svg className="brand-canvas-map" viewBox={`0 0 ${size.width} ${size.height}`} preserveAspectRatio="none" aria-label="Edit brand board content">
    {regions.map(region => <foreignObject key={region.id} x={region.x} y={region.y} width={region.width} height={region.height}>
      <Popover open={selected === region.id} onOpenChange={open => { if (open) { setSelected(region.id); setIncoming(undefined) } else close() }}>
        <PopoverTrigger asChild><button className="brand-board-hit" data-region={region.id} type="button" aria-label={region.label} aria-keyshortcuts={brandCanvasImageTarget(region.target) ? "Control+V Meta+V" : undefined} disabled={props.locked} onClick={event => { opener.current = event.currentTarget }} onPaste={event => paste(event, region)} onDragOver={event => { if (brandCanvasImageTarget(region.target)) event.preventDefault() }} onDrop={event => drop(event, region)}><span><Pencil size={14} />{region.label}</span></button></PopoverTrigger>
        {selected === region.id && <PopoverContent ref={editor} className="brand-canvas-popover" side="right" align="start" collisionPadding={16} aria-label={region.label} onPaste={event => paste(event, region)} onOpenAutoFocus={event => { event.preventDefault(); editor.current?.querySelector<HTMLElement>('input:not([type="file"]),textarea,select,[data-canvas-primary]')?.focus() }}><CanvasFields key={region.id} {...props} region={region} incomingFiles={incoming} close={close} /></PopoverContent>}
      </Popover>
    </foreignObject>)}
  </svg>{dropError && <p className="brand-canvas-drop-error" role="alert">{dropError}</p>}</>
}
