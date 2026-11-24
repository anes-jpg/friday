import { newMotionLayer } from "../creative/motion"
import type { CreativeDocument } from "../creative/schema"
import { TICKS_PER_SECOND } from "./time"
import { timelineDuration } from "./timeline"
import { clipAudioEnvelope, clipFadeKeyframes } from "./transitions"
import { VIDEO_ASSET_BYTES, VIDEO_MAX_SECONDS, normalizeVideoMediaDuration } from "./limits"

/** Renderer adapter: OpenCut timeline is authoritative; MotionMedia handles local codecs. */
export function videoRenderDocument(doc:CreativeDocument):CreativeDocument {
  const tracks=doc.video.tracks
  // OpenCut overlay[0] is topmost, followed by the main track. Audio is mixed separately.
  const ordered=[...tracks.audio,tracks.main,...[...tracks.overlay].reverse()]
  const duration=timelineDuration(tracks)/TICKS_PER_SECOND
  const layers=ordered.flatMap(track=>track.elements.flatMap(clip=>{
    const audible=(clip.type === "video" || clip.type === "audio") && !track.muted && !clip.params.muted
    const visible=clip.type !== "audio" && !track.hidden && !clip.hidden
    if(!audible && !visible)return []
    const base=newMotionLayer(clip.type,duration)
    return [{...base,id:clip.id,name:clip.name,assetId:clip.mediaId,text:clip.params.text,color:clip.params.color,caption:clip.params.caption,
      x:clip.params.x,y:clip.params.y,width:clip.params.width,height:clip.params.height,fontSize:clip.params.fontSize,
      start:clip.startTime/TICKS_PER_SECOND,end:(clip.startTime+clip.duration)/TICKS_PER_SECOND,sourceOffset:clip.trimStart/TICKS_PER_SECOND,
      easing:"linear" as const,audioEnvelope:clipAudioEnvelope(clip),gain:audible ? 10**(clip.params.volume/20):0,keyframes:clipFadeKeyframes(clip,visible)}]
  }))
  return {...doc,motion:{width:doc.video.width,height:doc.video.height,duration,fps:doc.video.fps,background:doc.video.background,layers}}
}

export async function inspectVideoMedia(file:File):Promise<{duration?:number;width?:number;height?:number}> {
  if(file.size > VIDEO_ASSET_BYTES)throw new Error("Choose media under 32 MB")
  if(file.type.startsWith("image/")){
    const bitmap=await createImageBitmap(file)
    try{if(bitmap.width*bitmap.height > 32_000_000)throw new Error("Image exceeds 32 megapixels");return {width:bitmap.width,height:bitmap.height}}finally{bitmap.close()}
  }
  if(!/^(video|audio)\//.test(file.type))throw new Error("Choose an image, video or audio file")
  const url=URL.createObjectURL(file),element=document.createElement(file.type.startsWith("video/") ? "video":"audio")
  try{
    await new Promise<void>((resolve,reject)=>{
      const finish=(error?:Error)=>{clearTimeout(timer);element.onloadedmetadata=null;element.onerror=null;error ? reject(error):resolve()}
      const timer=setTimeout(()=>finish(new Error("Media metadata could not be decoded")),15000)
      element.onloadedmetadata=()=>finish();element.onerror=()=>finish(new Error("This media format cannot be decoded"));element.preload="metadata";element.src=url
    })
    const duration=normalizeVideoMediaDuration(element.duration)
    return {duration,...(element instanceof HTMLVideoElement ? {width:element.videoWidth,height:element.videoHeight}:{})}
  }finally{element.removeAttribute("src");element.load();URL.revokeObjectURL(url)}
}
