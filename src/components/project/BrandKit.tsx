import { useEffect, useRef, useState } from "react"
import { ArrowUpRight, Check, Copy, Palette, Save } from "lucide-react"
import { motion } from "motion/react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { BrandPalette } from "./BrandPalette"
import { BrandStudio } from "./BrandStudio"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation"
import { BRAND_TAG, brandRecord, emptyBrand, readBrand, saveBrand, type BrandKit as BrandData } from "@/lib/brand-kit"
import { assertBrandRecoveryCurrent, clearBrandRecovery, rawBrandRecovery, readBrandRecovery, writeBrandRecovery } from "@/lib/brand-recovery"
import { downloadBlob } from "@/lib/creative/archive"
import { useProjects, type ProjectItem, type WorkspaceProject } from "@/lib/projects"
import { recordFingerprint } from "@/lib/workspace-record"
import { assertBrandGenerationCurrent, brandGenerationDirection, captureBrandGeneration } from "@/lib/brand-generation"
import "@/styles/service-workspace.css"

interface BrandKitProps { project:WorkspaceProject;onAsk?:(text:string,sourceIds:string[],projectId:string)=>void }

/** Native hydration replaces the browser cache; initialize the editor from that final snapshot. */
export function BrandKit(props:BrandKitProps) {
  const ready=useProjects(state=>state.ready),loadError=useProjects(state=>state.loadError)
  if(!ready)return <section className="services-workspace brand-workspace"><p role={loadError?"alert":"status"} className={loadError?"project-error":"service-hint"}>{loadError||"Opening your saved brand kit…"}</p></section>
  return <BrandKitEditor key={props.project.id} {...props}/>
}

