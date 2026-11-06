import { useEffect, useRef, useState } from "react"
import { flattenTracks, type SceneTracks, type TimelineElement } from "@/lib/opencut/types"
import { getRulerConfig, formatRulerLabel, shouldShowLabel } from "@/lib/opencut/ruler"
import { TICKS_PER_SECOND, roundFrameTicks } from "@/lib/opencut/time"
import { moveClip, trimClip } from "@/lib/opencut/timeline"

type Drag={id:string;side:"move" | "left" | "right";x:number;clip:TimelineElement;tracks:SceneTracks}
/** Canvas interaction adapter for OpenCut's frame ruler, snapping and resize core.
 * Inspector fields and clip buttons offer keyboard alternatives to dragging. */
export function OpenCutTimeline({tracks,time,duration,fps,selected,onSelect,onSeek,onChange,onError}:{tracks:SceneTracks;time:number;duration:number;fps:number;selected?:string;onSelect:(id:string)=>void;onSeek:(time:number)=>void;onChange:(tracks:SceneTracks)=>void;onError:(message:string)=>void}) {
  const canvas=useRef<HTMLCanvasElement>(null),drag=useRef<Drag | null>(null),[preview,setPreview]=useState<SceneTracks | null>(null),[zoom,setZoom]=useState(1)
  const rows=flattenTracks(preview ?? tracks),scale=50*zoom,offset=160
  const width=Math.max(600,offset+duration/TICKS_PER_SECOND*scale+80),height=48+rows.length*64
  useEffect(()=>{
    const element=canvas.current;if(!element)return
    element.width=Math.ceil(width);element.height=height
    const ctx=element.getContext("2d");if(!ctx)return
    const styles=getComputedStyle(element),ink=styles.color,base=styles.backgroundColor
    ctx.fillStyle=base;ctx.fillRect(0,0,width,height);ctx.font="11px Consolas,monospace";ctx.fillStyle=ink
    const rate={numerator:fps,denominator:1},ruler=getRulerConfig({zoomLevel:zoom,fps:rate})
    for(let t=0;t<=duration/TICKS_PER_SECOND+1;t+=ruler.tickIntervalSeconds){const x=offset+t*scale;ctx.globalAlpha=.15;ctx.fillRect(x,32,1,height-32);ctx.globalAlpha=1;if(shouldShowLabel({time:t,labelIntervalSeconds:ruler.labelIntervalSeconds}))ctx.fillText(formatRulerLabel({timeInSeconds:t,fps:rate}),x,18)}
    rows.forEach((track,i)=>{
      const y=48+i*64;ctx.globalAlpha=.7;ctx.fillText(track.name.slice(0,20),8,y+22);ctx.fillText(`${track.type}${track.muted ? " · muted":""}${track.hidden ? " · hidden":""}`,8,y+40)
      track.elements.forEach(clip=>{
        const left=offset+clip.startTime/TICKS_PER_SECOND*scale,w=clip.duration/TICKS_PER_SECOND*scale
        ctx.globalAlpha=clip.id === selected ? .32:.15;ctx.fillRect(left,y,w,48);ctx.globalAlpha=1
        if(clip.id === selected)ctx.strokeRect(left+.5,y+.5,w-1,47)
        ctx.save();ctx.beginPath();ctx.rect(left+4,y,w-8,48);ctx.clip();ctx.fillText(clip.name,left+8,y+20);ctx.globalAlpha=.65;ctx.fillText(`${(clip.duration/TICKS_PER_SECOND).toFixed(2)}s`,left+8,y+38);ctx.restore()
        ctx.globalAlpha=.5;ctx.fillRect(left,y+6,3,36);ctx.fillRect(left+w-3,y+6,3,36)
      })
    });ctx.globalAlpha=1;ctx.fillRect(offset+time/TICKS_PER_SECOND*scale,28,2,height-28)
  },[tracks,preview,time,duration,fps,selected,zoom,width,height])
  const point=(event:React.PointerEvent<HTMLCanvasElement>)=>{const r=event.currentTarget.getBoundingClientRect();return {x:(event.clientX-r.left)*width/r.width,y:(event.clientY-r.top)*height/r.height}}
  const end=(event:React.PointerEvent<HTMLCanvasElement>)=>{if(!drag.current)return;drag.current=null;if(preview)onChange(preview);setPreview(null);if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId)}
  return <div className="opencut-timeline"><div className="opencut-timeline-heading"><strong>Timeline</strong><span className="studio-hint">Drag clips to move · drag edges to trim</span><label>Zoom<input type="range" aria-label="Timeline zoom" min={.25} max={8} step={.25} value={zoom} onChange={e=>setZoom(e.target.valueAsNumber)}/></label></div>
    <div className="opencut-timeline-scroll"><canvas ref={canvas} className="opencut-timeline-canvas" aria-label="Video clip timeline" tabIndex={0}
      onKeyDown={e=>{if(e.key === "ArrowLeft" || e.key === "ArrowRight"){e.preventDefault();onSeek(Math.max(0,Math.min(duration-1,time+(e.key === "ArrowRight" ? 1:-1)*TICKS_PER_SECOND/fps)))}}}
      onPointerDown={e=>{if(e.button !== 0)return;const p=point(e),track=rows[Math.floor((p.y-48)/64)],tick=Math.max(0,(p.x-offset)/scale*TICKS_PER_SECOND),clip=track?.elements.find(c=>tick >= c.startTime && tick <= c.startTime+c.duration);if(!clip){onSeek(Math.min(duration-1,roundFrameTicks({ticks:tick,fps:{numerator:fps,denominator:1}})));return}onSelect(clip.id);drag.current={id:clip.id,side:Math.abs(p.x-(offset+clip.startTime/TICKS_PER_SECOND*scale))<8 ? "left":Math.abs(p.x-(offset+(clip.startTime+clip.duration)/TICKS_PER_SECOND*scale))<8 ? "right":"move",x:p.x,clip,tracks};e.currentTarget.setPointerCapture(e.pointerId)}}
      onPointerMove={e=>{const d=drag.current;if(!d)return;const delta=(point(e).x-d.x)/scale*TICKS_PER_SECOND;try{setPreview(d.side === "move" ? moveClip(d.tracks,d.id,d.clip.startTime+delta,fps):trimClip(d.tracks,d.id,d.side,delta,fps));onError("")}catch(error){setPreview(null);onError(String(error))}}}
      onPointerUp={end} onPointerCancel={()=>{drag.current=null;setPreview(null)}} onLostPointerCapture={()=>{drag.current=null}}/></div>
  </div>
}
