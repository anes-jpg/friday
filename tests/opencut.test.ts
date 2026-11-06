import {describe,it,expect} from "vitest"
import {newCreative,parseCreative} from "../src/lib/creative/schema"
import {flattenTracks} from "../src/lib/opencut/types"
import {mediaTime,mediaTimeFromSeconds,TICKS_PER_SECOND} from "../src/lib/opencut/time"
import {insertClip,newClip,splitClip,trimClip,moveClip} from "../src/lib/opencut/timeline"
import {videoRenderDocument} from "../src/lib/opencut/render"
const seconds=(value:number)=>mediaTimeFromSeconds({seconds:value})
function fixture(){const doc=newCreative("Video"),asset=crypto.randomUUID();doc.assets=[{id:asset,name:"Footage",mime:"video/webm",bytes:1,duration:2}];const clip=newClip("video","Footage",2,mediaTime({ticks:0}),asset);doc.video.tracks=insertClip(doc.video.tracks,doc.video.tracks.main.id,clip);return {doc,clip}}
describe("OpenCut foundation",()=>{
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
