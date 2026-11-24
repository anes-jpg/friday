import { getAsset } from "./storage"
import type { CreativeDocument, MotionLayer } from "./schema"
import { envelopeAt } from "../opencut/transitions"

export type Pose = { x: number; y: number; scale: number; rotation: number; opacity: number }
export function poseAt(layer: MotionLayer, time: number): Pose {
  const frames = [...layer.keyframes].sort((a,b) => a.time-b.time)
  const base = { x: layer.x, y: layer.y, scale: 1, rotation: 0, opacity: 1 }
  if (!frames.length) return base
  const before = [...frames].reverse().find(k => k.time <= time) ?? frames[0], after = frames.find(k => k.time > time) ?? before
  let fraction = after.time === before.time ? 0 : Math.max(0, Math.min(1, (time-before.time)/(after.time-before.time)))
  if (layer.easing === "smooth") fraction = fraction*fraction*(3-2*fraction)
  const lerp = (key: keyof Pose) => before[key] + (after[key]-before[key])*fraction
  return { x:lerp("x"), y:lerp("y"), scale:lerp("scale"), rotation:lerp("rotation"), opacity:lerp("opacity") }
}
export function newMotionLayer(kind: MotionLayer["kind"], duration: number): MotionLayer {
  return { id:crypto.randomUUID(), name:kind === "text" ? "Title" : kind, kind, text:kind === "text" ? "Your story starts here" : "", color:"#f4f3ef", x:160, y:160, width:640, height:160, fontSize:64, start:0, end:duration, easing:"smooth", keyframes:[] }
}
type Media = { image?: ImageBitmap; element?: HTMLVideoElement | HTMLAudioElement; url?: string }
export class MotionMedia {
  items = new Map<string, Media>()
  private disposed = false
  async load(doc: CreativeDocument) {
    try {
      for (const layer of doc.motion.layers.filter(l => l.assetId)) {
        const id=layer.id,assetId=layer.assetId
        if (this.disposed) throw new Error("Media loading was cancelled")
        const asset=doc.assets.find(a => a.id === assetId); if (!asset) throw new Error("Media asset is missing")
        const blob=await getAsset(doc.id,asset.id,asset.mime)
        if (asset.mime.startsWith("image/")) {
          const image = await createImageBitmap(blob)
          if (image.width*image.height > 32_000_000) { image.close(); throw new Error("Image exceeds 32 megapixels") }
          if (this.disposed) { image.close(); throw new Error("Media loading was cancelled") }
          this.items.set(id,{image})
        } else if (asset.mime.startsWith("video/") || asset.mime.startsWith("audio/")) {
          const element = document.createElement(asset.mime.startsWith("video/") ? "video" : "audio"), url=URL.createObjectURL(blob)
          const entry = {element,url}; this.items.set(id,entry)
          element.preload="auto"; if (element instanceof HTMLVideoElement) element.playsInline=true
          await new Promise<void>((resolve,reject) => {
            const finish=(error?: Error) => { clearTimeout(timer); element.onloadeddata=null; element.onerror=null; error ? reject(error) : resolve() }
            const timer=setTimeout(() => finish(new Error(`Media could not be decoded: ${asset.name}`)),15000)
            element.onloadeddata=() => finish(); element.onerror=() => finish(new Error(`Unsupported or damaged media: ${asset.name}`)); element.src=url; element.load()
          })
        } else throw new Error(`Unsupported media type: ${asset.name}`)
      }
      if (this.disposed) throw new Error("Media loading was cancelled")
    } catch (error) { this.dispose(); throw error }
  }
  sync(layers: MotionLayer[], time: number, playing: boolean) {
    for (const [id,media] of this.items) {
      const element=media.element; if (!element) continue
      const layer=layers.find(l => l.id === id && time >= l.start && time < l.end)
      if (!layer || !playing) element.pause()
      if (!layer) continue
      element.volume=Math.min(1,(layer.gain ?? 1)*(layer.audioEnvelope ? envelopeAt(layer.audioEnvelope,time):1));element.muted=(layer.gain ?? 1) === 0
      const target=Math.min(Math.max(0,(layer.sourceOffset ?? 0)+time-layer.start),Math.max(0,(Number.isFinite(element.duration) ? element.duration : 120)-0.02))
      if (Math.abs(element.currentTime-target) > (playing ? 0.25 : 0.015)) element.currentTime=target
      if (playing && target < element.duration-0.03 && element.paused) void element.play().catch(() => { /* A blocked media track remains paused; the UI reports decoder support at import. */ })
    }
  }
  pause() { this.items.forEach(m => m.element?.pause()) }
  async seek(layers:MotionLayer[],time:number) {
    this.pause()
    for(const [id,media] of this.items) {
      const element=media.element
      if(!(element instanceof HTMLVideoElement))continue
      const layer=layers.find(l=>l.id === id && time >= l.start && time < l.end)
      if(!layer)continue
      const target=Math.min(Math.max(0,(layer.sourceOffset ?? 0)+time-layer.start),Math.max(0,element.duration-0.02))
      if(Math.abs(element.currentTime-target) < 0.001)continue
      await new Promise<void>((resolve,reject)=>{
        const finish=(error?:Error)=>{clearTimeout(timer);element.removeEventListener("seeked",done);element.removeEventListener("error",failed);error ? reject(error) : resolve()}
        const done=()=>finish(),failed=()=>finish(new Error("The imported video could not be decoded at this frame")),timer=setTimeout(()=>finish(new Error("Video seeking timed out")),5000)
        element.addEventListener("seeked",done,{once:true});element.addEventListener("error",failed,{once:true});element.currentTime=target
      })
    }
  }
  dispose() {
    this.disposed=true
    this.items.forEach(m => { m.image?.close(); if (m.element) { m.element.pause(); m.element.removeAttribute("src"); m.element.load() } if (m.url) URL.revokeObjectURL(m.url) }); this.items.clear()
  }
}
export function drawMotion(canvas: HTMLCanvasElement, sequence: CreativeDocument["motion"], time: number, media: MotionMedia) {
  const ctx=canvas.getContext("2d"); if (!ctx) throw new Error("A 2D canvas is required")
  if (canvas.width !== sequence.width) canvas.width=sequence.width
  if (canvas.height !== sequence.height) canvas.height=sequence.height
  ctx.fillStyle=sequence.background; ctx.fillRect(0,0,canvas.width,canvas.height)
  for (const layer of sequence.layers) {
    if (time < layer.start || time >= layer.end || layer.kind === "audio") continue
    const pose=poseAt(layer,time); ctx.save(); ctx.translate(pose.x+layer.width/2,pose.y+layer.height/2); ctx.rotate(pose.rotation*Math.PI/180); ctx.scale(pose.scale,pose.scale); ctx.globalAlpha=pose.opacity; ctx.translate(-layer.width/2,-layer.height/2); ctx.fillStyle=layer.color
    if (layer.kind === "rectangle") ctx.fillRect(0,0,layer.width,layer.height)
    else if (layer.kind === "circle") { ctx.beginPath(); ctx.ellipse(layer.width/2,layer.height/2,layer.width/2,layer.height/2,0,0,Math.PI*2); ctx.fill() }
    else if (layer.kind === "text") {
      ctx.font=`600 ${layer.fontSize}px system-ui,sans-serif`; ctx.textBaseline="top"
      if(layer.caption){ctx.fillStyle="rgba(0,0,0,0.78)";ctx.fillRect(-12,-8,layer.width+24,Math.min(layer.height,layer.text.split("\n").length*layer.fontSize*1.2)+16);ctx.fillStyle=layer.color}
      layer.text.split("\n").forEach((line,i) => ctx.fillText(line,0,i*layer.fontSize*1.2,layer.width))
    }
    else {
      const resource=layer.assetId ? media.items.get(layer.id) : undefined
      if (resource?.image) ctx.drawImage(resource.image,0,0,layer.width,layer.height)
      else if (resource?.element instanceof HTMLVideoElement && resource.element.readyState >= 2) ctx.drawImage(resource.element,0,0,layer.width,layer.height)
    }
    ctx.restore()
  }
}
export function recordingType(): string | null {
  return typeof VideoEncoder === "undefined" ? null : "video/webm"
}
export async function exportMotion(doc: CreativeDocument, canvas: HTMLCanvasElement, signal: AbortSignal, progress: (value: number) => void, format: "webm" | "mp4" = "webm"): Promise<Blob> {
  const { encodeMotion } = await import("./motion-export")
  return encodeMotion(doc, canvas, signal, progress, format)
}
