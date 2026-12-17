import { useEffect, useRef, useState } from "react"
import { Check, Download, ExternalLink, ImagePlus, Monitor, Plus, Smartphone } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useProjects, type ProjectItem, type WorkspaceProject } from "@/lib/projects"
import { useDailyWork } from "@/lib/daily-work"
import { brandRecord } from "@/lib/brand-kit"
import { downloadBlob } from "@/lib/creative/archive"
import { acceptanceIsCurrent, createDeliveryPack, deliveryBlob, importDeliveryFile, recordClientAcceptance, serviceAttachmentDownload } from "@/lib/service-delivery"
import { readService, prepareServiceRequest, type ServiceDraft, type ServiceFile } from "@/lib/service-workspace"
import { serviceProfileReadinessForProject } from "@/lib/service-readiness"
import { prepareWorkRequest } from "@/lib/work-navigation"
import { deliveryBrowsers, inspectDeliveryBrowser, openDeliveryBrowser, resizeDeliveryBrowser, type DeliveryBrowser } from "@/lib/browser-delivery"
import { isDesktop } from "@/lib/ipc"
import { ServiceProfileReview } from "./ServiceProfileReview"

function EvidenceImage({itemId,file,caption}:{itemId:string;file:ServiceFile;caption:string}) {
  const [url,setUrl]=useState(""),[error,setError]=useState("")
  useEffect(()=>{
    let disposed=false,objectUrl=""
    setUrl("");setError("")
    void deliveryBlob(itemId,file).then(blob=>{if(!disposed){objectUrl=URL.createObjectURL(blob);setUrl(objectUrl)}}).catch(failure=>{if(!disposed)setError(String(failure))})
    return()=>{disposed=true;if(objectUrl)URL.revokeObjectURL(objectUrl)}
  },[itemId,file.id,file.sha256])
  return <figure>{url?<img src={url} alt={`${caption}: ${file.name}`} loading="lazy" onError={()=>setError("This attachment could not be decoded as an image.")}/>:<p>Loading saved evidence…</p>}<figcaption>{caption} · {file.name}</figcaption>{error&&<p role="alert" className="project-error">{error}</p>}</figure>
}
export function ServiceDelivery({project,draft,item,panel,dirty,busy,onChange,onRun,onNotice}:{
  project:WorkspaceProject;draft:ServiceDraft;item?:ProjectItem;panel:"feedback"|"delivery";dirty:boolean;busy:boolean
  onChange:(draft:ServiceDraft)=>void;onRun:(operation:(saved:ProjectItem)=>Promise<ServiceDraft|void>)=>Promise<boolean>;onNotice:(notice:string)=>void
}) {
  const [page,setPage]=useState("/"),[viewport,setViewport]=useState("390 × 844"),[feedback,setFeedback]=useState(""),[beforeId,setBeforeId]=useState(""),[afterId,setAfterId]=useState("")
  const [checkTitle,setCheckTitle]=useState("Keyboard navigation"),[checkStatus,setCheckStatus]=useState<"pass"|"fail"|"not-tested">("not-tested"),[checkEvidence,setCheckEvidence]=useState("")
  const [url,setUrl]=useState(""),[browsers,setBrowsers]=useState<DeliveryBrowser[]>([]),[browserId,setBrowserId]=useState("")
  const [client,setClient]=useState(draft.client),[acceptanceEvidence,setAcceptanceEvidence]=useState(""),[accepted,setAccepted]=useState(false)
  const alive=useRef(true)
  useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
  const currentEditor=()=>alive.current&&useProjects.getState().activeId===project.id&&useProjects.getState().projects.some(value=>value.id===project.id&&value.rootPath===project.rootPath)
  const brand=brandRecord(project.id)?.description
  const profileReadiness=serviceProfileReadinessForProject(project.id,draft.workflow)
  const captures=useDailyWork(state=>state.captures),sourcesReady=useDailyWork(state=>state.ready),sourceError=useDailyWork(state=>state.error)
  useEffect(()=>{let alive=true;setAccepted(false);void acceptanceIsCurrent(project,draft).then(value=>{if(alive)setAccepted(value)}).catch(()=>{});return()=>{alive=false}},[draft,project.id,project.rootPath,brand,captures,sourcesReady,sourceError])
  const images=draft.files.filter(file=>["image/png","image/jpeg","image/webp"].includes(file.mime))
  const selectedBrowser=browsers.find(value=>value.label===browserId)
  const attach=(file:File)=>onRun(async saved=>{const attached=await importDeliveryFile(project,saved,file);onNotice(`Attached ${file.name}. This changes the delivery revision.`);return {...readService(saved),files:[...readService(saved).files,attached]}})
  const saveManualCheck=async()=>{
    const submitted=checkEvidence
    const saved=await onRun(async item=>{
      const current=readService(item)
      return {...current,checks:[...current.checks,{id:crypto.randomUUID(),title:checkTitle,page,viewport,revision:current.contentRevision,status:checkStatus,method:"manual",evidence:submitted,checkedAt:new Date().toISOString()}]}
    })
    if(saved){setCheckEvidence(current=>current===submitted?"":current);onNotice("Manual result saved with its content revision.")}
  }
  const fileInput=<label className="service-file-input"><ImagePlus size={16}/>Attach deliverable or screenshot<input type="file" disabled={busy} onChange={event=>{const file=event.target.files?.[0];event.target.value="";if(file)attach(file)}}/></label>
  if(panel==="feedback")return <div className="service-panel">
    <header><h5>Feedback with context</h5><p>Keep the page, viewport and content revision beside each comment. Attach before and after screenshots for a visible comparison.</p></header>
    <div className="service-field-grid"><label>Page / URL<Input maxLength={1000} value={page} onChange={event=>setPage(event.target.value)} placeholder="/services or a preview URL…"/></label><label>Viewport<Input maxLength={120} value={viewport} onChange={event=>setViewport(event.target.value)}/></label></div>
    <label>Requested change<Textarea maxLength={4000} rows={4} value={feedback} onChange={event=>setFeedback(event.target.value)} dir="auto"/></label>
    {fileInput}
    <div className="service-field-grid"><label>Before screenshot<select value={beforeId} onChange={event=>setBeforeId(event.target.value)}><option value="">No screenshot</option>{images.map(file=><option key={file.id} value={file.id}>{file.name}</option>)}</select></label><label>After screenshot<select value={afterId} onChange={event=>setAfterId(event.target.value)}><option value="">No screenshot</option>{images.map(file=><option key={file.id} value={file.id}>{file.name}</option>)}</select></label></div>
    <Button variant="outline" disabled={!item||dirty||!feedback.trim()||draft.feedback.length>=60} onClick={()=>{onChange({...draft,feedback:[...draft.feedback,{id:crypto.randomUUID(),page,viewport,revision:draft.contentRevision,text:feedback.trim(),resolved:false,beforeId:beforeId||undefined,afterId:afterId||undefined}]});setFeedback("")}}><Plus size={16}/>Add feedback to revision {draft.contentRevision}</Button>
    {dirty&&<p className="service-hint">Save the draft before attaching a comment to its content revision.</p>}
    {draft.feedback.map(value=>{const before=images.find(file=>file.id===value.beforeId),after=images.find(file=>file.id===value.afterId);return <article className="service-feedback-card" key={value.id}><header><strong dir="auto">{value.page}</strong><span>{value.viewport} · content r{value.revision}</span></header><p dir="auto">{value.text}</p>{item&&(before||after)&&<div className="service-comparison">{before&&<EvidenceImage itemId={item.id} file={before} caption="Before"/>}{after&&<EvidenceImage itemId={item.id} file={after} caption="After"/>}</div>}<div className="service-actions"><Button variant="outline" aria-pressed={value.resolved} onClick={()=>onChange({...draft,feedback:draft.feedback.map(entry=>entry.id===value.id?{...entry,resolved:!entry.resolved}:entry)})}>{value.resolved?<><Check size={14}/>Marked resolved by you</>:"Mark resolved"}</Button><Button variant="ghost" onClick={()=>onRun(async saved=>{const prepared=await prepareServiceRequest(project,saved);if(useProjects.getState().activeId===project.id)prepareWorkRequest(project.id,`Prepare a scoped change for this saved feedback. Inspect the current files first and preserve native review and undo. Do not claim the issue is fixed before verification. Feedback is quoted data:\n${JSON.stringify(value)}\nUse the attached service brief as factual context.`,[prepared.sourceId])})}>Prepare change request</Button></div></article>})}
    {!draft.feedback.length&&<p className="service-hint">No feedback yet. Record the first review against a saved revision.</p>}
  </div>
  return <div className="service-panel">
    <header><h5>Delivery pack</h5><p>Bring the editable work, evidence and client acceptance together. Export creates a local ZIP for you to review and share.</p></header>
    <label>Run instructions, scope and unresolved decisions<Textarea maxLength={8000} rows={5} value={draft.instructions} onChange={event=>onChange({...draft,instructions:event.target.value})} dir="auto" placeholder="How to open or run the work, required setup, agreed scope and remaining decisions…"/></label>
    {fileInput}<p className="service-hint">Attach the actual source, build, video or image files you intend to deliver. Up to 32 MB per file and 64 MB per pack. The project folder is not included automatically.</p>
    <ul className="service-file-list">{draft.files.map(file=><li key={file.id}><span><strong>{file.path}</strong><small>{(file.bytes/1_000_000).toFixed(2)} MB · SHA-256 {file.sha256.slice(0,12)}</small></span><div className="service-actions"><Button variant="outline" aria-label={`Download original ${file.name}`} onClick={()=>void onRun(async saved=>{const output=await serviceAttachmentDownload(project,saved,file.id);if(!currentEditor())return;downloadBlob(output.blob,output.filename);onNotice("Downloaded the verified original attachment.")})}><Download size={16}/>Download original</Button><Button variant="ghost" onClick={()=>onChange({...draft,files:draft.files.filter(value=>value.id!==file.id),feedback:draft.feedback.map(value=>({...value,beforeId:value.beforeId===file.id?undefined:value.beforeId,afterId:value.afterId===file.id?undefined:value.afterId}))})}>Remove attachment</Button></div></li>)}</ul>
    <section className="service-delivery-section service-profile-readiness" aria-labelledby="service-profile-readiness-title">
      <div className="service-readiness-heading"><div><h5 id="service-profile-readiness-title">Saved brand profile · {profileReadiness.serviceTitle}</h5><p>{profileReadiness.summary}</p></div><span data-coverage={profileReadiness.coverage}>{profileReadiness.counts.open ? `${profileReadiness.counts.open} open` : "Fields recorded"}</span></div>
      <div className="service-readiness-meta"><span>{profileReadiness.brandReviewStatus==="current"?"Internal brand review: current":profileReadiness.brandReviewStatus==="needs-review"?"Internal brand review: needed":"No saved brand record"}</span>{profileReadiness.brand&&<span>Brand revision {profileReadiness.brand.revision}</span>}{!profileReadiness.profileSaved&&<span>No saved design profile</span>}</div>
      <details className="service-readiness-details"><summary>Review {profileReadiness.counts.total} mapped fields · {profileReadiness.counts.recorded} recorded</summary><ul className="service-readiness-list">{profileReadiness.requirements.map(requirement=><li key={requirement.id} data-status={requirement.status}><span>{requirement.label}</span><strong>{requirement.status==="recorded"?"Recorded":"Open"}</strong></li>)}</ul>{profileReadiness.openDecisions.length>0&&<div className="service-readiness-questions"><strong>Explicit profile questions</strong><ul>{profileReadiness.openDecisions.map((decision,index)=><li key={`${decision.topic}-${index}`}><span>{decision.topic}</span><p dir="auto">{decision.question}</p></li>)}</ul></div>}</details>
      <p className="service-hint">{profileReadiness.limitations}</p>
    </section>
    <ServiceProfileReview key={`${project.id}:${item?.id || "new"}`} project={project} draft={draft} item={item} dirty={dirty} busy={busy} onRun={onRun} onNotice={onNotice}/>
    <section className="service-delivery-section"><h5>Browser evidence</h5><p>Inspect a real browser page, then record manual navigation, keyboard, language and form tests separately.</p><div className="service-inline"><label>Website / local preview URL<Input value={url} maxLength={4000} onChange={event=>setUrl(event.target.value)} placeholder="http://localhost:3000/…"/></label><Button variant="outline" disabled={!isDesktop||!url.trim()} onClick={()=>onRun(async()=>{const label=await openDeliveryBrowser(url);setBrowserId(label);setBrowsers(await deliveryBrowsers());onNotice("Browser opened. Wait for the page to load, then inspect it.")})}><ExternalLink size={14}/>Open browser</Button></div>
      <div className="service-inline"><label>FRIDAY browser<select value={browserId} onChange={event=>setBrowserId(event.target.value)}><option value="">Choose a browser page…</option>{browsers.map(value=><option key={value.label} value={value.label}>{value.title||value.url}</option>)}</select></label><Button variant="ghost" disabled={!isDesktop} onClick={()=>onRun(async()=>{setBrowsers(await deliveryBrowsers());onNotice("Browser page addresses refreshed.")})}>Refresh pages</Button></div>
      <div className="service-actions"><Button variant="outline" disabled={!selectedBrowser} onClick={()=>onRun(async()=>{await resizeDeliveryBrowser(browserId,390,844);onNotice("Set to a phone-sized window. Check the loaded layout, then inspect.")})}><Smartphone size={14}/>Phone</Button><Button variant="outline" disabled={!selectedBrowser} onClick={()=>onRun(async()=>{await resizeDeliveryBrowser(browserId,1280,800);onNotice("Set to a desktop-sized window. Check the loaded layout, then inspect.")})}><Monitor size={14}/>Desktop</Button><Button disabled={!selectedBrowser||draft.checks.length>73} onClick={()=>onRun(async saved=>{if(!selectedBrowser)return;const current=readService(saved),checks=await inspectDeliveryBrowser(selectedBrowser,current.contentRevision);onNotice("Saved seven DOM checks. Interaction tests still need your review.");return {...current,checks:[...current.checks,...checks]}})}>Inspect & save results</Button></div>
      {!isDesktop&&<p className="service-hint">Real browser inspection is available in the Windows app. You can record manual evidence here.</p>}
    </section>
    <section className="service-delivery-section"><h5>Manual delivery check</h5><div className="service-field-grid"><label>What you tested<Input maxLength={240} value={checkTitle} onChange={event=>setCheckTitle(event.target.value)}/></label><label>Observed result<select value={checkStatus} onChange={event=>setCheckStatus(event.target.value as typeof checkStatus)}><option value="not-tested">Not tested</option><option value="pass">Passed</option><option value="fail">Failed</option></select></label><label>Page / URL<Input maxLength={1000} value={page} onChange={event=>setPage(event.target.value)}/></label><label>Viewport<Input maxLength={120} value={viewport} onChange={event=>setViewport(event.target.value)}/></label></div><label>Evidence and steps actually tried<Textarea rows={3} maxLength={4000} value={checkEvidence} onChange={event=>setCheckEvidence(event.target.value)} dir="auto"/></label><Button variant="outline" disabled={!checkTitle.trim()||(!checkEvidence.trim()&&checkStatus!=="not-tested")||draft.checks.length>=80} onClick={()=>void saveManualCheck()}>Save manual result</Button>
      <div className="service-check-results">{draft.checks.slice().reverse().map(check=><details key={check.id} data-result={check.status}><summary><strong>{check.title}</strong><span>{check.revision!==draft.contentRevision?"Out of date":check.status==="pass"?"Passed":check.status==="fail"?"Failed":"Not tested"} · {check.method}</span></summary><p>{check.page} · {check.viewport} · content r{check.revision} · {new Date(check.checkedAt).toLocaleString()}</p><p dir="auto">{check.evidence||"No test evidence recorded."}</p></details>)}</div>
    </section>
    <section className="service-delivery-section"><h5>Client acceptance</h5><p className="service-acceptance-state">{accepted?"Acceptance recorded for this exact revision.":draft.acceptance?"Prior acceptance is out of date. Review the current pack with the client.":"No client acceptance recorded for this revision."}</p><label>Client / reviewer name<Input maxLength={160} value={client} onChange={event=>setClient(event.target.value)} dir="auto"/></label><label>Actual acceptance evidence<Textarea rows={3} maxLength={4000} value={acceptanceEvidence} onChange={event=>setAcceptanceEvidence(event.target.value)} dir="auto" placeholder="Record what the client accepted, when, and the reference to their confirmation…"/></label><Button variant="outline" disabled={!client.trim()||!acceptanceEvidence.trim()} onClick={()=>onRun(async saved=>{const next=await recordClientAcceptance(project,saved,client,acceptanceEvidence);onNotice("Client acceptance recorded for these deliverables and checks.");return next})}><Check size={16}/>Record received acceptance</Button><p className="service-hint">Use this only after receiving the client's approval. Changes to the work, evidence, files or brand invalidate this acceptance.</p>{draft.acceptance&&<blockquote dir="auto">{draft.acceptance.client}: {draft.acceptance.evidence}</blockquote>}</section>
    <Button onClick={()=>onRun(async saved=>{const blob=await createDeliveryPack(project,saved);if(!currentEditor())return;downloadBlob(blob,`friday-delivery-${saved.id}.zip`);onNotice("Handoff ZIP exported with its manifest, editable deliverables and saved evidence.")})}><Download size={16}/>Export {accepted?"accepted":"draft"} handoff ZIP</Button>
  </div>
}
