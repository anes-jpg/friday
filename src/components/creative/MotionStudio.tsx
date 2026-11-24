import { useEffect, useRef, useState } from "react"
import { Plus, Play, Pause, Download, Upload, Copy, Trash2, ArrowUp, ArrowDown, Diamond } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useCreative } from "@/lib/creative/store"
import { MotionMedia, drawMotion, newMotionLayer, poseAt, exportMotion, recordingType } from "@/lib/creative/motion"
import { downloadBlob } from "@/lib/creative/archive"
import type { MotionLayer } from "@/lib/creative/schema"
import { StudioToolbar } from "./StudioToolbar"

export function MotionStudio() {
  const doc=useCreative(s => s.document)!, edit=useCreative(s => s.edit), activation=useCreative(s => s.activation)
  const [selected,setSelected]=useState<string>(), [kind,setKind]=useState<MotionLayer["kind"]>("text"), [time,setTime]=useState(0), [playing,setPlaying]=useState(false), [issue,setIssue]=useState<string | null>(null), [loading,setLoading]=useState(false), [exporting,setExporting]=useState(false), [progress,setProgress]=useState(0), [mediaVersion,setMediaVersion]=useState(0)
  const canvas=useRef<HTMLCanvasElement>(null), timeline=useRef<HTMLCanvasElement>(null), file=useRef<HTMLInputElement>(null), media=useRef(new MotionMedia()), abort=useRef<AbortController | null>(null), clock=useRef(time)
  clock.current=time
  const current=doc.motion.layers.find(l => l.id === selected), pose=current ? poseAt(current,time) : null
  const signature=doc.motion.layers.filter(l => l.assetId).map(l => `${l.id}:${l.assetId}`).sort().join(":")
  useEffect(() => {
    const resources=new MotionMedia(); media.current=resources; let cancelled=false
    setLoading(true); setPlaying(false)
    void resources.load(doc).then(() => { if (!cancelled) { setLoading(false); setMediaVersion(v => v+1); setIssue(null) } }).catch(error => { if (!cancelled) { setLoading(false); setIssue(String(error)) } })
    return () => { cancelled=true; resources.dispose() }
  }, [doc.id, signature])
  useEffect(() => () => abort.current?.abort(), [])
  useEffect(() => { const hidden=() => { if (document.hidden) setPlaying(false) }; document.addEventListener("visibilitychange",hidden); return () => document.removeEventListener("visibilitychange",hidden) }, [])
  useEffect(() => {
    if (!canvas.current || loading) return
    let cancelled=false
    const draw=()=>{if(!cancelled && canvas.current)drawMotion(canvas.current,doc.motion,time,media.current)}
    if(playing){draw();return}
    void media.current.seek(doc.motion.layers,time).then(draw).catch(e=>{if(!cancelled)setIssue(String(e))})
    return()=>{cancelled=true}
  }, [doc.motion,time,loading,mediaVersion,playing])
  useEffect(() => {
    const resources=media.current
    if (!playing || loading) { resources.pause(); return }
    let frame=0, start=performance.now(), initial=clock.current, last=0
    const tick=(now:number) => { const next=initial+(now-start)/1000; if (next >= doc.motion.duration) { setTime(Math.max(0,doc.motion.duration-1/doc.motion.fps)); setPlaying(false); resources.pause(); return } if (now-last >= 1000/doc.motion.fps) { resources.sync(doc.motion.layers,next,true); setTime(next); last=now } frame=requestAnimationFrame(tick) }
    frame=requestAnimationFrame(tick); return () => { cancelAnimationFrame(frame); resources.pause() }
  }, [playing,doc.motion,loading])
  useEffect(() => {
    const element=timeline.current; if (!element) return
    const draw=() => {
      const width=element.clientWidth, height=40+doc.motion.layers.length*40, ratio=window.devicePixelRatio || 1
      element.width=Math.max(1,width*ratio); element.height=height*ratio
      const ctx=element.getContext("2d"); if (!ctx) return; ctx.scale(ratio,ratio)
      const style=getComputedStyle(element), ink=style.color, base=style.backgroundColor
      ctx.fillStyle=base; ctx.fillRect(0,0,width,height); ctx.font="11px Consolas,monospace"; ctx.fillStyle=ink
      for (let i=0;i<=10;i++) { const x=i*(width-160)/10+152; ctx.globalAlpha=0.5; ctx.fillRect(x,24,1,height-24); ctx.globalAlpha=1; ctx.fillText(`${(i*doc.motion.duration/10).toFixed(1)}s`,x-8,16) }
      doc.motion.layers.forEach((l,i) => { const y=40+i*40, left=152+l.start/doc.motion.duration*(width-160), end=152+l.end/doc.motion.duration*(width-160); ctx.globalAlpha=l.id === selected ? 0.5 : 0.2; ctx.fillRect(left,y,end-left,28); ctx.globalAlpha=1; ctx.fillText(l.name.slice(0,19),8,y+18); for (const k of l.keyframes) { const x=152+k.time/doc.motion.duration*(width-160); ctx.beginPath(); ctx.moveTo(x,y+8); ctx.lineTo(x+5,y+14); ctx.lineTo(x,y+20); ctx.lineTo(x-5,y+14); ctx.closePath(); ctx.fill() } })
      const x=152+time/doc.motion.duration*(width-160); ctx.fillRect(x,24,2,height-24)
    }
    const observer=new ResizeObserver(draw); observer.observe(element); draw(); return () => observer.disconnect()
  }, [doc.motion,selected,time])
  const patch=(update:(layer:MotionLayer) => MotionLayer) => { if (current) { setPlaying(false); edit(d => ({ ...d,motion:{ ...d.motion,layers:d.motion.layers.map(l => l.id === current.id ? update(l) : l) } })) } }
  const add=(layer:MotionLayer) => { edit(d => ({ ...d,motion:{ ...d.motion,layers:[...d.motion.layers,layer] } })); setSelected(layer.id) }
  const keyframe=() => { if (current && pose && time >= current.start && time <= current.end) patch(l => ({ ...l,keyframes:[...l.keyframes.filter(k => Math.abs(k.time-time) > 0.01),{time:Number(time.toFixed(3)),...pose}].sort((a,b) => a.time-b.time) })) }
  const importMedia=async (file:File) => {
    setPlaying(false); setLoading(true)
    try { if (!/^(image|video|audio)\//.test(file.type)) throw new Error("Choose a supported image, video or audio file"); const owner=doc.id, assetId=await useCreative.getState().addAsset(file); if (useCreative.getState().document?.id !== owner || useCreative.getState().activation !== activation) throw new Error("Project changed during import"); const kind=file.type.split("/")[0] as "image" | "video" | "audio"; add({ ...newMotionLayer(kind,doc.motion.duration),assetId,name:file.name.slice(0,120),width:kind === "audio" ? 1 : doc.motion.width,height:kind === "audio" ? 1 : doc.motion.height,x:0,y:0 }); setIssue(null) } catch (e) { setIssue(String(e)); setLoading(false) }
  }
  const exportVideo=async () => { setPlaying(false); setExporting(true); setProgress(0); const controller=new AbortController(); abort.current=controller; try { const exportCanvas=document.createElement("canvas"); downloadBlob(await exportMotion(doc,exportCanvas,controller.signal,setProgress),`${doc.name}.webm`); setIssue(null) } catch (e) { if (!controller.signal.aborted) setIssue(String(e)) } finally { abort.current=null; setExporting(false); setMediaVersion(v=>v+1) } }
  const reorder=(delta:number) => { if (!current) return; const index=doc.motion.layers.indexOf(current), next=index+delta; if (next < 0 || next >= doc.motion.layers.length) return; edit(d => { const layers=[...d.motion.layers]; [layers[index],layers[next]]=[layers[next],layers[index]]; return { ...d,motion:{...d.motion,layers} } }) }
  return <div className="studio-editor"><StudioToolbar><select aria-label="New motion layer" value={kind} onChange={e => setKind(e.target.value as MotionLayer["kind"])}>{["text","rectangle","circle"].map(k => <option key={k}>{k}</option>)}</select><Button size="sm" variant="outline" disabled={exporting || doc.motion.layers.length >= 64} onClick={() => add(newMotionLayer(kind,doc.motion.duration))}><Plus size={14} />Add layer</Button><Button size="sm" variant="outline" disabled={loading || exporting || doc.motion.layers.length >= 64} onClick={() => file.current?.click()}><Upload size={14} />Import media</Button><Button size="sm" variant="ghost" disabled={loading || exporting} onClick={() => { if (time >= doc.motion.duration-1/doc.motion.fps) setTime(0); setPlaying(!playing) }}>{playing ? <Pause size={14}/> : <Play size={14}/>} {playing ? "Pause" : "Play"}</Button><Button size="sm" variant="outline" disabled={loading || exporting || !recordingType()} onClick={() => void exportVideo()}><Download size={14}/>Export WebM</Button>{exporting && <><span role="status">Recording {Math.round(progress*100)}%</span><Button size="sm" variant="ghost" onClick={() => abort.current?.abort()}>Cancel export</Button></>}<input type="file" ref={file} hidden accept="image/*,video/*,audio/*" onChange={e => { const f=e.target.files?.[0]; e.target.value=""; if (f) void importMedia(f) }} /></StudioToolbar>
    <div className="studio-editor-grid" inert={exporting}><div className="studio-motion-main"><div className="studio-canvas studio-motion-view"><canvas ref={canvas} aria-label="Motion preview" /></div><div className="studio-scrubber"><label>Playhead<input type="range" min={0} max={doc.motion.duration-1/doc.motion.fps} step={1/doc.motion.fps} value={time} disabled={exporting} onChange={e => { setPlaying(false); setTime(e.target.valueAsNumber) }} /></label><output>{time.toFixed(2)} / {doc.motion.duration}s</output></div><div className="studio-timeline"><canvas ref={timeline} aria-label="Layer timeline" onClick={e => { if (exporting) return; const rect=e.currentTarget.getBoundingClientRect(), x=e.clientX-rect.left,y=e.clientY-rect.top; setPlaying(false); if (x >= 152) setTime(Math.max(0,Math.min(doc.motion.duration-1/doc.motion.fps,(x-152)/(rect.width-160)*doc.motion.duration))); const index=Math.floor((y-40)/40); if (doc.motion.layers[index]) setSelected(doc.motion.layers[index].id) }} /></div></div>
    <aside className="studio-inspector"><h3>Sequence</h3><fieldset className="studio-vector">{(["width","height","duration"] as const).map(field => <label key={field}>{field}<input type="number" value={doc.motion[field]} disabled={exporting} onChange={e => { const value=e.target.valueAsNumber; if (!Number.isFinite(value)) return; setPlaying(false); edit(d => ({ ...d,motion:{ ...d.motion,[field]:value,...(field === "duration" ? {layers:d.motion.layers.map(l => ({...l,start:Math.min(l.start,Math.max(0,value-0.1)),end:Math.min(l.end,value),keyframes:l.keyframes.filter(k => k.time <= value)}))} : {}) } })); if (field === "duration") setTime(0) }} /></label>)}</fieldset><label>Frame rate<select value={doc.motion.fps} disabled={exporting} onChange={e => edit(d => ({ ...d,motion:{ ...d.motion,fps:Number(e.target.value) as 24 | 30 | 60 } }))}>{[24,30,60].map(fps => <option key={fps} value={fps}>{fps} fps</option>)}</select></label><label>Sequence background<input type="color" value={doc.motion.background} onChange={e => edit(d => ({ ...d,motion:{...d.motion,background:e.target.value} }))} /></label>
    <h3>Layers · last is on top</h3><div className="studio-layer-list">{doc.motion.layers.map(l => <button key={l.id} aria-pressed={selected === l.id} onClick={() => setSelected(l.id)}>{l.name} · {l.kind}</button>)}</div>{current && <><label>Layer name<input value={current.name} maxLength={120} onChange={e => patch(l => ({ ...l,name:e.target.value || "Layer" }))} /></label>{current.kind === "text" && <label>Text<textarea value={current.text} onChange={e => patch(l => ({ ...l,text:e.target.value }))} /></label>}<label>Layer color<input type="color" value={current.color} onChange={e => patch(l => ({...l,color:e.target.value}))} /></label>
    <div className="studio-numeric-grid">{(["x","y","width","height","fontSize","start","end"] as const).map(field => <label key={field}>{field}<input type="number" step={field === "start" || field === "end" ? 0.1 : 1} value={current[field]} onChange={e => { const value=e.target.valueAsNumber; if (Number.isFinite(value)) patch(l => ({...l,[field]:value})) }} /></label>)}</div><label>Easing<select value={current.easing} onChange={e => patch(l => ({...l,easing:e.target.value as "linear" | "smooth"}))}><option value="smooth">Smooth</option><option value="linear">Linear</option></select></label>
    <Button size="sm" variant="outline" disabled={time < current.start || time > current.end || current.keyframes.length >= 120} onClick={keyframe}><Diamond size={14}/>Keyframe at playhead</Button><div className="studio-keyframes">{current.keyframes.map(k => <fieldset key={k.time}><legend><button type="button" onClick={() => {setPlaying(false);setTime(k.time)}}>{k.time.toFixed(2)}s</button><button type="button" aria-label={`Delete keyframe ${k.time}`} onClick={() => patch(l => ({...l,keyframes:l.keyframes.filter(frame => frame.time !== k.time)}))}>×</button></legend><div className="studio-numeric-grid">{(["x","y","scale","rotation","opacity"] as const).map(field => <label key={field}>{field}<input type="number" step={field === "opacity" || field === "scale" ? 0.05 : 1} value={k[field]} onChange={e => {const value=e.target.valueAsNumber;if(Number.isFinite(value))patch(l => ({...l,keyframes:l.keyframes.map(frame => frame.time === k.time ? {...frame,[field]:value} : frame)}))}} /></label>)}</div></fieldset>)}</div>
    <div className="studio-actions"><Button size="sm" variant="ghost" aria-label="Move layer down" onClick={() => reorder(-1)}><ArrowDown size={14}/></Button><Button size="sm" variant="ghost" aria-label="Move layer up" onClick={() => reorder(1)}><ArrowUp size={14}/></Button><Button size="sm" variant="outline" disabled={doc.motion.layers.length >= 64} onClick={() => add({...current,id:crypto.randomUUID(),name:`${current.name.slice(0,108)} copy`})}><Copy size={14}/>Duplicate</Button><Button size="sm" variant="ghost" onClick={() => {edit(d => ({...d,motion:{...d.motion,layers:d.motion.layers.filter(l => l.id !== current.id)}}));setSelected(undefined)}}><Trash2 size={14}/>Delete</Button></div></>}
    {loading && <p role="status">Loading media…</p>}{issue && <p role="alert" className="studio-error">{issue}</p>}<p className="studio-hint">Add layers, scrub and edit keyframes. Export uses the draft snapshot at the start, with precise frame timing. Keep the window visible while exporting.</p>{!recordingType() && <p className="studio-hint">WebCodecs encoding is unavailable in this browser. Export the editable project to continue elsewhere.</p>}</aside></div></div>
}
