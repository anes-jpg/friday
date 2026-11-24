import {beforeEach,describe,expect,it,vi} from "vitest"
import {strToU8,zipSync} from "fflate"
import {newCreative,type CreativeDocument} from "../src/lib/creative/schema"
import {useCreative} from "../src/lib/creative/store"
import {listCreative,saveCreative,putAsset,writeCreativeDraft} from "../src/lib/creative/storage"
vi.mock("../src/lib/creative/storage",()=>({listCreative:vi.fn(async()=>[]),saveCreative:vi.fn(),putAsset:vi.fn(),readCreativeDraft:vi.fn(async()=>null),writeCreativeDraft:vi.fn(async()=>undefined)}))
beforeEach(async()=>{
  vi.clearAllMocks()
  vi.mocked(saveCreative).mockReset().mockImplementation(async(document,expected)=>({...document,revision:(expected ?? 0)+1}))
  vi.mocked(putAsset).mockReset().mockResolvedValue(undefined)
  vi.mocked(listCreative).mockReset().mockResolvedValue([])
  const document=newCreative("Origin","one")
  useCreative.setState({document,documents:[],ready:true,dirty:true,busy:false,importing:false,reloading:false,activation:0,view:"nodes",error:null,past:[],future:[]})
  await vi.waitFor(()=>expect(writeCreativeDraft).toHaveBeenLastCalledWith(document))
  vi.clearAllMocks()
})

