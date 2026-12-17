import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react"
import { Copy, Download, GalleryVerticalEnd, ImagePlus, Palette, PanelsTopLeft, Redo2, Undo2, Upload, WandSparkles, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { StudioToolbar } from "@/components/creative/StudioToolbar"
import { BRAND_BOARD_LAYOUTS, BRAND_BOARD_LAYOUT_NAMES, BRAND_BOARD_LAYOUT_DESCRIPTIONS, brandBoardDimensions, brandBoardMediaKey, brandBoardSchema, brandBoardTokens, brandColorRamp, BrandBoardMedia, exportBrandBoardPng, newBrandBoard, renderBrandBoard, type BrandBoard } from "@/lib/brand-board"
import { withBrandAssetImports, loadBrandAsset, type BrandAssetRole } from "@/lib/brand-board-assets"
import type { BrandKit } from "@/lib/brand-kit"
import { copySharedText } from "@/lib/capture-input"
import { downloadBlob } from "@/lib/creative/archive"
import { paletteColors } from "@/lib/color-picker"
import { SHADES } from "@/lib/color-picker"
import { BrandMockupStudio } from "./BrandMockupStudio"
import { BrandFontLibrary } from "./BrandFontLibrary"
import { readLibraryFont, type FontLicense } from "@/lib/font-library"
import { exportBrandFontKit } from "@/lib/brand-font-kit"
import { brandBoardApplications, placeBrandApplication, removeBrandApplication, type BrandBoardAsset } from "@/lib/brand-board"
import { brandCanvasImageTarget, type BrandCanvasTarget } from "@/lib/brand-canvas"
import { BrandCanvasEditor } from "./BrandCanvasEditor"
import { readLocalMockupTemplate } from "@/lib/local-mockup-templates"
import { prepareMockupArtworkKit } from "@/lib/brand-mockup-kit"
import { REAL_MOCKUP_SOURCES } from "@/lib/brand-mockup-sources"
import { BrandBoardHistory, brandHistoryShortcut, type BrandHistoryDirection } from "@/lib/brand-board-history"
import { type IdentityKit, type IdentityRecipe } from "@/lib/brand-identity-kit"
import { useIdentityTextSession } from "./BrandIdentityCanvas"
import { BrandIdentityGenerator } from "./BrandIdentityGenerator"
import { BrandStudioResizer } from "./BrandStudioResizer"
import { BoardColorPicker } from "./BoardColorPicker"
import { BrandIdentityStudyImport } from "./BrandIdentityStudyImport"
import { BrandProducedStudyReview } from "./BrandProducedStudyReview"
import { importIdentityStudy, prepareIdentityStudyImport, type PreparedIdentityStudyImport } from "@/lib/brand-identity-study"
import { buildBakeryKit, defaultBakeryKitInput, bakeryKitRecipeSchema, type BakeryKit, type BakeryKitInput } from "@/lib/bakery-kit"
import { BakeryKitGenerator } from "./BakeryKitGenerator"
import { brandStudioMode, brandStudioSelection, type BrandStudioMode, type BrandStudioSelection } from "@/lib/brand-kit"
import { useProjects } from "@/lib/projects"
import type { DesignProfileSnapshot } from "@/lib/brand-design-profile"

const roles = ["logo", "screenshot", "texture", "customFont", "supportingFont"] as const
const labels: Record<BrandAssetRole, string> = { logo: "Logo", screenshot: "Mobile screenshot", texture: "Material image", customFont: "Primary font file", supportingFont: "Supporting font file", application: "Application image" }
const BRAND_INSPECTOR_WIDTH_MIN = 280
const BRAND_INSPECTOR_WIDTH_MAX = 448
const BRAND_INSPECTOR_WIDTH_STEP = 24
const BRAND_STUDIO_MIN_WORK_WIDTH = 480
const BRAND_STUDIO_FIXED_PANE_WIDTH = 8 + 2 * 8 // Divider and gaps around it
const BRAND_INSPECTOR_WIDTH_KEY = "friday.brand-studio.inspector-width"
const BRAND_STUDIO_SECTION_KEY_PREFIX = "friday.brand-studio.section:"
type BrandStudioSection = "board" | "identity" | "applications" | "palette"
const brandStudioSections: readonly BrandStudioSection[] = ["board", "identity", "applications", "palette"]

function isBrandStudioSection(value: string): value is BrandStudioSection {
  return brandStudioSections.includes(value as BrandStudioSection)
}

function savedBrandStudioSection(projectId: string): BrandStudioSection {
  if (typeof window === "undefined") return "board"
  try {
    const saved = window.localStorage.getItem(BRAND_STUDIO_SECTION_KEY_PREFIX + projectId)
    return saved && isBrandStudioSection(saved) ? saved : "board"
  } catch { return "board" }
}

function savedInspectorWidth(): number {
  if (typeof window === "undefined") return 352
  try {
    const stored = Number(window.localStorage.getItem(BRAND_INSPECTOR_WIDTH_KEY))
    return Number.isFinite(stored) && stored >= BRAND_INSPECTOR_WIDTH_MIN && stored <= BRAND_INSPECTOR_WIDTH_MAX
      ? BRAND_INSPECTOR_WIDTH_MIN + Math.round((stored - BRAND_INSPECTOR_WIDTH_MIN) / BRAND_INSPECTOR_WIDTH_STEP) * BRAND_INSPECTOR_WIDTH_STEP
      : 352
  } catch { return 352 }
}

function brandStudioInspectorWidthLimit(layoutWidth: number, studioWidth: number): number {
  const designLimit = studioWidth <= 1120 ? 304 : BRAND_INSPECTOR_WIDTH_MAX
  const availableWidth = layoutWidth - BRAND_STUDIO_FIXED_PANE_WIDTH - BRAND_STUDIO_MIN_WORK_WIDTH
  const stepCount = Math.max(0, Math.floor((Math.min(designLimit, availableWidth) - BRAND_INSPECTOR_WIDTH_MIN) / BRAND_INSPECTOR_WIDTH_STEP))
  return Math.max(BRAND_INSPECTOR_WIDTH_MIN, Math.min(designLimit, BRAND_INSPECTOR_WIDTH_MIN + stepCount * BRAND_INSPECTOR_WIDTH_STEP))
}

function waitForBakeryImage<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (failure: unknown, value?: T) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener("abort", abort)
      failure ? reject(failure) : resolve(value as T)
    }
    const abort = () => finish(new DOMException("Bakery preview export cancelled", "AbortError"))
    const timer = setTimeout(() => finish(new Error("The bakery preview renderer timed out.")), 15_000)
    signal.addEventListener("abort", abort, { once: true })
    if (signal.aborted) abort()
    promise.then(value => finish(undefined, value), failure => finish(failure))
  })
}

