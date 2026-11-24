import { useEffect, useRef, useState } from "react"
import { flattenTracks, type SceneTracks, type TimelineElement } from "@/lib/opencut/types"
import { getRulerConfig, formatRulerLabel, shouldShowLabel } from "@/lib/opencut/ruler"
import { TICKS_PER_SECOND, roundFrameTicks } from "@/lib/opencut/time"
import { moveClip, trimClip } from "@/lib/opencut/timeline"
import { useSettings } from "@/lib/settings"

type Drag={id:string;side:"move" | "left" | "right";x:number;clip:TimelineElement;tracks:SceneTracks;next?:SceneTracks}
/** Canvas interaction adapter for OpenCut's frame ruler, snapping and resize core.
 * Inspector fields and clip buttons offer keyboard alternatives to dragging. */
export function OpenCutTimeline({tracks,time,duration,fps,selected,onSelect,onSeek,onChange,onError}:{tracks:SceneTracks;time:number;duration:number;fps:number;selected?:string;onSelect:(id:string)=>void;onSeek:(time:number)=>void;onChange:(tracks:SceneTracks)=>void;onError:(message:string)=>void}) {
  const theme=useSettings(state=>state.saved.appearance.theme)
  const canvas=useRef<HTMLCanvasElement>(null),scroll=useRef<HTMLDivElement>(null),drag=useRef<Drag | null>(null),[preview,setPreview]=useState<SceneTracks | null>(null),[zoom,setZoom]=useState(1)
  const [viewport,setViewport]=useState({width:600,height:240}),[position,setPosition]=useState({x:0,y:0})
  const rows=flattenTracks(preview ?? tracks),scale=50*zoom,offset=160
  const extentWidth=Math.max(600,offset+duration/TICKS_PER_SECOND*scale+80),extentHeight=48+rows.length*64
  const width=viewport.width,height=Math.min(viewport.height,extentHeight)
  useEffect(()=>{const element=scroll.current;if(!element)return;const measure=()=>{setViewport({width:Math.max(1,element.clientWidth),height:Math.max(1,element.clientHeight)});setPosition({x:element.scrollLeft,y:element.scrollTop})};const observer=new ResizeObserver(measure);observer.observe(element);measure();return()=>observer.disconnect()},[])
  useEffect(()=>{drag.current=null;setPreview(null)},[tracks])
  useEffect(()=>{
    const element=canvas.current;if(!element)return
    element.width=Math.ceil(width);element.height=height
    const ctx=element.getContext("2d");if(!ctx)return
    const styles=getComputedStyle(element),ink=styles.color,base=styles.backgroundColor
    ctx.fillStyle=base;ctx.fillRect(0,0,width,height);ctx.font="11px Consolas,monospace";ctx.fillStyle=ink
    const rate={numerator:fps,denominator:1},ruler=getRulerConfig({zoomLevel:zoom,fps:rate})
    const firstTick=Math.max(0,Math.floor((position.x-offset)/scale/ruler.tickIntervalSeconds)),lastTick=Math.ceil((position.x+width-offset)/scale/ruler.tickIntervalSeconds)
    for(let i=firstTick;i<=lastTick;i++){const t=i*ruler.tickIntervalSeconds;if(t>duration/TICKS_PER_SECOND+1)break;const x=offset+t*scale-position.x;ctx.globalAlpha=.15;ctx.fillRect(x,32-position.y,1,extentHeight-32);ctx.globalAlpha=1;if(shouldShowLabel({time:t,labelIntervalSeconds:ruler.labelIntervalSeconds}))ctx.fillText(formatRulerLabel({timeInSeconds:t,fps:rate}),x,18-position.y)}
    rows.forEach((track,i)=>{
      const y=48+i*64-position.y;if(y+48<0 || y>height)return;ctx.globalAlpha=.7;ctx.fillText(track.name.slice(0,20),8-position.x,y+22);ctx.fillText(`${track.type}${track.muted ? " · muted":""}${track.hidden ? " · hidden":""}`,8-position.x,y+40)
      track.elements.forEach(clip=>{
        const left=offset+clip.startTime/TICKS_PER_SECOND*scale-position.x,w=clip.duration/TICKS_PER_SECOND*scale;if(left+w<0 || left>width)return
        ctx.globalAlpha=clip.id === selected ? .32:.15;ctx.fillRect(left,y,w,48);ctx.globalAlpha=1
        if(clip.id === selected)ctx.strokeRect(left+.5,y+.5,w-1,47)
        ctx.save();ctx.beginPath();ctx.rect(left+4,y,w-8,48);ctx.clip();ctx.fillText(clip.name,left+8,y+20);ctx.globalAlpha=.65;ctx.fillText(`${(clip.duration/TICKS_PER_SECOND).toFixed(2)}s`,left+8,y+38);ctx.restore()
        ctx.globalAlpha=.5;ctx.fillRect(left,y+6,3,36);ctx.fillRect(left+w-3,y+6,3,36)
      })
    });ctx.globalAlpha=1;ctx.fillRect(offset+time/TICKS_PER_SECOND*scale-position.x,28-position.y,2,extentHeight-28)
  },[tracks,preview,time,duration,fps,selected,zoom,width,height,position.x,position.y,extentHeight,theme])
  const point=(event:React.PointerEvent<HTMLCanvasElement>)=>{const r=event.currentTarget.getBoundingClientRect();return {x:(event.clientX-r.left)*width/r.width+(scroll.current?.scrollLeft ?? 0),y:(event.clientY-r.top)*height/r.height+(scroll.current?.scrollTop ?? 0)}}
  const cancel=()=>{drag.current=null;setPreview(null)}
  const end=(event:React.PointerEvent<HTMLCanvasElement>)=>{const current=drag.current;if(!current)return;cancel();if(current.next)onChange(current.next);if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId)}
  return <div className="opencut-timeline"><div className="opencut-timeline-heading"><strong>Timeline</strong><span className="studio-hint">Drag clips to move · drag edges to trim</span><label>Zoom<input type="range" aria-label="Timeline zoom" min={.25} max={8} step={.25} value={zoom} onChange={e=>setZoom(e.target.valueAsNumber)}/></label></div>
    <div ref={scroll} className="opencut-timeline-scroll" onScroll={event=>setPosition({x:event.currentTarget.scrollLeft,y:event.currentTarget.scrollTop})}><canvas ref={canvas} width={width} height={height} className="opencut-timeline-canvas" aria-label="Video clip timeline" tabIndex={0}
      onKeyDown={e=>{if(["ArrowLeft","ArrowRight","Home","End"].includes(e.key)){e.preventDefault();onSeek(e.key === "Home" ? 0:e.key === "End" ? duration-TICKS_PER_SECOND/fps:Math.max(0,Math.min(duration-TICKS_PER_SECOND/fps,time+(e.key === "ArrowRight" ? 1:-1)*TICKS_PER_SECOND/fps)))}}}
      onPointerDown={e=>{if(e.button !== 0)return;const p=point(e);if(p.x<offset)return;const track=rows[Math.floor((p.y-48)/64)],tick=Math.max(0,(p.x-offset)/scale*TICKS_PER_SECOND),clip=track?.elements.find(c=>tick >= c.startTime && tick <= c.startTime+c.duration);if(!clip){onSeek(Math.min(duration-1,roundFrameTicks({ticks:tick,fps:{numerator:fps,denominator:1}})));return}onSelect(clip.id);drag.current={id:clip.id,side:Math.abs(p.x-(offset+clip.startTime/TICKS_PER_SECOND*scale))<8 ? "left":Math.abs(p.x-(offset+(clip.startTime+clip.duration)/TICKS_PER_SECOND*scale))<8 ? "right":"move",x:p.x,clip,tracks};e.currentTarget.setPointerCapture(e.pointerId)}}
      onPointerMove={e=>{const d=drag.current;if(!d)return;const delta=(point(e).x-d.x)/scale*TICKS_PER_SECOND;try{d.next=d.side === "move" ? moveClip(d.tracks,d.id,d.clip.startTime+delta,fps):trimClip(d.tracks,d.id,d.side,delta,fps);setPreview(d.next);onError("")}catch(error){d.next=undefined;setPreview(null);onError(String(error))}}}
      onPointerUp={end} onPointerCancel={cancel} onLostPointerCapture={cancel}/><svg className="opencut-timeline-extent" width={extentWidth} height={Math.max(0,extentHeight-height)} aria-hidden="true"/></div>
  </div>
}
