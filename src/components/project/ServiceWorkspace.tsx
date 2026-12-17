import { useEffect, useRef, useState } from "react"
import { motion } from "motion/react"
import { ArrowUpRight, BookOpen, Check, ChevronDown, ChevronRight, Download, FileText, Film, Globe, Package, Palette, Plus, Save, Sparkles, Wrench } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation"
import { useProjects, type ProjectItem, type WorkspaceProject } from "@/lib/projects"
import { useDailyWork } from "@/lib/daily-work"
import { useFriday } from "@/lib/store"
import { openWorkRecord } from "@/lib/work-navigation"
import { recordFingerprint } from "@/lib/workspace-record"
import { serviceCatalog, serviceDefinition, type ServiceId } from "@/lib/service-catalog"
import { SERVICE_TAG, SERVICE_DELIVERABLE_TEXT_LIMIT, adoptServiceAnswer, clearServiceRecovery, emptyService, formatDzd, prepareServiceRequest, quoteTotal, readService, readServiceRecovery, saveService, writeServiceRecovery, type ServiceDraft } from "@/lib/service-workspace"
import { ServiceDelivery } from "./ServiceDelivery"
import { downloadBlob } from "@/lib/creative/archive"
import { serviceDeliverableDownload } from "@/lib/service-delivery"
import "@/styles/service-workspace.css"

