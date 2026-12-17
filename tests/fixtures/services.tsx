import React, { useState } from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import "../../src/styles/theme.css"
import "../../src/styles/brand-studio.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"
import { useSettings } from "../../src/lib/settings"
import { applyMotionPreference, type MotionPreference } from "../../src/lib/motion-preference"
import type { ProjectItem } from "../../src/lib/projects"

const read=<T,>(key:string,fallback:T):T=>{const raw=localStorage.getItem(key);return raw?JSON.parse(raw) as T:fallback}
let records=read<ProjectItem[]>("service-fixture-records",[]),width=1100,height=800,failSave=false
let nextWrite:Promise<void>|undefined, releaseWrite:(()=>void)|undefined, writePending=false
let nextAssetRead:Promise<void>|undefined,releaseAssetRead:(()=>void)|undefined,assetReadPending=false
const counts={writes:0,assetReads:0}
let browserUrl="http://127.0.0.1:1441/tests/fixtures/delivery-audit.html"
const label="browser-session-550e8400-e29b-41d4-a716-446655440009"
mockIPC(async(command,args)=>{
  if(command==="workspace_save"){
    counts.writes++
    const pending=nextWrite;nextWrite=undefined
    if(pending){writePending=true;await pending;writePending=false}
    if(failSave)throw new Error("Fixture disk save failed")
    if(args.kind==="item"){const item=args.record as ProjectItem;records=[...records.filter(value=>value.id!==item.id),item];localStorage.setItem("service-fixture-records",JSON.stringify(records))}
    return null
  }
  if(command==="workspace_select"||command==="save_daily_preferences")return null
  if(command==="get_run_history"||command==="get_reconcile_actions")return []
  if(command==="creative_asset_put"){localStorage.setItem(`service-fixture-asset:${args.documentId}:${args.assetId}`,JSON.stringify(args.bytes));return null}
  if(command==="creative_asset_get"){
    counts.assetReads++
    const pending=nextAssetRead;nextAssetRead=undefined
    if(pending){assetReadPending=true;await pending;assetReadPending=false}
    return read<number[]>(`service-fixture-asset:${args.documentId}:${args.assetId}`,[])
  }
  if(command==="open_browser_session"){browserUrl=String(args.url);return label}
  if(command==="list_browser_sessions")return [{label,url:browserUrl,title:"Delivery fixture"}]
  if(command==="resize_browser_delivery"){width=Number(args.width);height=Number(args.height);return null}
  if(command==="audit_browser_delivery")return {label,url:browserUrl,title:"Delivery fixture",width,height,scanned:24,truncated:false,checks:["Horizontal page overflow","Page title","Document language","Viewport metadata","Visible image alt attributes","Visible form control labels","In-page anchor targets"].map(title=>({title,status:"pass",evidence:"Simulated native fixture result; real DOM checks have a separate test."})),limits:"Interaction checks require manual review."}
  throw new Error(`Unexpected services fixture IPC: ${command}`)
})
const [{ServiceWorkspace},{BrandKit},{useProjects,projectFromDraft,emptyProjectDraft},{useDailyWork,newCapture},{useFriday}]=await Promise.all([import("../../src/components/project/ServiceWorkspace"),import("../../src/components/project/BrandKit"),import("../../src/lib/projects"),import("../../src/lib/daily-work"),import("../../src/lib/store")])
const {ProjectWorkspace}=await import("../../src/surfaces/console/ProjectWorkspace")
const queryClient=new QueryClient({defaultOptions:{queries:{retry:false}}})
const project={...projectFromDraft({...emptyProjectDraft,name:"Atelier Atlas · Alger",responseLanguage:"Arabic / French"}),id:"550e8400-e29b-41d4-a716-446655440001"}
const other={...projectFromDraft({...emptyProjectDraft,name:"Second client"}),id:"550e8400-e29b-41d4-a716-446655440002"}
useProjects.setState({projects:[project,other],items:records,activeId:project.id,ready:true,loadError:null})
useDailyWork.setState({ready:true,error:null,captures:[newCapture({id:"owner-facts",projectId:project.id,title:"Owner-confirmed facts · حقائق",text:"The owner supplies a local repair service. Public contact details remain to be confirmed."})]})
useFriday.setState({threads:[],activeThreadId:null})
function mode(motion:MotionPreference){
  const state=useSettings.getState(),appearance={...state.saved.appearance,motion,reducedMotion:motion==="reduced"}
  useSettings.setState({saved:{...state.saved,appearance}})
  applyMotionPreference(appearance)
}
const fixture={
  mode,
  counts(){return {...counts}},
  holdNextAssetRead(){nextAssetRead=new Promise<void>(resolve=>{releaseAssetRead=resolve})},
  isAssetReadPending(){return assetReadPending},
  releaseAssetRead(){releaseAssetRead?.();releaseAssetRead=undefined},
  failWrites(value:boolean){failSave=value},
  changeSource(text:string){useDailyWork.setState(state=>({captures:state.captures.map(source=>source.id==="owner-facts"?{...source,text}:source)}))},
  holdNextWrite(){nextWrite=new Promise<void>(resolve=>{releaseWrite=resolve})},
  isWritePending(){return writePending},
  releaseWrite(){releaseWrite?.();releaseWrite=undefined},
  changeSavedBrief(text:string){
    const item=records.find(value=>value.projectId===project.id&&value.tag==="service-workspace-v1")
    if(!item)throw new Error("No saved engagement")
    const payload=JSON.parse(item.description||"{}") as {brief:string;revision:number;contentRevision:number}
    const changed={...item,description:JSON.stringify({...payload,brief:text,revision:payload.revision+1,contentRevision:payload.contentRevision+1})}
    records=records.map(value=>value.id===item.id?changed:value)
    localStorage.setItem("service-fixture-records",JSON.stringify(records))
    useProjects.setState({items:records})
  },
}
declare global {interface Window {servicesFixture:typeof fixture}}
window.servicesFixture=fixture
function Fixture(){
  const [view,setView]=useState("services"),[active,setActive]=useState(project),[request,setRequest]=useState("")
  return <QueryClientProvider client={queryClient}><div className="min-h-screen w-full p-6">
    <nav className="flex gap-4 mb-4 flex-wrap" aria-label="Fixture">
      <button onClick={()=>setView("services")}>Services fixture</button>
      <button onClick={()=>setView("brand")}>Brand fixture</button>
      <button onClick={()=>{sessionStorage.setItem("friday-work-view","today");setView("workspace")}}>Workspace fixture</button>
      <button onClick={()=>{const next=active.id===project.id?other:project;useProjects.setState({activeId:next.id});setActive(next)}}>Switch fixture project</button>
      <button onClick={()=>{failSave=!failSave;setRequest(failSave?"Save failure enabled":"Save failure disabled")}}>Toggle save failure</button>
      <button onClick={()=>mode(useSettings.getState().saved.appearance.motion==="reduced"?"full":"reduced")}>Toggle reduced motion</button>
      <button onClick={()=>useFriday.getState().toggleTheme()}>Toggle light theme</button>
    </nav>
    {request&&view!=="workspace"&&<output aria-label="Prepared service request">{request}</output>}
    {view==="workspace"?<div className="h-screen w-full"><main className="wb-route-host"><div className="workspace-route"><ProjectWorkspace/></div></main></div>:view==="brand"?<BrandKit key={active.id} project={active}/>:<ServiceWorkspace key={active.id} project={active} onPrepare={(text,id)=>setRequest(`${id}\n${text}`)}/>}
  </div></QueryClientProvider>
}
createRoot(document.getElementById("root")!).render(<Fixture/> )