async function renderBakeryApplicationPng(application: BakeryKit["applications"][number], signal: AbortSignal): Promise<File> {
  if (signal.aborted) throw new DOMException("Bakery preview export cancelled", "AbortError")
  const image = new Image(), canvas = document.createElement("canvas"), url = URL.createObjectURL(new Blob([application.svg], { type: "image/svg+xml;charset=utf-8" }))
  try {
    image.src = url
    await waitForBakeryImage(image.decode(), signal)
    if (signal.aborted) throw new DOMException("Bakery preview export cancelled", "AbortError")
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const context = canvas.getContext("2d")
    if (!context || !canvas.width || !canvas.height || canvas.width * canvas.height > 16_000_000) throw new Error("A valid bakery preview canvas could not be prepared.")
    context.drawImage(image, 0, 0)
    const blob = await waitForBakeryImage(new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(result => result?.size ? resolve(result) : reject(new Error(`Could not encode ${application.title} as a PNG.`)), "image/png")
    }), signal)
    if (!blob || signal.aborted) throw new Error("The bakery preview changed before export completed.")
    return new File([blob], `${application.id}.png`, { type: "image/png" })
  } finally {
    image.src = ""
    URL.revokeObjectURL(url)
    canvas.width = 0
    canvas.height = 0
  }
}

