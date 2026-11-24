import { z } from "zod"
import { TICKS_PER_SECOND } from "./time"
import { VIDEO_MAX_SECONDS } from "./limits"
/** Supported subset of OpenCut Classic timeline/types.ts. MIT, OpenCut 2025-2026. */
const id=z.string().uuid(),ticks=z.number().int().min(0).max(VIDEO_MAX_SECONDS*TICKS_PER_SECOND),finite=z.number().finite()
export const clipSchema=z.object({
  id,name:z.string().min(1).max(120),type:z.enum(["video","image","audio","text"]),mediaId:id.optional(),
  startTime:ticks,duration:ticks.min(1),trimStart:ticks,trimEnd:ticks,sourceDuration:ticks.optional(),hidden:z.boolean().default(false),
  params:z.object({fadeIn:ticks.max(5*TICKS_PER_SECOND).default(0),fadeOut:ticks.max(5*TICKS_PER_SECOND).default(0),fadeStart:ticks.optional(),fadeEnd:ticks.optional(),caption:z.boolean().optional(),text:z.string().max(10000).default(""),x:finite.default(0),y:finite.default(0),width:finite.min(1).max(8192).default(1280),height:finite.min(1).max(8192).default(720),
    fontSize:finite.min(8).max(500).default(64),opacity:finite.min(0).max(1).default(1),color:z.string().regex(/^#[0-9a-f]{6}$/i).default("#f4f3ef"),volume:finite.min(-60).max(0).default(0),muted:z.boolean().default(false)}),
}).superRefine((clip,ctx)=>{
  const span=clip.trimStart+clip.duration+clip.trimEnd,start=clip.params.fadeStart ?? 0,end=clip.params.fadeEnd ?? span
  if(clip.startTime+clip.duration>VIDEO_MAX_SECONDS*TICKS_PER_SECOND || span>VIDEO_MAX_SECONDS*TICKS_PER_SECOND)ctx.addIssue({code:"custom",message:"Video clips exceed ten minutes",path:["duration"]})
  if(end<=start || end>clip.trimStart+clip.duration+clip.trimEnd || clip.params.fadeIn+clip.params.fadeOut>end-start)ctx.addIssue({code:"custom",message:"Fades must fit their source span without overlapping",path:["params"]})
})
const trackSchema=z.object({id,name:z.string().min(1).max(120),type:z.enum(["video","text","audio"]),muted:z.boolean().default(false),hidden:z.boolean().default(false),elements:z.array(clipSchema).max(64)})
export const videoSchema=z.object({version:z.literal(1),width:z.number().int().min(240).max(1920),height:z.number().int().min(240).max(1920),fps:z.union([z.literal(24),z.literal(30),z.literal(60)]),
  background:z.string().regex(/^#[0-9a-f]{6}$/i),tracks:z.object({main:trackSchema,overlay:z.array(trackSchema).max(16),audio:z.array(trackSchema).max(16)})})
export type TimelineElement=z.infer<typeof clipSchema>
export type TimelineTrack=z.infer<typeof trackSchema>
export type SceneTracks=z.infer<typeof videoSchema>["tracks"]
export type VideoDocument=z.infer<typeof videoSchema>
export type ElementRef={trackId:string;elementId:string}
export type RetimeConfig={rate:number;maintainPitch?:boolean}
export function emptyVideo():VideoDocument {return {version:1,width:1280,height:720,fps:30,background:"#1c1e1d",tracks:{main:{id:crypto.randomUUID(),name:"Main video",type:"video",muted:false,hidden:false,elements:[]},overlay:[],audio:[]}}}
export function flattenTracks(tracks:SceneTracks):TimelineTrack[] {return [...tracks.overlay,tracks.main,...tracks.audio]}