function BrandKitEditor({project,onAsk}:BrandKitProps) {
  const records=useProjects(state=>state.items),{reduced,transition}=useWorkspaceMotion()
  const available=useProjects(state=>state.ready&&!state.loadError&&state.projects.some(value=>value.id===project.id))
  const [initial]=useState(()=>{
    const original=brandRecord(project.id)
    let raw:string|null=null
    try {
      raw=rawBrandRecovery(project.id)
      const recovered=readBrandRecovery(project.id)
      if(recovered){if(recovered.fingerprint!==(original?recordFingerprint(original):undefined))throw new Error("The saved brand changed while this draft was open. Your draft is retained in local recovery.");return {original,draft:recovered.draft,recovered:true,raw:recovered.raw}}
      return {original,draft:original?readBrand(original):emptyBrand(),recovered:false,raw}
    }catch(failure){return {original:undefined,draft:emptyBrand(),recovered:false,error:String(failure),raw}}
  })
  const [original,setOriginal]=useState<ProjectItem|undefined>(initial.original),[draft,setDraft]=useState<BrandData>(initial.draft)
  const [notice,setNotice]=useState(initial.recovered?"Recovered your unfinished brand draft.":""),[error,setError]=useState(initial.error||""),[busy,setBusy]=useState(false)
  const saving=useRef(false),alive=useRef(true)
  const recoveryVersion=useRef(initial.raw)
  useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
  const [blocked,setBlocked]=useState(Boolean(initial.error))
  const [reopen,setReopen]=useState(false)
  const [copyFrom,setCopyFrom]=useState("")
  const [view,setView]=useState<"facts"|"studio">(initial.draft.board?"studio":"facts"),[studioBusy,setStudioBusy]=useState(false)
  const dirty=JSON.stringify(draft)!==JSON.stringify(original?readBrand(original):emptyBrand())
  useEffect(()=>{
    if(!dirty||!error)return
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=""}
    window.addEventListener("beforeunload",warn)
    return()=>window.removeEventListener("beforeunload",warn)
  },[dirty,error])
  const generationDirection=brandGenerationDirection(draft)
  const current=useRef({project,draft,original,blocked,busy,studioBusy})
  current.current={project,draft,original,blocked,busy,studioBusy}
  const createDeliverables=()=>{
    if(!onAsk||!alive.current||current.current.blocked||current.current.busy||current.current.studioBusy)return
    try{
      const captured=current.current,request=captureBrandGeneration(captured.project,captured.draft,captured.original)
      assertBrandGenerationCurrent(request,current.current.draft)
      onAsk(request.text,[...request.sourceIds],request.projectId)
      if(alive.current&&useProjects.getState().activeId===request.projectId&&JSON.stringify(current.current.draft)===request.draftFingerprint)setNotice("Brand generation request prepared for review. Your unfinished kit stays here.")
    }catch(failure){if(alive.current&&useProjects.getState().activeId===project.id)setError(String(failure))}
  }
  const change=(next:BrandData):boolean=>{
    const state=useProjects.getState()
    if(!alive.current||!available||saving.current||current.current.busy||current.current.blocked||!state.ready||state.loadError||!state.projects.some(value=>value.id===project.id))return false
    setDraft(next);setNotice("")
    try {recoveryVersion.current=writeBrandRecovery(project.id,next,original,recoveryVersion.current);setError("");setNotice("Draft kept on this device. Save and review to use these facts.")}
    catch(failure){setError(`Draft recovery failed: ${String(failure)}. Keep this editor open until it can be saved.`)}
    return true
  }
  const save=async(reviewed:boolean)=>{
    if(saving.current||blocked||studioBusy||!available)return
    saving.current=true;setBusy(true);setError("");setNotice("")
    const recovery=recoveryVersion.current
    try{
      assertBrandRecoveryCurrent(project.id,recovery)
      const item=await saveBrand(project.id,draft,original,reviewed)
      let recoveryIssue=""
      try{clearBrandRecovery(project.id,recovery);recoveryVersion.current=null}
      catch(failure){recoveryIssue=`Brand saved; its recovery was retained. ${String(failure)}`}
      if(!alive.current)return
      setOriginal(item);setDraft(readBrand(item));setError(recoveryIssue)
      setNotice(reviewed?"Brand facts reviewed and saved. Website, Creator and Services will use this revision.":"Brand draft saved. Review it before using these facts.")
    }
    catch(failure){if(alive.current)setError(String(failure))}finally{saving.current=false;if(alive.current)setBusy(false)}
  }
  const peers=records.filter(item=>item.tag===BRAND_TAG&&item.projectId!==project.id)
  return <motion.section className="services-workspace brand-workspace" initial={{opacity:0,y:reduced?0:8}} animate={{opacity:1,y:0}} transition={transition}>
    <header className="service-heading"><div><span className="service-eyebrow" data-color="coral"><Palette size={16}/>Shared client context</span><h3>One brand. Every deliverable.</h3><p>Keep verified names, contacts, language and visual direction consistent across websites, scripts and client work.</p></div><span className="service-status">{dirty?"Unsaved brand changes":original&&readBrand(original).reviewedRevision===readBrand(original).revision?"Reviewed brand":"Review needed"}</span></header>
    {blocked&&<div className="service-actions"><Button variant="outline" onClick={()=>{try{downloadBlob(new Blob([rawBrandRecovery(project.id)||""],{type:"application/json"}),"brand-recovery.json")}catch(failure){setError(String(failure))}}}>Export recovery</Button><Button variant="outline" disabled={!available} onClick={()=>{try{const item=brandRecord(project.id),next=item?readBrand(item):emptyBrand();clearBrandRecovery(project.id,recoveryVersion.current);recoveryVersion.current=null;setOriginal(item);setDraft(next);setBlocked(false);setError("");setNotice("Opened the saved brand. The recovery draft was discarded.")}catch(failure){setError(String(failure))}}}>Discard recovery & open saved brand</Button></div>}
    <nav className="brand-studio-tabs" aria-label="Brand kit views"><Button type="button" variant="outline" aria-pressed={view==="facts"} disabled={busy||studioBusy} onClick={()=>setView("facts")}>Facts & contacts</Button><Button type="button" variant="outline" aria-pressed={view==="studio"} disabled={busy||studioBusy||blocked} onClick={()=>setView("studio")}>Brand Studio</Button></nav>
    {view==="studio"&&<><BrandStudio projectId={project.id} value={draft} onChange={change} disabled={busy||blocked||!available} onBusyChange={setStudioBusy}/>{onAsk&&<div className="service-actions"><Button type="button" variant="outline" disabled={!draft.name.trim()||busy||studioBusy||blocked||!available} onClick={createDeliverables}>Create brand deliverables<ArrowUpRight size={16}/></Button><p className="service-hint">{generationDirection.title} kit · logo studies, identity rules, typography, palettes and application mockups. Review the captured brief before generation.</p></div>}</>}
    {view==="facts"&&<fieldset disabled={busy||blocked||!available} className="service-panel brand-fields">
      <div className="service-field-grid"><label>Brand / business name<Input maxLength={160} value={draft.name} onChange={event=>change({...draft,name:event.target.value})} dir="auto"/></label><label>Languages and audience<Input maxLength={160} value={draft.languages} onChange={event=>change({...draft,languages:event.target.value})} dir="auto"/></label><label>Arabic name<Input maxLength={160} value={draft.arabicName} onChange={event=>change({...draft,arabicName:event.target.value})} dir="auto"/></label><label>French name<Input maxLength={160} value={draft.frenchName} onChange={event=>change({...draft,frenchName:event.target.value})} dir="auto"/></label></div>
      <label>Verified contacts and hours<Textarea rows={3} maxLength={4000} value={draft.contacts} onChange={event=>change({...draft,contacts:event.target.value})} placeholder="Owner-confirmed phone, address, links and opening hours…" dir="auto"/></label>
      <label>Facts and claims the owner has confirmed<Textarea rows={4} maxLength={8000} value={draft.facts} onChange={event=>change({...draft,facts:event.target.value})} dir="auto"/></label>
      <label>Voice, tone and translation notes<Textarea rows={3} maxLength={2000} value={draft.tone} onChange={event=>change({...draft,tone:event.target.value})} dir="auto"/></label>
      <div className="service-field-grid"><BrandPalette value={draft.palette} disabled={busy||blocked} onChange={palette=>change({...draft,palette})}/><label>Typography<Input maxLength={500} value={draft.typography} onChange={event=>change({...draft,typography:event.target.value})} placeholder="Approved typefaces and usage…"/></label></div>
      <label>Logo and image references<Textarea rows={3} maxLength={4000} value={draft.assets} onChange={event=>change({...draft,assets:event.target.value})} placeholder="Source filenames or links, intended use and rights confirmed by the owner…" dir="auto"/></label>
      {peers.length>0&&<div className="service-inline"><label>Reuse another project's brand<select value={copyFrom} onChange={event=>setCopyFrom(event.target.value)}><option value="">Choose a saved brand…</option>{peers.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}</select></label><Button variant="outline" disabled={!copyFrom} onClick={()=>{try{const item=peers.find(value=>value.id===copyFrom);if(item)change({...readBrand(item),board:undefined,reviewedRevision:undefined,reviewedAt:undefined})}catch(failure){setError(String(failure))}}}><Copy size={16}/>Copy facts as draft</Button></div>}
    </fieldset>}
    <div className="service-actions"><Button variant="outline" onClick={()=>void save(false)} disabled={!draft.name.trim()||busy||studioBusy||blocked||!available}><Save size={16}/>Save draft</Button><Button onClick={()=>void save(true)} disabled={!draft.name.trim()||busy||studioBusy||blocked||!available}><Check size={16}/>Confirm facts & save</Button></div>
    <p className="service-hint">Confirm only facts you have checked. Editing the kit requires a new review and makes earlier website approvals or delivery acceptance out of date.</p>
    {(dirty||Boolean(error))&&!blocked&&<div className="service-draft-actions"><Button variant="ghost" disabled={busy||studioBusy} onClick={()=>downloadBlob(new Blob([JSON.stringify({draft,originalId:original?.id},null,2)],{type:"application/json"}),"brand-draft.json")}>Export unfinished draft</Button>{original&&<Button variant="ghost" disabled={busy||studioBusy||!available} onClick={()=>{if(!studioBusy)setReopen(true)}}>Reopen saved brand</Button>}</div>}
    {reopen&&<Dialog open onOpenChange={setReopen}><DialogContent><DialogHeader><DialogTitle>Reopen the saved brand?</DialogTitle><DialogDescription>Your unfinished changes will be discarded. Export the draft first if you want to keep a separate copy.</DialogDescription></DialogHeader>{error&&<p role="alert" className="project-error">{error}</p>}<DialogFooter><Button variant="ghost" onClick={()=>setReopen(false)}>Keep editing</Button><Button variant="outline" disabled={busy||studioBusy||!available} onClick={()=>{if(busy||studioBusy||!available)return;try{const item=brandRecord(project.id),next=item?readBrand(item):emptyBrand();clearBrandRecovery(project.id,recoveryVersion.current);recoveryVersion.current=null;setOriginal(item);setDraft(next);setError("");setNotice("Opened the latest saved brand.");setReopen(false)}catch(failure){setError(String(failure))}}}>Discard draft & reopen</Button></DialogFooter></DialogContent></Dialog>}
    {notice&&<p role="status" className="service-notice">{notice}</p>}{error&&<p role="alert" className="project-error">{error}</p>}
  </motion.section>
}
