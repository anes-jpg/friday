import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

beforeEach(()=>{
  vi.resetModules()
  const values=new Map<string,string>()
  vi.stubGlobal("localStorage",{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)})
})
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks()})

async function setup(){
  const projects=await import("../src/lib/projects"),services=await import("../src/lib/service-workspace")
  const project=projects.projectFromDraft({...projects.emptyProjectDraft,name:"Atelier Atlas"})
  projects.useProjects.getState().saveProject(project)
  const draft=services.emptyService("copy")
  draft.deliverables[0].text="Existing saved text · النص الأصلي"
  const original=await services.saveService(project.id,draft)
  return {...projects,services,project,original,draft:services.readService(original)}
}

const bilingual="  # Proposition · عرض\r\nCafé e\u0301 · ملف 👩🏽‍💻\u202e\n<literal>& [texte]\n\n"
const tail="\r\nنهاية · 🧭 END  \n"
const boundaryText=(length:number)=>bilingual+"x".repeat(length-bilingual.length-tail.length)+tail

describe("saved answer adoption",()=>{
  it.each([bilingual,boundaryText(39_999),boundaryText(40_000)])("preserves exact valid text through recovery, save and download (%#)",async text=>{
    const {services,project,original,draft}=await setup(),target=draft.deliverables[0].id,before=structuredClone(draft)
    const next=services.adoptServiceAnswer(draft,target,text)
    expect(draft).toEqual(before)
    expect(next.deliverables[0].text).toBe(text)
    expect(next.deliverables.slice(1)).toEqual(before.deliverables.slice(1))
    services.writeServiceRecovery(project.id,next,original)
    expect(services.readServiceRecovery(project.id)?.draft.deliverables[0].text).toBe(text)
    const saved=await services.saveService(project.id,next,original)
    expect(services.readService(saved).deliverables[0].text).toBe(text)
    const {serviceDeliverableDownload}=await import("../src/lib/service-delivery")
    const output=serviceDeliverableDownload(project,saved,target)
    expect(await output.blob.text()).toBe(text)
    expect(new Uint8Array(await output.blob.arrayBuffer())).toEqual(new TextEncoder().encode(text))
  })

  it.each(["a".repeat(40_001),"x".repeat(39_999)+"🧭",boundaryText(80_000)])("refuses oversize text before changing the draft, recovery or saved record (%#)",async text=>{
    const {services,project,original,draft,useProjects}=await setup()
    const dirty={...draft,brief:"Unsaved client notes",deliverables:draft.deliverables.map((value,index)=>index===0?{...value,text:"My unsaved draft · مسودة"}:value)}
    services.writeServiceRecovery(project.id,dirty,original)
    const before=structuredClone(dirty),recovery=services.readServiceRecovery(project.id),items=structuredClone(useProjects.getState().items)
    const write=vi.spyOn(localStorage,"setItem")
    expect(()=>services.adoptServiceAnswer(dirty,dirty.deliverables[0].id,text)).toThrow(/40,000.*draft is unchanged.*shorter excerpt/i)
    expect(dirty).toEqual(before)
    expect(services.readServiceRecovery(project.id)).toEqual(recovery)
    expect(useProjects.getState().items).toEqual(items)
    expect(write).not.toHaveBeenCalled()
  })

  it("refuses a missing target without changing the existing draft",async()=>{
    const {services,draft}=await setup(),before=structuredClone(draft)
    expect(()=>services.adoptServiceAnswer(draft,crypto.randomUUID(),bilingual)).toThrow(/deliverable.*no longer/i)
    expect(draft).toEqual(before)
  })

  it("retains the exact imported draft and recovery after a failed save, then saves it on retry",async()=>{
    const {services,project,original,draft,useProjects}=await setup(),text=boundaryText(40_000)
    const next=services.adoptServiceAnswer(draft,draft.deliverables[0].id,text)
    services.writeServiceRecovery(project.id,next,original)
    const write=vi.spyOn(localStorage,"setItem").mockImplementationOnce(()=>{throw new Error("Disk full")})
    await expect(services.saveService(project.id,next,original)).rejects.toThrow(/Disk full/)
    expect(useProjects.getState().items.find(value=>value.id===original.id)).toEqual(original)
    expect(next.deliverables[0].text).toBe(text)
    expect(services.readServiceRecovery(project.id)?.draft.deliverables[0].text).toBe(text)
    write.mockRestore()
    const saved=await services.saveService(project.id,next,original)
    expect(services.readService(saved).deliverables[0].text).toBe(text)
  })
})