const icons={website:Globe,catalogue:Package,social:Film,quotation:FileText,care:Wrench,copy:Sparkles,onboarding:BookOpen}
type Panel="brief"|"deliverables"|"feedback"|"delivery"
type EngagementDestination = { kind:"saved"; id:string } | { kind:"new"; workflow:ServiceId }
export function ServiceWorkspace({project,initialPanel="brief",onPrepare}:{project:WorkspaceProject;initialPanel?:Panel;onPrepare:(request:string,sourceId:string)=>void}) {
  const items=useProjects(state=>state.items),captures=useDailyWork(state=>state.captures),{reduced,transition}=useWorkspaceMotion()
  const jobs=items.filter(item=>item.projectId===project.id&&item.tag===SERVICE_TAG)
  const [initial]=useState(()=>{
    try {
      const recovery=readServiceRecovery(project.id)
      if(recovery){const original=jobs.find(item=>item.id===recovery.originalId);if(recovery.fingerprint!==(original?recordFingerprint(original):undefined))throw new Error("The saved engagement changed after this draft. Its recovery copy is retained; reopen the saved version before replacing it.");return {draft:recovery.draft,original,recovered:true}}
      const remembered=sessionStorage.getItem(`friday-service-selected:${project.id}`),original=jobs.find(item=>item.id===remembered)||jobs[0]
      return {draft:original?readService(original):null,original,recovered:false}
    }catch(failure){return {draft:null,original:undefined,recovered:false,error:String(failure)}}
  })
  const [draft,setDraft]=useState<ServiceDraft|null>(initial.draft),[original,setOriginal]=useState<ProjectItem|undefined>(initial.original)
  const [panel,setPanel]=useState<Panel>(initialPanel),[busy,setBusy]=useState(false),[notice,setNotice]=useState(initial.recovered?"Recovered your unfinished service draft.":""),[error,setError]=useState(initial.error||"")
  const [dirty,setDirty]=useState(initial.recovered),[answerId,setAnswerId]=useState(""),[targetId,setTargetId]=useState("")
  const [blocked,setBlocked]=useState(Boolean(initial.error))
  const [catalogOpen,setCatalogOpen]=useState(!initial.draft)
  const [stepsOpen,setStepsOpen]=useState(false)
  const [destination,setDestination]=useState<EngagementDestination|null>(null)
  const running=useRef(false),alive=useRef(true)
  useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
  const currentEditor=()=>alive.current&&useProjects.getState().activeId===project.id&&useProjects.getState().projects.some(value=>value.id===project.id&&value.rootPath===project.rootPath)
  useEffect(()=>{setPanel(initialPanel)},[initialPanel])
  const change=(next:ServiceDraft)=>{
    setDraft(next);setDirty(true)
    try{writeServiceRecovery(project.id,next,original);setError("");setNotice("Unsaved draft · recovery kept on this device")}catch(failure){setError(`Draft recovery failed: ${String(failure)}. Keep the editor open until you can save.`)}
  }
  const recoverySnapshot=()=>{try{return localStorage.getItem(`friday-service-recovery-v1:${project.id}`)}catch{return undefined}}
  const publish=(item:ProjectItem,expectedRecovery:string|null|undefined)=>{
    let recoveryError=""
    try {
      // A reopened editor may already have written a newer recovery draft.
      if(expectedRecovery!==undefined&&recoverySnapshot()===expectedRecovery)clearServiceRecovery(project.id)
    }catch{recoveryError="Engagement saved, but the previous recovery copy could not be cleared."}
    if(!alive.current)return
    setOriginal(item);setDraft(readService(item));setDirty(false)
    try{sessionStorage.setItem(`friday-service-selected:${project.id}`,item.id)}catch{recoveryError="Engagement saved, but this device could not remember the selection."}
    if(recoveryError)setError(recoveryError)
  }
  const save=async()=>{
    if(!draft)throw new Error("Choose a service workflow first.")
    if(!dirty&&original){const current=useProjects.getState().items.find(value=>value.id===original.id);if(!current||recordFingerprint(current)!==recordFingerprint(original))throw new Error("This engagement changed elsewhere. Reopen the saved version.");return original}
    const recovery=recoverySnapshot(),item=await saveService(project.id,draft,original);publish(item,recovery);return item
  }
  const perform=async(operation:()=>Promise<void>)=>{
    if(running.current||blocked||!currentEditor())return false
    running.current=true;setBusy(true);setError("");setNotice("")
    try{await operation();return true}catch(failure){if(currentEditor()){setNotice("");setError(String(failure))}return false}finally{running.current=false;if(currentEditor())setBusy(false)}
  }
  const openEngagement=(target:EngagementDestination)=>{
    if(target.kind==="saved"){
      const item=useProjects.getState().items.find(value=>value.id===target.id&&value.projectId===project.id&&value.tag===SERVICE_TAG)
      if(!item)throw new Error("This saved engagement is no longer available.")
      const next=readService(item)
      clearServiceRecovery(project.id)
      sessionStorage.setItem(`friday-service-selected:${project.id}`,item.id)
      setDraft(next);setOriginal(item);setDirty(false);setNotice("Opened the latest saved engagement.")
    }else{
      const next=emptyService(target.workflow)
      writeServiceRecovery(project.id,next)
      setOriginal(undefined);setDraft(next);setDirty(true);setPanel("brief")
      setNotice("New engagement draft. Add the client's brief, then save.")
    }
    setError("");setCatalogOpen(false);setDestination(null)
  }
  const navigate=(target:EngagementDestination)=>{
    if(dirty){setDestination(target);return}
    try{openEngagement(target)}catch(failure){setError(String(failure))}
  }
  const select=(item:ProjectItem)=>navigate({kind:"saved",id:item.id})
  const start=(workflow:ServiceId)=>navigate({kind:"new",workflow})
  useEffect(()=>{
    const requested=sessionStorage.getItem("friday-service-workflow")
    if(requested&&serviceCatalog.some(value=>value.id===requested)){sessionStorage.removeItem("friday-service-workflow");if(!initial.recovered)start(requested as ServiceId);else setNotice("Your unfinished engagement was restored. Save it before starting the requested service.")}
  },[])
  const definition=draft?serviceDefinition(draft.workflow):null
  const nextStep=draft&&definition?definition.steps.find((_,index)=>!draft.steps[index]):undefined
  const answers=useFriday(state=>state.threads).flatMap(thread=>thread.messages.filter(message=>message.role==="assistant"&&message.projectId===project.id&&!message.pending_plan&&!message.pendingPlan&&message.content.trim()).map(message=>({id:message.id,text:message.content}))).slice(-12).reverse()
  const adoptAnswer=()=>{
    if(running.current||blocked||!currentEditor()||!draft)return
    try{
      const answer=answers.find(value=>value.id===answerId)
      if(!answer)throw new Error("This saved answer is no longer available. Choose a current project answer.")
      change(adoptServiceAnswer(draft,targetId,answer.text))
    }catch(failure){setError(String(failure))}
  }
  let total:string|undefined,quoteIssue:string|undefined
  if(draft?.quote.length){try{total=formatDzd(quoteTotal(draft.quote))}catch(failure){quoteIssue=String(failure)}}
  return <section className="services-workspace" data-editing={Boolean(draft)} aria-label="Client services">
    <header className="service-heading"><div><span className="service-eyebrow" data-color="sky"><Package size={16}/>Made for local client work</span><h3>{draft?"Client services":"Turn your skills into deliverables."}</h3>{!draft&&<p>Seven guided services for Algeria's businesses, creators and teams. Your client relationships, judgment and work make them valuable.</p>}</div><Button variant="outline" onClick={()=>openWorkRecord(project.id,"brand")}><Palette size={16}/>Brand kit</Button></header>
    <Collapsible open={catalogOpen||!draft} onOpenChange={setCatalogOpen} className="service-catalog-disclosure">
      {draft&&<div className="service-catalog-summary"><span><strong>Seven service workflows</strong><small>Start another engagement when you're ready.</small></span><CollapsibleTrigger asChild><Button variant="outline" disabled={busy||blocked}>{catalogOpen?"Hide workflows":"Browse workflows"}<ChevronDown size={16} className={catalogOpen?"service-chevron is-open":"service-chevron"}/></Button></CollapsibleTrigger></div>}
      <CollapsibleContent><div className="service-catalog" aria-label="Service workflows">{serviceCatalog.map(service=>{const Icon=icons[service.id];return <motion.button type="button" key={service.id} data-color={service.color} aria-pressed={draft?.workflow===service.id} disabled={busy||blocked} initial={{opacity:0,y:reduced?0:8}} animate={{opacity:1,y:0}} whileHover={reduced?undefined:{y:-2}} whileTap={reduced?undefined:{scale:.985}} transition={transition} onClick={()=>start(service.id)}><span className="service-category-icon"><Icon size={20}/></span><strong>{service.title}</strong><span>{service.description}</span><small>Start workflow <ChevronRight size={14}/></small></motion.button>})}</div></CollapsibleContent>
    </Collapsible>
    {jobs.length>0&&<label className="service-job-select">Saved engagements<select value={original?.id||""} disabled={busy||blocked} onChange={event=>{const item=jobs.find(value=>value.id===event.target.value);if(item)select(item)}}><option value="">Choose an engagement…</option>{jobs.map(item=><option key={item.id} value={item.id}>{item.title} · {item.status.replaceAll("-"," ")}</option>)}</select></label>}
    {blocked&&<div className="service-actions"><Button variant="outline" onClick={()=>downloadBlob(new Blob([localStorage.getItem(`friday-service-recovery-v1:${project.id}`)||""],{type:"application/json"}),"service-recovery.json")}>Export recovery</Button><Button variant="outline" onClick={()=>{clearServiceRecovery(project.id);setBlocked(false);setDirty(false);setDraft(null);setOriginal(undefined);setError("");setNotice("Recovery discarded. Choose a saved engagement or start a workflow.")}}>Discard recovery & choose engagement</Button></div>}{notice&&<p role="status" className="service-notice">{notice}</p>}{error&&<p role="alert" className="project-error">{error}</p>}
    {draft&&definition&&<fieldset disabled={busy||blocked} className="service-engagement">
      <div className="service-next-step" data-color={definition.color}><ChevronRight size={18}/><span><small>{nextStep?"Your next step":"Checklist complete"}</small><strong>{nextStep||"Review deliverables and client acceptance before handoff."}</strong></span>{dirty&&<span className="service-unsaved">Unsaved changes</span>}</div>
      <header className="service-engagement-heading"><div><span className="service-eyebrow" data-color={definition.color}>{definition.title}</span><h4 dir="auto">{draft.title}</h4><p>{definition.effort}</p></div><Button onClick={()=>void perform(async()=>{await save();setNotice("Engagement saved on this device.")})} disabled={Boolean(quoteIssue)}><Save size={16}/>{busy?"Working…":dirty?"Save engagement":"Saved · save changes"}</Button></header>
      <div className="service-editor-layout"><aside className="service-checklist"><h5>Your workflow</h5><p>{draft.steps.filter(Boolean).length} of {draft.steps.length} steps marked complete by you</p><Collapsible open={stepsOpen} onOpenChange={setStepsOpen}><CollapsibleTrigger asChild><Button variant="ghost" className="service-steps-toggle">{stepsOpen?"Hide checklist":"Review checklist"}<ChevronDown size={16} className={stepsOpen?"service-chevron is-open":"service-chevron"}/></Button></CollapsibleTrigger><CollapsibleContent><ol>{definition.steps.map((step,index)=><li key={step}><button type="button" aria-pressed={draft.steps[index]} onClick={()=>change({...draft,steps:draft.steps.map((done,i)=>i===index?!done:done)})}><span className="service-step-marker">{draft.steps[index]?<Check size={14}/>:index+1}</span><span>{step}</span></button></li>)}</ol></CollapsibleContent></Collapsible><Button variant="outline" onClick={()=>openWorkRecord(project.id,definition.tool)}>{definition.action}<ArrowUpRight size={14}/></Button>{definition.tool!=="clients"&&<Button variant="ghost" onClick={()=>openWorkRecord(project.id,"clients")}>Client pipeline<ArrowUpRight size={14}/></Button>}</aside>
        <div className="service-editor"><nav className="service-panel-tabs" aria-label="Engagement sections">{(["brief","deliverables","feedback","delivery"] as const).map(value=><button key={value} type="button" aria-current={panel===value?"page":undefined} onClick={()=>setPanel(value)}>{value.charAt(0).toUpperCase()+value.slice(1)}</button>)}</nav>
          <motion.div key={`${panel}-${original?.id||draft.workflow}`} initial={{opacity:0,y:reduced?0:6}} animate={{opacity:1,y:0}} transition={transition}>
          {panel==="brief"&&<div className="service-panel"><div className="service-field-grid"><label>Engagement title<Input maxLength={160} value={draft.title} onChange={event=>change({...draft,title:event.target.value})} dir="auto"/></label><label>Client / business<Input maxLength={160} value={draft.client} onChange={event=>change({...draft,client:event.target.value})} dir="auto"/></label></div><label>Delivery language<Input maxLength={160} value={draft.language} onChange={event=>change({...draft,language:event.target.value})} dir="auto"/></label><label>Agreed brief<Textarea maxLength={12000} rows={6} value={draft.brief} onChange={event=>change({...draft,brief:event.target.value})} placeholder={definition.inputs} dir="auto"/></label><p className="service-hint">Collect: {definition.inputs}</p><fieldset className="service-source-list"><legend>Use saved factual sources</legend>{captures.filter(source=>source.projectId===project.id).map(source=><label key={source.id}><input type="checkbox" checked={draft.sourceIds.includes(source.id)} disabled={Boolean(source.extractionError)||(!draft.sourceIds.includes(source.id)&&draft.sourceIds.length>=24)} onChange={event=>change({...draft,sourceIds:event.target.checked?[...draft.sourceIds,source.id]:draft.sourceIds.filter(id=>id!==source.id)})}/><span dir="auto">{source.title}{source.extractionError?" · unreadable":""}</span></label>)}{!captures.some(source=>source.projectId===project.id)&&<p>Capture the owner's facts in Sources, then select them here.</p>}</fieldset><Button variant="outline" disabled={!draft.brief.trim()||Boolean(quoteIssue)} onClick={()=>void perform(async()=>{const item=await save(),prepared=await prepareServiceRequest(project,item);if(alive.current&&useProjects.getState().activeId===project.id)onPrepare(prepared.request,prepared.sourceId)})}><Sparkles size={16}/>Prepare draft with FRIDAY</Button><p className="service-hint">Opens a reviewable request with a saved copy of this brief and its evidence.</p></div>}
          {panel==="deliverables"&&<div className="service-panel"><p className="service-hint">Save & download saves this engagement on your device, then exports the exact editable text as Markdown.</p>{draft.deliverables.map(value=><div key={value.id} className="flex flex-col gap-4"><label>{value.name}<Textarea maxLength={SERVICE_DELIVERABLE_TEXT_LIMIT} rows={7} value={value.text} dir="auto" onChange={event=>change({...draft,deliverables:draft.deliverables.map(item=>item.id===value.id?{...item,text:event.target.value}:item)})}/></label><div className="service-actions"><Button variant="outline" aria-label={`Save & download ${value.name}`} disabled={!value.text.trim()||Boolean(quoteIssue)} onClick={()=>void perform(async()=>{const saved=await save();if(!currentEditor())return;const output=serviceDeliverableDownload(project,saved,value.id);downloadBlob(output.blob,output.filename);setNotice("Engagement saved on this device. Downloaded the exact deliverable draft.")})}><Download size={16}/>Save & download</Button></div></div>)}
            <details className="service-answer-import"><summary>Use a saved FRIDAY answer</summary><label>Project answer<select value={answerId} onChange={event=>setAnswerId(event.target.value)}><option value="">Choose an answer…</option>{answers.map(answer=><option key={answer.id} value={answer.id}>{answer.text.slice(0,90)}</option>)}</select></label><label>Replace deliverable<select value={targetId} onChange={event=>setTargetId(event.target.value)}><option value="">Choose a deliverable…</option>{draft.deliverables.map(value=><option key={value.id} value={value.id}>{value.name}</option>)}</select></label><Button variant="outline" disabled={!answerId||!targetId} onClick={adoptAnswer}>Use answer as editable draft</Button></details>
            {(draft.workflow==="quotation"||draft.quote.length>0)&&<section className="service-quote"><h5>Itemized quotation · DZD</h5>{draft.quote.map((line,index)=><div className="service-quote-row" key={line.id}><label>Item {index+1}<Input maxLength={240} value={line.label} onChange={event=>change({...draft,quote:draft.quote.map(value=>value.id===line.id?{...value,label:event.target.value}:value)})}/></label><label>Quantity<Input type="number" min={1} max={100000} step={1} value={line.quantity} onChange={event=>change({...draft,quote:draft.quote.map(value=>value.id===line.id?{...value,quantity:Number(event.target.value)}:value)})}/></label><label>Unit price · DZD<Input inputMode="decimal" maxLength={20} value={line.unitPrice} onChange={event=>change({...draft,quote:draft.quote.map(value=>value.id===line.id?{...value,unitPrice:event.target.value}:value)})}/></label><Button variant="ghost" onClick={()=>change({...draft,quote:draft.quote.filter(value=>value.id!==line.id)})}>Remove item {index+1}</Button></div>)}<Button variant="outline" disabled={draft.quote.length>=40} onClick={()=>change({...draft,quote:[...draft.quote,{id:crypto.randomUUID(),label:"",quantity:1,unitPrice:""}]})}><Plus size={14}/>Add quoted item</Button>{total&&<p className="service-quote-total">Total of supplied items <strong>{total}</strong></p>}{quoteIssue&&<p role="alert" className="project-error">{quoteIssue}</p>}<label>Commercial terms and exclusions<Textarea rows={4} maxLength={6000} value={draft.terms} onChange={event=>change({...draft,terms:event.target.value})} dir="auto"/></label><p className="service-hint">Set and verify your own prices and terms. No tax, invoice, payment or income is inferred.</p></section>}
          </div>}
          {(panel==="feedback"||panel==="delivery")&&<ServiceDelivery project={project} draft={draft} item={original} panel={panel} dirty={dirty} busy={busy} onChange={change} onRun={operation=>perform(async()=>{const item=await save();if(!currentEditor())throw new Error("This service editor was left during saving. Reopen its saved engagement.");const next=await operation(item);if(next){const recovery=recoverySnapshot();publish(await saveService(project.id,next,item),recovery)}})} onNotice={value=>{if(currentEditor())setNotice(value)}}/>}
          </motion.div>
        </div>
      </div>
    </fieldset>}
    {draft&&dirty&&!blocked&&<div className="service-draft-actions"><Button variant="ghost" disabled={busy} onClick={()=>downloadBlob(new Blob([JSON.stringify({draft,originalId:original?.id},null,2)],{type:"application/json"}),"service-draft.json")}>Export unfinished draft</Button>{original&&<Button variant="ghost" disabled={busy} onClick={()=>setDestination({kind:"saved",id:original.id})}>Reopen saved version</Button>}</div>}
    {destination&&<Dialog open onOpenChange={open=>{if(!open&&!busy)setDestination(null)}}><DialogContent showCloseButton={!busy}><DialogHeader><DialogTitle>Keep your engagement changes?</DialogTitle><DialogDescription>Save before continuing, or discard the unfinished changes. Your last saved engagement stays available.</DialogDescription></DialogHeader>{error&&<p role="alert" className="project-error">{error}</p>}<DialogFooter><Button variant="ghost" disabled={busy} onClick={()=>setDestination(null)}>Keep editing</Button><Button variant="outline" disabled={busy} onClick={()=>void perform(async()=>{openEngagement(destination)})}>Discard draft & continue</Button><Button disabled={busy||Boolean(quoteIssue)} onClick={()=>void perform(async()=>{await save();openEngagement(destination)})}>Save & continue</Button></DialogFooter></DialogContent></Dialog>}
  </section>
}
