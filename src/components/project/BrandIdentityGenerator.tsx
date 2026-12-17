import { useEffect, useId, useMemo, useRef, useState } from "react"
import { ArrowDownToLine, ArrowUpRight, Check, Download, Maximize2, Pencil, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ColorChip } from "@/components/ui/color-picker"
import { downloadBlob } from "@/lib/creative/archive"
import { loadBrandAsset } from "@/lib/brand-board-assets"
import type { BrandBoard } from "@/lib/brand-board"
import { IdentityTypography } from "@/lib/brand-identity-typography"
import type { DesignProfileSnapshot } from "@/lib/brand-design-profile"
import { buildIdentityKit, exportIdentityKit, identityTypographyIssues, IDENTITY_DIRECTIONS, IDENTITY_MARK_VARIATIONS, identityMarkVariationPreview, identitySvgDataUrl, identitySceneUsesMockupPhotography, renderIdentityScenePng, renderIdentityMockupPng, type IdentityKit, type IdentityLogoSource, type IdentityRecipe, type IdentityMockup } from "@/lib/brand-identity-kit"
import { switchIdentityLayout } from "@/lib/brand-identity-layouts"
import { IDENTITY_REFERENCE_TEMPLATES, identityReferenceTemplate, identityReferenceTemplateCanvasId, identityReferenceTemplateLayouts, latestIdentityReferenceTemplateVersion } from "@/lib/brand-reference-templates"
import { identityStudySourcesKey, loadIdentityStudySources, type IdentityStudySources } from "@/lib/brand-identity-study"
import { listLocalMockupScenes, importLocalMockupScenePack, type LocalMockupScene } from "@/lib/brand-mockup-scene-library"
import { referenceMockupBindings, referenceMockupFingerprint, prepareReferenceMockups, type PreparedReferenceMockups } from "@/lib/brand-reference-mockups"
import { buildIdentityPreflight, type IdentityReviewTarget } from "@/lib/brand-identity-preflight"
import { BrandIdentityMockups, BrandMockupSurfacePicker } from "./BrandIdentityMockups"
import { BrandQualityReview } from "./BrandQualityReview"
import { BrandIdentityCanvas, useIdentityTextSession, type IdentityTextSession } from "./BrandIdentityCanvas"
import { BrandStudioResizer } from "./BrandStudioResizer"
import "@/styles/brand-identity-generator.css"

interface BrandIdentityGeneratorProps {
  textSession?: IdentityTextSession
  recipe: IdentityRecipe
  board: BrandBoard
  designProfileSnapshot: DesignProfileSnapshot
  inspectorWidth: number
  inspectorMaxWidth: number
  onInspectorWidthChange: (width: number) => void
  disabled?: boolean
  onRecipeChange: (recipe: IdentityRecipe, historyGroup?: string) => boolean | void
  onApply: (kit: IdentityKit) => boolean | void
  onGenerate?: (recipe: IdentityRecipe) => void
  onBusyChange: (busy: boolean) => void
}

