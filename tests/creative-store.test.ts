import {beforeEach,describe,expect,it,vi} from "vitest"
import {newCreative} from "../src/lib/creative/schema"
import {useCreative} from "../src/lib/creative/store"
import {saveCreative,putAsset} from "../src/lib/creative/storage"
vi.mock("../src/lib/creative/storage",()=>({listCreative:vi.fn(async()=>[]),saveCreative:vi.fn(),putAsset:vi.fn(),readCreativeDraft:vi.fn(async()=>null),writeCreativeDraft:vi.fn(async()=>undefined)}))
beforeEach(()=>{vi.clearAllMocks();useCreative.setState({document:newCreative("Origin","one"),documents:[],ready:true,dirty:true,busy:false,error:null,past:[],future:[]})})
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
})
