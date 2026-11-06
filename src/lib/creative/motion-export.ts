import { Output, WebMOutputFormat, BufferTarget, CanvasSource, AudioBufferSource, AudioBufferSink, Input, BlobSource, ALL_FORMATS, Quality, canEncodeVideo, canEncodeAudio } from "mediabunny"
import { MotionMedia, drawMotion } from "./motion"
import { getAsset } from "./storage"
import type { CreativeDocument } from "./schema"

async function mixAudio(doc:CreativeDocument, check:()=>void):Promise<AudioBuffer | null> {
  const context=new OfflineAudioContext(2,Math.ceil(doc.motion.duration*48000),48000)
  let tracks=0,decodedBytes=0
  for(const layer of doc.motion.layers.filter(l=>l.kind === "audio" || l.kind === "video")) {
    check()
    if(layer.gain === 0)continue
    const asset=doc.assets.find(a=>a.id === layer.assetId);if(!asset)throw new Error("Audio asset is unavailable")
    const input=new Input({source:new BlobSource(await getAsset(doc.id,asset.id,asset.mime)),formats:ALL_FORMATS})
    try {
      const track=await input.getPrimaryAudioTrack()
      if(!track){if(layer.kind === "audio")throw new Error(`${asset.name} has no audio track`);continue}
      tracks++
      const offset=layer.sourceOffset ?? 0,sourceEnd=offset+layer.end-layer.start
      for await(const chunk of new AudioBufferSink(track).buffers(offset,sourceEnd)) {
        check()
        decodedBytes+=chunk.buffer.length*chunk.buffer.numberOfChannels*4
        if(decodedBytes > 64_000_000)throw new Error("Decoded audio exceeds 64 MB; use fewer or shorter tracks")
        const sourceStart=Math.max(offset,chunk.timestamp),end=Math.min(sourceEnd,chunk.timestamp+chunk.duration)
        const time=layer.start+sourceStart-offset,duration=end-sourceStart
        if(duration <= 0)continue
        const source=context.createBufferSource(),gain=context.createGain();source.buffer=chunk.buffer;gain.gain.value=layer.gain ?? 1;source.connect(gain);gain.connect(context.destination);source.start(Math.max(0,time),sourceStart-chunk.timestamp,duration)
      }
    } finally {input.dispose()}
  }
  if(!tracks)return null
  check();const audio=await context.startRendering();check();return audio
}
export async function encodeMotion(doc:CreativeDocument,canvas:HTMLCanvasElement,signal:AbortSignal,progress:(value:number)=>void):Promise<Blob> {
  const check=()=>{if(signal.aborted)throw new Error("Export cancelled");if(document.hidden)throw new Error("Export stopped because the window became hidden. Keep FRIDAY visible while exporting.")}
  check()
  const quality=new Quality({bitrate:6_000_000})
  const config={width:doc.motion.width,height:doc.motion.height,frameRate:doc.motion.fps,quality}
  const codec=await canEncodeVideo("vp9",config) ? "vp9" : await canEncodeVideo("vp8",config) ? "vp8" : null
  if(!codec)throw new Error("WebCodecs cannot encode this sequence. Use a Chromium browser with hardware acceleration, or export the editable project.")
  const media=new MotionMedia(),target=new BufferTarget(),output=new Output({format:new WebMOutputFormat(),target})
  const cancel=()=>{if(signal.aborted || document.hidden)void output.cancel().catch(()=>undefined)}
  signal.addEventListener("abort",cancel,{once:true});document.addEventListener("visibilitychange",cancel)
  let complete=false
  try {
    await media.load(doc);check()
    const mixed=await mixAudio(doc,check)
    if(mixed && !await canEncodeAudio("opus",{sampleRate:48000,numberOfChannels:2}))throw new Error("This browser cannot encode the imported audio as Opus")
    drawMotion(canvas,doc.motion,0,media)
    const video=new CanvasSource(canvas,{codec,quality,keyFrameInterval:1})
    const audio=mixed ? new AudioBufferSource({codec:"opus",quality:new Quality({bitrate:128000})}) : null
    output.addVideoTrack(video,{frameRate:doc.motion.fps});if(audio)output.addAudioTrack(audio)
    await output.start();check()
    const frameCount=Math.ceil(doc.motion.duration*doc.motion.fps)
    for(let frame=0;frame<frameCount;frame++){
      check();const time=frame/doc.motion.fps
      await media.seek(doc.motion.layers,time);check()
      drawMotion(canvas,doc.motion,time,media)
      await video.add(time,Math.min(1/doc.motion.fps,doc.motion.duration-time))
      progress((frame+1)/frameCount)
      // Yield through the task queue so UI cancellation and navigation stay live.
      await new Promise<void>(resolve=>setTimeout(resolve,0))
    }
    if(audio && mixed)await audio.add(mixed)
    check();await output.finalize();complete=true
    if(!target.buffer || target.buffer.byteLength > 128_000_000)throw new Error("Video output is empty or exceeds 128 MB")
    return new Blob([target.buffer],{type:"video/webm"})
  } catch(error){check();throw error} finally {signal.removeEventListener("abort",cancel);document.removeEventListener("visibilitychange",cancel);if(!complete)await output.cancel();media.dispose()}
}
