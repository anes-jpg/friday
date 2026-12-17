import { strToU8, zipSync } from "fflate"
import { getAsset, putAsset } from "./creative/storage"
import { brandContext } from "./brand-kit"
import { serviceProfileReadinessForProject } from "./service-readiness"
import { assessServiceProfileReviews } from "./service-profile-review"
import { useProjects, type ProjectItem, type WorkspaceProject } from "./projects"
import { recordFingerprint } from "./workspace-record"
import { readService, selectedServiceEvidence, serviceSchema, serviceFileSchema, quotationMarkdown, type ServiceDraft, type ServiceFile } from "./service-workspace"

export async function sha256(bytes:Uint8Array):Promise<string>{
  const hash=await crypto.subtle.digest("SHA-256",bytes.slice().buffer as ArrayBuffer)
  return Array.from(new Uint8Array(hash),value=>value.toString(16).padStart(2,"0")).join("")
}
export function deliveryPath(raw:string):string {
  const value=raw.replaceAll("\\","/").normalize("NFC")
  const invalidPart = (part:string) => !part || part === "." || part === ".." || /[. ]$/.test(part)
    || /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part)
  if(!value||value.length>240||/^\/|[<>:"|?*\u0000-\u001f\u007f]/.test(value)||value.split("/").some(invalidPart))throw new Error("Use a relative delivery filename that Windows can open, without reserved names, trailing dots or parent folders.")
  return value
}
function currentItem(project:WorkspaceProject,item:ProjectItem) {
  const state=useProjects.getState(),current=state.items.find(value=>value.id===item.id&&value.projectId===project.id)
  if(!state.ready||state.loadError||!current||recordFingerprint(current)!==recordFingerprint(item)||!state.projects.some(value=>value.id===project.id&&value.rootPath===project.rootPath))throw new Error("This workspace or engagement changed. Reopen its saved version.")
  return current
}
/** Delivery bytes use the existing UUID-scoped managed asset store, isolated by engagement ID. */
export async function importDeliveryFile(project:WorkspaceProject,item:ProjectItem,file:File):Promise<ServiceFile> {
  const draft=readService(currentItem(project,item)),path=deliveryPath(file.webkitRelativePath||file.name)
  if(draft.files.length>=100||file.size>32_000_000||draft.files.reduce((sum,value)=>sum+value.bytes,0)+file.size>64_000_000)throw new Error("Keep each file within 32 MB and the delivery pack within 64 MB / 100 files.")
  if(draft.files.some(value=>value.path.toLowerCase()===path.toLowerCase()))throw new Error("A file with this path is already attached. Remove its attachment before importing a replacement.")
  const bytes=new Uint8Array(await file.arrayBuffer()),id=crypto.randomUUID()
  const saved=serviceFileSchema.parse({id,name:file.name,path,mime:file.type||"application/octet-stream",bytes:bytes.length,sha256:await sha256(bytes),addedAt:new Date().toISOString()})
  currentItem(project,item)
  await putAsset(item.id,id,new Blob([bytes.slice().buffer as ArrayBuffer],{type:saved.mime}))
  currentItem(project,item)
  return saved
}
export async function deliveryBlob(itemId:string,file:ServiceFile):Promise<Blob> {
  const blob=await getAsset(itemId,file.id,file.mime)
  if(blob.size!==file.bytes||await sha256(new Uint8Array(await blob.arrayBuffer()))!==file.sha256)throw new Error(`Saved file is missing or changed: ${file.name}. Reimport it before delivery.`)
  return blob
}
/** Download exactly the current saved draft, without adding handoff headings or approval claims. */
export function serviceDeliverableDownload(project:WorkspaceProject,item:ProjectItem,deliverableId:string):{filename:string;blob:Blob} {
  const value=readService(currentItem(project,item)).deliverables.find(value=>value.id===deliverableId)
  if(!value||!value.text.trim())throw new Error("Add the deliverable text and save it before downloading.")
  const title=value.name.normalize("NFC").replace(/[<>:\"/\\|?*\u0000-\u001f\u007f]/g,"-").replace(/[. ]+$/g,"").trim().slice(0,100)||"deliverable"
  const filename=`friday-${title}-${value.id.slice(0,8)}.md`
  return {filename,blob:new Blob([value.text],{type:"text/markdown;charset=utf-8"})}
}
/** Select metadata from the saved record, verify the original bytes, then recheck ownership. */
export async function serviceAttachmentDownload(project:WorkspaceProject,item:ProjectItem,fileId:string):Promise<{filename:string;blob:Blob}> {
  const file=readService(currentItem(project,item)).files.find(value=>value.id===fileId)
  if(!file)throw new Error("This attachment is no longer in the saved engagement.")
  deliveryPath(file.name)
  if(/[\\/]/.test(file.name))throw new Error("The original attachment needs a single safe filename. Reimport it before downloading.")
  const blob=await deliveryBlob(item.id,file)
  currentItem(project,item)
  return {filename:file.name,blob:blob.slice(0,blob.size,file.mime)}
}
export async function deliverySignature(project:WorkspaceProject,draft:ServiceDraft):Promise<string> {
  const {acceptance:_acceptance,revision:_revision,...content}=serviceSchema.parse(draft)
  const sourceEvidence=selectedServiceEvidence(project.id,draft)
  return sha256(strToU8(JSON.stringify({projectId:project.id,root:project.rootPath||"",content,brand:brandContext(project.id),...(sourceEvidence.length?{sourceEvidence}:{})})))
}
export async function acceptanceIsCurrent(project:WorkspaceProject,draft:ServiceDraft):Promise<boolean> {
  return Boolean(draft.acceptance && draft.acceptance.signature===await deliverySignature(project,draft))
}
export async function recordClientAcceptance(project:WorkspaceProject,item:ProjectItem,client:string,evidence:string):Promise<ServiceDraft> {
  const draft=readService(currentItem(project,item))
  const reviewedBrand = JSON.stringify(brandContext(project.id))
  const reviewedEvidence = JSON.stringify(selectedServiceEvidence(project.id,draft))
  if(!client.trim()||!evidence.trim())throw new Error("Record who accepted this revision and the actual approval evidence.")
  if(!draft.deliverables.some(value=>value.text.trim())&&!draft.files.length)throw new Error("Add the actual deliverables before recording acceptance.")
  for(const file of draft.files)await deliveryBlob(item.id,file)
  const signature=await deliverySignature(project,draft)
  currentItem(project,item)
  if (JSON.stringify(brandContext(project.id)) !== reviewedBrand) throw new Error("The brand facts changed while recording acceptance. Review the current pack with the client.")
  if (JSON.stringify(selectedServiceEvidence(project.id,draft)) !== reviewedEvidence) throw new Error("The selected source evidence changed while recording acceptance. Review the current facts with the client.")
  return serviceSchema.parse({...draft,acceptance:{client:client.trim(),evidence:evidence.trim(),recordedAt:new Date().toISOString(),signature}})
}
export async function createDeliveryPack(project:WorkspaceProject,item:ProjectItem):Promise<Blob> {
  const draft=readService(currentItem(project,item)),sourceEvidence=selectedServiceEvidence(project.id,draft),profileReadiness=serviceProfileReadinessForProject(project.id,draft.workflow),profileReviews=assessServiceProfileReviews(project,draft),brand=brandContext(project.id),signature=await deliverySignature(project,draft)
  const accepted=Boolean(draft.acceptance&&draft.acceptance.signature===signature)
  const currentReviews=profileReviews.filter(review=>review.current)
  const profileReviewCounts={total:profileReviews.length,current:currentReviews.length,stale:profileReviews.length-currentReviews.length,meetsRule:currentReviews.filter(review=>review.outcome==="meets-rule").length,needsChange:currentReviews.filter(review=>review.outcome==="needs-change").length,notReviewed:currentReviews.filter(review=>review.outcome==="not-reviewed").length}
  const manifest={version:1,createdAt:new Date().toISOString(),project:project.name,engagement:draft.title,revision:draft.contentRevision,signature,acceptance:accepted?draft.acceptance:null,priorAcceptanceStale:Boolean(draft.acceptance&&!accepted),profileReadiness:{file:"profile-readiness.json",coverage:profileReadiness.coverage,brandReviewStatus:profileReadiness.brandReviewStatus,profileSaved:profileReadiness.profileSaved},profileReviews:{file:"profile-reviews.json",method:"manual",counts:profileReviewCounts},files:draft.files}
  const files:Record<string,Uint8Array>={
    "manifest.json":strToU8(JSON.stringify(manifest,null,2)),
    "brief.json":strToU8(JSON.stringify({workflow:draft.workflow,client:draft.client,language:draft.language,brief:draft.brief,brand,profileReadiness,profileReviews,sourceIds:draft.sourceIds,sourceEvidence},null,2)),
    "profile-readiness.json":strToU8(JSON.stringify(profileReadiness,null,2)),
    "profile-reviews.json":strToU8(JSON.stringify(profileReviews,null,2)),
    "checks.json":strToU8(JSON.stringify(draft.checks.map(check=>({...check,current:check.revision===draft.contentRevision})),null,2)),
    "feedback.json":strToU8(JSON.stringify(draft.feedback,null,2)),
    "README.md":strToU8([`# ${draft.title}`,accepted?"Client acceptance is recorded for this exact pack revision.":"DRAFT HANDOFF — current client acceptance is not recorded.",`Customer: ${draft.client||"To confirm"}`,`Content revision: ${draft.contentRevision}`,"", "## Run and delivery instructions",draft.instructions||"Not provided. Agree the delivery and run instructions before handoff.","", "## Review notes",`${draft.feedback.filter(value=>!value.resolved).length} open feedback items. ${draft.checks.filter(value=>value.revision!==draft.contentRevision).length} checks belong to an older content revision.`,"Browser inspection and manual tests are identified separately in checks.json. Untested behavior has no passing result.","## Brand profile readiness","See profile-readiness.json for the workflow-specific saved profile fields that are recorded, open or unresolved. This report reads saved profile values and internal review metadata; it does not verify visual fidelity, production readiness, rights, client approval or service completion. Blank fields and explicit questions remain open.","## Manual profile review",`See profile-reviews.json for ${profileReviewCounts.total} recorded observations: ${profileReviewCounts.current} current and ${profileReviewCounts.stale} out of date. Outcome counts in manifest.json include only current observations.`,"Each manual observation captures a saved rule, deliverable or attachment, reviewer, evidence and revision. Out-of-date observations are retained with reasons and must be reviewed against the current work. Not reviewed is not a passing result. These observations are not automated visual assessments and do not establish client approval or service completion.","Only explicitly attached files are included. Pack creation does not publish the work or send it to a client."].join("\n\n")),
  }
  draft.deliverables.forEach((value,index)=>{files[`deliverables/${index+1}.md`]=strToU8(`# ${value.name}\n\n${value.text||"Draft not supplied."}`)})
  if(draft.quote.length)files["quotation.md"]=strToU8(quotationMarkdown(draft))
  const paths=new Set<string>()
  for(const file of draft.files){const path=deliveryPath(file.path);if(paths.has(path.toLowerCase()))throw new Error("The delivery pack contains duplicate file paths.");paths.add(path.toLowerCase());files[`files/${path}`]=new Uint8Array(await (await deliveryBlob(item.id,file)).arrayBuffer())}
  currentItem(project,item)
  const finalSignature=await deliverySignature(project,draft)
  currentItem(project,item)
  if(signature!==finalSignature||JSON.stringify(brandContext(project.id))!==JSON.stringify(brand)||JSON.stringify(selectedServiceEvidence(project.id,draft))!==JSON.stringify(sourceEvidence)||JSON.stringify(serviceProfileReadinessForProject(project.id,draft.workflow))!==JSON.stringify(profileReadiness)||JSON.stringify(assessServiceProfileReviews(project,draft))!==JSON.stringify(profileReviews))throw new Error("The brand profile or selected source evidence changed during export. Review the current delivery revision.")
  if(Object.values(files).reduce((sum,value)=>sum+value.length,0)>66_000_000)throw new Error("This handoff pack is too large.")
  return new Blob([zipSync(files,{level:0}).slice().buffer as ArrayBuffer],{type:"application/zip"})
}
