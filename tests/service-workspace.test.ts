import { beforeEach, afterEach, describe, expect, it, vi } from "vitest"
import { unzipSync, strFromU8 } from "fflate"

const assets=vi.hoisted(()=>new Map<string,Blob>())
vi.mock("../src/lib/creative/storage",()=>({putAsset:async(owner:string,id:string,blob:Blob)=>{assets.set(`${owner}:${id}`,blob)},getAsset:async(owner:string,id:string)=>{const blob=assets.get(`${owner}:${id}`);if(!blob)throw new Error("Missing asset");return blob}}))
beforeEach(()=>{vi.resetModules();assets.clear();const values=new Map<string,string>();vi.stubGlobal("localStorage",{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)})})
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks()})
async function setup(){const projects=await import("../src/lib/projects"),project=projects.projectFromDraft({...projects.emptyProjectDraft,name:"Atelier Atlas",responseLanguage:"ar / fr"});projects.useProjects.getState().saveProject(project);return {...projects,project}}

describe("seven client service workflows",()=>{
  it("saves all seven real engagement types without claiming any work complete",async()=>{
    const {project}=await setup(),{serviceCatalog}=await import("../src/lib/service-catalog"),services=await import("../src/lib/service-workspace")
    expect(serviceCatalog).toHaveLength(7)
    for(const definition of serviceCatalog){const draft=services.emptyService(definition.id),item=await services.saveService(project.id,{...draft,client:"ورشة الأطلس",brief:"Faits fournis par le client"});expect(item.status).toBe("todo");expect(services.readService(item)).toMatchObject({workflow:definition.id,client:"ورشة الأطلس",revision:1});expect(services.readService(item).deliverables.every(value=>!value.text)).toBe(true)}
  })
  it("preserves the originating project, rejects stale saves and retains the latest revision",async()=>{
    const {project,useProjects,projectFromDraft,emptyProjectDraft}=await setup(),services=await import("../src/lib/service-workspace")
    const other=projectFromDraft({...emptyProjectDraft,name:"Other"});useProjects.getState().saveProject(other)
    const draft=services.emptyService("copy"),first=await services.saveService(project.id,draft),next=await services.saveService(project.id,{...services.readService(first),brief:"Revised"},first)
    expect(useProjects.getState().activeId).toBe(other.id)
    await expect(services.saveService(project.id,{...draft,brief:"Old editor"},first)).rejects.toThrow(/changed elsewhere/)
    expect(useProjects.getState().items.find(value=>value.id===first.id)).toEqual(next)
    await expect(services.saveService(other.id,draft,next)).rejects.toThrow(/different workspace/)
  })
  it("advances content revisions only when deliverable material changes",async()=>{
    const {project}=await setup(),s=await import("../src/lib/service-workspace")
    const first=await s.saveService(project.id,s.emptyService("website")),draft=s.readService(first)
    const step=await s.saveService(project.id,{...draft,steps:draft.steps.map((_,i)=>i===0)},first)
    expect(s.readService(step)).toMatchObject({revision:2,contentRevision:1})
    const content=await s.saveService(project.id,{...s.readService(step),instructions:"Run the supplied README"},step)
    expect(s.readService(content).contentRevision).toBe(2)
  })
  it("retains engagement provenance and scheduling metadata when saving deliverables",async()=>{
    const {project,useProjects}=await setup(),s=await import("../src/lib/service-workspace")
    const first=await s.saveService(project.id,{...s.emptyService("copy"),sourceIds:["earlier-source"]})
    const metadata={priority:"high" as const,dueDate:"2026-11-20",sourceLinks:["https://example.com/owner-brief"],origin:{threadId:"source-thread",messageId:"source-message"}}
    const original={...first,...metadata};useProjects.getState().saveItem(original)
    const draft=s.readService(original),saved=await s.saveService(project.id,{...draft,sourceIds:["selected-source"],steps:draft.steps.map((_,index)=>index===0),deliverables:draft.deliverables.map((value,index)=>index===0?{...value,text:"Revised client copy"}:value)},original)
    expect(saved).toMatchObject({...metadata,sourceIds:["selected-source"],status:"in-progress"})
    expect(s.readService(saved)).toMatchObject({revision:2,contentRevision:2,sourceIds:["selected-source"]})
    expect(useProjects.getState().items.find(item=>item.id===original.id)).toEqual(saved)
  })
  it("calculates decimal DZD prices in integer centimes and rejects malformed prices",async()=>{
    const s=await import("../src/lib/service-workspace")
    expect(s.priceCentimes("1200,25")).toBe(120025);expect(s.priceCentimes("0.10")).toBe(10)
    expect(s.quoteTotal([{id:crypto.randomUUID(),label:"Article",quantity:3,unitPrice:"0.10"},{id:crypto.randomUUID(),label:"Correction",quantity:2,unitPrice:"1200,25"}])).toBe(240080)
    for(const value of ["","-1","1e4","1.234","NaN","1000000000"]){expect(()=>s.priceCentimes(value)).toThrow()}
    expect(()=>s.quoteTotal([{id:crypto.randomUUID(),label:"",quantity:0,unitPrice:"1"}])).toThrow()
  })
  it("retains unfinished names and quotation quantities in recovery without treating them as valid saves",async()=>{
    const {project}=await setup(),s=await import("../src/lib/service-workspace"),draft={...s.emptyService("quotation"),title:"",quote:[{id:crypto.randomUUID(),label:"",quantity:0,unitPrice:""}]}
    s.writeServiceRecovery(project.id,draft);expect(s.readServiceRecovery(project.id)?.draft).toEqual(draft)
    await expect(s.saveService(project.id,draft)).rejects.toThrow()
    expect(s.readServiceRecovery("other")).toBeNull()
  })
  it("does not publish failed local storage writes",async()=>{
    const {project,useProjects}=await setup(),s=await import("../src/lib/service-workspace")
    vi.spyOn(localStorage,"setItem").mockImplementation(()=>{throw new Error("Disk full")})
    await expect(s.saveService(project.id,s.emptyService("social"))).rejects.toThrow(/Disk full/)
    expect(useProjects.getState().items).toHaveLength(0)
  })
  it("prepares only selected owned evidence in an immutable source snapshot",async()=>{
    const {project}=await setup(),s=await import("../src/lib/service-workspace"),{useDailyWork,newCapture}=await import("../src/lib/daily-work")
    const source=newCapture({projectId:project.id,title:"Owner facts",text:"Café · مقهى · 150 DZD"}),foreign=newCapture({projectId:"other",title:"Other client",text:"Private unrelated facts"})
    await useDailyWork.getState().saveCapture(source);await useDailyWork.getState().saveCapture(foreign)
    const item=await s.saveService(project.id,{...s.emptyService("catalogue"),brief:"Ten menu items",sourceIds:[source.id]})
    const prepared=await s.prepareServiceRequest(project,item),snapshot=useDailyWork.getState().captures.find(value=>value.id===prepared.sourceId)
    expect(snapshot?.text).toContain("150 DZD");expect(snapshot?.text).not.toContain("Private unrelated")
    await useDailyWork.getState().saveCapture({...source,text:"Changed after snapshot"});expect(snapshot?.text).not.toContain("Changed after")
    const changed=await s.saveService(project.id,{...s.readService(item),sourceIds:[foreign.id]},item)
    await expect(s.prepareServiceRequest(project,changed)).rejects.toThrow(/missing or unreadable/)
  })
  it("rejects evidence changed while its source snapshot was saving",async()=>{
    const {project}=await setup(),s=await import("../src/lib/service-workspace"),daily=await import("../src/lib/daily-work")
    const source=daily.newCapture({projectId:project.id,title:"Fact",text:"Original"});await daily.useDailyWork.getState().saveCapture(source)
    const item=await s.saveService(project.id,{...s.emptyService("copy"),sourceIds:[source.id]})
    const save=daily.useDailyWork.getState().saveCapture
    daily.useDailyWork.setState({saveCapture:async value=>{await save(value);daily.useDailyWork.setState(state=>({captures:state.captures.map(record=>record.id===source.id?{...record,text:"Edited during save"}:record)}))}})
    await expect(s.prepareServiceRequest(project,item)).rejects.toThrow(/evidence changed/)
  })
  it("carries saved care checks, feedback, file metadata and run instructions into the reviewed request",async()=>{
    const {project}=await setup(),s=await import("../src/lib/service-workspace"),daily=await import("../src/lib/daily-work")
    const draft=s.emptyService("care")
    draft.instructions="Open the saved local report before reviewing repairs."
    draft.checks=[{id:crypto.randomUUID(),title:"Contact page",page:"/contact",viewport:"390 × 844",revision:1,status:"fail",method:"manual",evidence:"Observed the broken phone link.",checkedAt:new Date().toISOString()},{id:crypto.randomUUID(),title:"Old keyboard review",page:"/",viewport:"1280 × 800",revision:2,status:"pass",method:"manual",evidence:"Historical evidence only.",checkedAt:new Date().toISOString()}]
    draft.feedback=[{id:crypto.randomUUID(),page:"/contact",viewport:"390 × 844",revision:1,text:"Use the owner-confirmed phone number.",resolved:false}]
    draft.files=[{id:crypto.randomUUID(),name:"before.png",path:"before.png",mime:"image/png",bytes:4,sha256:"a".repeat(64),addedAt:new Date().toISOString()}]
    const item=await s.saveService(project.id,draft),prepared=await s.prepareServiceRequest(project,item)
    const snapshot=JSON.parse(daily.useDailyWork.getState().captures.find(value=>value.id===prepared.sourceId)!.text)
    expect(snapshot).toMatchObject({contentRevision:1,instructions:draft.instructions,files:draft.files,checks:[{evidence:"Observed the broken phone link.",current:true},{evidence:"Historical evidence only.",current:false}],feedback:[{text:"Use the owner-confirmed phone number.",current:true}]})
    expect(prepared.request).toContain("historical")
  })
})
describe("brand review and delivery integrity",()=>{
  it("requires current brand review and invalidates it on edit",async()=>{
    const {project}=await setup(),brand=await import("../src/lib/brand-kit"),s=await import("../src/lib/service-workspace")
    const item=await s.saveService(project.id,s.emptyService("copy")),first=await brand.saveBrand(project.id,{...brand.emptyBrand(),name:"Atlas",facts:"Owner-confirmed"})
    expect(brand.brandReviewIssue(project.id)).toMatch(/Review/);await expect(s.prepareServiceRequest(project,item)).rejects.toThrow(/brand kit/)
    const approved=await brand.saveBrand(project.id,brand.readBrand(first),first,true);expect(brand.brandReviewIssue(project.id)).toBeNull()
    const changed=await brand.saveBrand(project.id,{...brand.readBrand(approved),contacts:"New phone"},approved);expect(brand.readBrand(changed).reviewedRevision).toBeUndefined()
  })
  it("binds website approval context and creator scripts to the same brand facts",async()=>{
    const {project}=await setup(),brand=await import("../src/lib/brand-kit"),planner=await import("../src/lib/website-page-plan"),builder=await import("../src/lib/better-tstack"),creator=await import("../src/lib/creator-pipeline")
    const draft=builder.newWebsiteDraft(project),before=planner.websitePlanContext(draft,[])
    await brand.saveBrand(project.id,{...brand.emptyBrand(),name:"Atlas",facts:"Contact owner for a quote"},undefined,true)
    expect(planner.websitePlanContext(draft,[])).not.toBe(before)
    expect(creator.creatorScriptPrompt(creator.emptyCreatorDraft(),project.id)).toContain("Contact owner for a quote")
  })
  it("makes client acceptance stale when content, evidence or brand changes",async()=>{
    const {project}=await setup(),s=await import("../src/lib/service-workspace"),d=await import("../src/lib/service-delivery"),b=await import("../src/lib/brand-kit")
    const draft=s.emptyService("copy");draft.deliverables[0].text="وصف معتمد"
    const item=await s.saveService(project.id,draft),accepted=await d.recordClientAcceptance(project,item,"Owner","Accepted by the owner on the agreed review call")
    const saved=await s.saveService(project.id,accepted,item);expect(await d.acceptanceIsCurrent(project,s.readService(saved))).toBe(true)
    expect(await d.acceptanceIsCurrent(project,{...s.readService(saved),instructions:"Changed instructions"})).toBe(false)
    await b.saveBrand(project.id,{...b.emptyBrand(),name:"New brand"},undefined,true)
    expect(await d.acceptanceIsCurrent(project,s.readService(saved))).toBe(false)
  })
  it("exports only selected source evidence and invalidates acceptance when those facts change",async()=>{
    const {project}=await setup(),s=await import("../src/lib/service-workspace"),d=await import("../src/lib/service-delivery"),daily=await import("../src/lib/daily-work")
    const selected=daily.newCapture({projectId:project.id,title:"Owner facts",text:"Original owner-approved facts",url:"https://example.com/owner"}),unselected=daily.newCapture({projectId:project.id,title:"Private notes",text:"Unselected private notes"})
    await daily.useDailyWork.getState().saveCapture(selected);await daily.useDailyWork.getState().saveCapture(unselected)
    const draft=s.emptyService("copy");draft.sourceIds=[selected.id];draft.deliverables[0].text="Reviewed copy"
    const first=await s.saveService(project.id,draft),accepted=await d.recordClientAcceptance(project,first,"Owner","Approved these facts and copy"),saved=await s.saveService(project.id,accepted,first)
    const zip=unzipSync(new Uint8Array(await (await d.createDeliveryPack(project,saved)).arrayBuffer())),brief=JSON.parse(strFromU8(zip["brief.json"]))
    expect(brief).toMatchObject({sourceIds:[selected.id],sourceEvidence:[{id:selected.id,title:selected.title,text:selected.text,url:selected.url}]})
    expect(strFromU8(zip["brief.json"])).not.toContain(unselected.text)
    expect(await d.acceptanceIsCurrent(project,s.readService(saved))).toBe(true)
    await daily.useDailyWork.getState().saveCapture({...selected,text:"Changed owner facts"})
    expect(await d.acceptanceIsCurrent(project,s.readService(saved))).toBe(false)
    const changed=unzipSync(new Uint8Array(await (await d.createDeliveryPack(project,saved)).arrayBuffer()))
    expect(JSON.parse(strFromU8(changed["manifest.json"]))).toMatchObject({acceptance:null,priorAcceptanceStale:true})
  })
  it("rejects source changes while acceptance or a handoff is verifying attached bytes",async()=>{
    const {project}=await setup(),s=await import("../src/lib/service-workspace"),d=await import("../src/lib/service-delivery"),daily=await import("../src/lib/daily-work"),storage=await import("../src/lib/creative/storage")
    const source=daily.newCapture({projectId:project.id,title:"Reviewed facts",text:"Original facts"});await daily.useDailyWork.getState().saveCapture(source)
    const first=await s.saveService(project.id,{...s.emptyService("copy"),sourceIds:[source.id]}),file=await d.importDeliveryFile(project,first,new File(["Reviewed bytes"],"copy.txt")),item=await s.saveService(project.id,{...s.readService(first),files:[file]},first)
    for(const operation of [()=>d.recordClientAcceptance(project,item,"Owner","Accepted this revision"),()=>d.createDeliveryPack(project,item)]){
      let finish!: (blob:Blob)=>void
      vi.spyOn(storage,"getAsset").mockImplementationOnce(()=>new Promise<Blob>(resolve=>{finish=resolve}))
      const pending=operation()
      while(!finish)await new Promise(resolve=>setTimeout(resolve,0))
      await daily.useDailyWork.getState().saveCapture({...source,text:`Changed facts ${crypto.randomUUID()}`})
      finish(new Blob(["Reviewed bytes"]))
      await expect(pending).rejects.toThrow(/source|evidence/i)
    }
  })
  it("exports actual files, Unicode text, manual results and an unapproved draft label",async()=>{
    const {project}=await setup(),s=await import("../src/lib/service-workspace"),d=await import("../src/lib/service-delivery")
    const draft=s.emptyService("quotation");draft.deliverables[0].text="Proposition · عرض";draft.quote=[{id:crypto.randomUUID(),label:"Création",quantity:2,unitPrice:"1250.50"}]
    const first=await s.saveService(project.id,draft),file=await d.importDeliveryFile(project,first,new File(["Source vérifiée"],"source.txt",{type:"text/plain"})),saved=await s.saveService(project.id,{...s.readService(first),files:[file]},first)
    const bytes=new Uint8Array(await (await d.createDeliveryPack(project,saved)).arrayBuffer()),zip=unzipSync(bytes)
    expect(strFromU8(zip["files/source.txt"])).toBe("Source vérifiée")
    expect(strFromU8(zip["deliverables/1.md"])).toContain("عرض");expect(strFromU8(zip["README.md"])).toContain("DRAFT HANDOFF")
    expect(strFromU8(zip["quotation.md"])).toContain("DZD");expect(JSON.parse(strFromU8(zip["manifest.json"]))).toMatchObject({acceptance:null,revision:2})
  })
  it("rejects missing or modified delivery bytes and unsafe paths",async()=>{
    const {project}=await setup(),s=await import("../src/lib/service-workspace"),d=await import("../src/lib/service-delivery")
    for(const path of ["../secret","C:/secret","/absolute","a/../b","a\\..\\b","a//b","files/report:stream","CON.txt","assets/LPT1","report.","report ","file?.txt","a|b.txt"]){expect(()=>d.deliveryPath(path)).toThrow()}
    expect(d.deliveryPath("ملفات/عرض نهائي.pdf")).toBe("ملفات/عرض نهائي.pdf")
    const first=await s.saveService(project.id,s.emptyService("copy")),file=await d.importDeliveryFile(project,first,new File(["original"],"facts.txt")),saved=await s.saveService(project.id,{...s.readService(first),files:[file]},first)
    assets.set(`${saved.id}:${file.id}`,new Blob(["modified"]))
    await expect(d.createDeliveryPack(project,saved)).rejects.toThrow(/missing or changed/)
    await expect(d.recordClientAcceptance(project,saved,"Owner","Approved")).rejects.toThrow(/missing or changed/)
  })
  it("rejects acceptance when brand facts change while verifying attached files",async()=>{
    const {project}=await setup(),s=await import("../src/lib/service-workspace"),d=await import("../src/lib/service-delivery"),b=await import("../src/lib/brand-kit"),storage=await import("../src/lib/creative/storage")
    const brand=await b.saveBrand(project.id,{...b.emptyBrand(),name:"Atlas",contacts:"Owner-reviewed contact"},undefined,true)
    const first=await s.saveService(project.id,s.emptyService("copy")),file=await d.importDeliveryFile(project,first,new File(["Reviewed work"],"copy.txt")),item=await s.saveService(project.id,{...s.readService(first),files:[file]},first)
    let finish!: (blob:Blob)=>void
    vi.spyOn(storage,"getAsset").mockImplementationOnce(()=>new Promise<Blob>(resolve=>{finish=resolve}))
    const accepting=d.recordClientAcceptance(project,item,"Owner","Approved this work and its current brand facts")
    await b.saveBrand(project.id,{...b.readBrand(brand),contacts:"Changed during attachment verification"},brand,true)
    finish(new Blob(["Reviewed work"]))
    await expect(accepting).rejects.toThrow(/brand.*changed/i)
    expect(s.readService(item).acceptance).toBeUndefined()
  })
  it("does not infer acceptance from empty deliverables or absent approval evidence",async()=>{
    const {project}=await setup(),s=await import("../src/lib/service-workspace"),d=await import("../src/lib/service-delivery"),item=await s.saveService(project.id,s.emptyService("social"))
    await expect(d.recordClientAcceptance(project,item,"Client","Confirmed")).rejects.toThrow(/actual deliverables/)
    await expect(d.recordClientAcceptance(project,item,"Client","")).rejects.toThrow(/approval evidence/)
  })
})
