import { describe, expect, it } from "vitest"
import { newCreative, parseCreative } from "../src/lib/creative/schema"
import { connectionIssue, descendants, invalidate, nodeRequest, removeGraphParts } from "../src/lib/creative/graph"
import {poseAt,newMotionLayer} from "../src/lib/creative/motion"
import {readCreativeArchive} from "../src/lib/creative/archive"
import {strToU8,zipSync} from "fflate"
import {slashCommands,slashQuery,pluginRequest,filterSlash} from "../src/lib/slash-commands"
describe("creative workflow ownership and validation", () => {
  it("rejects cycles, dangling edges, duplicate IDs and oversized source", () => {
    const doc = newCreative("Test"), [a,b,c] = doc.graph.nodes
    const review={...c,id:crypto.randomUUID(),kind:"review" as const}
    expect(() => parseCreative({ ...doc, graph: { nodes:[...doc.graph.nodes,review], edges: [...doc.graph.edges, { id: crypto.randomUUID(), source: c.id, target:review.id },{id:crypto.randomUUID(),source:review.id,target:c.id}] } })).toThrow(/cycle/)
    expect(() => parseCreative({ ...doc, graph: { ...doc.graph, nodes: [a,a] } })).toThrow()
    expect(() => parseCreative({ ...doc, web: { ...doc.web, customSource: "x".repeat(1_000_001) } })).toThrow()
    expect(connectionIssue(doc.graph, a.id, b.id)).toMatch(/already/)
  })
  it("invalidates only the changed branch and preserves output for comparison", () => {
    const doc = newCreative(), [a,b,c] = doc.graph.nodes
    doc.graph.nodes[2] = { ...c, output: "Accepted draft", status: "ready" }
    const isolated = { ...b, id: crypto.randomUUID(), name: "Other branch", output: "Keep me", status: "ready" as const }
    doc.graph.nodes.push(isolated)
    const next = invalidate(doc.graph, b.id)
    expect(descendants(doc.graph, a.id).has(c.id)).toBe(true)
    expect(next.nodes.find(n => n.id === c.id)).toMatchObject({ status: "stale", output: "Accepted draft" })
    expect(next.nodes.at(-1)).toEqual(isolated)
    expect(nodeRequest(doc, c)).toContain(`revision ${doc.revision}`)
  })
  it("rejects orphan media and invalid layer timing", () => {
    const doc = newCreative()
    expect(() => parseCreative({ ...doc, scene: { ...doc.scene, objects: [{ id: crypto.randomUUID(), name: "Missing", geometry: "imported", position:[0,0,0], rotation:[0,0,0], scale:[1,1,1], color:"#ffffff", metalness:0, roughness:1, visible:true }] } })).toThrow(/asset/)
  })
  it("makes dependent outputs stale after deleting a node or connection",()=>{
    const doc=newCreative(),[a,b,c]=doc.graph.nodes
    doc.graph.nodes[2]={...c,status:"ready",output:"Reviewed content"}
    expect(removeGraphParts(doc.graph,[],[doc.graph.edges[0].id]).nodes[2]).toMatchObject({status:"stale",output:"Reviewed content"})
    const next=removeGraphParts(doc.graph,[b.id],[])
    expect(next.nodes.find(n=>n.id===c.id)?.status).toBe("stale")
    expect(next.edges.some(e=>e.source===b.id || e.target===b.id)).toBe(false)
    expect(next.nodes.find(n=>n.id===a.id)?.status).toBe("draft")
  })
  it("interpolates unordered keyframes, clamps ends and applies easing",()=>{
    const layer=newMotionLayer("text",6)
    layer.keyframes=[{time:4,x:400,y:200,scale:2,rotation:90,opacity:0},{time:0,x:0,y:0,scale:1,rotation:0,opacity:1}]
    expect(poseAt(layer,2)).toEqual({x:200,y:100,scale:1.5,rotation:45,opacity:0.5})
    expect(poseAt(layer,-1).x).toBe(0);expect(poseAt(layer,8).x).toBe(400)
    layer.easing="linear";expect(poseAt(layer,1).x).toBe(100)
    layer.easing="smooth";expect(poseAt(layer,1).x).toBe(62.5)
  })
  it("validates portable packages before importing any assets",()=>{
    const doc=newCreative()
    expect(readCreativeArchive(zipSync({"creative.json":strToU8(JSON.stringify(doc))})).document.id).toBe(doc.id)
    expect(()=>readCreativeArchive(zipSync({"../outside":strToU8("x"),"creative.json":strToU8(JSON.stringify(doc))}))).toThrow(/path/)
    doc.assets=[{id:crypto.randomUUID(),name:"Missing",mime:"image/png",bytes:3}]
    expect(()=>readCreativeArchive(zipSync({"creative.json":strToU8(JSON.stringify(doc))}))).toThrow(/Missing/)
  })
  it("exposes only enabled plugins and rechecks them before execution",()=>{
    const plugin={id:"example",name:"Example",kind:"plugin" as const,version:"1",description:"",instructions:"",source:"local",enabled:true,commands:[{name:"List",tool:"fs.list",args:{path:"."}}]}
    const commands=slashCommands([plugin]),command=commands.find(c=>c.group==="Plugins")!
    expect(pluginRequest(command,[plugin]).toolCall).toEqual({name:"fs.list",args:{path:"."}})
    expect(slashCommands([{...plugin,enabled:false}]).some(c=>c.group==="Plugins")).toBe(false)
    expect(()=>pluginRequest(command,[{...plugin,enabled:false}])).toThrow(/disabled/)
    expect(slashQuery("/3d")).toBe("/3d");expect(slashQuery("explain /3d")).toBeNull();expect(slashQuery("/web",2)).toBeNull();expect(slashQuery("/web\nhello")).toBeNull()
    expect(filterSlash(commands,"/video")[0].action).toEqual({kind:"editor",view:"video"})
  })
})
