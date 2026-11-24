import { z } from "zod"
import { newMotionLayer } from "./motion"
import { parseCreative, type CreativeDocument, type MotionLayer } from "./schema"

export const LAUNCH_REFERENCES = [
  { id: "metal", name: "Ateraverse · object handoffs", file: "02c9aaa6ba070efd75545ac1b82706e1.mp4", description: "Kinetic type, orbiting objects and continuous handoffs. Supply a rendered object cutout for the moving motif.", beats: [4, 4, 8, 8, 8, 4] },
  { id: "product", name: "Bleap · product & floating cards", file: "26e0325b73ff9ec01b6326fedced2a92_720w.mp4", description: "A concise proposition, reflective macro, real UI cards and a layered product collage.", beats: [4, 8, 8, 4, 8, 4] },
  { id: "editorial", name: "SHIFT · geometric reveals", file: "37760145f1b8065cd5dd4c67ad355b62_720w.mp4", description: "Geometric panel wipes lead into a held identity. This shot sequence adapts its reveal language to your product.", beats: [4, 4, 4, 4, 4, 8] },
  { id: "kinetic", name: "Pixel wordmark · assemble & disperse", file: "43e4d397c75f4759f61ae32596856cba_720w.mp4", description: "Fast square wipes and a held wordmark. Import the finished pixel-logo animation as footage for its exact assembly.", beats: [2, 4, 8, 4, 8, 8] },
  { id: "contrast", name: "SanDisk · material & chrome macros", file: "634b442a8c9c3db6c7cbc900bdca83f4 (1).mp4", description: "Warm embossed identity and chrome tunnels alternate with type macros. Supply actual 3D renders for those shots.", beats: [4, 4, 4, 4, 4, 8] },
  { id: "campaign", name: "Novra · identity to product", file: "6ea0ab58f3bf52da887c29e81e8efb9b_720w.mp4", description: "Identity construction, brand-page montage, a readable proposition, real process cards and a clear reveal.", beats: [8, 4, 4, 8, 8, 4] },
  { id: "reveal", name: "SanDisk · perspective tile wall", file: "8d70d870bf3dbc8c5d652079f8562538_720w.mp4", description: "Logo transformation opens into a wall of artwork. The context shot assembles your imported media into moving cards.", beats: [4, 4, 4, 4, 8, 4] },
] as const
export type LaunchReferenceId = typeof LAUNCH_REFERENCES[number]["id"]
const shotIds = ["hook", "detail", "interaction", "result", "context", "close"] as const
export const LAUNCH_SHOTS = [
  { id: "hook", title: "Opening hook", instruction: "Your strongest product footage or a finished brand mockup. Start on an actual object.", movement: "push" },
  { id: "detail", title: "Close detail", instruction: "A different angle, close UI crop, material or logo detail.", movement: "pan" },
  { id: "interaction", title: "Show it working", instruction: "Record one real interaction from input to visible response.", movement: "hold" },
  { id: "result", title: "Show the result", instruction: "The completed work or final product, legible and held long enough to see.", movement: "pull" },
  { id: "context", title: "In the real world", instruction: "A phone, laptop, billboard or storefront mockup, or actual contextual footage.", movement: "pan" },
  { id: "close", title: "Final reveal", instruction: "Your finished product or brand lockup with one clear next step.", movement: "pull" },
] as const
const launchFilmFieldsSchema = z.object({
  version: z.literal(1), reference: z.enum(["metal", "product", "editorial", "kinetic", "contrast", "campaign", "reveal"]),
  productName: z.string().trim().min(1).max(64), format: z.enum(["landscape", "portrait", "square"]), bpm: z.number().finite().min(80).max(160),
  shots: z.array(z.object({ id: z.enum(shotIds), assetId: z.string().uuid().optional(), sourceIn: z.number().finite().min(0).max(600), focalX: z.number().finite().min(0).max(1), focalY: z.number().finite().min(0).max(1), caption: z.string().max(96) }).strict()).length(6),
  musicId: z.string().uuid().optional(), musicOffset: z.number().finite().min(0).max(600), effectId: z.string().uuid().optional(), motifId: z.string().uuid().optional(), logoId: z.string().uuid().optional(),
}).strict()
export const launchFilmDraftSchema = launchFilmFieldsSchema.extend({ productName: z.string().max(64) }).superRefine((value, context) => {
  if (new Set(value.shots.map(shot => shot.id)).size !== 6) context.addIssue({ code: "custom", path: ["shots"], message: "Choose each of the six shots exactly once." })
})
export const launchFilmSchema = launchFilmFieldsSchema.superRefine((value, context) => {
  if (new Set(value.shots.map(shot => shot.id)).size !== 6) context.addIssue({ code: "custom", path: ["shots"], message: "Choose each of the six shots exactly once." })
  for (const [index, shot] of value.shots.entries()) if (shot.caption.split("\n").length > 2 || shot.caption.split("\n").some(line => line.length > 48)) context.addIssue({ code: "custom", path: ["shots", index, "caption"], message: "Keep copy to two lines, with at most 48 characters per line." })
})
export type LaunchFilm = z.infer<typeof launchFilmSchema>
export const LAUNCH_PLAN_PREFIX = "FRIDAY_LAUNCH_FILM_V1\n"
export const LAUNCH_DRAFT_PREFIX = "FRIDAY_LAUNCH_SETUP_V1\n"
export function newLaunchFilm(name: string): LaunchFilm {
  return launchFilmSchema.parse({ version: 1, reference: "product", productName: name.slice(0, 64) || "My product", format: "landscape", bpm: 120, shots: LAUNCH_SHOTS.map(shot => ({ id: shot.id, sourceIn: 0, focalX: .5, focalY: .5, caption: "" })), musicOffset: 0 })
}
export function savedLaunchFilm(doc: CreativeDocument): LaunchFilm | null {
  const node = doc.graph.nodes.find(item => item.prompt.startsWith(LAUNCH_PLAN_PREFIX))
  if (!node) return null
  try { return launchFilmSchema.parse(JSON.parse(node.prompt.slice(LAUNCH_PLAN_PREFIX.length))) } catch { return null }
}
export function launchFilmDraft(doc: CreativeDocument): LaunchFilm | null {
  const node = doc.graph.nodes.find(item => item.prompt.startsWith(LAUNCH_DRAFT_PREFIX))
  if (node) { try { return launchFilmDraftSchema.parse(JSON.parse(node.prompt.slice(LAUNCH_DRAFT_PREFIX.length))) } catch { return null } }
  return savedLaunchFilm(doc)
}
export function storeLaunchFilmDraft(doc: CreativeDocument, input: LaunchFilm): CreativeDocument {
  const settings = launchFilmDraftSchema.parse(input), old = doc.graph.nodes.find(item => item.prompt.startsWith(LAUNCH_DRAFT_PREFIX))
  if (!old && doc.graph.nodes.length >= 64) throw new Error("The creative graph is full. Remove a node before editing the launch setup.")
  const node = { id: old?.id ?? crypto.randomUUID(), kind: "motion" as const, name: "Launch setup · draft", prompt: LAUNCH_DRAFT_PREFIX + JSON.stringify(settings), position: old?.position ?? { x: 960, y: 320 }, status: "draft" as const, output: "Shot assignments and copy draft. Build the launch film to update the composition." }
  return parseCreative({ ...doc, graph: { ...doc.graph, nodes: old ? doc.graph.nodes.map(item => item.id === old.id ? node : item) : [...doc.graph.nodes, node] } })
}
export function launchShotTimes(input: LaunchFilm): Array<{ id: typeof shotIds[number]; start: number; end: number; duration: number }> {
  const reference = LAUNCH_REFERENCES.find(item => item.id === input.reference)
  if (!reference || !Number.isFinite(input.bpm) || input.bpm < 80 || input.bpm > 160) throw new Error("Choose a hub reference and a tempo from 80 to 160 BPM.")
  let through = 0
  return LAUNCH_SHOTS.map((shot, index) => { const start = through, duration = reference.beats[index] * 60 / input.bpm; through += duration; return { id: shot.id, start, end: through, duration } })
}
function mediaAsset(doc: CreativeDocument, id: string | undefined, type: "visual" | "audio", label: string) {
  const asset = doc.assets.find(item => item.id === id)
  if (!asset || !(type === "audio" ? asset.mime.startsWith("audio/") : /^(image|video)\//.test(asset.mime))) throw new Error(`${label}: choose an imported ${type === "audio" ? "audio file" : "image or video"}.`)
  if (type === "visual" && (!asset.width || !asset.height)) throw new Error(`${label}: reimport this asset to read its dimensions.`)
  if (!asset.mime.startsWith("image/") && (!asset.duration || !Number.isFinite(asset.duration))) throw new Error(`${label}: reimport this asset to read its duration.`)
  return asset
}
function frame(layer: MotionLayer, time: number, x: number, y: number, scale = 1, opacity = 1) { return { time, x, y, scale, rotation: 0, opacity } }
/** Product images/footage stay visible for every frame. Typography is an optional overlay.
 * Motion is saved in the existing editor, so camera moves remain editable and exported. */
export function composeLaunchFilm(input: CreativeDocument, raw: LaunchFilm): CreativeDocument {
  const doc = parseCreative(input), settings = launchFilmSchema.parse(raw), times = launchShotTimes(settings), duration = times.at(-1)!.end
  const dimensions = settings.format === "portrait" ? { width: 1080, height: 1920 } : settings.format === "square" ? { width: 1080, height: 1080 } : { width: 1920, height: 1080 }
  const layers: MotionLayer[] = []
  const visuals = LAUNCH_SHOTS.map(definition => mediaAsset(doc, settings.shots.find(shot => shot.id === definition.id)!.assetId, "visual", definition.title))
  if (new Set(visuals.map(asset => asset.id)).size < 3) throw new Error("Use at least three distinct visuals for the launch film.")
  if (settings.reference !== "campaign" && !visuals.some(asset => asset.mime.startsWith("video/"))) throw new Error("Add real product footage to at least one shot. Applied identity also supports a photographic campaign.")
  if (settings.reference !== "campaign" && !visuals[2].mime.startsWith("video/")) throw new Error("Show it working: choose recorded product interaction or authored animation footage for this shot.")
  if (!settings.shots.find(shot => shot.id === "hook")!.caption.trim()) throw new Error("Write a short opening proposition before building the launch film.")
  if (!settings.shots.find(shot => shot.id === "close")!.caption.trim()) throw new Error("Write one clear next step for the final reveal.")
  for (const [index, timing] of times.entries()) {
    const shot = settings.shots.find(item => item.id === timing.id)!, asset = mediaAsset(doc, shot.assetId, "visual", LAUNCH_SHOTS[index].title)
    if (asset.duration !== undefined && shot.sourceIn + timing.duration > asset.duration + 1 / 30) throw new Error(`${LAUNCH_SHOTS[index].title}: the source is too short for ${timing.duration.toFixed(2)} seconds at this in point.`)
    const ratio = Math.max(dimensions.width / asset.width!, dimensions.height / asset.height!), width = asset.width! * ratio, height = asset.height! * ratio
    const x = (dimensions.width - width) * shot.focalX, y = (dimensions.height - height) * shot.focalY
    const base = newMotionLayer(asset.mime.startsWith("video/") ? "video" : "image", duration)
    const layer = { ...base, name: `${index + 1}. ${LAUNCH_SHOTS[index].title}`, assetId: asset.id, start: timing.start, end: timing.end, sourceOffset: shot.sourceIn, gain: 0, x, y, width, height, easing: "smooth" as const }
    const mode = LAUNCH_SHOTS[index].movement
    const startScale = mode === "pull" ? 1.1 : mode === "hold" ? 1 : 1.03, endScale = mode === "push" ? 1.12 : mode === "pull" ? 1.02 : mode === "pan" ? 1.03 : 1
    const shift = mode === "pan" ? Math.min(dimensions.width * .025, width * .013) : 0
    layer.keyframes = [frame(layer, timing.start, x - shift, y, startScale), frame(layer, timing.end, x + shift, y, endScale)]
    layers.push(layer)
    if (["product", "campaign", "reveal"].includes(settings.reference) && timing.id === "context") {
      const cardAssets = settings.reference === "reveal" ? visuals : visuals.slice(0, settings.reference === "campaign" ? 2 : 3)
      for (const [cardIndex, cardAsset] of cardAssets.entries()) {
        const sourceShot = settings.shots.find(item => item.id === LAUNCH_SHOTS[cardIndex].id)!, sourceOffset = cardAsset.mime.startsWith("video/") ? sourceShot.sourceIn : 0
        const start = timing.start + cardIndex * .12, end = Math.min(timing.end, start + (cardAsset.duration === undefined ? timing.duration : cardAsset.duration - sourceOffset))
        if (end - start <= .2) continue
        const wall = settings.reference === "reveal", editorial = settings.reference === "campaign"
        const cardScale = Math.min(dimensions.width * (wall ? .3 : editorial ? .44 : .36) / cardAsset.width!, dimensions.height * (wall ? .4 : .62) / cardAsset.height!)
        const cardWidth = cardAsset.width! * cardScale, cardHeight = cardAsset.height! * cardScale
        const cardX = dimensions.width * (wall ? .025 + cardIndex % 3 * .325 : editorial ? .035 + cardIndex * .49 : .08 + cardIndex * .25), cardY = dimensions.height * (wall ? .05 + Math.floor(cardIndex / 3) * .44 : editorial ? .17 : .16 + cardIndex % 2 * .2)
        const card = { ...newMotionLayer(cardAsset.mime.startsWith("video/") ? "video" : "image", duration), name: `${wall ? "Artwork tile" : editorial ? "Process panel" : "Product card"} ${cardIndex + 1}`, assetId: cardAsset.id, gain: 0, sourceOffset, start, end, x: cardX, y: cardY, width: cardWidth, height: cardHeight }
        const angle = editorial ? 0 : cardIndex === 1 ? 4 : -3
        card.keyframes = [{ ...frame(card, start, cardX, cardY + dimensions.height * .2, .88, 0), rotation: angle }, { ...frame(card, start + .2, cardX, cardY, 1), rotation: angle }, { ...frame(card, end, cardX, cardY - (editorial ? 0 : 18), wall ? 1.06 : 1.02), rotation: angle * .7 }]
        layers.push(card)
      }
    }
    if (["editorial", "kinetic"].includes(settings.reference) && index > 0) {
      const wipe = { ...newMotionLayer("rectangle", duration), name: `Geometric wipe ${index}`, color: index % 2 ? "#f4f3ef" : "#101214", x: 0, y: 0, width: dimensions.width, height: dimensions.height, start: timing.start, end: timing.start + .2 }
      wipe.keyframes = [frame(wipe, timing.start, 0, 0), frame(wipe, timing.start + .2, dimensions.width, 0)]
      layers.push(wipe)
    }
    if (shot.caption.trim()) {
      const margin = dimensions.width * .055, plateHeight = dimensions.height * (settings.format === "portrait" ? .13 : .2), plateY = dimensions.height - plateHeight
      const plate = { ...newMotionLayer("rectangle", duration), name: `Copy plate · ${index + 1}`, color: "#101214", x: 0, y: plateY, width: dimensions.width, height: plateHeight, start: timing.start, end: timing.end }
      plate.keyframes = [frame(plate, timing.start, 0, plateY, 1, .84), frame(plate, timing.end, 0, plateY, 1, .84)]
      const fontSize = settings.format === "portrait" ? 48 : 50, textY = plateY + plateHeight * .22
      const title = { ...newMotionLayer("text", duration), name: `Copy · ${index + 1}`, text: shot.caption.trim(), color: "#ffffff", x: margin, y: textY, width: dimensions.width - margin * 2, height: plateHeight * .7, fontSize, start: timing.start, end: timing.end }
      title.keyframes = [frame(title, timing.start, margin, textY + 12, 1, 0), frame(title, timing.start + .2, margin, textY), frame(title, timing.end, margin, textY)]
      layers.push(plate, title)
    }
  }
  if (settings.motifId) {
    const asset = mediaAsset(doc, settings.motifId, "visual", "Moving motif")
    if (!asset.mime.startsWith("image/")) throw new Error("Choose an image cutout for the moving motif.")
    const width = dimensions.width * .22, height = width * asset.height! / asset.width!, motif = { ...newMotionLayer("image", duration), name: "Continuous object handoff", assetId: asset.id, start: 0, end: duration, x: dimensions.width * .74, y: dimensions.height * .1, width, height, easing: "smooth" as const }
    motif.keyframes = [...times.map((timing, index) => ({ ...frame(motif, timing.start, dimensions.width * (index % 2 ? .08 : .7), dimensions.height * (index % 3 === 1 ? .35 : .08), index % 2 ? .85 : 1.05), rotation: index % 2 ? -12 : 12 })), frame(motif, duration, dimensions.width * .7, dimensions.height * .08, .75)]
    layers.push(motif)
  }
  if (settings.logoId) {
    const asset = mediaAsset(doc, settings.logoId, "visual", "Final logo")
    if (!asset.mime.startsWith("image/")) throw new Error("Choose the exact original logo image.")
    const timing = times.at(-1)!, width = dimensions.width * .24, height = width * asset.height! / asset.width!, logo = { ...newMotionLayer("image", duration), name: "Original logo · final reveal", assetId: asset.id, start: timing.start + .2, end: duration, x: dimensions.width * .06, y: dimensions.height * .07, width, height }
    logo.keyframes = [frame(logo, logo.start, logo.x, logo.y + 10, .96, 0), frame(logo, logo.start + .2, logo.x, logo.y), frame(logo, duration, logo.x, logo.y)]
    layers.push(logo)
  }
  if (settings.musicId) {
    const asset = mediaAsset(doc, settings.musicId, "audio", "Music")
    if (settings.musicOffset + duration > asset.duration! + 1 / 30) throw new Error("Choose a music in point with enough source for the complete film.")
    layers.push({ ...newMotionLayer("audio", duration), name: "Music · -12 dB", assetId: asset.id, x: 0, y: 0, width: 1, height: 1, sourceOffset: settings.musicOffset, gain: 10 ** (-12 / 20), audioEnvelope: { start: 0, end: duration, fadeIn: .2, fadeOut: .4 } })
  }
  if (settings.effectId) {
    const asset = mediaAsset(doc, settings.effectId, "audio", "Cut sound")
    for (const timing of times.slice(1)) { const end = Math.min(duration, timing.start + Math.min(asset.duration!, .7)); layers.push({ ...newMotionLayer("audio", duration), name: "Cut accent · -9 dB", assetId: asset.id, x: 0, y: 0, width: 1, height: 1, start: timing.start, end, gain: 10 ** (-9 / 20), audioEnvelope: { start: timing.start, end, fadeIn: .015, fadeOut: Math.min(.08, (end - timing.start) / 2) } }) }
  }
  const old = doc.graph.nodes.find(item => item.prompt.startsWith(LAUNCH_PLAN_PREFIX)) ?? doc.graph.nodes.find(item => item.prompt.startsWith(LAUNCH_DRAFT_PREFIX)), prompt = LAUNCH_PLAN_PREFIX + JSON.stringify(settings)
  const node = { id: old?.id ?? crypto.randomUUID(), kind: "motion" as const, name: `Launch film · ${settings.productName}`.slice(0, 120), prompt, position: old?.position ?? { x: 960, y: 80 }, status: "draft" as const, output: `Six media-led shots. ${duration.toFixed(2)} seconds. ${settings.bpm} BPM. Reference: ${LAUNCH_REFERENCES.find(item => item.id === settings.reference)!.file}.`, outputRevision: undefined }
  if (!old && doc.graph.nodes.length >= 64) throw new Error("The creative graph is full. Remove a node before preparing a launch film.")
  const nodes = old ? doc.graph.nodes.map(item => item.id === old.id ? node : item) : [...doc.graph.nodes, node]
  return parseCreative({ ...doc, graph: { ...doc.graph, nodes }, motion: { ...dimensions, duration, fps: 30, background: "#101214", layers } })
}

export function launchAssemblyJson(doc: CreativeDocument): string {
  const settings = savedLaunchFilm(doc)
  if (!settings) throw new Error("Prepare the launch film before exporting its shot plan.")
  return JSON.stringify({ version: 1, product: settings.productName, reference: LAUNCH_REFERENCES.find(item => item.id === settings.reference), bpm: settings.bpm, output: { width: doc.motion.width, height: doc.motion.height, fps: doc.motion.fps, duration: doc.motion.duration }, shots: launchShotTimes(settings).map(timing => { const shot = settings.shots.find(item => item.id === timing.id)!; return { ...timing, ...shot, file: doc.assets.find(asset => asset.id === shot.assetId)?.name, instruction: LAUNCH_SHOTS.find(item => item.id === timing.id)!.instruction } }), audio: { music: doc.assets.find(asset => asset.id === settings.musicId)?.name, musicOffset: settings.musicOffset, cutSound: doc.assets.find(asset => asset.id === settings.effectId)?.name } }, null, 2)
}
