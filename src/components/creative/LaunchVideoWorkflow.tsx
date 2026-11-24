import { useEffect, useMemo, useRef, useState } from "react"
import { ArrowRight, Download, Film, Pause, Play, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useCreative } from "@/lib/creative/store"
import { MotionMedia, drawMotion, exportMotion, recordingType } from "@/lib/creative/motion"
import { inspectVideoMedia } from "@/lib/opencut/render"
import { downloadBlob } from "@/lib/creative/archive"
import { LAUNCH_REFERENCES, LAUNCH_SHOTS, composeLaunchFilm, launchAssemblyJson, launchFilmDraft, launchShotTimes, newLaunchFilm, savedLaunchFilm, storeLaunchFilmDraft, type LaunchFilm } from "@/lib/creative/launch-film"
import "@/styles/launch-workflow.css"

/** Numbered readiness groups adapt Watermelon's onboarding-checklist anatomy.
 * https://ui.watermelon.sh/animated-components/onboarding-checklist
 * Its green progress, springs and height animations are omitted. */
export function LaunchVideoWorkflow({ disabled = false, onBusyChange }: { disabled?: boolean; onBusyChange?: (busy: boolean) => void } = {}) {
  const doc = useCreative(state => state.document)!, activation = useCreative(state => state.activation), locked = useCreative(state => state.workflowLocked || state.busy)
  const [settings, setSettings] = useState<LaunchFilm>(() => launchFilmDraft(doc) ?? newLaunchFilm(doc.name)), [issue, setIssue] = useState(""), [notice, setNotice] = useState("")
  const [importing, setImporting] = useState(false), [exporting, setExporting] = useState(false), [progress, setProgress] = useState(0), [loading, setLoading] = useState(false), [time, setTime] = useState(0), [playing, setPlaying] = useState(false)
  const file = useRef<HTMLInputElement>(null), canvas = useRef<HTMLCanvasElement>(null), media = useRef(new MotionMedia()), abort = useRef<AbortController | null>(null), alive = useRef(true), clock = useRef(time)
  clock.current = time
  const stored = savedLaunchFilm(doc), prepared = stored !== null, controlsDisabled = disabled || locked || importing || exporting
  const recoveredSettings = useMemo(() => launchFilmDraft(doc) ?? newLaunchFilm(doc.name), [doc.graph.nodes, doc.name]), settingsSignature = JSON.stringify(recoveredSettings)
  const times = useMemo(() => launchShotTimes(settings), [settings]), visuals = doc.assets.filter(asset => /^(image|video)\//.test(asset.mime)), audio = doc.assets.filter(asset => asset.mime.startsWith("audio/"))
  const reference = LAUNCH_REFERENCES.find(item => item.id === settings.reference)!, duration = times.at(-1)!.end
  const signature = prepared ? doc.motion.layers.filter(layer => layer.assetId).map(layer => `${layer.id}:${layer.assetId}`).join(":") : ""
  useEffect(() => { setSettings(launchFilmDraft(doc) ?? newLaunchFilm(doc.name)); setTime(0); setPlaying(false); setIssue(""); setNotice("") }, [doc.id, activation])
  useEffect(() => { setSettings(current => JSON.stringify(current) === settingsSignature ? current : recoveredSettings) }, [settingsSignature])
  useEffect(() => { alive.current = true; return () => { alive.current = false; abort.current?.abort() } }, [])
  useEffect(() => { onBusyChange?.(importing || exporting); return () => onBusyChange?.(false) }, [importing, exporting, onBusyChange])
  useEffect(() => {
    const resources = new MotionMedia(); media.current = resources
    if (!prepared) return () => resources.dispose()
    let cancelled = false; setLoading(true); setPlaying(false)
    void resources.load(doc).then(() => { if (!cancelled) setLoading(false) }).catch(error => { if (!cancelled) { setIssue(String(error)); setLoading(false) } })
    return () => { cancelled = true; resources.dispose() }
  }, [doc.id, signature, prepared])
  useEffect(() => {
    if (!prepared || loading || !canvas.current) return
    let cancelled = false
    const draw = () => { if (!cancelled && canvas.current) drawMotion(canvas.current, doc.motion, time, media.current) }
    if (playing) draw(); else void media.current.seek(doc.motion.layers, time).then(draw).catch(error => { if (!cancelled) setIssue(String(error)) })
    return () => { cancelled = true }
  }, [doc.motion, time, loading, playing, prepared])
  useEffect(() => {
    const resources = media.current
    if (!playing || loading || !prepared) { resources.pause(); return }
    const start = performance.now(), initial = clock.current; let frame = 0, last = 0
    const tick = (now: number) => {
      const next = initial + (now - start) / 1000
      if (next >= doc.motion.duration) { setTime(Math.max(0, doc.motion.duration - 1 / doc.motion.fps)); setPlaying(false); return }
      if (now - last >= 1000 / doc.motion.fps) { resources.sync(doc.motion.layers, next, true); setTime(next); last = now }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(frame); resources.pause() }
  }, [playing, loading, prepared, doc.motion])
  useEffect(() => { const hide = () => { if (document.hidden) { setPlaying(false); abort.current?.abort() } }; document.addEventListener("visibilitychange", hide); return () => document.removeEventListener("visibilitychange", hide) }, [])
  const setDraft = (next: LaunchFilm) => {
    if (controlsDisabled) return
    setSettings(next); setNotice("")
    try { const current = useCreative.getState(); if (current.document?.id !== doc.id || current.activation !== activation) throw new Error("The Studio project changed. Reopen the launch setup."); const updated = storeLaunchFilmDraft(current.document, next); current.edit(() => updated); if (useCreative.getState().document === current.document) throw new Error(useCreative.getState().error || "Launch setup could not be saved to the draft."); setIssue("") } catch (error) { setIssue(error instanceof Error ? error.message : String(error)) }
  }
  const patch = (update: Partial<LaunchFilm>) => setDraft({ ...settings, ...update })
  const shotPatch = (id: LaunchFilm["shots"][number]["id"], update: Partial<LaunchFilm["shots"][number]>) => setDraft({ ...settings, shots: settings.shots.map(shot => shot.id === id ? { ...shot, ...update } : shot) })
  const prepare = () => {
    try {
      if (controlsDisabled) return
      const next = composeLaunchFilm(doc, settings)
      useCreative.getState().edit(() => next)
      if (useCreative.getState().document === doc) throw new Error(useCreative.getState().error || "The composition could not be prepared.")
      setTime(0); setPlaying(false); setIssue(""); setNotice("Launch film prepared. Preview it, then save the Studio project to keep the editable camera moves and shot plan.")
    } catch (error) { setIssue(error instanceof Error ? error.message : String(error)) }
  }
  const importFiles = async (items: FileList) => {
    if (controlsDisabled) return
    const owner = doc.id, generation = activation; setImporting(true); setIssue(""); setPlaying(false)
    try {
      for (const item of Array.from(items)) {
        const metadata = await inspectVideoMedia(item)
        if (!alive.current || useCreative.getState().document?.id !== owner || useCreative.getState().activation !== generation) throw new Error("The Studio project changed during import. Your current work was kept.")
        const id = await useCreative.getState().addAsset(item)
        if (!alive.current || useCreative.getState().document?.id !== owner || useCreative.getState().activation !== generation) throw new Error("The Studio project changed during import. Your current work was kept.")
        useCreative.getState().edit(current => ({ ...current, assets: current.assets.map(asset => asset.id === id ? { ...asset, ...metadata } : asset) }))
      }
      if (alive.current) setNotice("Media imported locally. Assign a real visual to each shot below.")
    } catch (error) { if (alive.current) setIssue(error instanceof Error ? error.message : String(error)) }
    finally { if (alive.current) setImporting(false) }
  }
  const exportFilm = async (format: "mp4" | "webm") => {
    if (!prepared || controlsDisabled) return
    const snapshot = doc, generation = activation, controller = new AbortController(); abort.current = controller; setPlaying(false); setExporting(true); setProgress(0); setIssue("")
    try {
      const blob = await exportMotion(snapshot, document.createElement("canvas"), controller.signal, value => { if (alive.current) setProgress(value) }, format)
      if (controller.signal.aborted || !alive.current || useCreative.getState().document?.id !== snapshot.id || useCreative.getState().activation !== generation) throw new Error("Export cancelled after the Studio project changed.")
      downloadBlob(blob, `${stored?.productName || doc.name}-launch.${format}`); setNotice(`Launch film exported as ${format.toUpperCase()}.`)
    } catch (error) { if (alive.current && !controller.signal.aborted) setIssue(error instanceof Error ? error.message : String(error)) }
    finally { if (abort.current === controller) abort.current = null; if (alive.current) setExporting(false) }
  }
  return <section className="launch-workflow" aria-label="Launch video workflow">
    <header className="launch-workflow-heading"><div><span className="launch-eyebrow"><Film size={16} />Launch film</span><h3>Start with the product. Cut to the beat.</h3><p>Choose a hub reference, bring your footage and mockups, then build an editable film.</p></div><Button size="sm" variant="outline" disabled={controlsDisabled} onClick={() => file.current?.click()}><Upload size={14} />{importing ? "Importing…" : "Import footage & audio"}</Button><input ref={file} type="file" hidden multiple accept="image/*,video/*,audio/*" aria-label="Launch media import" onChange={event => { const items = event.target.files; if (items?.length) void importFiles(items); event.target.value = "" }} /></header>
    <div className="launch-setup" inert={exporting}>
      <div className="launch-direction"><span className="launch-step">1 · Direction</span><label>Reference<select aria-label="Launch reference" disabled={controlsDisabled} value={settings.reference} onChange={event => patch({ reference: event.target.value as LaunchFilm["reference"] })}>{LAUNCH_REFERENCES.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><p>{reference.description}</p><details><summary>Source in your hub</summary><code>{reference.file}</code></details><div className="launch-fields"><label>Product name<Input aria-label="Launch product name" disabled={controlsDisabled} maxLength={64} value={settings.productName} onChange={event => patch({ productName: event.target.value })} /></label><label>Output<select aria-label="Launch aspect ratio" disabled={controlsDisabled} value={settings.format} onChange={event => patch({ format: event.target.value as LaunchFilm["format"] })}><option value="landscape">16:9 · 1920×1080</option><option value="portrait">9:16 · 1080×1920</option><option value="square">1:1 · 1080×1080</option></select></label><label>Music tempo (BPM)<Input aria-label="Launch BPM" type="number" min={80} max={160} disabled={controlsDisabled} value={settings.bpm} onChange={event => { const bpm = event.target.valueAsNumber; if (Number.isFinite(bpm) && bpm >= 80 && bpm <= 160) patch({ bpm }) }} /></label></div><p className="studio-hint">{duration.toFixed(2)}s · 6 shots · 30 fps. Cuts use whole musical beats; set the BPM from your chosen track.</p></div>
      <div className="launch-sound"><span className="launch-step">2 · Sound & identity</span><label>Music<select aria-label="Launch music" disabled={controlsDisabled} value={settings.musicId || ""} onChange={event => patch({ musicId: event.target.value || undefined })}><option value="">Silent film</option>{audio.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}</select></label><label>Music in point (seconds)<Input aria-label="Launch music in point" type="number" min={0} step={.1} value={settings.musicOffset} disabled={controlsDisabled} onChange={event => { const musicOffset = event.target.valueAsNumber; if (Number.isFinite(musicOffset) && musicOffset >= 0) patch({ musicOffset }) }} /></label><label>Cut accent<select aria-label="Launch cut sound" disabled={controlsDisabled} value={settings.effectId || ""} onChange={event => patch({ effectId: event.target.value || undefined })}><option value="">No cut sound</option>{audio.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}</select></label><p className="studio-hint">Footage is muted. Music is mixed at −12 dB with short fades; a supplied cut accent is mixed at −9 dB.</p><label>Moving object cutout (optional)<select aria-label="Launch moving motif" disabled={controlsDisabled} value={settings.motifId || ""} onChange={event => patch({ motifId: event.target.value || undefined })}><option value="">No object handoff</option>{visuals.filter(asset => asset.mime.startsWith("image/")).map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}</select></label><label>Original logo (optional)<select aria-label="Launch original logo" disabled={controlsDisabled} value={settings.logoId || ""} onChange={event => patch({ logoId: event.target.value || undefined })}><option value="">No logo overlay</option>{visuals.filter(asset => asset.mime.startsWith("image/")).map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}</select></label></div>
    </div>
    <div className="launch-shot-heading"><span className="launch-step">3 · Shot list</span><p>At least three distinct visuals. Product films need a recorded interaction; write a short opening proposition and one final next step.</p></div>
    <div className="launch-shots" inert={exporting}>{LAUNCH_SHOTS.map((definition, index) => { const shot = settings.shots.find(item => item.id === definition.id)!, timing = times[index]; return <fieldset key={definition.id} className="launch-shot"><legend><span>{String(index + 1).padStart(2, "0")}</span>{definition.title}<small>{timing.start.toFixed(1)}–{timing.end.toFixed(1)}s</small></legend><p>{definition.instruction}</p><label>Visual<select aria-label={`${definition.title} visual`} disabled={controlsDisabled} value={shot.assetId || ""} onChange={event => shotPatch(shot.id, { assetId: event.target.value || undefined })}><option value="">Choose imported media</option>{visuals.map(asset => <option key={asset.id} value={asset.id}>{asset.name} · {asset.mime.startsWith("video/") ? `${asset.duration?.toFixed(1) || "?"}s footage` : "image"}</option>)}</select></label><div className="launch-shot-fields"><label>Source in<Input aria-label={`${definition.title} source in`} type="number" min={0} step={.1} disabled={controlsDisabled} value={shot.sourceIn} onChange={event => { const sourceIn = event.target.valueAsNumber; if (Number.isFinite(sourceIn) && sourceIn >= 0) shotPatch(shot.id, { sourceIn }) }} /></label><label>Crop X<Input aria-label={`${definition.title} crop X`} type="number" min={0} max={1} step={.1} disabled={controlsDisabled} value={shot.focalX} onChange={event => { const focalX = event.target.valueAsNumber; if (Number.isFinite(focalX) && focalX >= 0 && focalX <= 1) shotPatch(shot.id, { focalX }) }} /></label><label>Crop Y<Input aria-label={`${definition.title} crop Y`} type="number" min={0} max={1} step={.1} disabled={controlsDisabled} value={shot.focalY} onChange={event => { const focalY = event.target.valueAsNumber; if (Number.isFinite(focalY) && focalY >= 0 && focalY <= 1) shotPatch(shot.id, { focalY }) }} /></label></div><label>On-screen copy ({definition.id === "hook" || definition.id === "close" ? "required" : "optional"})<textarea aria-label={`${definition.title} copy`} disabled={controlsDisabled} maxLength={96} rows={2} value={shot.caption} placeholder="A specific product benefit or a clear next step" onChange={event => shotPatch(shot.id, { caption: event.target.value })} /></label></fieldset> })}</div>
    <div className="launch-actions"><Button size="sm" variant="outline" disabled={controlsDisabled} onClick={prepare}>Build launch film<ArrowRight size={14} /></Button><p>Build replaces this project’s Motion composition. Studio Undo restores it.</p></div>
    {issue && <p role="alert" className="studio-error">{issue}</p>}{notice && <p role="status" className="studio-hint">{notice}</p>}
    {prepared && <div className="launch-preview"><div className="studio-canvas studio-motion-view"><canvas ref={canvas} aria-label="Launch film preview" /></div><div className="launch-preview-controls"><Button size="sm" variant="ghost" disabled={loading || exporting} onClick={() => { if (time >= doc.motion.duration - 1 / doc.motion.fps) setTime(0); setPlaying(value => !value) }}>{playing ? <Pause size={14} /> : <Play size={14} />}{playing ? "Pause film" : "Play film"}</Button><label>Film playhead<input aria-label="Launch film playhead" type="range" min={0} max={Math.max(0, doc.motion.duration - 1 / doc.motion.fps)} step={1 / doc.motion.fps} value={Math.min(time, doc.motion.duration - 1 / doc.motion.fps)} disabled={exporting} onChange={event => { setPlaying(false); setTime(event.target.valueAsNumber) }} /></label><output>{time.toFixed(2)} / {doc.motion.duration.toFixed(2)}s</output></div><div className="launch-actions"><Button size="sm" variant="outline" disabled={loading || controlsDisabled || !recordingType()} onClick={() => void exportFilm("mp4")}><Download size={14} />Export launch MP4</Button><Button size="sm" variant="outline" disabled={loading || controlsDisabled || !recordingType()} onClick={() => void exportFilm("webm")}>Export launch WebM</Button><Button size="sm" variant="ghost" disabled={controlsDisabled} onClick={() => { try { downloadBlob(new Blob([launchAssemblyJson(doc)], { type: "application/json" }), `${stored?.productName || doc.name}-launch-shots.json`) } catch (error) { setIssue(String(error)) } }}>Export shot plan</Button><Button size="sm" variant="ghost" disabled={controlsDisabled} onClick={() => useCreative.setState({ view: "motion" })}>Edit camera moves</Button>{exporting && <><span role="status">Rendering {Math.round(progress * 100)}%</span><Button size="sm" variant="ghost" onClick={() => abort.current?.abort()}>Cancel film export</Button></>}</div>{loading && <p role="status">Loading launch footage…</p>}<p className="studio-hint">Export uses the prepared composition shown here. Rebuild after changing the shot list. Keep FRIDAY visible while rendering; MP4 requires AVC/AAC support on this device.</p></div>}
  </section>
}