export function BrandStudio({ projectId, value, designProfileSnapshot, onChange, onGenerate, disabled = false, onBusyChange }: { projectId: string; value: BrandKit; designProfileSnapshot: DesignProfileSnapshot; onChange: (value: BrandKit) => boolean | void; onGenerate?: (selection: BrandStudioSelection) => void; disabled?: boolean; onBusyChange: (busy: boolean) => void }) {
  const [initial] = useState(() => newBrandBoard(projectId, paletteColors(value.palette)[0]?.value.slice(0, 7) || "#46798c"))
  const board = value.board || initial
  const dimensions = brandBoardDimensions(board)
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState(""), [error, setError] = useState(""), [previewError, setPreviewError] = useState(""), [previewLoading, setPreviewLoading] = useState(true)
  const [mockupBusy, setMockupBusy] = useState(false)
  const textSession = useIdentityTextSession(onBusyChange)
  const [identityBusy, setIdentityBusy] = useState(false)
  const identityWork = useRef(false)
  const identityBusyChange = useCallback((active: boolean) => { identityWork.current = active; setIdentityBusy(active); onBusyChange(active) }, [onBusyChange])
  const [fontLibraryOpen, setFontLibraryOpen] = useState(false)
  const [inspectorWidth, setInspectorWidth] = useState(savedInspectorWidth)
  const [responsiveInspectorMaxWidth, setResponsiveInspectorMaxWidth] = useState(BRAND_INSPECTOR_WIDTH_MAX)
  const [activeSection, setActiveSection] = useState<BrandStudioSection>(() => savedBrandStudioSection(projectId))
  const workspaceLayout = useRef<HTMLDivElement>(null)
  const canvasOperation = useRef<AbortController | undefined>(undefined)
  const mockupWork = useRef(false)
  const mockupBusyChange = useCallback((active: boolean) => { mockupWork.current = active; setMockupBusy(active); onBusyChange(active) }, [onBusyChange])
  const [scale, setScale] = useState<2 | 3>(2), [allShades, setAllShades] = useState(false), [hex, setHex] = useState(board.baseColor), [detail, setDetail] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null), operation = useRef<AbortController | undefined>(undefined), alive = useRef(true), current = useRef({ value, board, disabled })
  current.current = { value, board, disabled }
  const [history] = useState(() => new BrandBoardHistory<BrandKit & { board: BrandBoard }>())
  const historyState = history.state({ ...value, board })
  const previewMedia = useRef<{ key: string; media: BrandBoardMedia } | null>(null)
  const mediaKey = brandBoardMediaKey(board), [previewRetry, setPreviewRetry] = useState(0)
  const id = useId(), nameInput = useRef<HTMLInputElement>(null), fontSelect = useRef<HTMLSelectElement>(null), colorInput = useRef<HTMLInputElement>(null)
  const fileInputs = useRef<Partial<Record<BrandAssetRole, HTMLInputElement | null>>>({})
  const locked = disabled || busy || mockupBusy || identityBusy || textSession.active
  const visibleInspectorWidth = Math.min(inspectorWidth, responsiveInspectorMaxWidth)
  const invalidHex = !/^#[0-9a-f]{6}$/i.test(hex)
  const ramp = brandColorRamp(board.baseColor)
  const applications = brandBoardApplications(board)
  const mode = brandStudioMode(value), selection = brandStudioSelection(value)
  const studyOwnerKey = JSON.stringify([projectId, board.assetNamespace, value])
  const [studyReview, setStudyReview] = useState<{ key: string; prepared: PreparedIdentityStudyImport; assertSourceCurrent?: () => void }>()
  const [studyPhase, setStudyPhase] = useState<"reviewing" | "adopting">()
  const [studyError, setStudyError] = useState("")
  const readyStudyReview = studyReview?.key === studyOwnerKey ? studyReview.prepared : undefined
  const layout = board.layout || "landscape"
  const selectSection = (section: BrandStudioSection) => {
    if (textSession.canSwitch()) setActiveSection(section)
  }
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
    try { window.localStorage.setItem(BRAND_INSPECTOR_WIDTH_KEY, String(inspectorWidth)) } catch { /* Studio layout remains usable when local storage is unavailable. */ }
  }, [inspectorWidth])
  useLayoutEffect(() => {
    const layout = workspaceLayout.current
    const studio = layout?.closest(".brand-studio")
    if (!layout || !studio) return
    const measure = () => {
      const next = brandStudioInspectorWidthLimit(layout.getBoundingClientRect().width, studio.getBoundingClientRect().width)
      setResponsiveInspectorMaxWidth(current => current === next ? current : next)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(layout)
    observer.observe(studio)
    measure()
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    try { window.localStorage.setItem(BRAND_STUDIO_SECTION_KEY_PREFIX + projectId, activeSection) } catch { /* Section selection is a convenience; the editor remains usable without storage. */ }
  }, [activeSection, projectId])
  useEffect(() => {
    const readHash = () => {
      const hash = window.location.hash
      const section = brandStudioSections.find(candidate => hash.endsWith(`-${candidate}`))
      if (section) setActiveSection(section)
    }
    readHash()
    window.addEventListener("hashchange", readHash)
    return () => window.removeEventListener("hashchange", readHash)
  }, [])
  useEffect(() => { history.synchronize({ ...value, board }) }, [history, board, value])
  useEffect(() => { setStudyReview(previous => previous?.key === studyOwnerKey ? previous : undefined) }, [studyOwnerKey])
  useEffect(() => {
    if (activeSection !== "board") {
      previewMedia.current = null
      setPreviewError("")
      setPreviewLoading(false)
      return
    }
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
  }, [activeSection, mediaKey, previewRetry])
  useEffect(() => {
    const loaded = previewMedia.current
    if (!canvas.current || loaded?.key !== mediaKey) return
    try { renderBrandBoard(canvas.current, { board, name: value.name }, loaded.media); setPreviewError("") }
    catch (failure) { setPreviewError(String(failure)); canvas.current.width = canvas.current.width }
  }, [board, value.name, mediaKey])
  const publishEdit = (snapshot: BrandKit & { board: BrandBoard }) => {
    const next = snapshot
    const accepted = onChange(next)
    if (accepted !== false) current.current = { ...current.current, value: next, board: snapshot.board }
    return accepted
  }
  const commit = (next: BrandKit, group?: string) => {
    if (!next.board) return false
    return history.commit({ ...current.current.value, board: current.current.board }, { ...next, board: next.board }, publishEdit, group)
  }
  const travel = (direction: BrandHistoryDirection) => {
    if (!textSession.canSwitch()) return false
    if (current.current.disabled || operation.current || mockupWork.current || identityWork.current) return false
    try {
      const accepted = history.move(direction, { ...current.current.value, board: current.current.board }, publishEdit)
      if (accepted) { setHex(current.current.board.baseColor); setError(""); setNotice(direction === "undo" ? "Board edit undone. Save the brand to keep this revision." : "Board edit restored. Save the brand to keep this revision.") }
      return accepted
    } catch (failure) { setError(String(failure)); return false }
  }
  const historyKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented) return
    const editable = event.target instanceof Element && Boolean(event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]'))
    const direction = brandHistoryShortcut(event.nativeEvent, editable)
    if (direction && travel(direction)) { event.preventDefault(); event.stopPropagation() }
  }
  const update = (next: BrandBoard, group?: string) => {
    if (current.current.disabled || operation.current || mockupWork.current || identityWork.current) return false
    try {
      const accepted = commit({ ...current.current.value, board: brandBoardSchema.parse(next) }, group)
      if (accepted) setError("")
      return accepted
    } catch (failure) { setError(String(failure)); return false }
  }
  const run = async (work: (signal: AbortSignal) => Promise<string>): Promise<string | null> => {
    if (locked || operation.current || mockupWork.current || identityWork.current) return null
    const abort = new AbortController(); operation.current = abort; setBusy(true); onBusyChange(true); setError(""); setNotice("")
    try { const message = await work(abort.signal); if (alive.current && !abort.signal.aborted) { setNotice(message); return message } return null }
    catch (failure) { if (alive.current && (!abort.signal.aborted || failure instanceof AggregateError)) setError(failure instanceof Error ? failure.message : String(failure)); return null }
    finally { if (operation.current === abort) operation.current = undefined; if (alive.current) { setBusy(false); onBusyChange(false) } }
  }
  const importSelection = (role: BrandAssetRole, resolveFile: (signal: AbortSignal) => Promise<{ file: File; license?: FontLicense; typeface?: string }>, slot?: number, expectedFingerprint?: string) => void run(async signal => withBrandAssetImports(signal, async (importAsset, publish) => {
    if (expectedFingerprint && JSON.stringify(current.current.value) !== expectedFingerprint) throw new Error("The brand changed while the file picker was open. Your newer draft was kept. Click the intended tile again.")
    if (role === "application" && slot === undefined && brandBoardApplications(current.current.board).filter(Boolean).length >= 6) throw new Error("This board has six application images. Remove one before importing another.")
    const captured = current.current, fingerprint = JSON.stringify(captured.value), selected = await resolveFile(signal), { file } = selected
    if (signal.aborted || !alive.current || current.current.disabled || current.current.board.assetNamespace !== captured.board.assetNamespace || JSON.stringify(current.current.value) !== fingerprint) throw new Error("The brand changed before import. Reopen this board before importing again.")
    const imported = await importAsset(captured.board, role, file), asset = { ...imported, ...(selected.license ? { license: selected.license } : {}) }
    if (signal.aborted || !alive.current || current.current.disabled || current.current.board.assetNamespace !== captured.board.assetNamespace || JSON.stringify(current.current.value) !== fingerprint) throw new Error("The brand changed during import. Reopen this board before importing again.")
    const next = brandBoardSchema.parse({ ...(role === "application" ? placeBrandApplication(current.current.board, asset, slot) : { ...current.current.board, [role]: asset }), assetImports: captured.board.assetImports + 1, ...(role === "customFont" ? { font: "custom" } : {}), ...(role === "supportingFont" ? { supportingTypeface: selected.typeface || file.name.replace(/\.(ttf|woff2)$/i, "") } : {}) })
    publish(() => commit({ ...current.current.value, board: next }))
    return `${file.name} imported and checked. Save the brand to keep this board revision.`
  }))
  const importFile = (role: BrandAssetRole, file: File) => importSelection(role, async () => ({ file }))
  const runStudy = (phase: "reviewing" | "adopting", work: (signal: AbortSignal) => Promise<string>) => void run(async signal => {
    setStudyPhase(phase); setStudyError("")
    try { return await work(signal) }
    catch (failure) { if (!signal.aborted && alive.current) setStudyError(failure instanceof Error ? failure.message : String(failure)); throw failure }
    finally { if (alive.current) setStudyPhase(undefined) }
  })
  const studyGuard = (captured: typeof current.current, key: string, signal: AbortSignal) => {
    if (signal.aborted || !alive.current || current.current.disabled || useProjects.getState().activeId !== projectId || current.current.board.assetNamespace !== captured.board.assetNamespace || JSON.stringify([projectId, current.current.board.assetNamespace, current.current.value]) !== key) throw new Error("The brand changed while reviewing identity masters. Your newer draft was kept. Review the files again.")
  }
  const reviewStudy = (input: File[] | ((signal: AbortSignal) => Promise<File[]>), pickerOwner: string, assertSourceCurrent?: () => void) => runStudy("reviewing", async signal => {
    setStudyReview(undefined)
    const captured = current.current
    studyGuard(captured, pickerOwner, signal)
    assertSourceCurrent?.()
    const selectedIdentity = brandStudioSelection(captured.value)
    if (selectedIdentity.mode !== "identity") throw new Error("Open the brand identity workspace before reviewing a study.")
    const files = typeof input === "function" ? await input(signal) : input
    studyGuard(captured, pickerOwner, signal)
    assertSourceCurrent?.()
    const prepared = await prepareIdentityStudyImport(files, selectedIdentity.identityRecipe.name, signal)
    studyGuard(captured, pickerOwner, signal)
    assertSourceCurrent?.()
    setStudyReview({ key: pickerOwner, prepared, assertSourceCurrent })
    return "Identity masters checked. Inspect every role, then adopt the study when you are ready."
  })
  const adoptStudy = () => {
    if (!readyStudyReview) return
    const prepared = readyStudyReview, key = studyOwnerKey, assertSourceCurrent = studyReview?.assertSourceCurrent
    runStudy("adopting", async signal => {
      const captured = current.current
      const assertCurrent = () => { studyGuard(captured, key, signal); assertSourceCurrent?.() }
      assertCurrent()
      const selectedIdentity = brandStudioSelection(captured.value)
      if (selectedIdentity.mode !== "identity" || prepared.manifest.name !== selectedIdentity.identityRecipe.name.trim()) throw new Error("The identity name changed. Review a study matching the current name.")
      await importIdentityStudy(captured.board, prepared, signal, nextBoard => commit({ ...captured.value, board: nextBoard }), assertCurrent)
      setStudyReview(undefined)
      return "Reviewed identity masters adopted as one draft edit. Your original board logo is retained. Undo is available in the board toolbar; save the brand to keep this revision."
    })
  }
  const cancelStudy = () => { if (studyPhase) operation.current?.abort(); setStudyReview(undefined); setStudyError("") }
  const removeStudy = () => {
    if (locked || operation.current || !current.current.board.identityStudy) return
    try {
      if (commit({ ...current.current.value, board: brandBoardSchema.parse({ ...current.current.board, identityStudy: undefined }) })) { setStudyReview(undefined); setStudyError(""); setNotice("Identity study removed from this draft. The previous identity fallback is active. Undo restores the study.") }
    } catch (failure) { setStudyError(failure instanceof Error ? failure.message : String(failure)) }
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
  const downloadFontKit = () => void run(async signal => {
    const captured = current.current, fingerprint = JSON.stringify(captured.value)
    const blob = await exportBrandFontKit(captured.board, loadBrandAsset, signal)
    if (signal.aborted || !alive.current || current.current.board.assetNamespace !== captured.board.assetNamespace || JSON.stringify(current.current.value) !== fingerprint) throw new Error("The brand changed during export. Reopen this board before exporting again.")
    downloadBlob(blob, "brand-font-kit.zip")
    return "Selected font originals, licenses and design tokens exported."
  })
  const remove = (role: BrandAssetRole) => update({ ...board, [role]: undefined, ...(role === "customFont" ? { font: "Manrope" as const } : {}) })
  const applyCanvas = (next: BrandKit) => {
    if (locked || operation.current || mockupWork.current || identityWork.current || next.board?.assetNamespace !== current.current.board.assetNamespace || next.board.layout !== current.current.board.layout) return false
    try { return commit({ ...next, board: brandBoardSchema.parse(next.board) }) }
    catch (failure) { setError(String(failure)); return false }
  }
  const reuseCanvasImage = (target: BrandCanvasTarget, asset: BrandBoardAsset) => void run(async signal => {
    const captured = current.current, fingerprint = JSON.stringify(captured.value), destination = brandCanvasImageTarget(target)
    if (!destination) return ""
    await loadBrandAsset(captured.board.assetNamespace, asset, signal)
    if (signal.aborted || !alive.current || current.current.disabled || JSON.stringify(current.current.value) !== fingerprint) throw new Error("The brand changed while reading the original. Your newer draft was kept.")
    const next = destination.role === "application" ? placeBrandApplication(captured.board, asset, destination.slot) : brandBoardSchema.parse({ ...captured.board, [destination.role]: asset })
    if (commit({ ...captured.value, board: next }) === false) throw new Error("The image was not applied. Your previous draft was kept.")
    return asset.name + " applied to this tile. No duplicate upload was created."
  })
  const prepareCanvasPsd = (template: import("@/lib/mockup-template-files").LocalMockupTemplate) => {
    if (operation.current || mockupWork.current || current.current.disabled) return
    void run(async signal => {
            const captured = current.current, fingerprint = JSON.stringify(captured.value)
            const original = await readLocalMockupTemplate(template.id, signal)
            const blob = await prepareMockupArtworkKit(captured.value, captured.board, REAL_MOCKUP_SOURCES[0], loadBrandAsset, signal, original)
            if (signal.aborted || !alive.current || JSON.stringify(current.current.value) !== fingerprint) throw new Error("The brand changed while preparing the PSD kit. Your newer draft was kept.")
            downloadBlob(blob, "brand-working-mockup-" + template.id.slice(0, 12) + ".zip")
            return "Working kit exported with the original PSD and artwork. Edit it in a PSD editor, then replace this tile with the finished image."

    })
    canvasOperation.current = operation.current
  }
  const applyIdentityDirection = (kit: IdentityKit) => {
    if (locked || operation.current || mockupWork.current || identityWork.current) return false
    try {
      const recipe = kit.recipe
      const next = {
        ...current.current.value,
        identityRecipe: recipe,
        name: recipe.name,
        palette: `Ink ${recipe.ink} · Paper ${recipe.paper} · Accent ${recipe.accent}`,
        typography: kit.typography ? kit.typography.fonts.map(font => `${font.role}: ${font.originalName} / weight ${font.weightRange.join("–")} / ${font.style} / ${font.license.spdx}`).join("; ") : recipe.typeface === "serif" ? "Georgia editorial display / Arial body (system fallbacks)" : recipe.typeface === "mono" ? "Courier New display / Arial body (system fallbacks)" : "Arial display and body (system fallback)",
        board: brandBoardSchema.parse({
          ...current.current.board,
          baseColor: recipe.accent.toLowerCase(),
          industry: recipe.industry,
          audience: recipe.audience,
          tagline: recipe.tagline,
          specimen: recipe.headline,
          font: recipe.fontSource === "board" ? current.current.board.font : recipe.typeface === "serif" ? "Georgia" : recipe.typeface === "mono" ? "Courier New" : "Arial",
        }),
      }
      return commit(next)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
      return false
    }
  }
  const updateIdentityRecipe = (recipe: IdentityRecipe, historyGroup?: string) => {
    if (current.current.disabled || operation.current || mockupWork.current || identityWork.current) return false
    const previous = current.current.value.identityRecipe
    const changed = (Object.keys(recipe) as Array<keyof IdentityRecipe>).filter(key => previous?.[key] !== recipe[key])
    try { return commit({ ...current.current.value, identityRecipe: recipe, board: current.current.board }, historyGroup === undefined ? `identity recipe:${changed.join(",")}` : historyGroup || undefined) }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); return false }
  }
  const changeMode = (nextMode: BrandStudioMode) => {
    if (locked || operation.current || mockupWork.current || identityWork.current) return
    try { commit({ ...current.current.value, brandStudioMode: nextMode, board: current.current.board }); setError(""); setNotice("") }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
  }
  const updateBakeryRecipe = (input: BakeryKitInput) => {
    if (locked || operation.current || mockupWork.current || identityWork.current) return false
    try {
      const recipe = bakeryKitRecipeSchema.parse(input), previous = current.current.value.bakeryRecipe
      const changed = (Object.keys(recipe) as Array<keyof BakeryKitInput>).filter(key => previous?.[key] !== recipe[key])
      return commit({ ...current.current.value, brandStudioMode: "bakery", bakeryRecipe: recipe, board: current.current.board }, `bakery recipe:${changed.join(",")}`)
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); return false }
  }
  const applyBakeryDirection = (kit: BakeryKit) => {
    if (locked || operation.current || mockupWork.current || identityWork.current) return false
    try {
      return commit({
        ...current.current.value, brandStudioMode: "bakery", bakeryRecipe: kit.input, name: kit.input.name,
        palette: `Flour ${kit.direction.paper} · Ink ${kit.direction.ink} · Kiln ${kit.direction.accent} · Leaf ${kit.direction.leaf} · Honey ${kit.direction.honey}`,
        typography: "Georgia display / Manrope, Arial utility (system fallbacks)",
        board: brandBoardSchema.parse({ ...current.current.board, baseColor: kit.direction.accent.toLowerCase(), industry: "Artisan bakery", tagline: kit.input.tagline, specimen: kit.input.featuredBread, font: "Georgia" }),
      })
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); return false }
  }
  const saveBakeryApplications = (kit: BakeryKit) => run(async signal => withBrandAssetImports(signal, async (importAsset, publish) => {
    const captured = current.current, fingerprint = JSON.stringify(captured.value)
    const assertCurrent = () => {
      if (signal.aborted || !alive.current || current.current.disabled || useProjects.getState().activeId !== projectId || current.current.board.assetNamespace !== captured.board.assetNamespace || JSON.stringify(current.current.value) !== fingerprint) throw new Error("The brand changed while adding bakery previews. Your newer draft was kept.")
    }
    assertCurrent()
    if (brandStudioMode(captured.value) !== "bakery" || JSON.stringify(buildBakeryKit(captured.value.bakeryRecipe || defaultBakeryKitInput(captured.value.name)).input) !== JSON.stringify(kit.input)) throw new Error("The bakery recipe changed. Add previews from the current direction.")
    if (captured.board.applications?.length) throw new Error("Keep your existing application images. Remove them before adding the complete six-piece set.")
    if (captured.board.assetImports + kit.applications.length > 128) throw new Error("This board has insufficient upload capacity for the complete six-piece set.")
    let nextBoard = captured.board
    for (const application of kit.applications) {
      const file = await renderBakeryApplicationPng(application, signal)
      assertCurrent()
      const asset = await importAsset(nextBoard, "application", file)
      assertCurrent()
      nextBoard = brandBoardSchema.parse({ ...placeBrandApplication(nextBoard, asset), assetImports: nextBoard.assetImports + 1 })
    }
    assertCurrent()
    publish(() => commit({ ...captured.value, brandStudioMode: "bakery", bakeryRecipe: kit.input, board: nextBoard }))
    return "Six bakery previews added as one board edit. Editable SVG masters remain in the complete kit export."
  }))
  return <section className="brand-studio" aria-label="Brand Studio" aria-busy={busy || mockupBusy || identityBusy || (activeSection === "board" && previewLoading)} data-preview-state={activeSection !== "board" ? "idle" : previewLoading ? "loading" : previewError ? "error" : "ready"} onKeyDown={historyKey}>
    <div className="brand-studio-tools">
      <nav className="brand-studio-rail" aria-label="Brand Studio sections">
        <button type="button" className={activeSection === "board" ? "is-active" : ""} aria-current={activeSection === "board" ? "page" : undefined} onClick={() => selectSection("board")}><PanelsTopLeft size={18} aria-hidden="true"/><span>Board</span></button>
        <button type="button" className={activeSection === "identity" ? "is-active" : ""} aria-current={activeSection === "identity" ? "page" : undefined} onClick={() => selectSection("identity")}><WandSparkles size={18} aria-hidden="true"/><span>Identity</span></button>
        <button type="button" className={activeSection === "applications" ? "is-active" : ""} aria-current={activeSection === "applications" ? "page" : undefined} onClick={() => selectSection("applications")}><GalleryVerticalEnd size={18} aria-hidden="true"/><span>Applications</span></button>
        <button type="button" className={activeSection === "palette" ? "is-active" : ""} aria-current={activeSection === "palette" ? "page" : undefined} onClick={() => selectSection("palette")}><Palette size={18} aria-hidden="true"/><span>Palette</span></button>
      </nav>
      {textSession.active && <Button type="button" variant="outline" size="sm" onClick={textSession.canSwitch}>Return to text</Button>}
      <StudioToolbar more={<><Button type="button" variant="ghost" disabled={locked || invalidHex} onClick={() => copyTokens("json")}>Copy JSON tokens</Button><Button type="button" variant="ghost" disabled={locked || invalidHex} onClick={downloadTokens}>Download CSS & JSON</Button><Button type="button" variant="ghost" disabled={locked || invalidHex} onClick={downloadFontKit}>Download font kit</Button></>}>
        <Button type="button" size="icon" variant="ghost" aria-label="Undo brand edit" aria-keyshortcuts="Control+Z Meta+Z" title="Undo brand edit (Ctrl+Z)" disabled={locked || !historyState.canUndo} onClick={() => travel("undo")}><Undo2 size={16} /></Button>
        <Button type="button" size="icon" variant="ghost" aria-label="Redo brand edit" aria-keyshortcuts="Control+Y Control+Shift+Z Meta+Shift+Z" title="Redo brand edit (Ctrl+Y)" disabled={locked || !historyState.canRedo} onClick={() => travel("redo")}><Redo2 size={16} /></Button>
        {activeSection === "board" && <>
          <Button type="button" variant="ghost" className="brand-studio-view-scale" title={detail ? "Fit board to view" : "View board at 100%"} aria-label={detail ? "Fit board to view" : "View board at 100%"} aria-pressed={detail} onClick={() => setDetail(!detail)}>{detail ? "Fit" : "100%"}</Button>
          <label className="brand-board-composition"><select title="Board composition" aria-label="Board composition" value={board.layout || "landscape"} disabled={locked} onChange={event => update({ ...board, layout: event.target.value as NonNullable<BrandBoard["layout"]> })}>{BRAND_BOARD_LAYOUTS.map(layout => <option key={layout} value={layout}>{BRAND_BOARD_LAYOUT_NAMES[layout]}</option>)}</select></label>
          <label className="brand-export-scale"><select title="PNG export size" aria-label="PNG export size" value={scale} disabled={locked} onChange={event => setScale(Number(event.target.value) as 2 | 3)}><option value="2">2× · {dimensions.width * 2} × {dimensions.height * 2}</option><option value="3">3× · {dimensions.width * 3} × {dimensions.height * 3}</option></select></label>
          <Button type="button" variant="outline" disabled={locked || invalidHex || previewLoading || Boolean(previewError)} onClick={exportPng}><Download size={16} />Export PNG</Button>
        </>}
        {(activeSection === "board" || activeSection === "palette") && <Button type="button" variant="ghost" size="icon" className="brand-studio-copy-tokens" aria-label="Copy CSS tokens" title="Copy CSS tokens" disabled={locked || invalidHex} onClick={() => copyTokens("css")}><Copy size={16} /></Button>}
        {busy && <Button type="button" variant="ghost" onClick={() => { operation.current?.abort(); setNotice("Operation cancelled.") }}>Cancel</Button>}
      </StudioToolbar>
    </div>
    <div ref={workspaceLayout} className="brand-studio-layout" data-inspector-width={visibleInspectorWidth} data-active-section={activeSection}>
      {activeSection === "board" && <div className="brand-board-stage" id={`${id}-board`}>
        <div hidden={Boolean(previewError)} className={"brand-board-scroll" + (detail ? " brand-board-scroll-detail" : "")} tabIndex={detail ? 0 : undefined} aria-label={detail ? "Full size brand board, scroll to inspect" : undefined}><figure data-layout={board.layout || "landscape"} className={"brand-board-figure" + (detail ? " brand-board-detail" : "")}><canvas ref={canvas} width={dimensions.width} height={dimensions.height} aria-label={`Brand identity board for ${value.name || "your brand"}. ${BRAND_BOARD_LAYOUT_NAMES[board.layout || "landscape"]}. Original media, typography and captured colors.`} />
          <BrandCanvasEditor key={board.assetNamespace + ":" + layout} value={value} board={board} locked={locked} onApply={applyCanvas} onCancelOperation={() => { if (canvasOperation.current && canvasOperation.current === operation.current) { canvasOperation.current.abort(); setNotice("Canvas operation cancelled. Your previous image was kept.") } }} onReuse={(target, asset) => { reuseCanvasImage(target, asset); canvasOperation.current = operation.current }} onImport={(target, file, fingerprint) => { const destination = brandCanvasImageTarget(target); if (destination) { importSelection(destination.role, async () => ({ file }), destination.slot, fingerprint); canvasOperation.current = operation.current } }} onFont={(role, family, font) => importSelection(role, signal => readLibraryFont(family, font, signal))} onPreparePsd={prepareCanvasPsd} />
        </figure></div>
        {!previewError && <p className="brand-board-caption">Select a tile to edit. Paste or drop an image, or drop a PSD or ZIP to prepare its source kit.</p>}
        {!previewError && missingVisuals && <p className="brand-board-caption">Concept preview · {missingVisuals} needed to fill this composition.</p>}
        {previewLoading && <p role="status" className="brand-board-caption">Preparing this board preview…</p>}
        {previewError && <div className="service-panel"><div role="alert"><strong>Board preview unavailable</strong><p className="brand-board-caption">{previewError}</p><p className="brand-board-caption">Your draft is kept. Retry the preview, or replace the unavailable original in Board details.</p></div><Button type="button" variant="outline" disabled={locked} onClick={() => setPreviewRetry(attempt => attempt + 1)}>Retry board preview</Button></div>}
      </div>}
      {activeSection !== "identity" && <BrandStudioResizer width={visibleInspectorWidth} minWidth={BRAND_INSPECTOR_WIDTH_MIN} maxWidth={responsiveInspectorMaxWidth} step={BRAND_INSPECTOR_WIDTH_STEP} label="Resize properties panel" onWidthChange={setInspectorWidth} />}
      {activeSection !== "identity" && <fieldset className="brand-studio-inspector" data-section={activeSection} disabled={locked}>
        <legend>{activeSection === "board" ? "Board details" : activeSection === "applications" ? "Application context" : "Palette context"}</legend>
        {activeSection !== "board" && <p className="brand-studio-inspector-context">{activeSection === "applications" ? "These details apply to all mockups." : "The base color sets the eleven shades in this palette."}</p>}
        <div className="brand-base-color">
          <label htmlFor={id + "-color"}>Base color · 500</label>
          <div>
            <BoardColorPicker key={board.assetNamespace} projectId={projectId} value={board.baseColor} disabled={locked} onApply={next => {
              if (next !== board.baseColor && !update({ ...board, baseColor: next })) return false
              setHex(next)
              return true
            }} />
            <Input ref={colorInput} id={id + "-color"} value={hex} maxLength={7} spellCheck={false} aria-invalid={invalidHex} onChange={event => { const next = event.target.value; setHex(next); if (/^#[0-9a-f]{6}$/i.test(next)) update({ ...board, baseColor: next.toLowerCase() }, "baseColor") }} />
          </div>
        </div>
        {invalidHex && <p className="project-error" role="alert">Use a six-digit hex color, such as #46798c.</p>}
        <label htmlFor={id + "-name"}>Board wordmark<Input ref={nameInput} id={id + "-name"} value={value.name} maxLength={160} dir="auto" onChange={event => commit({ ...value, name: event.target.value, board }, "wordmark")} /></label>
        <label>Industry<Input value={board.industry} maxLength={120} dir="auto" onChange={event => update({ ...board, industry: event.target.value }, "industry")} /></label>
        <label>Audience<Input value={board.audience || ""} maxLength={400} dir="auto" placeholder="Target audience" onChange={event => update({ ...board, audience: event.target.value }, "audience")} /></label>
        <label>Brand personality<Input value={board.personality || ""} maxLength={400} dir="auto" placeholder="Traits and tone" onChange={event => update({ ...board, personality: event.target.value }, "personality")} /></label>
        <label>Mobile concept tagline<Input value={board.tagline} maxLength={200} dir="auto" onChange={event => update({ ...board, tagline: event.target.value }, "tagline")} /></label>
        <label>Supporting typeface name<Input value={board.supportingTypeface || ""} maxLength={120} dir="auto" placeholder="Optional font name" onChange={event => update({ ...board, supportingTypeface: event.target.value || undefined }, "supportingTypeface")} /></label>
        <details open={fontLibraryOpen} onToggle={event => setFontLibraryOpen(event.currentTarget.open)}><summary>Browse installed font collection</summary>{fontLibraryOpen && <div className="mt-4"><BrandFontLibrary disabled={locked} onChoose={(role, family, font) => importSelection(role, signal => readLibraryFont(family, font, signal))} /></div>}</details>
        {board.supportingTypeface && !board.supportingFont && <p className="service-hint">The reference name is shown with a local fallback. Import its TTF/WOFF2 file to render the exact font and include the original in the handoff.</p>}
        <label>Typeface<select aria-label="Typeface" ref={fontSelect} value={board.font} onChange={event => update({ ...board, font: event.target.value as BrandBoard["font"] })}><option>Manrope</option><option>Archivo Black</option><option>Segoe UI</option><option>Arial</option><option>Georgia</option><option>Courier New</option>{board.customFont && <option value="custom">{board.customFont.name}</option>}</select></label>
        <label>Type specimen<Textarea aria-label="Type specimen" value={board.specimen} maxLength={600} rows={3} dir="auto" onChange={event => update({ ...board, specimen: event.target.value }, "specimen")} /></label>
        <label>Screenshot fit<select value={board.screenshotFit} onChange={event => update({ ...board, screenshotFit: event.target.value as BrandBoard["screenshotFit"] })}><option value="cover">Fill screen</option><option value="contain">Show full image</option></select></label>
        <label>Logo appearance<select value={board.logoMode} onChange={event => update({ ...board, logoMode: event.target.value as BrandBoard["logoMode"] })}><option value="original">Original colors</option><option value="monochrome">Monochrome silhouette</option></select></label>
        {board.logo && <p className="service-hint">Use a light logo or choose monochrome for contrast on dark tiles.</p>}
        <div className="brand-studio-uploads">{roles.map(role => <div className="brand-studio-upload" key={role}>
          <label>{role === "customFont" || role === "supportingFont" ? <Upload size={14} /> : <ImagePlus size={14} />}{labels[role]}<input ref={node => { fileInputs.current[role] = node }} className="sr-only" type="file" accept={role === "customFont" || role === "supportingFont" ? ".ttf,.woff2" : ".svg,.png,.jpg,.jpeg,.webp"} aria-label={"Import " + labels[role].toLowerCase()} onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) importFile(role, file) }} /></label>
          {board[role] && <div className="brand-studio-asset"><span dir="auto">{board[role]?.name}</span><Button type="button" variant="ghost" size="icon-sm" aria-label={"Remove " + labels[role].toLowerCase()} onClick={() => remove(role)}><X size={14} /></Button><Button type="button" variant="ghost" size="icon-sm" aria-label={"Download original " + labels[role].toLowerCase()} onClick={() => void run(async signal => { const asset = board[role]; if (!asset) return ""; const blob = await loadBrandAsset(board.assetNamespace, asset, signal); if (!signal.aborted) downloadBlob(blob, asset.name); return "Original asset exported." })}><Download size={14} /></Button></div>}
        </div>)}</div>
        <div className="brand-application-assets"><label><ImagePlus size={14} />Application images · up to six<input className="sr-only" type="file" accept=".svg,.png,.jpg,.jpeg,.webp" aria-label="Import application image" disabled={locked || brandBoardApplications(board).filter(Boolean).length >= 6} onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) importFile("application", file) }} /></label><p className="brand-board-caption">Use your actual signage, packaging, stationery or device mockups. These are original images, retained separately from the board export.</p>{board.applications?.map((asset, index) => <div className="brand-studio-asset" key={asset.id}><span dir="auto">{index + 1}. {asset.name}</span><Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove application ${index + 1}`} onClick={() => update(removeBrandApplication(board, asset.id))}><X size={14} /></Button><Button type="button" variant="ghost" size="icon-sm" aria-label={`Download original application ${index + 1}`} onClick={() => void run(async signal => { const blob = await loadBrandAsset(board.assetNamespace, asset, signal); if (!signal.aborted) downloadBlob(blob, asset.name); return "Original application image exported." })}><Download size={14} /></Button></div>)}</div>
      </fieldset>}
    {activeSection === "identity" && <section className="brand-studio-section brand-studio-active-section brand-studio-identity-workspace" data-mode={selection.mode} id={`${id}-identity`} aria-labelledby={selection.mode === "identity" ? `${id}-identity-heading` : undefined} aria-label={selection.mode === "bakery" ? "Bakery identity workflow" : undefined}>
      {selection.mode === "identity" && <header className="brand-studio-section-heading brand-studio-identity-heading"><div><h5 id={`${id}-identity-heading`}>{selection.identityRecipe.name || "Brand identity"}</h5></div><div className="brand-studio-mode-tabs" role="group" aria-label="Identity workflow"><Button type="button" variant="outline" aria-pressed={mode === "identity"} disabled={locked} onClick={() => changeMode("identity")}>Brand identity</Button><Button type="button" variant="outline" aria-pressed={mode === "bakery"} disabled={locked} onClick={() => changeMode("bakery")}>Bakery identity</Button></div></header>}
      {selection.mode === "identity" ? <BrandIdentityGenerator textSession={textSession} recipe={selection.identityRecipe} board={board} designProfileSnapshot={designProfileSnapshot} inspectorWidth={visibleInspectorWidth} inspectorMaxWidth={responsiveInspectorMaxWidth} onInspectorWidthChange={setInspectorWidth} disabled={disabled || busy || mockupBusy} onRecipeChange={updateIdentityRecipe} onApply={applyIdentityDirection} onGenerate={onGenerate ? recipe => onGenerate({ mode: "identity", identityRecipe: recipe }) : undefined} onBusyChange={identityBusyChange} /> : <BakeryKitGenerator recipe={selection.bakeryRecipe} designProfileSnapshot={designProfileSnapshot} board={board} availableSlots={6 - (board.applications?.length || 0)} inspectorWidth={visibleInspectorWidth} inspectorMaxWidth={responsiveInspectorMaxWidth} onInspectorWidthChange={setInspectorWidth} onImportLogo={file => importFile("logo", file)} disabled={locked} onRecipeChange={updateBakeryRecipe} onApply={applyBakeryDirection} onSaveApplications={saveBakeryApplications} onGenerate={onGenerate ? recipe => onGenerate({ mode: "bakery", bakeryRecipe: recipe }) : undefined} workflowSwitcher={<div className="brand-studio-mode-tabs brand-studio-mode-tabs--inspector" role="group" aria-label="Identity workflow"><Button type="button" variant="outline" aria-pressed={false} disabled={locked} onClick={() => changeMode("identity")}>Brand identity</Button><Button type="button" variant="outline" aria-pressed={true} disabled={locked} onClick={() => changeMode("bakery")}>Bakery identity</Button></div>} />}
      {selection.mode === "identity" && <BrandIdentityStudyImport name={selection.identityRecipe.name} background={selection.identityRecipe.paper} ownerKey={studyOwnerKey} study={board.identityStudy} review={readyStudyReview} disabled={locked} phase={studyPhase} error={studyError} producedReview={<BrandProducedStudyReview projectId={projectId} value={value} ownerKey={studyOwnerKey} disabled={locked} onReview={reviewStudy} />} onReview={reviewStudy} onAdopt={adoptStudy} onCancel={cancelStudy} onRemove={removeStudy} />}
    </section>}
    {activeSection === "applications" && <section className="brand-studio-section brand-studio-active-section" id={`${id}-applications`} aria-labelledby={`${id}-applications-heading`}>
      <header className="brand-studio-section-heading"><div><span>Real assets</span><h5 id={`${id}-applications-heading`}>Applications & mockups</h5></div><p>Work with the supplied, mapped templates and the brand’s actual application images.</p></header>
      <fieldset className="brand-layout-choices" disabled={locked}><legend>Board compositions</legend>{BRAND_BOARD_LAYOUTS.map(layout => <button type="button" key={layout} data-layout={layout} aria-pressed={(board.layout || "landscape") === layout} onClick={() => update({ ...board, layout })}><span className="brand-layout-miniature" aria-hidden="true"><i /><i /><i /><i /></span><span><strong>{BRAND_BOARD_LAYOUT_NAMES[layout]}</strong><small>{BRAND_BOARD_LAYOUT_DESCRIPTIONS[layout]}</small></span></button>)}</fieldset>
      <BrandMockupStudio value={value} board={board} disabled={disabled || busy || identityBusy} onChange={commit} onBusyChange={mockupBusyChange} />
    </section>}
    {activeSection === "palette" && <section className="brand-studio-section brand-studio-active-section" id={`${id}-palette`} aria-labelledby={`${id}-palette-heading`}>
      <header className="brand-studio-section-heading">
        <div><h5 id={id + "-palette-heading"}>Palette & token ramp</h5></div>
        <Button type="button" variant="ghost" size="sm" aria-expanded={allShades} onClick={() => setAllShades(!allShades)}>{allShades ? "Show key colors" : "Show all 11 colors"}</Button>
      </header>
      <div className="brand-studio-ramp" data-expanded={allShades}>
        {(allShades ? SHADES : [50, 500, 950] as const).map(shade => <button key={shade} type="button" disabled={locked || invalidHex} aria-label={"Copy shade " + shade + " hex " + ramp[shade]} onClick={() => void run(async signal => {
          await copySharedText(ramp[shade])
          return signal.aborted ? "" : "Copied " + ramp[shade] + " to the clipboard."
        })}>
          <svg aria-hidden="true" width="100%" height="100%"><rect width="100%" height="100%" fill={ramp[shade]} /></svg>
          <small>{shade}</small><code>{ramp[shade]}</code><Copy aria-hidden="true" size={14} />
        </button>)}
      </div>
    </section>}
    <p className="service-hint">Undo and redo keep the last 50 board edits while this studio stays open. Save and review the brand before using this revision in client work.</p>
    {notice && <p role="status" className="service-notice">{notice}</p>}{error && <p role="alert" className="project-error">{error}</p>}
    </div>
  </section>
}