function deferred<T>() {
  let resolve!: (value:T)=>void
  const promise=new Promise<T>(finish=>{resolve=finish})
  return {promise,resolve}
}
function cleanOrigin() {
  const document={...useCreative.getState().document!,revision:3}
  useCreative.setState({document,documents:[document],dirty:false})
  return document
}
function currentOwner() {
  const state=useCreative.getState()
  return {document:state.document!,activation:state.activation}
}
function packageFile() {
  const document=newCreative("Package","external-project"),assetId=crypto.randomUUID()
  document.assets=[{id:assetId,name:"source.txt",mime:"text/plain",bytes:3}]
  const bytes=zipSync({"creative.json":strToU8(JSON.stringify(document)),[`assets/${assetId}`]:strToU8("src")})
  return new File([bytes.slice().buffer as ArrayBuffer],"project.friday.zip",{type:"application/zip"})
}
async function delayedPackage() {
  const write=deferred<void>()
  vi.mocked(putAsset).mockImplementationOnce(()=>write.promise)
  const importing=useCreative.getState().importProject(packageFile())
  await vi.waitFor(()=>expect(putAsset).toHaveBeenCalledTimes(1))
  return {importing,finish:()=>write.resolve(undefined),importedId:vi.mocked(putAsset).mock.calls[0][0]}
}
describe("creative save and import ownership",()=>{
  it("keeps edits made during a save dirty and advances their revision",async()=>{
    const before=useCreative.getState().document!
    let finish:(document:typeof before)=>void=()=>undefined
    vi.mocked(saveCreative).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
    const save=useCreative.getState().save()
    useCreative.getState().edit(d=>({...d,name:"Later edit"}))
    finish({...before,revision:1});await save
    expect(useCreative.getState().document).toMatchObject({name:"Later edit",revision:1,projectId:"one"})
    expect(useCreative.getState().dirty).toBe(true)
    expect(useCreative.getState().documents[0].name).toBe("Origin")
    vi.mocked(saveCreative).mockResolvedValueOnce({...useCreative.getState().document!,revision:2})
    await useCreative.getState().save()
    expect(vi.mocked(saveCreative).mock.calls[1][1]).toBe(1)
    expect(useCreative.getState().dirty).toBe(false)
    useCreative.getState().undo();expect(useCreative.getState().document?.revision).toBe(2)
  })
  it("does not redirect an in-flight media import into another document",async()=>{
    let finish:()=>void=()=>undefined
    vi.mocked(putAsset).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
    const upload=useCreative.getState().addAsset(new File(["bytes"],"Media.webm",{type:"video/webm"}))
    const next=newCreative("Other","two");useCreative.setState({document:next})
    finish();await expect(upload).rejects.toThrow(/Project changed/)
    expect(useCreative.getState().document).toEqual(next)
    expect(vi.mocked(putAsset).mock.calls[0][0]).not.toBe(next.id)
  })
  it("retains the draft and revision when a conflicting save fails",async()=>{
    const before=useCreative.getState().document!
    vi.mocked(saveCreative).mockRejectedValueOnce(new Error("This document changed elsewhere"))
    await expect(useCreative.getState().save()).rejects.toThrow(/elsewhere/)
    expect(useCreative.getState()).toMatchObject({document:before,dirty:true,busy:false,error:"Error: This document changed elsewhere"})
  })
  it("preserves a newer draft, undo history and recovery when package assets finish late",async()=>{
    const origin=cleanOrigin(),pending=await delayedPackage()
    useCreative.getState().edit(d=>({...d,name:"Keep my newer edit"}))
    const edited=useCreative.getState()
    pending.finish();await expect(pending.importing).rejects.toThrow(/draft changed during import/)
    const current=useCreative.getState()
    expect(current.document).toBe(edited.document)
    expect(current.past).toBe(edited.past);expect(current.future).toBe(edited.future)
    expect(current).toMatchObject({dirty:true,busy:false,importing:false,documents:[origin]})
    expect(saveCreative).not.toHaveBeenCalled()
    await vi.waitFor(()=>expect(writeCreativeDraft).toHaveBeenLastCalledWith(edited.document))
    expect(vi.mocked(writeCreativeDraft).mock.calls.some(([document])=>document?.id === pending.importedId)).toBe(false)
    expect(pending.importedId).not.toBe(origin.id)
  })
  it("does not overwrite a new project created during package import",async()=>{
    cleanOrigin();const pending=await delayedPackage()
    useCreative.getState().create("New project","two")
    useCreative.getState().edit(d=>({...d,name:"New project edits"}))
    const newer=useCreative.getState()
    pending.finish();await expect(pending.importing).rejects.toThrow(/draft changed/)
    expect(useCreative.getState().document).toBe(newer.document)
    expect(useCreative.getState().past).toBe(newer.past)
    expect(useCreative.getState()).toMatchObject({dirty:true,importing:false})
    expect(saveCreative).not.toHaveBeenCalled()
  })
  it("rejects stale package adoption even after a newer edit has been saved",async()=>{
    cleanOrigin();const pending=await delayedPackage()
    useCreative.getState().edit(d=>({...d,name:"Already saved later edit"}))
    await useCreative.getState().save()
    const newer=useCreative.getState()
    expect(newer.dirty).toBe(false)
    pending.finish();await expect(pending.importing).rejects.toThrow(/draft changed/)
    expect(useCreative.getState().document).toBe(newer.document)
    expect(useCreative.getState().documents).toBe(newer.documents)
    expect(useCreative.getState().past).toBe(newer.past)
    expect(useCreative.getState().dirty).toBe(false)
    expect(saveCreative).toHaveBeenCalledTimes(1)
  })
  it("detects switching away and back to the same saved document reference",async()=>{
    const origin=cleanOrigin(),other=newCreative("Other","two")
    useCreative.setState({documents:[origin,other]})
    const pending=await delayedPackage()
    useCreative.getState().open(other.id);useCreative.getState().open(origin.id)
    expect(useCreative.getState().document).toBe(origin)
    pending.finish();await expect(pending.importing).rejects.toThrow(/draft changed/)
    expect(useCreative.getState().document).toBe(origin)
    expect(saveCreative).not.toHaveBeenCalled()
  })
  it("preserves undo and redo performed while a package is pending",async()=>{
    cleanOrigin()
    useCreative.getState().edit(d=>({...d,name:"Saved edit"}));await useCreative.getState().save()
    const pending=await delayedPackage()
    useCreative.getState().undo();useCreative.getState().redo()
    const newer=useCreative.getState()
    pending.finish();await expect(pending.importing).rejects.toThrow(/draft changed/)
    expect(useCreative.getState().document).toBe(newer.document)
    expect(useCreative.getState().past).toBe(newer.past)
    expect(useCreative.getState().future).toBe(newer.future)
    expect(useCreative.getState().dirty).toBe(true)
  })
  it("serializes package imports and saves an unchanged owner's independent package",async()=>{
    const origin=cleanOrigin(),pending=await delayedPackage()
    await expect(useCreative.getState().importProject(packageFile())).rejects.toThrow(/current Studio operation/)
    expect(useCreative.getState().importing).toBe(true)
    expect(putAsset).toHaveBeenCalledTimes(1)
    useCreative.setState({view:"web"})
    pending.finish();await pending.importing
    const current=useCreative.getState()
    expect(current.document).toMatchObject({id:pending.importedId,name:"Package (imported)",revision:1})
    expect(current.document?.projectId).toBeUndefined()
    expect(current).toMatchObject({dirty:false,busy:false,importing:false,past:[],future:[],view:"web"})
    expect(current.documents.map(d=>d.id)).toEqual([pending.importedId,origin.id])
    expect(saveCreative).toHaveBeenCalledWith(expect.objectContaining({id:pending.importedId,revision:0}),null)
    expect(vi.mocked(putAsset).mock.calls[0][1]).toBe(current.document?.assets[0].id)
    expect(await vi.mocked(putAsset).mock.calls[0][2].text()).toBe("src")
  })
  it("keeps edits made to an adopted import during its save",async()=>{
    cleanOrigin()
    const saved=deferred<NonNullable<ReturnType<typeof useCreative.getState>["document"]>>()
    vi.mocked(saveCreative).mockImplementationOnce(()=>saved.promise)
    const importing=useCreative.getState().importProject(packageFile())
    await vi.waitFor(()=>expect(saveCreative).toHaveBeenCalledTimes(1))
    const submitted=vi.mocked(saveCreative).mock.calls[0][0]
    useCreative.getState().edit(d=>({...d,name:"Edited imported draft"}))
    saved.resolve({...submitted,revision:1});await importing
    expect(useCreative.getState().document).toMatchObject({id:submitted.id,name:"Edited imported draft",revision:1})
    expect(useCreative.getState()).toMatchObject({dirty:true,busy:false,importing:false})
    expect(useCreative.getState().past).toHaveLength(1)
  })
  it("keeps the originating document on asset failure and releases the import operation",async()=>{
    const origin=cleanOrigin()
    vi.mocked(putAsset).mockRejectedValueOnce(new Error("Asset write failed"))
    await expect(useCreative.getState().importProject(packageFile())).rejects.toThrow(/Asset write failed/)
    expect(useCreative.getState()).toMatchObject({document:origin,documents:[origin],dirty:false,busy:false,importing:false,past:[],future:[]})
    expect(saveCreative).not.toHaveBeenCalled()
    await useCreative.getState().importProject(packageFile())
    expect(useCreative.getState().document?.name).toBe("Package (imported)")
  })
  it("retains an adopted package as a recoverable draft if its first save fails",async()=>{
    const origin=cleanOrigin()
    vi.mocked(saveCreative).mockRejectedValueOnce(new Error("Document save failed"))
    await expect(useCreative.getState().importProject(packageFile())).rejects.toThrow(/Document save failed/)
    const current=useCreative.getState()
    expect(current.document).toMatchObject({name:"Package (imported)",revision:0})
    expect(current.document?.id).not.toBe(origin.id)
    expect(current).toMatchObject({documents:[origin],dirty:true,busy:false,importing:false})
    await vi.waitFor(()=>expect(writeCreativeDraft).toHaveBeenLastCalledWith(current.document))
  })
  it("rejects package import before reading assets when Studio is dirty, unready or saving",async()=>{
    await expect(useCreative.getState().importProject(packageFile())).rejects.toThrow(/Save your draft/)
    cleanOrigin();useCreative.setState({ready:false})
    await expect(useCreative.getState().importProject(packageFile())).rejects.toThrow(/current Studio operation/)
    useCreative.setState({ready:true,busy:true})
    await expect(useCreative.getState().importProject(packageFile())).rejects.toThrow(/current Studio operation/)
    expect(putAsset).not.toHaveBeenCalled();expect(saveCreative).not.toHaveBeenCalled()
    expect(useCreative.getState().importing).toBe(false)
  })
  it("recovers a conflicting draft from a fresh saved version and uses its revision on the next save",async()=>{
    const origin=cleanOrigin()
    useCreative.getState().edit(d=>({...d,name:"Conflicting draft"}))
    vi.mocked(saveCreative).mockRejectedValueOnce(new Error("This document changed elsewhere"))
    await expect(useCreative.getState().save()).rejects.toThrow(/elsewhere/)
    const owner=currentOwner(),fresh={...origin,name:"Saved elsewhere",revision:4}
    vi.mocked(listCreative).mockResolvedValueOnce([fresh])
    await useCreative.getState().reloadProject(owner)
    expect(listCreative).toHaveBeenCalledTimes(1)
    expect(useCreative.getState()).toMatchObject({document:fresh,documents:[fresh],dirty:false,past:[],future:[],activation:owner.activation+1,reloading:false,error:null})
    await vi.waitFor(()=>expect(writeCreativeDraft).toHaveBeenLastCalledWith(null))
    useCreative.getState().edit(d=>({...d,name:"After recovery"}));await useCreative.getState().save()
    expect(vi.mocked(saveCreative).mock.calls[1][1]).toBe(4)
    expect(useCreative.getState().document).toMatchObject({name:"After recovery",revision:5})
    expect(useCreative.getState().dirty).toBe(false)
  })
  it("keeps edits and recovery made while the saved version is being read",async()=>{
    const origin=cleanOrigin(),read=deferred<CreativeDocument[]>()
    useCreative.getState().edit(d=>({...d,name:"Confirmed draft"}))
    const owner=currentOwner()
    vi.mocked(listCreative).mockImplementationOnce(()=>read.promise)
    const reload=useCreative.getState().reloadProject(owner)
    useCreative.getState().edit(d=>({...d,name:"Typed after confirmation"}))
    const newer=useCreative.getState()
    read.resolve([{...origin,name:"Remote version",revision:4}])
    await expect(reload).rejects.toThrow(/draft changed while reloading/)
    expect(useCreative.getState().document).toBe(newer.document)
    expect(useCreative.getState().past).toBe(newer.past)
    expect(useCreative.getState().documents).toBe(newer.documents)
    expect(useCreative.getState()).toMatchObject({dirty:true,reloading:false,activation:owner.activation})
    await vi.waitFor(()=>expect(writeCreativeDraft).toHaveBeenLastCalledWith(newer.document))
  })
  it("refuses an old discard confirmation before reading storage",async()=>{
    cleanOrigin();const owner=currentOwner()
    useCreative.getState().edit(d=>({...d,name:"Not the confirmed draft"}))
    const newer=useCreative.getState().document
    await expect(useCreative.getState().reloadProject(owner)).rejects.toThrow(/draft changed/)
    expect(listCreative).not.toHaveBeenCalled()
    expect(useCreative.getState().document).toBe(newer)
  })
  it("expires discard confirmation after returning to the same saved document",async()=>{
    const origin=cleanOrigin(),other=newCreative("Other")
    useCreative.setState({documents:[origin,other]})
    const owner=currentOwner()
    useCreative.getState().open(other.id);useCreative.getState().open(origin.id)
    expect(useCreative.getState().document).toBe(owner.document)
    await expect(useCreative.getState().reloadProject(owner)).rejects.toThrow(/draft changed/)
    expect(listCreative).not.toHaveBeenCalled()
    expect(useCreative.getState().document).toBe(origin)
  })
  it("preserves the draft, history and source error when reload is missing or fails",async()=>{
    cleanOrigin();useCreative.getState().edit(d=>({...d,name:"Recoverable draft"}))
    const owner=currentOwner(),before=useCreative.getState()
    vi.mocked(listCreative).mockResolvedValueOnce([])
    await expect(useCreative.getState().reloadProject(owner)).rejects.toThrow(/saved project is unavailable/)
    expect(useCreative.getState().document).toBe(before.document)
    expect(useCreative.getState().past).toBe(before.past)
    vi.mocked(listCreative).mockRejectedValueOnce(new Error("Storage cannot be read"))
    await expect(useCreative.getState().reloadProject(owner)).rejects.toThrow("Storage cannot be read")
    expect(useCreative.getState()).toMatchObject({document:before.document,dirty:true,documents:before.documents,past:before.past,future:before.future,reloading:false,activation:owner.activation,error:"Error: Storage cannot be read"})
    await vi.waitFor(()=>expect(writeCreativeDraft).toHaveBeenLastCalledWith(before.document))
  })
  it("invalidates pending media writes on a same-ID reload",async()=>{
    const origin=cleanOrigin(),write=deferred<void>()
    vi.mocked(putAsset).mockImplementationOnce(()=>write.promise)
    const media=useCreative.getState().addAsset(new File(["bytes"],"Late.png",{type:"image/png"}))
    const fresh={...origin,name:"Fresh saved version",revision:4}
    vi.mocked(listCreative).mockResolvedValueOnce([fresh])
    await useCreative.getState().reloadProject(currentOwner())
    write.resolve(undefined);await expect(media).rejects.toThrow(/Project changed during import/)
    expect(useCreative.getState().document).toBe(fresh)
    expect(useCreative.getState()).toMatchObject({dirty:false,activation:1,reloading:false})
    expect(useCreative.getState().document?.assets).toHaveLength(0)
  })
  it("serializes reload and package import without locking the ordinary save state",async()=>{
    const origin=cleanOrigin(),read=deferred<CreativeDocument[]>(),owner=currentOwner()
    vi.mocked(listCreative).mockImplementationOnce(()=>read.promise)
    const reload=useCreative.getState().reloadProject(owner)
    expect(useCreative.getState()).toMatchObject({reloading:true,busy:false})
    await expect(useCreative.getState().reloadProject(owner)).rejects.toThrow(/current Studio operation/)
    await expect(useCreative.getState().importProject(packageFile())).rejects.toThrow(/current Studio operation/)
    read.resolve([{...origin,revision:4}]);await reload
    expect(useCreative.getState().reloading).toBe(false)
    expect(putAsset).not.toHaveBeenCalled()
  })
  it("rejects reload for an unsaved project without changing the draft",async()=>{
    const owner=currentOwner()
    await expect(useCreative.getState().reloadProject(owner)).rejects.toThrow(/no saved version/)
    expect(useCreative.getState().document).toBe(owner.document)
    expect(listCreative).not.toHaveBeenCalled()
    expect(useCreative.getState().dirty).toBe(true)
  })
})
