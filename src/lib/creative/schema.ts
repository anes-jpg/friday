import { z } from "zod"
import { videoSchema, emptyVideo, flattenTracks } from "../opencut/types"
import { TICKS_PER_SECOND } from "../opencut/time"
import { workflowSchema } from "./workflow-schema"
import { VIDEO_MAX_SECONDS } from "../opencut/limits"

const id = z.string().uuid()
const text = z.string().max(100_000)
const finite = z.number().finite()
const color = z.string().regex(/^#[0-9a-f]{6}$/i)
const vector = z.tuple([finite, finite, finite])
export const nodeKinds = ["brief", "direction", "web", "scene", "motion", "review", "export"] as const
export type NodeKind = typeof nodeKinds[number]
export const nodeInputs:Record<NodeKind,readonly NodeKind[]> = {brief:[],direction:["brief"],web:["brief","direction","review"],scene:["brief","direction","review"],motion:["brief","direction","web","scene","review"],review:["web","scene","motion"],export:["web","scene","motion","review"]}
const node = z.object({ id, kind: z.enum(nodeKinds), name: z.string().min(1).max(120), prompt: text,
  position: z.object({ x: finite, y: finite }), status: z.enum(["draft", "stale", "ready"]).default("draft"),
  output: text.default(""), outputRevision: z.number().int().nonnegative().optional() })
const edge = z.object({ id, source: id, target: id })
const section = z.object({ id, kind: z.enum(["hero", "text", "features", "cta"]), title: z.string().max(500), body: text,
  action: z.string().max(100).default(""), href: z.string().max(2000).default("") })
export const sceneObjectSchema = z.object({ id, name: z.string().min(1).max(120),
  geometry: z.enum(["box", "sphere", "cylinder", "torus", "plane", "imported"]), assetId: id.optional(),
  position: vector, rotation: vector, scale: vector.refine(values => values.every(v => v > 0 && v <= 1000)),
  color, metalness: finite.min(0).max(1), roughness: finite.min(0).max(1), visible: z.boolean() })
const keyframe = z.object({ time: finite.min(0).max(VIDEO_MAX_SECONDS), x: finite, y: finite, scale: finite.min(0.01).max(20),
  rotation: finite, opacity: finite.min(0).max(1) })
export const motionLayerSchema = z.object({ id, name: z.string().min(1).max(120), kind: z.enum(["text", "rectangle", "circle", "image", "video", "audio"]),
  caption: z.boolean().optional(),
  audioEnvelope:z.object({start:finite,end:finite,fadeIn:finite.min(0).max(5),fadeOut:finite.min(0).max(5)}).optional(),
  sourceOffset:finite.min(0).max(VIDEO_MAX_SECONDS).optional(),gain:finite.min(0).max(4).optional(),
  assetId: id.optional(), text: z.string().max(10000), color, x: finite, y: finite, width: finite.min(1).max(8192), height: finite.min(1).max(8192),
  fontSize: finite.min(8).max(500), start: finite.min(0).max(VIDEO_MAX_SECONDS), end: finite.min(0).max(VIDEO_MAX_SECONDS),
  easing: z.enum(["linear", "smooth"]), keyframes: z.array(keyframe).max(120) })
export const creativeSchema = z.object({ version: z.literal(1), id, projectId: z.string().max(200).optional(),
  workflow: workflowSchema.optional(),
  video:videoSchema.default(emptyVideo),
  name: z.string().trim().min(1).max(120), revision: z.number().int().nonnegative(), updatedAt: z.string(),
  graph: z.object({ nodes: z.array(node).max(64), edges: z.array(edge).max(256) }),
  web: z.object({ title: z.string().max(500), description: text, accent: color, background: color, ink: color,
    font: z.enum(["sans", "serif", "mono"]), sections: z.array(section).max(32), customSource: z.string().max(1_000_000).nullable() }),
  scene: z.object({ background: color, objects: z.array(sceneObjectSchema).max(128) }),
  motion: z.object({ width: finite.int().min(240).max(1920), height: finite.int().min(240).max(1920), duration: finite.min(1).max(120),
    fps: z.union([z.literal(24), z.literal(30), z.literal(60)]), background: color, layers: z.array(motionLayerSchema).max(64) }),
  assets: z.array(z.object({ id, name: z.string().max(200), mime: z.string().max(120), bytes: z.number().int().min(0).max(32_000_000),duration:finite.min(0).max(VIDEO_MAX_SECONDS).optional(),width:finite.min(1).max(32768).optional(),height:finite.min(1).max(32768).optional() })).max(128),
}).superRefine((doc, ctx) => {
  const unique = (values: string[], path: string) => { if (new Set(values).size !== values.length) ctx.addIssue({ code: "custom", message: "Duplicate IDs", path: [path] }) }
  unique(doc.graph.nodes.map(n => n.id), "graph"); unique(doc.graph.edges.map(e => e.id), "graph")
  unique(doc.assets.map(a => a.id), "assets"); unique(doc.scene.objects.map(o => o.id), "scene"); unique(doc.motion.layers.map(l => l.id), "motion");unique(doc.web.sections.map(s=>s.id),"web");unique(doc.graph.edges.map(e=>`${e.source}:${e.target}`),"graph")
  const nodes = new Set(doc.graph.nodes.map(n => n.id)), assets = new Set(doc.assets.map(a => a.id))
  const tracks=flattenTracks(doc.video.tracks),clips=tracks.flatMap(t=>t.elements)
  unique(tracks.map(t=>t.id),"video");unique(clips.map(c=>c.id),"video")
  if(clips.length > 64)ctx.addIssue({code:"custom",message:"Video timeline exceeds 64 clips",path:["video"]})
  for(const track of tracks){
    if(track === doc.video.tracks.main && track.type !== "video" || doc.video.tracks.audio.includes(track) && track.type !== "audio" || doc.video.tracks.overlay.includes(track) && track.type === "audio")ctx.addIssue({code:"custom",message:"Invalid video track type",path:["video"]})
    const sorted=[...track.elements].sort((a,b)=>a.startTime-b.startTime)
    for(const [i,c] of sorted.entries()){
      if(c.startTime+c.duration > VIDEO_MAX_SECONDS*TICKS_PER_SECOND || i>0 && sorted[i-1].startTime+sorted[i-1].duration > c.startTime)ctx.addIssue({code:"custom",message:"Video clips overlap or exceed ten minutes",path:["video"]})
      if(track.type === "video" && !["video","image"].includes(c.type) || track.type === "audio" && c.type !== "audio" || track.type === "text" && c.type !== "text")ctx.addIssue({code:"custom",message:"Clip is incompatible with its track",path:["video"]})
      if(c.type !== "text" && (!c.mediaId || !assets.has(c.mediaId) || !doc.assets.find(a=>a.id === c.mediaId)?.mime.startsWith(`${c.type}/`)))ctx.addIssue({code:"custom",message:"Video clip needs its matching media asset",path:["video"]})
      if(c.sourceDuration !== undefined && c.trimStart+c.duration+c.trimEnd !== c.sourceDuration)ctx.addIssue({code:"custom",message:"Video source trims do not match its duration",path:["video"]})
    }
  }
  for (const e of doc.graph.edges) if (!nodes.has(e.source) || !nodes.has(e.target) || e.source === e.target) ctx.addIssue({ code: "custom", message: "Invalid graph connection", path: ["graph"] })
  for(const e of doc.graph.edges){const from=doc.graph.nodes.find(n=>n.id===e.source),to=doc.graph.nodes.find(n=>n.id===e.target);if(from && to && !nodeInputs[to.kind].includes(from.kind))ctx.addIssue({code:"custom",message:"Incompatible workflow types",path:["graph"]})}
  for (const o of doc.scene.objects) if (o.geometry === "imported" && (!o.assetId || !assets.has(o.assetId))) ctx.addIssue({ code: "custom", message: "Imported object needs its asset", path: ["scene"] })
  for (const l of doc.motion.layers) {
    if (l.end <= l.start || l.end > doc.motion.duration) ctx.addIssue({ code: "custom", message: "Layer timing must fit the sequence", path: ["motion"] })
    if (["image", "video", "audio"].includes(l.kind) && (!l.assetId || !assets.has(l.assetId))) ctx.addIssue({ code: "custom", message: "Media layer needs its asset", path: ["motion"] })
    if (l.keyframes.some(k => k.time < l.start || k.time > l.end)) ctx.addIssue({ code: "custom", message: "Keyframe outside layer timing", path: ["motion"] })
    unique(l.keyframes.map(k=>String(k.time)),"motion")
    const asset=doc.assets.find(a=>a.id===l.assetId)
    if(asset && ["image","video","audio"].includes(l.kind) && !asset.mime.startsWith(`${l.kind}/`))ctx.addIssue({code:"custom",message:"Media type does not match the layer",path:["motion"]})
  }
})
export type CreativeDocument = z.infer<typeof creativeSchema>
export type CreativeNode = CreativeDocument["graph"]["nodes"][number]
export type SceneObject = z.infer<typeof sceneObjectSchema>
export type MotionLayer = z.infer<typeof motionLayerSchema>
export type CreativeView = "nodes" | "web" | "scene" | "motion" | "video"
export function parseCreative(value: unknown): CreativeDocument {
  const document = creativeSchema.parse(value)
  if (JSON.stringify(document).length > 2_000_000) throw new Error("Creative document exceeds 2 MB; keep media in assets.")
  const visiting = new Set<string>(), visited = new Set<string>()
  const walk = (id: string) => { if (visiting.has(id)) throw new Error("Workflow contains a cycle"); if (visited.has(id)) return; visiting.add(id); document.graph.edges.filter(e => e.source === id).forEach(e => walk(e.target)); visiting.delete(id); visited.add(id) }
  document.graph.nodes.forEach(n => walk(n.id))
  return document
}
export function newCreative(name = "Untitled creative project", projectId?: string): CreativeDocument {
  const brief = crypto.randomUUID(), direction = crypto.randomUUID(), web = crypto.randomUUID()
  return parseCreative({ version: 1, id: crypto.randomUUID(), name, projectId, revision: 0, updatedAt: new Date().toISOString(),
    graph: { nodes: [{ id: brief, kind: "brief", name: "Brief", prompt: "", position: { x: 0, y: 80 } },
      { id: direction, kind: "direction", name: "Design direction", prompt: "", position: { x: 320, y: 80 } },
      { id: web, kind: "web", name: "Website", prompt: "", position: { x: 640, y: 80 } }],
      edges: [{ id: crypto.randomUUID(), source: brief, target: direction }, { id: crypto.randomUUID(), source: direction, target: web }] },
    web: { title: name, description: "", accent: "#a95b3d", background: "#f4f0e8", ink: "#24231f", font: "serif", customSource: null,
      sections: [{ id: crypto.randomUUID(), kind: "hero", title: name, body: "Describe the offer and who it serves.", action: "Explore", href: "#details" },
        { id: crypto.randomUUID(), kind: "text", title: "Details", body: "Add verified project content here.", action: "", href: "" }] },
    scene: { background: "#202322", objects: [] }, motion: { width: 1280, height: 720, duration: 6, fps: 30, background: "#1c1e1d", layers: [] }, assets: [] })
}
