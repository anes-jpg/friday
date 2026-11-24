import { computeGroupResize } from "./compute-resize"
import { resolveTimelineSnap } from "./snapping"
import { mediaTime, mediaTimeFromSeconds, roundFrameTicks, type MediaTime, TICKS_PER_SECOND } from "./time"
import { flattenTracks, clipSchema, type SceneTracks, type TimelineElement, type TimelineTrack } from "./types"
import { VIDEO_MAX_SECONDS } from "./limits"

/** FRIDAY adapter for OpenCut Classic SceneTracks and snapshot/split commands.
 * Split preserves the upstream trimStart + duration + trimEnd source invariant.
 * Mutations return immutable snapshots, recorded by FRIDAY's existing undo store. */
export function updateTrack(tracks:SceneTracks,id:string,update:(track:TimelineTrack)=>TimelineTrack):SceneTracks {
  return {...tracks,main:tracks.main.id === id ? update(tracks.main):tracks.main,overlay:tracks.overlay.map(t=>t.id === id ? update(t):t),audio:tracks.audio.map(t=>t.id === id ? update(t):t)}
}
export function updateClip(tracks:SceneTracks,id:string,update:(clip:TimelineElement)=>TimelineElement):SceneTracks {
  return {...tracks,main:{...tracks.main,elements:tracks.main.elements.map(c=>c.id === id ? update(c):c)},overlay:tracks.overlay.map(t=>({...t,elements:t.elements.map(c=>c.id === id ? update(c):c)})),audio:tracks.audio.map(t=>({...t,elements:t.elements.map(c=>c.id === id ? update(c):c)}))}
}
export function timelineDuration(tracks:SceneTracks):number {return Math.max(TICKS_PER_SECOND,...flattenTracks(tracks).flatMap(t=>t.elements.map(c=>c.startTime+c.duration)))}
export function insertClip(tracks:SceneTracks,trackId:string,clip:TimelineElement):SceneTracks {
  const track=flattenTracks(tracks).find(t=>t.id === trackId)
  if(!track)throw new Error("Choose a track")
  if(track.type === "video" && !["video","image"].includes(clip.type) || track.type === "text" && clip.type !== "text" || track.type === "audio" && clip.type !== "audio")throw new Error("This clip needs a compatible track")
  if(track.elements.some(c=>c.startTime < clip.startTime+clip.duration && c.startTime+c.duration > clip.startTime))throw new Error("Clips on one track cannot overlap. Choose another track or move the playhead.")
  return updateTrack(tracks,trackId,t=>({...t,elements:[...t.elements,clip]}))
}
export function splitClip(tracks:SceneTracks,id:string,time:number,fps:number):SceneTracks {
  const clip=flattenTracks(tracks).flatMap(t=>t.elements).find(c=>c.id === id)
  if(!clip)throw new Error("Select a clip")
  const splitTime=roundFrameTicks({ticks:time,fps:{numerator:fps,denominator:1}})
  if(splitTime <= clip.startTime || splitTime >= clip.startTime+clip.duration)throw new Error("Move the playhead inside this clip to split it")
  const leftDuration=splitTime-clip.startTime,rightDuration=clip.duration-leftDuration
  return {...tracks,main:splitTrack(tracks.main),overlay:tracks.overlay.map(splitTrack),audio:tracks.audio.map(splitTrack)}
  function splitTrack(track:TimelineTrack):TimelineTrack {return {...track,elements:track.elements.flatMap(c=>c.id !== id ? [c]:[
    {...c,name:`${c.name.slice(0,108)} (left)`,duration:leftDuration,trimEnd:c.trimEnd+rightDuration},
    {...c,id:crypto.randomUUID(),name:`${c.name.slice(0,108)} (right)`,startTime:splitTime,duration:rightDuration,trimStart:c.trimStart+leftDuration}])}}
}
export function trimClip(tracks:SceneTracks,id:string,side:"left" | "right",delta:number,fps:number):SceneTracks {
  const track=flattenTracks(tracks).find(t=>t.elements.some(c=>c.id === id)),clip=track?.elements.find(c=>c.id === id)
  if(!track || !clip)throw new Error("Select a clip")
  const others=track.elements.filter(c=>c.id !== id)
  const left=others.filter(c=>c.startTime+c.duration <= clip.startTime).map(c=>c.startTime+c.duration),right=others.filter(c=>c.startTime >= clip.startTime+clip.duration).map(c=>c.startTime)
  const member={trackId:track.id,elementId:clip.id,startTime:mediaTime({ticks:clip.startTime}),duration:mediaTime({ticks:clip.duration}),trimStart:mediaTime({ticks:clip.trimStart}),trimEnd:mediaTime({ticks:clip.trimEnd}),
    sourceDuration:clip.sourceDuration === undefined ? undefined:mediaTime({ticks:clip.sourceDuration}),leftNeighborBound:left.length ? mediaTime({ticks:Math.max(...left)}):null,rightNeighborBound:mediaTime({ticks:Math.min(VIDEO_MAX_SECONDS*TICKS_PER_SECOND,...right)})}
  const result=computeGroupResize({members:[member],side,deltaTime:mediaTime({ticks:Math.round(delta)}),fps:{numerator:fps,denominator:1}})
  return updateClip(tracks,id,c=>({...c,...result.updates[0].patch}))
}
export function moveClip(tracks:SceneTracks,id:string,time:number,fps:number,snap=true):SceneTracks {
  const clips=flattenTracks(tracks).flatMap(t=>t.elements).filter(c=>c.id !== id)
  const points=clips.flatMap(c=>[{time:mediaTime({ticks:c.startTime}),type:"element-start" as const},{time:mediaTime({ticks:c.startTime+c.duration}),type:"element-end" as const}])
  const target=mediaTime({ticks:Math.max(0,roundFrameTicks({ticks:time,fps:{numerator:fps,denominator:1}}))})
  const start=snap ? resolveTimelineSnap({targetTime:target,snapPoints:points,maxSnapDistance:TICKS_PER_SECOND*0.1}).snappedTime:target
  const track=flattenTracks(tracks).find(t=>t.elements.some(c=>c.id === id)),clip=track?.elements.find(c=>c.id === id)
  if(!track || !clip)throw new Error("Select a clip")
  const next=updateTrack(tracks,track.id,t=>({...t,elements:t.elements.filter(c=>c.id !== id)}))
  return insertClip(next,track.id,{...clip,startTime:Math.min(VIDEO_MAX_SECONDS*TICKS_PER_SECOND-clip.duration,start)})
}
export function newClip(type:TimelineElement["type"],name:string,seconds:number,start:MediaTime,mediaId?:string):TimelineElement {
  return clipSchema.parse({id:crypto.randomUUID(),type,name:name.slice(0,120),mediaId,startTime:start,duration:mediaTimeFromSeconds({seconds}),trimStart:0,trimEnd:0,...(type === "video" || type === "audio" ? {sourceDuration:mediaTimeFromSeconds({seconds})}:{}),params:{text:type === "text" ? "Your title":"",...(type === "text" ? {x:160,y:160,width:960,height:160}:{})}})
}
