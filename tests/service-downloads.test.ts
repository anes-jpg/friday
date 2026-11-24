import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const assets=vi.hoisted(()=>new Map<string,Blob>())
vi.mock("../src/lib/creative/storage",()=>({
  putAsset:async(owner:string,id:string,blob:Blob)=>{assets.set(`${owner}:${id}`,blob)},
  getAsset:async(owner:string,id:string)=>{const blob=assets.get(`${owner}:${id}`);if(!blob)throw new Error("Missing asset");return blob},
}))
beforeEach(()=>{
  vi.resetModules();assets.clear()
  const values=new Map<string,string>()
  vi.stubGlobal("localStorage",{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)})
})
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks()})
async function setup(){
  const projects=await import("../src/lib/projects"),s=await import("../src/lib/service-workspace"),d=await import("../src/lib/service-delivery")
  const project=projects.projectFromDraft({...projects.emptyProjectDraft,name:"Atelier Atlas"})
  projects.useProjects.getState().saveProject(project)
  return {...projects,project,s,d}
}
async function attached(){
  const context=await setup(),{project,s,d}=context
  const first=await s.saveService(project.id,s.emptyService("copy"))
  const bytes=new Uint8Array([0,255,13,10,60,104,116,109,108,62,128])
  const file=await d.importDeliveryFile(project,first,new File([bytes],"Pièce · ملف original.html",{type:"text/html"}))
  const item=await s.saveService(project.id,{...s.readService(first),files:[file]},first)
  return {...context,bytes,file,item}
}

