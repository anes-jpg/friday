import { useEffect, useRef, useState } from "react"
import { ArrowUpRight, Check, Copy, Save } from "lucide-react"
import { motion } from "motion/react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { BrandPalette } from "./BrandPalette"
import { BrandStudio } from "./BrandStudio"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation"
import { BRAND_TAG, brandDraftSchema, brandRecord, brandStudioSelection, clientBrandApprovalState, emptyBrand, readBrand, recordClientBrandApproval, saveBrand, type BrandKit as BrandData, type BrandStudioSelection } from "@/lib/brand-kit"
import { assertBrandRecoveryCurrent, clearBrandRecovery, rawBrandRecovery, readBrandRecovery, writeBrandRecovery } from "@/lib/brand-recovery"
import { downloadBlob } from "@/lib/creative/archive"
import { useProjects, type ProjectItem, type WorkspaceProject } from "@/lib/projects"
import { recordFingerprint } from "@/lib/workspace-record"
import type { BrandStudioLaunch } from "@/lib/work-navigation"
import { assertBrandGenerationCurrent, brandGenerationDirection, captureBrandGeneration, type PreparedBrandGeneration } from "@/lib/brand-generation"
import { checkDesignProfileSnapshot, emptyDesignProfile } from "@/lib/brand-design-profile"
import { BrandDesignProfile } from "./BrandDesignProfile"
import "@/styles/service-workspace.css"

interface BrandKitProps { project:WorkspaceProject;studioLaunch?:BrandStudioLaunch;onAsk?:(text:string,sourceIds:string[],projectId:string,brandGeneration?:PreparedBrandGeneration)=>void }

/** Native hydration replaces the browser cache; initialize the editor from that final snapshot. */
export function BrandKit(props:BrandKitProps) {
  const ready=useProjects(state=>state.ready),loadError=useProjects(state=>state.loadError)
  if(!ready)return <section className="services-workspace brand-workspace"><p role={loadError?"alert":"status"} className={loadError?"project-error":"service-hint"}>{loadError||"Opening your saved brand kit…"}</p></section>
  return <BrandKitEditor key={props.project.id} {...props}/>
}

