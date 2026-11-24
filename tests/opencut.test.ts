import {describe,it,expect} from "vitest"
import {newCreative,parseCreative} from "../src/lib/creative/schema"
import {flattenTracks} from "../src/lib/opencut/types"
import {mediaTime,mediaTimeFromSeconds,TICKS_PER_SECOND} from "../src/lib/opencut/time"
import {insertClip,newClip,splitClip,trimClip,moveClip} from "../src/lib/opencut/timeline"
import {videoRenderDocument} from "../src/lib/opencut/render"
import {poseAt} from "../src/lib/creative/motion"
import {normalizeVideoMediaDuration} from "../src/lib/opencut/limits"
const seconds=(value:number)=>mediaTimeFromSeconds({seconds:value})
function fixture(){const doc=newCreative("Video"),asset=crypto.randomUUID();doc.assets=[{id:asset,name:"Footage",mime:"video/webm",bytes:1,duration:2}];const clip=newClip("video","Footage",2,mediaTime({ticks:0}),asset);doc.video.tracks=insertClip(doc.video.tracks,doc.video.tracks.main.id,clip);return {doc,clip}}
describe("OpenCut foundation",()=>{
  it("reimports ten-minute container padding without extending editable bounds",()=>{
    expect(normalizeVideoMediaDuration(600.013)).toBe(600)
    expect(normalizeVideoMediaDuration(600.04)).toBe(600)
    expect(normalizeVideoMediaDuration(599.5)).toBe(599.5)
    for(const duration of [600.051,601,NaN,Infinity,0,-1]) expect(()=>normalizeVideoMediaDuration(duration)).toThrow(/ten minutes/)
  })
  it("edits late clips and source trims through the ten-minute boundary",()=>{
    const doc=newCreative("Long sequence"),asset=crypto.randomUUID()
    doc.assets=[{id:asset,name:"Long footage",mime:"video/webm",bytes:1,duration:600}]
    const original=newClip("video","Long footage",600,mediaTime({ticks:0}),asset)
    let tracks=insertClip(doc.video.tracks,doc.video.tracks.main.id,original)
    tracks=splitClip(tracks,original.id,seconds(590),30)
    const right=tracks.main.elements[1]
    tracks=trimClip(tracks,right.id,"left",seconds(2),30)
    tracks=moveClip(tracks,right.id,seconds(592),30,false)
    const saved=parseCreative({...doc,video:{...doc.video,tracks}}),layer=videoRenderDocument(saved).motion.layers.at(-1)
    expect(layer).toMatchObject({start:592,end:600,sourceOffset:592})
    expect(()=>newClip("text","Too long",601,mediaTime({ticks:0}))).toThrow()
    expect(()=>parseCreative({...saved,video:{...saved.video,tracks:{...tracks,main:{...tracks.main,elements:[{...right,startTime:seconds(595)}]}}}})).toThrow()
  })
  it("retains source-anchored fades through splitting and saved round trips",()=>{
    const {doc,clip}=fixture()
    doc.video.tracks.main.elements=[{...clip,params:{...clip.params,fadeIn:seconds(.5),fadeOut:seconds(.5),fadeStart:0,fadeEnd:seconds(2)}}]
    const saved=parseCreative(JSON.parse(JSON.stringify(doc)))
    const layer=videoRenderDocument(saved).motion.layers[0]
    expect(poseAt(layer,.25).opacity).toBeCloseTo(.5)
    expect(poseAt(layer,1).opacity).toBe(1)
    expect(poseAt(layer,1.75).opacity).toBeCloseTo(.5)
    saved.video.tracks=splitClip(saved.video.tracks,clip.id,seconds(.25),30)
    const split=videoRenderDocument(saved).motion.layers
    expect(poseAt(split[1],.3).opacity).toBeCloseTo(.6)
    expect(poseAt(split[1],1.75).opacity).toBeCloseTo(.5)
  })
  it("rejects invalid fade spans without changing the original timeline",()=>{
    const {doc,clip}=fixture()
    for(const params of [{fadeIn:-1},{fadeIn:seconds(2),fadeOut:seconds(1)},{fadeStart:seconds(1),fadeEnd:seconds(.5)},{fadeEnd:seconds(3)}]) {
      expect(()=>parseCreative({...doc,video:{...doc.video,tracks:{...doc.video.tracks,main:{...doc.video.tracks.main,elements:[{...clip,params:{...clip.params,...params}}]}}}})).toThrow()
    }
    expect(doc.video.tracks.main.elements[0]).toEqual(clip)
  })
  it("splits source trims without a dropped or repeated frame",()=>{
    const {doc,clip}=fixture();doc.video.tracks=splitClip(doc.video.tracks,clip.id,seconds(1),30)
    const [left,right]=doc.video.tracks.main.elements
    expect(left.duration+right.duration).toBe(clip.duration)
    expect(right.trimStart).toBe(left.trimStart+left.duration)
    for(const c of [left,right])expect(c.trimStart+c.duration+c.trimEnd).toBe(clip.sourceDuration)
    expect(parseCreative(doc).video.tracks.main.elements).toHaveLength(2)
  })
  it("uses the upstream bounded resize at neighboring clips and source extents",()=>{
    const {doc,clip}=fixture();let tracks=splitClip(doc.video.tracks,clip.id,seconds(1),30)
    const right=tracks.main.elements[1]
    tracks=trimClip(tracks,right.id,"left",seconds(-.5),30)
    expect(tracks.main.elements[1].startTime).toBe(seconds(1))
    tracks=trimClip(tracks,right.id,"right",seconds(5),30)
    expect(tracks.main.elements[1].duration).toBe(seconds(1))
    tracks=trimClip(tracks,clip.id,"right",seconds(-.2),30)
    expect(tracks.main.elements[0].duration).toBe(seconds(.8))
    expect(tracks.main.elements[0].trimStart+tracks.main.elements[0].duration+tracks.main.elements[0].trimEnd).toBe(seconds(2))
  })
  it("snaps moves to frame boundaries and rejects same-track overlap",()=>{
    const {doc,clip}=fixture()
    const duplicate={...clip,id:crypto.randomUUID(),startTime:seconds(3)}
    const tracks=insertClip(doc.video.tracks,doc.video.tracks.main.id,duplicate)
    expect(()=>moveClip(tracks,duplicate.id,seconds(1),30,false)).toThrow(/overlap/)
    expect(moveClip(tracks,duplicate.id,seconds(2.04),30).main.elements.find(c=>c.id === duplicate.id)?.startTime).toBe(seconds(2))
  })
  it("maps OpenCut source offsets and track audio state into the actual renderer",()=>{
    const {doc,clip}=fixture();doc.video.tracks=splitClip(doc.video.tracks,clip.id,seconds(1),30)
    const rendered=videoRenderDocument(doc),right=doc.video.tracks.main.elements[1]
    expect(rendered.motion.layers.find(l=>l.id === right.id)).toMatchObject({sourceOffset:1,start:1,end:2,gain:1})
    doc.video.tracks.main.muted=true
    expect(videoRenderDocument(doc).motion.layers.every(l=>l.gain === 0)).toBe(true)
    doc.video.tracks.main.hidden=true
    expect(videoRenderDocument(doc).motion.layers).toHaveLength(0)
  })
  it("rejects damaged timelines and retains the source extent after round trips",()=>{
    const {doc,clip}=fixture();doc.video.tracks.main.elements.push({...clip,id:crypto.randomUUID(),startTime:TICKS_PER_SECOND})
    expect(()=>parseCreative(doc)).toThrow(/overlap/)
    doc.video.tracks.main.elements=[{...clip,trimStart:1}]
    expect(()=>parseCreative(doc)).toThrow(/trims/)
    doc.video.tracks.main.elements=[clip]
    expect(flattenTracks(parseCreative(JSON.parse(JSON.stringify(doc))).video.tracks)[0].elements[0]).toEqual(clip)
  })
})