describe("individual saved service downloads",()=>{
  it("exports the exact saved text without headings, trimmed spaces or converted line endings",async()=>{
    const {project,s,d}=await setup(),draft=s.emptyService("copy")
    draft.deliverables[0].text="  # Proposition · عرض\r\n<literal>& [texte]\n\n"
    const item=await s.saveService(project.id,draft),output=d.serviceDeliverableDownload(project,item,draft.deliverables[0].id)
    expect(await output.blob.text()).toBe(draft.deliverables[0].text)
    expect(new Uint8Array(await output.blob.arrayBuffer())).toEqual(new TextEncoder().encode(draft.deliverables[0].text))
    expect(output.blob.type).toBe("text/markdown;charset=utf-8")
  })
  it("keeps safe distinct ID suffixes even for identical long unsafe names",async()=>{
    const {project,s,d}=await setup(),draft=s.emptyService("copy")
    const name=`CON:<unsafe>/\\|?*${"عرض ".repeat(35)}`.slice(0,160)
    draft.deliverables=draft.deliverables.slice(0,2).map(value=>({...value,name,text:"Literal draft"}))
    const item=await s.saveService(project.id,draft),outputs=draft.deliverables.map(value=>d.serviceDeliverableDownload(project,item,value.id))
    expect(new Set(outputs.map(value=>value.filename)).size).toBe(2)
    outputs.forEach((output,index)=>{
      expect(output.filename).toMatch(/^friday-/)
      expect(output.filename).not.toMatch(/[<>:\"/\\|?*\u0000-\u001f]/)
      expect(output.filename.endsWith(`-${draft.deliverables[index].id.slice(0,8)}.md`)).toBe(true)
      expect(output.filename.length).toBeLessThan(130)
    })
  })
  it("refuses blank, missing and stale saved deliverables",async()=>{
    const {project,s,d}=await setup(),draft=s.emptyService("copy"),item=await s.saveService(project.id,draft)
    expect(()=>d.serviceDeliverableDownload(project,item,draft.deliverables[0].id)).toThrow(/deliverable text/)
    expect(()=>d.serviceDeliverableDownload(project,item,crypto.randomUUID())).toThrow(/deliverable text/)
    await s.saveService(project.id,{...s.readService(item),deliverables:draft.deliverables.map(value=>({...value,text:"Latest"}))},item)
    expect(()=>d.serviceDeliverableDownload(project,item,draft.deliverables[0].id)).toThrow(/changed/)
  })
  it("preserves original Unicode filename, MIME and every original byte without opening HTML",async()=>{
    const {project,d,item,file,bytes}=await attached(),output=await d.serviceAttachmentDownload(project,item,file.id)
    expect(output.filename).toBe(file.name)
    expect(output.blob.type).toBe(file.mime)
    expect(new Uint8Array(await output.blob.arrayBuffer())).toEqual(bytes)
    expect(await d.sha256(new Uint8Array(await output.blob.arrayBuffer()))).toBe(file.sha256)
  })
  it("downloads a legitimate empty original file with its saved metadata",async()=>{
    const {project,s,d}=await setup(),first=await s.saveService(project.id,s.emptyService("copy"))
    const file=await d.importDeliveryFile(project,first,new File([],"empty.txt",{type:"text/plain"}))
    const item=await s.saveService(project.id,{...s.readService(first),files:[file]},first)
    const output=await d.serviceAttachmentDownload(project,item,file.id)
    expect(output).toMatchObject({filename:"empty.txt"})
    expect(output.blob.size).toBe(0)
    expect(output.blob.type).toBe("text/plain")
    expect(await d.sha256(new Uint8Array(await output.blob.arrayBuffer()))).toBe(file.sha256)
  })
  it("refuses missing or hash-corrupt attachment bytes, including equal-length corruption",async()=>{
    const {project,d,item,file,bytes}=await attached()
    await expect(d.serviceAttachmentDownload(project,item,crypto.randomUUID())).rejects.toThrow(/no longer/)
    const changed=bytes.slice();changed[0]=1;assets.set(`${item.id}:${file.id}`,new Blob([changed]))
    await expect(d.serviceAttachmentDownload(project,item,file.id)).rejects.toThrow(/missing or changed/)
    assets.delete(`${item.id}:${file.id}`)
    await expect(d.serviceAttachmentDownload(project,item,file.id)).rejects.toThrow(/Missing asset/)
  })
  it("refuses unsafe original names instead of silently rewriting them",async()=>{
    const {project,s,d,item,file}=await attached()
    for(const name of ["../original.html","folder/original.html","folder\\original.html","CON.txt","report:stream","report."]){
      const changed=await s.saveService(project.id,{...s.readService(item),files:[{...file,name}]},item)
      await expect(d.serviceAttachmentDownload(project,changed,file.id)).rejects.toThrow(/filename|reserved/)
      // Restore the original saved revision for the next independent invalid filename.
      const restored=await s.saveService(project.id,{...s.readService(changed),files:[file]},changed)
      Object.assign(item,restored)
    }
  })
  it("rechecks the saved fingerprint after an asynchronous attachment read",async()=>{
    const {project,s,d,item,file,useProjects}=await attached(),storage=await import("../src/lib/creative/storage")
    let finish!: (blob:Blob)=>void
    vi.spyOn(storage,"getAsset").mockImplementationOnce(()=>new Promise<Blob>(resolve=>{finish=resolve}))
    const pending=d.serviceAttachmentDownload(project,item,file.id)
    await s.saveService(project.id,{...s.readService(item),brief:"Changed while loading the original"},item)
    finish(assets.get(`${item.id}:${file.id}`)!)
    await expect(pending).rejects.toThrow(/changed/)
    expect(useProjects.getState().items.find(value=>value.id===item.id)?.description).toContain("Changed while loading")
  })
  it("rechecks project root ownership after an asynchronous attachment read",async()=>{
    const {project,d,item,file,useProjects}=await attached(),storage=await import("../src/lib/creative/storage")
    let finish!: (blob:Blob)=>void
    vi.spyOn(storage,"getAsset").mockImplementationOnce(()=>new Promise<Blob>(resolve=>{finish=resolve}))
    const pending=d.serviceAttachmentDownload(project,item,file.id)
    useProjects.setState(state=>({projects:state.projects.map(value=>value.id===project.id?{...value,rootPath:"C:/changed-root"}:value)}))
    finish(assets.get(`${item.id}:${file.id}`)!)
    await expect(pending).rejects.toThrow(/workspace|changed/)
  })
})