function BrandKitEditor({project,onAsk,studioLaunch}:BrandKitProps) {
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
  const [approvalBy,setApprovalBy]=useState(""),[approvalEvidence,setApprovalEvidence]=useState("")
  const originalBrand=original?readBrand(original):undefined
  const dirty=JSON.stringify(draft)!==JSON.stringify(originalBrand??emptyBrand())
  const profile = draft.designProfile || emptyDesignProfile()
  const { snapshot: profileSnapshot, issue: profileIssue } = checkDesignProfileSnapshot({
    projectId: project.id, brandName: draft.name, brandRevision: (originalBrand?.revision || 0) + (dirty || !originalBrand ? 1 : 0),
    reviewedRevision: originalBrand?.reviewedRevision, draft: dirty || !originalBrand, profile,
  })
  const studioRequested = available && Boolean(profileSnapshot) && studioLaunch?.projectId === project.id && studioLaunch.recordId === (original?.id ?? null)
  const [view,setView]=useState<"facts"|"studio"|"profile">(!profileSnapshot ? "profile" : !blocked && (initial.draft.board || studioRequested) ? "studio" : "facts"),[studioBusy,setStudioBusy]=useState(false)
  // Repeated launches can arrive while the same editor is mounted. Keep its draft and history.
  const appliedLaunch = useRef(studioLaunch)
  useEffect(() => {
    if (appliedLaunch.current === studioLaunch) return
    appliedLaunch.current = studioLaunch
    if (studioRequested && !blocked && !busy && !studioBusy) setView("studio")
  }, [studioLaunch, studioRequested, blocked, busy, studioBusy])
  const approvalState=clientBrandApprovalState(originalBrand||draft)
  const approvalDraftNote=dirty?(approvalState.status==="unrecorded"?" Save and review the draft before recording client approval.":" The recorded approval covers the saved version only; these edits are not covered."):""
  useEffect(()=>{
    if(!dirty||!error)return
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=""}
    window.addEventListener("beforeunload",warn)
    return()=>window.removeEventListener("beforeunload",warn)
  },[dirty,error])
  const generationDirection=brandGenerationDirection(draft)
  const displayedSelection=brandStudioSelection(draft)
  const generationName=displayedSelection.mode==="identity"?displayedSelection.identityRecipe.name:displayedSelection.bakeryRecipe.name
  const current=useRef({project,draft,original,blocked,busy,studioBusy})
  current.current={project,draft,original,blocked,busy,studioBusy}
  const createDeliverables=(selection?:BrandStudioSelection)=>{
    if(!onAsk||!alive.current||current.current.blocked||current.current.busy||current.current.studioBusy)return
    try{
      const captured=current.current,chosen=selection||brandStudioSelection(captured.draft)
      const selectedInput=(input:BrandData)=>chosen.mode==="identity"?{...input,brandStudioMode:chosen.mode,identityRecipe:chosen.identityRecipe}:{...input,brandStudioMode:chosen.mode,bakeryRecipe:chosen.bakeryRecipe}
      const input=selectedInput(captured.draft),request=captureBrandGeneration(captured.project,input,captured.original)
      assertBrandGenerationCurrent(request,selectedInput(current.current.draft))
      onAsk(request.text,[...request.sourceIds],request.projectId,request)
      if(alive.current&&useProjects.getState().activeId===request.projectId&&JSON.stringify(brandDraftSchema.parse(selectedInput(current.current.draft)))===request.draftFingerprint)setNotice("Brand generation request prepared for review. Your unfinished kit stays here.")
    }catch(failure){if(alive.current&&useProjects.getState().activeId===project.id)setError(String(failure))}
  }
  const change=(next:BrandData):boolean=>{
    const state=useProjects.getState()
    if(!alive.current||!available||saving.current||current.current.busy||current.current.blocked||!state.ready||state.loadError||!state.projects.some(value=>value.id===project.id))return false
    setDraft(next);setNotice("")
    try {recoveryVersion.current=writeBrandRecovery(project.id,next,original,recoveryVersion.current);setError("")}
    catch(failure){setError(`Draft recovery failed: ${String(failure)}. Keep this editor open until it can be saved.`)}
    return true
  }
  const save=async(reviewed:boolean)=>{
    if(!profileSnapshot||saving.current||blocked||studioBusy||!available)return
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
  const recordClientApproval=async()=>{
    if(saving.current||blocked||studioBusy||dirty||!available||!original||originalBrand?.reviewedRevision!==originalBrand?.revision)return
    saving.current=true;setBusy(true);setError("");setNotice("")
    try{
      const item=await recordClientBrandApproval(project.id,original,approvalBy,approvalEvidence)
      if(!alive.current)return
      setOriginal(item);setDraft(readBrand(item));setApprovalBy("");setApprovalEvidence("")
      setNotice("Client approval reference recorded for this reviewed revision.")
    }catch(failure){if(alive.current)setError(String(failure))}finally{saving.current=false;if(alive.current)setBusy(false)}
  }
  const peers=records.filter(item=>item.tag===BRAND_TAG&&item.projectId!==project.id)
  return <motion.section className="services-workspace brand-workspace" data-brand-view={view} initial={{opacity:0,y:reduced?0:8}} animate={{opacity:1,y:0}} transition={transition}>
    <header className="brand-kit-header">
      <nav className="brand-studio-tabs" aria-label="Brand kit views">
        <Button type="button" variant="ghost" aria-pressed={view==="facts"} disabled={busy||studioBusy} onClick={()=>setView("facts")}>Facts & contacts</Button>
        <Button type="button" variant="ghost" aria-pressed={view==="studio"} disabled={busy||studioBusy||blocked||!profileSnapshot} onClick={()=>setView("studio")}>Brand Studio</Button>
        <Button type="button" variant="ghost" aria-pressed={view==="profile"} disabled={busy||studioBusy||blocked} onClick={()=>setView("profile")}>Design profile</Button>
      </nav>
      <div className="brand-kit-save">
        <span aria-live="polite">{dirty?"Unsaved brand changes":originalBrand&&originalBrand.reviewedRevision===originalBrand.revision?"Reviewed brand":"Review needed"}</span>
        <Button variant="outline" onClick={()=>void save(false)} disabled={!profileSnapshot||!draft.name.trim()||busy||studioBusy||blocked||!available}><Save size={16}/>Save draft</Button>
        <Button aria-describedby="brand-review-guidance" onClick={()=>void save(true)} disabled={!profileSnapshot||!draft.name.trim()||busy||studioBusy||blocked||!available}><Check size={16}/>Confirm facts & save</Button>
      </div>
    </header>
    <p id="brand-review-guidance" className="service-hint" hidden={!draft.name.trim()}>Confirm only verified facts. Edits require a new review and invalidate prior website approvals and delivery acceptance.</p>
    {notice&&<p role="status" className="service-notice">{notice}</p>}{error&&<p role="alert" className="project-error">{error}</p>}
    {profileIssue && <p role="alert" className="project-error">{profileIssue}</p>}
    {blocked&&<div className="service-actions"><Button variant="outline" onClick={()=>{try{downloadBlob(new Blob([rawBrandRecovery(project.id)||""],{type:"application/json"}),"brand-recovery.json")}catch(failure){setError(String(failure))}}}>Export recovery</Button><Button variant="outline" disabled={!available} onClick={()=>{try{const item=brandRecord(project.id),next=item?readBrand(item):emptyBrand();clearBrandRecovery(project.id,recoveryVersion.current);recoveryVersion.current=null;setOriginal(item);setDraft(next);setBlocked(false);setError("");setNotice("Opened the saved brand. The recovery draft was discarded.")}catch(failure){setError(String(failure))}}}>Discard recovery & open saved brand</Button></div>}
    {view==="studio"&&profileSnapshot&&<><BrandStudio projectId={project.id} value={draft} designProfileSnapshot={profileSnapshot} onChange={change} onGenerate={onAsk ? createDeliverables : undefined} disabled={busy||blocked||!available} onBusyChange={setStudioBusy}/>{onAsk&&<div className="service-actions"><Button type="button" variant="outline" disabled={!generationName.trim()||busy||studioBusy||blocked||!available} onClick={() => createDeliverables()}>Create brand deliverables<ArrowUpRight size={16}/></Button><p className="service-hint">{generationDirection.title} kit · logo studies, identity rules, typography, palettes and application mockups. Review the captured brief before generation.</p></div>}</>}
    {view==="profile"&&<BrandDesignProfile projectId={project.id} snapshot={profileSnapshot} value={profile} disabled={busy||blocked||!available} onChange={profile=>change({...draft,designProfile:profile})}/>}
    {view==="facts"&&<fieldset disabled={busy||blocked||!available} className="service-panel brand-fields">
      <div className="service-field-grid"><label>Brand / business name<Input maxLength={160} value={draft.name} onChange={event=>change({...draft,name:event.target.value})} dir="auto"/></label><label>Languages and audience<Input maxLength={160} value={draft.languages} onChange={event=>change({...draft,languages:event.target.value})} dir="auto"/></label><label>Arabic name<Input maxLength={160} value={draft.arabicName} onChange={event=>change({...draft,arabicName:event.target.value})} dir="auto"/></label><label>French name<Input maxLength={160} value={draft.frenchName} onChange={event=>change({...draft,frenchName:event.target.value})} dir="auto"/></label></div>
      <label>Verified contacts and hours<Textarea rows={3} maxLength={4000} value={draft.contacts} onChange={event=>change({...draft,contacts:event.target.value})} placeholder="Owner-confirmed phone, address, links and opening hours…" dir="auto"/></label>
      <label>Facts and claims the owner has confirmed<Textarea rows={4} maxLength={8000} value={draft.facts} onChange={event=>change({...draft,facts:event.target.value})} dir="auto"/></label>
      <label>Voice, tone and translation notes<Textarea rows={3} maxLength={2000} value={draft.tone} onChange={event=>change({...draft,tone:event.target.value})} dir="auto"/></label>
      <div className="service-field-grid"><BrandPalette value={draft.palette} disabled={busy||blocked} onChange={palette=>change({...draft,palette})}/><label>Typography<Input maxLength={500} value={draft.typography} onChange={event=>change({...draft,typography:event.target.value})} placeholder="Approved typefaces and usage…"/></label></div>
      <label>Logo and image references<Textarea rows={3} maxLength={4000} value={draft.assets} onChange={event=>change({...draft,assets:event.target.value})} placeholder="Source filenames or links, intended use and rights confirmed by the owner…" dir="auto"/></label>
      {peers.length>0&&<div className="service-inline"><label>Reuse another project's brand<select value={copyFrom} onChange={event=>setCopyFrom(event.target.value)}><option value="">Choose a saved brand…</option>{peers.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}</select></label><Button variant="outline" disabled={!copyFrom} onClick={()=>{try{const item=peers.find(value=>value.id===copyFrom);if(item){const facts=readBrand(item);delete facts.designProfile;delete facts.clientApprovalHistory;change({...facts,board:undefined,reviewedRevision:undefined,reviewedAt:undefined})}}catch(failure){setError(String(failure))}}}><Copy size={16}/>Copy facts as draft</Button></div>}
      <section aria-labelledby="brand-client-approval-title" className="flex flex-col gap-4 border-t border-border pt-4">
        <div><h4 id="brand-client-approval-title" className="text-sm font-medium">Client approval history</h4><p className="service-hint mt-1">{approvalState.status==="current"?`Approval recorded for the current saved revision (${approvalState.latest.brandRevision}).`:approvalState.status==="stale"?`Approval is recorded for an earlier brand revision (${approvalState.latest.brandRevision}); the current revision needs new client approval.`:"No client approval has been recorded."}{approvalDraftNote}</p></div>
        <p className="service-hint">Record this only after you have received approval. FRIDAY does not contact the client or verify approval; enter the approver and a reference to the evidence.</p>
        <div className="service-field-grid"><label>Approver<Input maxLength={160} value={approvalBy} onChange={event=>setApprovalBy(event.target.value)} placeholder="Client name or role"/></label><label>Approval evidence or reference<Textarea rows={2} maxLength={4000} value={approvalEvidence} onChange={event=>setApprovalEvidence(event.target.value)} placeholder="Email, meeting note, or approval reference"/></label></div>
        <div className="service-actions"><Button type="button" variant="outline" disabled={!approvalBy.trim()||!approvalEvidence.trim()||!original||dirty||originalBrand?.reviewedRevision!==originalBrand?.revision||busy||studioBusy||blocked||!available} onClick={()=>void recordClientApproval()}>Record received client approval</Button></div>
        {approvalState.latest&&<ol aria-label="Recorded client approvals" className="flex flex-col gap-3">{(draft.clientApprovalHistory||[]).map(entry=><li key={entry.id} className="rounded-lg border border-border p-3 text-xs leading-relaxed"><p><strong>{entry.approvedBy}</strong> · Brand revision {entry.brandRevision} · <time dateTime={entry.recordedAt}>{new Intl.DateTimeFormat(undefined,{dateStyle:"medium",timeStyle:"short"}).format(new Date(entry.recordedAt))}</time></p><p className="mt-1 whitespace-pre-wrap break-words">Evidence: {entry.evidence}</p></li>)}</ol>}
      </section>
    </fieldset>}
    {(dirty||Boolean(error))&&!blocked&&<div className="service-draft-actions"><Button variant="ghost" disabled={busy||studioBusy} onClick={()=>downloadBlob(new Blob([JSON.stringify({draft,originalId:original?.id},null,2)],{type:"application/json"}),"brand-draft.json")}>Export unfinished draft</Button>{original&&<Button variant="ghost" disabled={busy||studioBusy||!available} onClick={()=>{if(!studioBusy)setReopen(true)}}>Reopen saved brand</Button>}</div>}
    {reopen&&<Dialog open onOpenChange={setReopen}><DialogContent><DialogHeader><DialogTitle>Reopen the saved brand?</DialogTitle><DialogDescription>Your unfinished changes will be discarded. Export the draft first if you want to keep a separate copy.</DialogDescription></DialogHeader>{error&&<p role="alert" className="project-error">{error}</p>}<DialogFooter><Button variant="ghost" onClick={()=>setReopen(false)}>Keep editing</Button><Button variant="outline" disabled={busy||studioBusy||!available} onClick={()=>{if(busy||studioBusy||!available)return;try{const item=brandRecord(project.id),next=item?readBrand(item):emptyBrand();clearBrandRecovery(project.id,recoveryVersion.current);recoveryVersion.current=null;setOriginal(item);setDraft(next);setError("");setNotice("Opened the latest saved brand.");setReopen(false)}catch(failure){setError(String(failure))}}}>Discard draft & reopen</Button></DialogFooter></DialogContent></Dialog>}
  </motion.section>
}