function blobDataUrl(blob: Blob, signal: AbortSignal): Promise<string> {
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

/** The editable recipe is persisted by BrandKit, alongside the original board assets. */
export function BrandIdentityGenerator({ textSession: sharedSession, recipe, board, designProfileSnapshot, inspectorWidth, inspectorMaxWidth, onInspectorWidthChange, disabled = false, onRecipeChange, onApply, onGenerate, onBusyChange }: BrandIdentityGeneratorProps) {
  const id = useId()
  const localSession = useIdentityTextSession(onBusyChange)
  const textSession = sharedSession ?? localSession
  const [selectedId, setSelectedId] = useState(() => {
    const template = identityReferenceTemplate(recipe.referenceTemplateId)
    return template ? identityReferenceTemplateCanvasId(template, recipe.referenceTemplateVersion ?? 1) : ""
  })
  const [reviewTarget, setReviewTarget] = useState<IdentityReviewTarget>()
  const [zoom, setZoom] = useState(false)
  const [notice, setNotice] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [original, setOriginal] = useState<{ key: string; dataUrl: string; name: string; bytes: Uint8Array; mime: string }>()
  const [logoError, setLogoError] = useState("")
  const [applications, setApplications] = useState<{ key: string; sources: IdentityLogoSource[] }>()
  const [applicationError, setApplicationError] = useState("")
  const [fonts, setFonts] = useState<{ key: string; session: IdentityTypography }>()
  const [fontError, setFontError] = useState("")
  const [studyLoad, setStudyLoad] = useState<{ key: string; sources?: IdentityStudySources; error?: string }>()
  const [localScenes, setLocalScenes] = useState<LocalMockupScene[]>([])
  const [sceneLibraryError, setSceneLibraryError] = useState("")
  const [preparingPack, setPreparingPack] = useState(false)
  const [preparedPhotos, setPreparedPhotos] = useState<PreparedReferenceMockups & { key: string }>()
  const [photoError, setPhotoError] = useState<{ key: string; message: string }>()
  const [editingMockup, setEditingMockup] = useState("")
  const [editingFace, setEditingFace] = useState("")
  const packOperation = useRef<AbortController | undefined>(undefined)
  const photoOwnership = useRef("")
  const operation = useRef<AbortController | undefined>(undefined)
  const alive = useRef(true)
  const logoKey = board.logo ? `${board.assetNamespace}:${board.logo.id}:${board.logo.sha256}` : ""
  const applicationKey = JSON.stringify([board.assetNamespace, ...(board.applications || []).map(asset => [asset.id, asset.sha256, asset.name, asset.mime])])
  const fontKey = recipe.fontSource === "board" ? JSON.stringify([board.projectId, board.assetNamespace, board.font, board.font === "custom" ? board.customFont : null, board.supportingFont || null]) : ""
  const studyKey = identityStudySourcesKey(board)
  const designProfileKey = JSON.stringify(designProfileSnapshot)
  const current = useRef({ recipe, logoKey, applicationKey, fontKey, studyKey, designProfileKey, disabled })
  current.current = { recipe, logoKey, applicationKey, fontKey, studyKey, designProfileKey, disabled }
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; operation.current?.abort(); packOperation.current?.abort() }
  }, [])
  useEffect(() => {
    let active = true
    void listLocalMockupScenes().then(scenes => { if (active) setLocalScenes(scenes) }).catch(failure => { if (active) setSceneLibraryError(failure instanceof Error ? failure.message : String(failure)) })
    return () => { active = false }
  }, [])
  useEffect(() => {
    const template = identityReferenceTemplate(recipe.referenceTemplateId)
    setSelectedId(selected => template ? identityReferenceTemplateCanvasId(template, recipe.referenceTemplateVersion ?? 1) : selected.startsWith("reference-") ? "" : selected)
  }, [recipe.referenceTemplateId, recipe.referenceTemplateVersion])
  useEffect(() => {
    const abort = new AbortController()
    setLogoError("")
    if (board.logo) {
      const asset = board.logo
      void loadBrandAsset(board.assetNamespace, asset, abort.signal).then(async blob => {
        const [dataUrl, bytes] = await Promise.all([blobDataUrl(blob, abort.signal), blob.arrayBuffer()])
        if (!abort.signal.aborted) setOriginal({ key: logoKey, dataUrl, name: asset.name, bytes: new Uint8Array(bytes), mime: asset.mime })
      }).catch(failure => { if (!abort.signal.aborted) setLogoError(failure instanceof Error ? failure.message : String(failure)) })
    }
    return () => abort.abort()
  }, [logoKey, board.assetNamespace])
  useEffect(() => {
    const abort = new AbortController()
    setApplicationError("")
    void Promise.all((board.applications || []).map(async asset => {
      const blob = await loadBrandAsset(board.assetNamespace, asset, abort.signal)
      const [dataUrl, bytes] = await Promise.all([blobDataUrl(blob, abort.signal), blob.arrayBuffer()])
      return { dataUrl, bytes: new Uint8Array(bytes), name: asset.name, mime: asset.mime }
    })).then(sources => { if (!abort.signal.aborted) setApplications({ key: applicationKey, sources }) })
      .catch(failure => { if (!abort.signal.aborted) setApplicationError(failure instanceof Error ? failure.message : String(failure)) })
    return () => abort.abort()
  }, [applicationKey, board.assetNamespace])
  useEffect(() => {
    const abort = new AbortController()
    let prepared: IdentityTypography | undefined
    setFontError("")
    if (fontKey) void IdentityTypography.prepare(board, (namespace, asset) => loadBrandAsset(namespace, asset, abort.signal), abort.signal).then(async session => {
      prepared = session
      await session.load(abort.signal)
      if (abort.signal.aborted || !alive.current) { session.dispose(); return }
      setFonts({ key: fontKey, session })
    }).catch(failure => { prepared?.dispose(); if (!abort.signal.aborted && alive.current) setFontError(failure instanceof Error ? failure.message : String(failure)) })
    return () => { abort.abort(); prepared?.dispose() }
  }, [fontKey])
  useEffect(() => {
    const abort = new AbortController()
    if (studyKey) void loadIdentityStudySources(board, (namespace, asset) => loadBrandAsset(namespace, asset, abort.signal), abort.signal)
      .then(sources => { if (!abort.signal.aborted && alive.current) setStudyLoad({ key: studyKey, sources }) })
      .catch(failure => { if (!abort.signal.aborted && alive.current) setStudyLoad({ key: studyKey, error: failure instanceof Error ? failure.message : String(failure) }) })
    return () => abort.abort()
  }, [studyKey])
  const studyNameMismatch = Boolean(board.identityStudy && board.identityStudy.name !== recipe.name.trim())
  const studyError = studyNameMismatch ? "This study belongs to a different identity name. Restore its name, remove the study, or review replacement masters." : studyLoad?.key === studyKey ? studyLoad.error || "" : ""
  const readyStudy = studyKey && !studyNameMismatch && studyLoad?.key === studyKey ? studyLoad.sources : undefined
  const loadingStudy = Boolean(studyKey && !readyStudy && !studyError)
  const readyFonts = fontKey && fonts?.key === fontKey && fonts.session.ready ? fonts.session : undefined
  const loadingFonts = Boolean(fontKey && !readyFonts && !fontError)
  const markVariations = IDENTITY_MARK_VARIATIONS[recipe.mark]
  const markPreviews = useMemo(() => markVariations.map(variation => identityMarkVariationPreview(recipe, variation.index, readyFonts)), [recipe, markVariations, readyFonts])
  const readyLogo = logoKey ? original?.key === logoKey ? original : undefined : undefined
  const loadingLogo = Boolean(logoKey && !readyLogo && !logoError)
  const readyApplications = applications?.key === applicationKey ? applications.sources : undefined
  const loadingApplications = Boolean(board.applications?.length && !readyApplications && !applicationError)
  const mediaError = logoError || applicationError || fontError || studyError
  // An empty controlled input is a valid draft state, but cannot be exported.
  const baseKit = useMemo(() => buildIdentityKit({ ...recipe, name: recipe.name.trim() ? recipe.name : "Your brand", ...(recipe.fontSource === "board" && !readyFonts ? { fontSource: undefined } : {}) }, readyLogo, readyApplications, readyFonts, readyStudy, {}, localScenes), [recipe, readyLogo, readyApplications, readyFonts, readyStudy, localScenes])
  const referenceTemplate = identityReferenceTemplate(recipe.referenceTemplateId)
  const bindings = useMemo(() => referenceTemplate ? referenceMockupBindings(referenceTemplate, recipe.referenceTemplateVersion ?? 1, baseKit.mockups, readyApplications?.length || 0, recipe.mockupAssignments) : [], [referenceTemplate, recipe.referenceTemplateVersion, baseKit, readyApplications, recipe.mockupAssignments])
  const photoKey = JSON.stringify([board.projectId, board.assetNamespace, logoKey, applicationKey, fontKey, studyKey, referenceMockupFingerprint(bindings)])
  photoOwnership.current = photoKey
  const requiredPhotoCount = readyApplications?.length ? 0 : referenceTemplate ? identityReferenceTemplateLayouts(referenceTemplate).find(layout => layout.version === (recipe.referenceTemplateVersion ?? 1))?.slots.filter(slot => slot.mockupId).length || 0 : 0
  const missingPhotos = bindings.length !== requiredPhotoCount
  const photosReady = !requiredPhotoCount || preparedPhotos?.key === photoKey
  const loadingPhotos = Boolean(requiredPhotoCount && !photosReady && photoError?.key !== photoKey && !missingPhotos)
  useEffect(() => {
    const abort = new AbortController()
    if (bindings.length && !missingPhotos && !mediaError && !loadingLogo && !loadingApplications && !loadingFonts && !loadingStudy) {
      void prepareReferenceMockups(bindings, abort.signal).then(result => { if (!abort.signal.aborted) setPreparedPhotos({ ...result, key: photoKey }) })
        .catch(failure => { if (!abort.signal.aborted) setPhotoError({ key: photoKey, message: failure instanceof Error ? failure.message : String(failure) }) })
    }
    return () => abort.abort()
  }, [photoKey, missingPhotos, mediaError, loadingLogo, loadingApplications, loadingFonts, loadingStudy])
  const kit = useMemo(() => photosReady && requiredPhotoCount ? buildIdentityKit(baseKit.recipe, readyLogo, readyApplications, readyFonts, readyStudy, preparedPhotos?.applications, localScenes) : baseKit, [baseKit, photosReady, requiredPhotoCount, preparedPhotos, readyLogo, readyApplications, readyFonts, readyStudy, localScenes])
  const selected = [...kit.scenes, ...kit.logos].find(scene => scene.id === selectedId) || kit.scenes[0]
  const referenceLayouts = referenceTemplate ? identityReferenceTemplateLayouts(referenceTemplate) : []
  const referenceLayout = referenceLayouts.find(layout => layout.version === (recipe.referenceTemplateVersion ?? 1))
  const canvasLocked = disabled || busy || loadingLogo || loadingApplications || loadingFonts || loadingStudy || Boolean(mediaError)
  const locked = canvasLocked || textSession.active
  const hasArchivedCanvasEdits = Object.values(recipe.canvasEditArchive || {}).some(edits => edits && Object.values(edits).some(page => Object.keys(page).length > 0))
    || Object.entries(recipe.canvasEdits || {}).some(([canvasId, page]) => canvasId !== selected.id && Object.keys(page).length > 0)
  const typographyIssues = useMemo(() => identityTypographyIssues(kit), [kit])
  const preflight = useMemo(() => buildIdentityPreflight(kit, undefined, designProfileSnapshot), [kit, designProfileSnapshot])
  const preflightReady = !loadingLogo && !loadingApplications && !loadingFonts && !loadingStudy && !mediaError && photosReady && !missingPhotos
  const mockupsLocked = canvasLocked || typographyIssues.length > 0 || !photosReady || missingPhotos || preparingPack
  const outputLocked = mockupsLocked || textSession.active
  const assignedMockups = bindings.filter((binding, index) => bindings.findIndex(item => item.mockupId === binding.mockupId) === index)
  const selectedMockup = (assignedMockups.find(item => item.mockupId === editingMockup) || assignedMockups[0])?.mockup
  const selectedFace = selectedMockup?.faces.find(face => face.id === editingFace) || selectedMockup?.faces[0]
  const canSwitchCanvas = textSession.canSwitch
  const locateElement = (target: IdentityReviewTarget) => {
    if (!canSwitchCanvas()) return
    const page = [...kit.scenes, ...kit.logos].find(item => item.id === target.canvasId)
    if (page) { setZoom(false); setSelectedId(page.id) }
    setReviewTarget({ ...target })
  }
  useEffect(() => {
    if (reviewTarget) setReviewTarget(undefined)
  }, [reviewTarget])
  const importScenePack = async (file: File) => {
    if (disabled || busy || textSession.active || packOperation.current) return
    const abort = new AbortController(); packOperation.current = abort; setPreparingPack(true); setSceneLibraryError("")
    try { await importLocalMockupScenePack(file, abort.signal); const scenes = await listLocalMockupScenes(); if (!abort.signal.aborted && alive.current) { setLocalScenes(scenes); setNotice(`${scenes.length} supplied PSD scenes ready in your local library.`) } }
    catch (failure) { if (!abort.signal.aborted && alive.current) setSceneLibraryError(failure instanceof Error ? failure.message : String(failure)) }
    finally { if (packOperation.current === abort) packOperation.current = undefined; if (alive.current) setPreparingPack(false) }
  }
  const chooseTypeface = (value: string) => {
    if (disabled || busy || textSession.active) return
    const { fontSource: _fontSource, ...legacy } = recipe
    if (onRecipeChange(value === "board" ? { ...recipe, fontSource: "board" } : { ...legacy, typeface: value as IdentityRecipe["typeface"] }) !== false) { setNotice(""); setError("") }
  }
  const updateRecipe = (next: IdentityRecipe, historyGroup?: string) => {
    if (locked || onRecipeChange(next, historyGroup) === false) return false
    setNotice(""); setError("")
    return true
  }
  const update = (patch: Partial<IdentityRecipe>) => updateRecipe({ ...recipe, ...patch })
  const chooseReferenceTemplate = (value: string) => {
    const template = identityReferenceTemplate(value)
    if (value && !template) return
    const next = { ...recipe, referenceTemplateId: template?.id, referenceTemplateVersion: template ? latestIdentityReferenceTemplateVersion(template) : undefined }
    if (updateRecipe(next, "")) setSelectedId(template ? identityReferenceTemplateCanvasId(template, next.referenceTemplateVersion ?? 1) : kit.scenes[0].id)
  }
  const chooseReferenceLayout = (value: string) => {
    if (!referenceTemplate) return
    const version = Number(value)
    if (!referenceLayouts.some(layout => layout.version === version)) return
    if (updateRecipe({ ...recipe, referenceTemplateVersion: version }, "")) setSelectedId(identityReferenceTemplateCanvasId(referenceTemplate, version))
  }
  const chooseDirection = (direction: (typeof IDENTITY_DIRECTIONS)[number]) => updateRecipe({
    ...switchIdentityLayout(recipe, { direction: direction.id }),
    direction: direction.id, accent: direction.accent, paper: direction.paper, ink: direction.ink,
    typeface: direction.typeface, mark: direction.mark, markVariation: 0,
  }, "")
  const apply = () => {
    if (outputLocked || !recipe.name.trim()) return
    try {
      if (onApply(kit) !== false) setNotice("Identity applied to your brand draft. You can undo this from the board toolbar.")
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
  }
  const exportFile = async (format: "kit" | "svg" | "png" | "mockup", mockup?: IdentityMockup) => {
    if (outputLocked || operation.current || !recipe.name.trim()) return
    if (format === "svg" && identitySceneUsesMockupPhotography(selected)) { setNotice("Export this photographed board as PNG. Its print artwork stays editable below."); return }
    const abort = new AbortController(), fingerprint = JSON.stringify(recipe), capturedLogo = logoKey, capturedApplications = applicationKey, capturedFonts = fontKey, capturedStudy = studyKey, capturedPhotos = photoKey, capturedDesignProfile = designProfileKey
    operation.current = abort; setBusy(true); onBusyChange(true); setNotice(""); setError("")
    try {
      const blob = format === "mockup" && mockup ? await renderIdentityMockupPng(mockup, abort.signal) : format === "kit" ? await exportIdentityKit(kit, abort.signal, { designProfile: designProfileSnapshot })
        : format === "png" ? await renderIdentityScenePng(selected, abort.signal)
          : new Blob([selected.svg], { type: "image/svg+xml" })
      if (abort.signal.aborted || !alive.current) return
      if (fingerprint !== JSON.stringify(current.current.recipe) || capturedLogo !== current.current.logoKey || capturedApplications !== current.current.applicationKey || capturedFonts !== current.current.fontKey || capturedStudy !== current.current.studyKey || capturedPhotos !== photoOwnership.current || capturedDesignProfile !== current.current.designProfileKey || current.current.disabled) throw new Error("The identity changed during export. Export your latest version again.")
      const stem = recipe.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "brand"
      downloadBlob(blob, format === "kit" ? `${stem}-identity-kit.zip` : format === "mockup" ? `${stem}-${mockup?.id}.png` : `${stem}-${selected.id}.${format}`)
      setNotice(format === "kit" ? "Kit exported: editable artwork, photographic applications, logo files, guidelines, recipe and design tokens." : `Exported ${format === "mockup" ? mockup?.title : selected.title} as ${format === "mockup" ? "PNG" : format.toUpperCase()}.`)
    } catch (failure) {
      if (alive.current && !abort.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      if (operation.current === abort) operation.current = undefined
      onBusyChange(false)
      if (alive.current) setBusy(false)
    }
  }

  return <section className="identity-generator" aria-labelledby={`${id}-title`} aria-busy={busy || loadingLogo || loadingApplications || loadingFonts || loadingStudy || loadingPhotos || preparingPack}>
    <header className="identity-generator-heading">
      <div><span className="identity-eyebrow">Brand kit / Design workspace</span><h3 id={`${id}-title`}>One identity. Every expression.</h3><p>Build a coordinated identity, then refine the details across your whole kit.</p></div>
      <div className="identity-generator-delivery"><Check size={14} aria-hidden="true" /><span>Editable SVG · Offline guidelines</span></div>
    </header>
    <div className="identity-direction-list" role="group" aria-label="Identity art direction">
      {IDENTITY_DIRECTIONS.map((direction, index) => <button type="button" key={direction.id} disabled={locked} aria-pressed={recipe.direction === direction.id} onClick={() => chooseDirection(direction)}>
        <span className="identity-direction-index">0{index + 1}</span><span className="identity-direction-copy"><strong>{direction.title}</strong><small>{direction.note}</small></span>
        <span className="identity-direction-colors" aria-hidden="true"><ColorChip value={direction.ink} /><ColorChip value={direction.paper} /><ColorChip value={direction.accent} /></span>
      </button>)}
    </div>
    <div className="identity-generator-workspace" data-inspector-width={inspectorWidth}>
      <div className="identity-generator-artwork">
        <div className="identity-preview-toolbar"><span><span className="identity-preview-dot" />Live identity / {selected.title}</span><button type="button" aria-pressed={zoom} disabled={textSession.active} onClick={() => setZoom(!zoom)} aria-label={zoom ? "Fit identity preview" : "Enlarge identity preview"}><Maximize2 size={14} />{zoom ? "Fit" : "Enlarge"}</button></div>
        {mediaError || loadingLogo || loadingApplications || loadingFonts || loadingStudy ? <div className="identity-preview-stage"><p role={mediaError ? "alert" : "status"}>{mediaError || (loadingStudy ? "Verifying and opening the identity study masters…" : loadingFonts ? "Verifying and opening your selected fonts…" : "Opening your original artwork…")}</p></div>
          : <BrandIdentityCanvas textSession={textSession} key={`${board.assetNamespace}:${recipe.layoutVersion}:${recipe.direction}:${selected.id}`} document={selected} reviewTarget={reviewTarget} recipe={recipe} disabled={canvasLocked} enlarged={zoom} onRecipeChange={onRecipeChange} />}
        <div className="identity-scene-list" data-pages={kit.scenes.length} role="group" aria-label="Kit pages">
          {kit.scenes.map((scene, index) => <button type="button" key={scene.id} aria-pressed={scene.id === selected.id} onClick={() => { if (canSwitchCanvas()) setSelectedId(scene.id) }}>
            {preflightReady && <img src={identitySvgDataUrl(scene.svg)} alt="" loading="lazy" />}<span><small>0{index + 1}</small><strong>{scene.title}</strong></span>
          </button>)}
        </div>
        <div className="identity-logo-list" role="group" aria-label="Logo templates">{kit.logos.map(logo => <button type="button" key={logo.id} aria-pressed={logo.id === selected.id} onClick={() => { if (canSwitchCanvas()) setSelectedId(logo.id) }}>{logo.title}</button>)}</div>
        <p className="identity-artwork-caption">{selected.id.startsWith("reference-") ? requiredPhotoCount ? "Your supplied mockup photography with editable brand surfaces. Choose a surface below to change its printing; the photograph updates with your edits." : "Reference-inspired layout with your editable brand content. Original reference logos, photographs and lettering are not included. Select elements to move, resize or recolor them; double-click text to edit." : selected.id === "07-application-gallery" ? "Select an image to move or resize its placement. Original colors, proportions and source files are preserved." : "Select elements to move, resize or recolor them. Double-click text to edit it directly on this canvas."}</p>
        {selected.id.startsWith("reference-") && requiredPhotoCount > 0 && <section className="identity-face-editor" aria-label="Edit reference mockup artwork">
          <div className="identity-face-tabs" role="group" aria-label="Reference mockup scenes">{assignedMockups.map(binding => <button type="button" key={binding.slotId} aria-pressed={selectedMockup?.id === binding.mockupId} onClick={() => { if (!canSwitchCanvas()) return; setEditingMockup(binding.mockupId); setEditingFace("") }}>{binding.mockup.title}</button>)}</div>
          {selectedFace && <><BrandMockupSurfacePicker faces={selectedMockup?.faces || []} selectedId={selectedFace.id} label="Reference print surfaces" disabled={canvasLocked || textSession.active} onSelect={value => { if (canSwitchCanvas()) setEditingFace(value) }} /><BrandIdentityCanvas textSession={textSession} surface key={`${board.assetNamespace}:${selectedFace.canvasId}`} document={{ ...selectedFace, id: selectedFace.canvasId }} recipe={recipe} disabled={canvasLocked} onRecipeChange={onRecipeChange} /><Button type="button" variant="outline" disabled={locked} onClick={() => downloadBlob(new Blob([selectedFace.svg], { type: "image/svg+xml" }), `${selectedMockup?.id}-${selectedFace.id}.svg`)}>Export surface SVG</Button></>}
        </section>}
      </div>
      <BrandStudioResizer className="identity-generator-resizer" width={inspectorWidth} minWidth={280} maxWidth={inspectorMaxWidth} label="Resize identity controls" onWidthChange={onInspectorWidthChange} />
      <aside className="identity-inspector" aria-label="Edit identity system">
        <header><Pencil size={15} /><strong>Make it yours</strong><span>Changes sync across the kit</span></header>
        <div className="identity-reference-control">
          <label>Reference template<select value={recipe.referenceTemplateId || ""} disabled={locked} aria-label="Reference template" aria-describedby={`${id}-reference-note${referenceTemplate ? ` ${id}-reference-details` : ""}`} onChange={event => chooseReferenceTemplate(event.target.value)}><option value="">None</option>{IDENTITY_REFERENCE_TEMPLATES.map(template => <option key={template.id} value={template.id}>{template.title}</option>)}</select></label>
          <p id={`${id}-reference-note`}>Add an editable page inspired by your reference. Your colors, direction and saved canvas edits stay in place.</p>
          {referenceTemplate && <div className="identity-reference-details" id={`${id}-reference-details`}><p>{referenceLayout?.description || referenceTemplate.description}</p><p>Reference: <span>{referenceTemplate.sourceFile}</span></p>{referenceLayouts.length > 1 && <label>Template layout<select value={recipe.referenceTemplateVersion ?? 1} disabled={locked} aria-label="Template layout" onChange={event => chooseReferenceLayout(event.target.value)}>{referenceLayouts.map(layout => <option key={layout.version} value={layout.version}>{layout.title}</option>)}</select></label>}<div className="identity-reference-palette"><span aria-hidden="true"><ColorChip value={referenceTemplate.ink} /><ColorChip value={referenceTemplate.paper} /><ColorChip value={referenceTemplate.accent} /></span><Button type="button" variant="outline" size="sm" disabled={locked} onClick={() => update({ accent: referenceTemplate.accent, paper: referenceTemplate.paper, ink: referenceTemplate.ink })}>Use template palette</Button></div></div>}
        </div>
        <div className="identity-reference-control">
          <strong>Your PSD mockup library</strong><p>{localScenes.length} mapped scenes. Prepared scene packs keep the original photography and print mappings on this device.</p>
          <label>Import mapped mockups<input type="file" accept=".zip,application/zip" aria-label="Import mapped PSD scenes" disabled={disabled || busy || textSession.active || preparingPack} onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void importScenePack(file) }} /></label>
          {preparingPack && <p role="status">Verifying and saving your supplied mockup scenes…</p>}
          {sceneLibraryError && <p role="alert">{sceneLibraryError}</p>}
          {requiredPhotoCount > 0 && referenceLayout?.slots.filter(slot => slot.mockupId).map(slot => <label key={slot.id}>{slot.id.replace(/-/g, " ")}<select aria-label={`Mockup for ${slot.id}`} value={recipe.mockupAssignments?.[slot.id] || bindings.find(binding => binding.slotId === slot.id)?.mockupId || ""} disabled={locked || preparingPack} onChange={event => update({ mockupAssignments: { ...recipe.mockupAssignments, [slot.id]: event.target.value } })}><option value="" disabled>Choose your supplied scene</option>{kit.mockups.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>)}
          {missingPhotos && <p role="status">Import the mapped scene pack to use all supplied photographs, or choose a scene for each panel.</p>}
          {loadingPhotos && <p role="status">Updating your supplied mockup photographs…</p>}
          {photoError?.key === photoKey && <p role="alert">{photoError.message}</p>}
        </div>
        <div className="identity-composition-control"><label>Composition<select value={recipe.layoutVersion} disabled={locked} aria-label="Composition" aria-describedby={`${id}-composition-note`} onChange={event => updateRecipe(switchIdentityLayout(recipe, { layoutVersion: event.target.value as IdentityRecipe["layoutVersion"] }), "")}><option value="directional">Direction layouts</option><option value="classic">Classic layout</option></select></label><p id={`${id}-composition-note`}>Canvas edits are saved separately for each composition. Switch back to restore them.{hasArchivedCanvasEdits && " Other compositions have saved edits."}</p></div>
        <label>Identity name<input value={recipe.name} maxLength={160} dir="auto" disabled={disabled || busy || textSession.active} aria-invalid={!recipe.name.trim() || studyNameMismatch} onChange={event => { if (!disabled && !busy && !textSession.active && onRecipeChange({ ...recipe, name: event.target.value }) !== false) { setNotice(""); setError("") } }} /></label>
        {!recipe.name.trim() && <p className="identity-generator-footnote">Enter a brand name to apply or export this kit.</p>}
        <label>Brand line<input value={recipe.tagline} maxLength={200} dir="auto" disabled={locked} onChange={event => update({ tagline: event.target.value })} /></label>
        <label>Campaign headline<input value={recipe.headline} maxLength={160} dir="auto" disabled={locked} onChange={event => update({ headline: event.target.value })} /></label>
        <div className="identity-inspector-pair"><label>Industry<input value={recipe.industry} maxLength={120} dir="auto" disabled={locked} onChange={event => update({ industry: event.target.value })} /></label><label>Typography<select value={recipe.fontSource === "board" ? "board" : recipe.typeface} disabled={disabled || busy || textSession.active} onChange={event => chooseTypeface(event.target.value)}><option value="board">Selected board fonts</option><option value="sans">Modern sans / system</option><option value="serif">Editorial serif</option><option value="mono">Technical mono</option></select></label></div>
        <label>Audience<input value={recipe.audience} maxLength={400} dir="auto" disabled={locked} onChange={event => update({ audience: event.target.value })} /></label>
        {board.identityStudy ? <p className="identity-original-note"><Check size={14} />Reviewed study masters supply the symbol, wordmark and lockup in this kit. Your original board logo is retained separately. Replace or remove the study above.</p> : board.logo ? <p className="identity-original-note"><Check size={14} />Your original logo is preserved across this kit. Open Board to change it.</p> : <>
          <label>Symbol concept<select value={recipe.mark} disabled={locked} onChange={event => update({ mark: event.target.value as IdentityRecipe["mark"], markVariation: 0 })}><option value="orbit">Orbit / connected geometry</option><option value="ribbon">Ribbon / continuous form</option><option value="monogram">Monogram / initial</option></select></label>
          <fieldset className="identity-mark-variation-picker" disabled={locked}>
            <legend>Explore mark variations</legend>
            <div className="identity-mark-variation-grid" role="group" aria-label="Choose a mark variation">
              {markVariations.map((variation, index) => <button type="button" key={variation.index} aria-pressed={recipe.markVariation === variation.index} aria-label={`${variation.name}: ${variation.note}`} disabled={locked} onClick={() => update({ markVariation: variation.index })}>
                <span className="identity-mark-variation-preview" aria-hidden="true" dangerouslySetInnerHTML={{ __html: markPreviews[index] || "" }} />
                <span className="identity-mark-variation-copy"><strong>{variation.name}</strong><small>{variation.note}</small></span>
              </button>)}
            </div>
          </fieldset>
        </>}
        <fieldset className="identity-color-controls" disabled={locked}><legend>Color system</legend>{([['ink', 'Ink'], ['paper', 'Paper'], ['accent', 'Accent']] as const).map(([key, label]) => <label key={key}><input type="color" value={recipe[key]} aria-label={`${label} identity color`} onChange={event => update({ [key]: event.target.value })} /><span>{label}<small>{recipe[key].toUpperCase()}</small></span></label>)}</fieldset>
        <div className="identity-output-checklist"><strong>Inside your kit</strong><span><Check size={13} />Identity board + five application / system pages</span><span><Check size={13} />{kit.mockups.length} supplied scenes · {kit.mockups.reduce((sum, item) => sum + item.faces.length, 0)} editable print surfaces</span><span><Check size={13} />Logo files + readable brand guidelines</span>{Boolean(readyApplications?.length) && <span><Check size={13} />{readyApplications?.length} original application images + gallery page</span>}<span><Check size={13} />Editable sources + recipe + color tokens</span></div>
        <BrandQualityReview onLocate={mockupsLocked || !recipe.name.trim() ? undefined : locateElement} report={preflightReady ? preflight : undefined} pending="Waiting for identity assets and fonts"
          footnote={preflightReady ? "These deterministic checks do not approve ownership, language shaping, photographic contrast, destination-size legibility or print production. Missing selected-font glyphs block export." : "The report is incomplete until the selected original images, identity masters and fonts are available."} />
        <div className="identity-generator-actions">{onGenerate && <Button type="button" disabled={outputLocked || !recipe.name.trim()} onClick={() => onGenerate(recipe)}>Create original deliverables<ArrowUpRight size={15} /></Button>}<Button type="button" variant={onGenerate ? "outline" : "secondary"} disabled={outputLocked || !recipe.name.trim()} onClick={() => void exportFile("kit")}><Download size={15} />{busy ? "Preparing files…" : "Export editable kit"}</Button><Button type="button" variant="outline" disabled={outputLocked || !recipe.name.trim()} onClick={apply}>Apply to brand draft<ArrowUpRight size={15} /></Button><div><Button type="button" variant="ghost" disabled={outputLocked || !recipe.name.trim() || identitySceneUsesMockupPhotography(selected)} title={identitySceneUsesMockupPhotography(selected) ? "Export the photographed board as PNG; editable print artwork is below." : undefined} onClick={() => void exportFile("svg")}><ArrowDownToLine size={14} />Page SVG</Button><Button type="button" variant="ghost" disabled={outputLocked || !recipe.name.trim()} onClick={() => void exportFile("png")}>Page PNG</Button></div>{busy && <Button type="button" variant="ghost" onClick={() => operation.current?.abort()}><X size={14} />Cancel export</Button>}</div>
        {onGenerate && <p className="identity-generator-footnote">Create original studies and application files with FRIDAY from this brief. Review the request before generation.</p>}
        <p className="identity-generator-footnote">{recipe.fontSource === "board" ? "Selected licensed fonts are embedded in the artwork and included with their licenses. Unselected roles use system fallbacks." : "System font fallbacks."} Application concepts need production dimensions and final media before print or publication.</p>
        {readyFonts && <p className="identity-generator-footnote">{readyFonts.fonts.map(font => `${font.role}: ${font.originalName} · weight ${font.weightRange.join("–")} · ${font.style}`).join(" / ")}</p>}
        {typographyIssues.length > 0 && <p className="project-error" role="alert">{typographyIssues[0]}</p>}
        {loadingFonts && <p role="status">Verifying and loading selected identity fonts…</p>}
        {loadingLogo && <p role="status">Loading the saved original logo…</p>}
        {loadingApplications && <p role="status">Loading your finished application images…</p>}
        {loadingStudy && <p role="status">Loading the saved identity study masters…</p>}
        {mediaError && <p className="project-error" role="alert">{mediaError}</p>}
        {notice && <p className="identity-generator-feedback" role="status">{notice}</p>}
        {error && <p className="project-error" role="alert">{error}</p>}
      </aside>
    </div>
    {preflightReady && <BrandIdentityMockups textSession={textSession} key={`${board.assetNamespace}:${recipe.layoutVersion}:${recipe.direction}`} items={kit.mockups} reviewTarget={reviewTarget} onSelectionChange={() => setReviewTarget(undefined)} recipe={recipe} onRecipeChange={onRecipeChange} disabled={mockupsLocked || !recipe.name.trim()} onExport={item => void exportFile("mockup", item)} />}
  </section>
}
