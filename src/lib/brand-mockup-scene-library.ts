import { strFromU8, unzip, unzipSync, type UnzipFileInfo } from "fflate"
import { z } from "zod"
import { mockupHomography, projectMockupPoint, type MockupPoint, type MockupQuad } from "./brand-mockup-perspective"

export const MAX_LOCAL_SCENE_COUNT = 128
export const MAX_LOCAL_SCENE_FACES = 512
export const MAX_LOCAL_SCENE_PACK_BYTES = 256 * 1024 * 1024
export const MAX_LOCAL_SCENE_LIBRARY_BYTES = 512 * 1024 * 1024
const MAX_PNG_BYTES = 64 * 1024 * 1024
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024
const MAX_ENTRIES = MAX_LOCAL_SCENE_COUNT + MAX_LOCAL_SCENE_FACES + 1
const idSchema = z.string().min(1).max(96).regex(/^[a-z0-9][a-z0-9-]*$/)
const hashSchema = z.string().regex(/^[a-f0-9]{64}$/)
const dimensionSchema = z.number().int().positive().max(8192)
const pointSchema = z.tuple([z.number().finite().min(-32768).max(32768), z.number().finite().min(-32768).max(32768)])
const quadSchema = z.tuple([pointSchema, pointSchema, pointSchema, pointSchema])

function safePath(name: string): boolean {
  return name.length <= 240 && /^[a-z0-9][a-z0-9._/-]*$/.test(name) && !name.split("/").some(part => !part || part === "." || part === "..")
}

const plateReferenceSchema = z.object({ file: z.string().refine(name => safePath(name) && /\.(?:png|jpe?g)$/.test(name), "Use a safe relative PNG or JPEG filename."), sha256: hashSchema }).strict()
const pngReferenceSchema = z.object({ file: z.string().refine(name => safePath(name) && name.endsWith(".png"), "Use a safe relative PNG filename."), sha256: hashSchema }).strict()

/** Row-major controls in scene pixels; Bézier controls differ from a bilinear vertex grid. */
export const localMockupSceneMeshSchema = z.object({
  columns: z.literal(4), rows: z.literal(4), interpolation: z.enum(["bezier", "bilinear"]), points: z.array(pointSchema).length(16),
}).strict()
export type LocalMockupSceneMesh = z.infer<typeof localMockupSceneMeshSchema>

export const localMockupSceneFaceSchema = z.object({
  id: idSchema, title: z.string().min(1).max(200), width: dimensionSchema, height: dimensionSchema,
  quad: quadSchema, mask: pngReferenceSchema.optional(), mesh: localMockupSceneMeshSchema.optional(), blend: z.literal("multiply"),
}).strict()
export type LocalMockupSceneFace = z.infer<typeof localMockupSceneFaceSchema>

function convexQuad(quad: MockupQuad): boolean {
  return quad.every((point, index) => {
    const next = quad[(index + 1) % 4], after = quad[(index + 2) % 4]
    return (next[0] - point[0]) * (after[1] - next[1]) - (next[1] - point[1]) * (after[0] - next[0]) > 1e-6
  })
}

function meshPoint(mesh: LocalMockupSceneMesh, u: number, v: number): MockupPoint {
  if (mesh.interpolation === "bilinear") {
    const column = Math.min(2, Math.floor(u * 3)), row = Math.min(2, Math.floor(v * 3)), x = u * 3 - column, y = v * 3 - row
    const a = mesh.points[row * 4 + column], b = mesh.points[row * 4 + column + 1], c = mesh.points[(row + 1) * 4 + column], d = mesh.points[(row + 1) * 4 + column + 1]
    return [a[0] * (1 - x) * (1 - y) + b[0] * x * (1 - y) + c[0] * (1 - x) * y + d[0] * x * y, a[1] * (1 - x) * (1 - y) + b[1] * x * (1 - y) + c[1] * (1 - x) * y + d[1] * x * y]
  }
  const cubic = (t: number) => [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t ** 2 * (1 - t), t ** 3]
  const horizontal = cubic(u), vertical = cubic(v)
  let x = 0, y = 0
  for (let row = 0; row < 4; row++) for (let column = 0; column < 4; column++) {
    const point = mesh.points[row * 4 + column], weight = horizontal[column] * vertical[row]
    x += point[0] * weight; y += point[1] * weight
  }
  return [x, y]
}

function checkFaceGeometry(face: LocalMockupSceneFace, width: number, height: number): void {
  if (face.width * face.height > 16_000_000 || !convexQuad(face.quad)) throw new Error("Print surfaces need a noncollapsing clockwise quad and dimensions below 16 megapixels.")
  mockupHomography(face.quad)
  const xs = face.quad.map(point => point[0]), ys = face.quad.map(point => point[1])
  if (Math.max(...xs) <= 0 || Math.min(...xs) >= width || Math.max(...ys) <= 0 || Math.min(...ys) >= height) throw new Error("A print surface must intersect its photograph.")
  if (!face.mesh) return
  const mesh = face.mesh
  if ([0, 3, 15, 12].some((index, corner) => Math.hypot(mesh.points[index][0] - face.quad[corner][0], mesh.points[index][1] - face.quad[corner][1]) > .5)) throw new Error("Warp mesh corners must match their print quad.")
  for (let row = 0; row < 12; row++) for (let column = 0; column < 12; column++) {
    const cell: MockupQuad = [meshPoint(mesh, column / 12, row / 12), meshPoint(mesh, (column + 1) / 12, row / 12), meshPoint(mesh, (column + 1) / 12, (row + 1) / 12), meshPoint(mesh, column / 12, (row + 1) / 12)]
    if (!convexQuad(cell)) throw new Error("The print warp contains a folded or collapsed surface.")
  }
}

export const localMockupSceneSchema = z.object({
  id: idSchema, title: z.string().min(1).max(200), category: z.enum(["business-cards", "signboard", "shipping-box", "t-shirt", "tote-bag", "phone", "packaging", "poster", "other"]).optional(),
  sourceArchive: z.string().min(1).max(1024), sourceArchiveSha256: hashSchema, sourcePsd: z.string().min(1).max(1024), sourcePsdSha256: hashSchema,
  width: dimensionSchema, height: dimensionSchema, plate: plateReferenceSchema, faces: z.array(localMockupSceneFaceSchema).min(1).max(MAX_LOCAL_SCENE_FACES),
}).strict().superRefine((scene, context) => {
  if (scene.width * scene.height > 16_000_000) context.addIssue({ code: z.ZodIssueCode.custom, message: "Photographs must stay below 16 megapixels." })
  if (new Set(scene.faces.map(face => face.id)).size !== scene.faces.length) context.addIssue({ code: z.ZodIssueCode.custom, message: "Print face ids must be unique within a scene." })
  for (const [index, face] of scene.faces.entries()) {
    try { checkFaceGeometry(face, scene.width, scene.height) }
    catch (failure) { context.addIssue({ code: z.ZodIssueCode.custom, path: ["faces", index], message: failure instanceof Error ? failure.message : "Invalid print surface geometry." }) }
  }
})
const fraction = z.number().finite().min(0).max(1)
const printAreaSchema = z.object({ left: fraction, top: fraction, width: fraction.positive(), height: fraction.positive() }).strict()
  .refine(area => area.left + area.width <= 1 && area.top + area.height <= 1)
const printAreasSchema = z.record(idSchema, printAreaSchema.nullable())
type PrintAreas = z.infer<typeof printAreasSchema>
export type LocalMockupScene = z.infer<typeof localMockupSceneSchema> & { printAreas?: PrintAreas }

export function visiblePrintArea(face: LocalMockupSceneFace, mask: Pick<ImageData, "data" | "width" | "height">): PrintAreas[string] | undefined {
  const divisions = 64, heights = new Uint8Array(divisions)
  const matrix = mockupHomography(face.quad)
  let best: PrintAreas[string] | undefined, bestScore = 0, covered = 0
  for (let row = 0; row < divisions; row++) {
    for (let column = 0; column < divisions; column++) {
      const across = (column + .5) / divisions, down = (row + .5) / divisions
      const [pixelX, pixelY] = face.mesh ? meshPoint(face.mesh, across, down) : projectMockupPoint(matrix, across, down)
      const visible = pixelX >= 0 && pixelX < mask.width && pixelY >= 0 && pixelY < mask.height
        && mask.data[(Math.floor(pixelY) * mask.width + Math.floor(pixelX)) * 4 + 3] >= 128
      heights[column] = visible ? heights[column] + 1 : 0
      if (!visible && ((across > .1 && across < .9 && down > .45 && down < .65)
        || (across > .4 && across < .6 && down > .15 && down < .39)
        || (across > .22 && across < .78 && down > .75 && down < .85))) covered++
    }
    for (let left = 0; left < divisions; left++) {
      let height = divisions
      for (let right = left; right < divisions && heights[right]; right++) {
        height = Math.min(height, heights[right])
        const width = right - left + 1
        const score = width * height * Math.min(1, width * 1.5 / height)
        if (width >= 8 && height >= 8 && score > bestScore) {
          bestScore = score
          best = { left: left / divisions, top: (row + 1 - height) / divisions, width: width / divisions, height: height / divisions }
        }
      }
    }
  }
  return covered >= 8 ? best ?? null : undefined
}

export const mockupScenePackManifestSchema = z.object({
  format: z.literal("friday-mockup-scene-pack"), version: z.literal(1), scenes: z.array(localMockupSceneSchema).min(1).max(MAX_LOCAL_SCENE_COUNT),
}).strict().superRefine((manifest, context) => {
  if (new Set(manifest.scenes.map(scene => scene.id)).size !== manifest.scenes.length) context.addIssue({ code: z.ZodIssueCode.custom, message: "Scene ids must be unique within a pack." })
  if (manifest.scenes.reduce((sum, scene) => sum + scene.faces.length, 0) > MAX_LOCAL_SCENE_FACES) context.addIssue({ code: z.ZodIssueCode.custom, message: "A scene pack supports at most 512 print faces." })
})
export type LocalMockupScenePackManifest = z.infer<typeof mockupScenePackManifestSchema>
export interface LocalMockupSceneContent { scene: LocalMockupScene; plate: Blob; masks: Record<string, Blob> }
export interface PreparedLocalMockupScenePack { manifest: LocalMockupScenePackManifest; scenes: LocalMockupSceneContent[] }

function check(signal?: AbortSignal): void { if (signal?.aborted) throw new DOMException("Local scene operation cancelled", "AbortError") }

function bounded<T>(read: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (settle: () => void) => { if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener("abort", abort); settle() }
    const abort = () => finish(() => reject(new DOMException("Local scene operation cancelled", "AbortError")))
    const timer = setTimeout(() => finish(() => reject(new Error("The local scene operation timed out. Retry the original pack."))), 30_000)
    signal?.addEventListener("abort", abort, { once: true })
    if (signal?.aborted) { abort(); return }
    try { void read().then(value => signal?.aborted ? abort() : finish(() => resolve(value)), failure => finish(() => reject(failure))) }
    catch (failure) { finish(() => reject(failure)) }
  })
}

function archiveIndex(bytes: Uint8Array): Map<string, UnzipFileInfo> {
  const entries = new Map<string, UnzipFileInfo>(), paths = new Set<string>()
  let total = 0
  unzipSync(bytes, { filter: entry => {
    if (!safePath(entry.name) || paths.has(entry.name.toLowerCase())) throw new Error("The scene pack contains unsafe or duplicate paths.")
    if (entry.name !== "manifest.json" && !/\.(?:png|jpe?g)$/.test(entry.name)) throw new Error("Scene packs contain only manifest.json and prepared PNG or JPEG imagery.")
    paths.add(entry.name.toLowerCase())
    const limit = entry.name === "manifest.json" ? MAX_MANIFEST_BYTES : MAX_PNG_BYTES
    total += entry.originalSize
    if (paths.size > MAX_ENTRIES || !Number.isSafeInteger(entry.originalSize) || entry.originalSize <= 0 || entry.originalSize > limit || total > MAX_LOCAL_SCENE_LIBRARY_BYTES) throw new Error("The scene pack exceeds its entry or expanded size limits (512 MiB).")
    if (![0, 8].includes(entry.compression)) throw new Error("The scene pack needs standard stored or deflated ZIP entries.")
    entries.set(entry.name, entry)
    return false
  } })
  if (!entries.has("manifest.json")) throw new Error("The scene pack needs manifest.json.")
  return entries
}

function extractEntry(bytes: Uint8Array, entry: UnzipFileInfo, signal: AbortSignal): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    let settled = false, terminate: (() => void) | undefined
    const cleanup = () => { clearTimeout(timer); signal.removeEventListener("abort", abort) }
    const fail = (failure: unknown) => { if (settled) return; settled = true; cleanup(); terminate?.(); reject(failure) }
    const abort = () => fail(new DOMException("Local scene operation cancelled", "AbortError"))
    const timer = setTimeout(() => fail(new Error("Scene pack extraction timed out. Retry the original pack.")), 30_000)
    signal.addEventListener("abort", abort, { once: true })
    if (signal.aborted) { abort(); return }
    try {
      terminate = unzip(bytes, { filter: file => file.name === entry.name }, (failure, files) => {
        if (settled) return
        if (failure) { fail(failure); return }
        const result = files[entry.name]
        if (!result || result.byteLength !== entry.originalSize) { fail(new Error("The scene pack contains incomplete image or manifest bytes.")); return }
        settled = true; cleanup(); resolve(result)
      })
    } catch (failure) { fail(failure) }
  })
}

function inspectPng(bytes: Uint8Array): { width: number; height: number } {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10]
  if (bytes.length < 57 || signature.some((byte, index) => bytes[index] !== byte)) throw new Error("A scene image is not a complete PNG.")
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(8) !== 13 || String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") throw new Error("A scene PNG is missing its dimension header.")
  const width = view.getUint32(16), height = view.getUint32(20)
  if (!width || !height || width > 8192 || height > 8192 || width * height > 16_000_000) throw new Error("Scene PNGs must stay below 16 megapixels and 8192 pixels per side.")
  let offset = 8, imageData = false, ended = false
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset), type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8))
    if (length > bytes.length - offset - 12) throw new Error("A scene PNG contains an incomplete image chunk.")
    if (type === "IDAT" && length) imageData = true
    offset += length + 12
    if (type === "IEND") { ended = length === 0 && offset === bytes.length; break }
  }
  if (!imageData || !ended) throw new Error("A scene PNG is missing complete image data.")
  return { width, height }
}

function inspectJpeg(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.length < 16 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) throw new Error("A scene image is not a complete JPEG.")
  let offset = 2
  while (offset + 4 <= bytes.length) {
    if (bytes[offset++] !== 0xff) throw new Error("A scene JPEG contains an invalid marker.")
    while (bytes[offset] === 0xff) offset++
    const marker = bytes[offset++]
    if (marker === 0xda || marker === 0xd9) break
    if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue
    const length = bytes[offset] * 256 + bytes[offset + 1]
    if (length < 2 || offset + length > bytes.length) throw new Error("A scene JPEG contains an incomplete segment.")
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      if (length < 8) break
      const height = bytes[offset + 3] * 256 + bytes[offset + 4], width = bytes[offset + 5] * 256 + bytes[offset + 6]
      if (!width || !height || width > 8192 || height > 8192 || width * height > 16_000_000) throw new Error("Scene JPEGs must stay below 16 megapixels and 8192 pixels per side.")
      return { width, height }
    }
    offset += length
  }
  throw new Error("A scene JPEG is missing a supported frame header.")
}

function measureMask(image: ImageBitmap | HTMLImageElement, width: number, height: number, faces: LocalMockupSceneFace[], areas: PrintAreas): void {
  if (!faces.length || typeof document === "undefined") return
  const canvas = document.createElement("canvas")
  try {
    canvas.width = width; canvas.height = height
    const context = canvas.getContext("2d", { willReadFrequently: true })
    if (!context) throw new Error("A 2D canvas is required to measure print masks.")
    context.drawImage(image, 0, 0)
    const mask = context.getImageData(0, 0, width, height)
    for (const face of faces) {
      const area = visiblePrintArea(face, mask)
      if (area !== undefined) areas[face.id] = area
    }
  } finally { canvas.width = 0; canvas.height = 0 }
}

type ImageInspection = (image: ImageBitmap | HTMLImageElement) => void

async function decodeImage(blob: Blob, width: number, height: number, signal: AbortSignal, inspect?: ImageInspection): Promise<void> {
  if (typeof createImageBitmap !== "undefined") {
    const pending = createImageBitmap(blob)
    let abandoned = false
    void pending.then(bitmap => { if (abandoned) bitmap.close() }, () => undefined)
    try {
      const bitmap = await bounded(() => pending, signal)
      try {
        if (bitmap.width !== width || bitmap.height !== height) throw new Error("The decoded scene image dimensions changed.")
        inspect?.(bitmap)
      }
      finally { bitmap.close() }
    } finally { abandoned = true }
    return
  }
  if (typeof Image === "undefined") throw new Error("Scene image validation needs the browser image renderer.")
  const image = new Image(), url = URL.createObjectURL(blob)
  try {
    image.src = url
    await bounded(() => image.decode(), signal)
    if (image.naturalWidth !== width || image.naturalHeight !== height) throw new Error("The decoded scene image dimensions changed.")
    inspect?.(image)
  } finally { image.src = ""; URL.revokeObjectURL(url) }
}

async function checkedImage(bytes: Uint8Array, sha256: string, file: string, width: number, height: number, signal: AbortSignal, inspect?: ImageInspection): Promise<Blob> {
  check(signal)
  const mime = file.endsWith(".png") ? "image/png" : "image/jpeg", actual = mime === "image/png" ? inspectPng(bytes) : inspectJpeg(bytes)
  if (actual.width !== width || actual.height !== height) throw new Error("A scene image does not match its manifest dimensions.")
  const digest = await bounded(() => crypto.subtle.digest("SHA-256", bytes.slice().buffer), signal)
  if (Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("") !== sha256) throw new Error("A scene image does not match its recorded SHA-256.")
  const blob = new Blob([bytes.slice().buffer], { type: mime })
  await decodeImage(blob, width, height, signal, inspect)
  check(signal)
  return blob
}

/** Validate the entire pack before opening storage; source PSDs are never accepted as pack entries. */
export async function inspectLocalMockupScenePack(blob: Blob, signal: AbortSignal, layouts?: Map<string, PrintAreas>): Promise<PreparedLocalMockupScenePack> {
  check(signal)
  if (!blob.size || blob.size > MAX_LOCAL_SCENE_PACK_BYTES) throw new Error("Choose a scene pack ZIP up to 256 MiB.")
  const buffer = await bounded(() => blob.arrayBuffer(), signal)
  if (buffer.byteLength !== blob.size) throw new Error("The scene pack bytes changed while reading.")
  const bytes = new Uint8Array(buffer), index = archiveIndex(bytes)
  const manifestBytes = await extractEntry(bytes, index.get("manifest.json")!, signal)
  const manifest = mockupScenePackManifestSchema.parse(JSON.parse(strFromU8(manifestBytes)))
  const references = new Map<string, { sha256: string; width: number; height: number }>()
  for (const scene of manifest.scenes) for (const reference of [scene.plate, ...scene.faces.flatMap(face => face.mask ? [face.mask] : [])]) {
    const existing = references.get(reference.file)
    if (existing && (existing.sha256 !== reference.sha256 || existing.width !== scene.width || existing.height !== scene.height)) throw new Error("A scene pack reuses an image filename with conflicting metadata.")
    if (!index.has(reference.file)) throw new Error(`A required scene plate or mask is missing: ${reference.file}`)
    references.set(reference.file, { sha256: reference.sha256, width: scene.width, height: scene.height })
  }
  if (index.size !== references.size + 1) throw new Error("The scene pack contains image files that are not declared in its manifest.")
  const images = new Map<string, Blob>()
  if (layouts) for (const scene of manifest.scenes) layouts.set(scene.id, {})
  for (const [file, reference] of references) {
    const png = await extractEntry(bytes, index.get(file)!, signal)
    images.set(file, await checkedImage(png, reference.sha256, file, reference.width, reference.height, signal, image => {
      if (layouts) for (const scene of manifest.scenes) {
        const faces = scene.faces.filter(face => face.mask?.file === file)
        measureMask(image, scene.width, scene.height, faces, layouts.get(scene.id)!)
      }
    }))
  }
  check(signal)
  return { manifest, scenes: manifest.scenes.map(scene => ({ scene, plate: images.get(scene.plate.file)!, masks: Object.fromEntries(scene.faces.flatMap(face => face.mask ? [[face.id, images.get(face.mask.file)!]] : [])) })) }
}

const indexSchema = z.object({ id: idSchema, scene: localMockupSceneSchema, printAreas: printAreasSchema.optional(), bytes: z.number().int().positive().max(MAX_LOCAL_SCENE_LIBRARY_BYTES) }).strict().refine(item => item.id === item.scene.id)

function openLibrary(signal?: AbortSignal): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") { reject(new Error("Local scene storage is unavailable in this browser.")); return }
    if (signal?.aborted) { reject(new DOMException("Local scene operation cancelled", "AbortError")); return }
    const request = indexedDB.open("friday-local-mockup-scenes-v1", 1)
    let settled = false
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener("abort", abort) }
    const fail = (failure: unknown) => { if (settled) return; settled = true; cleanup(); reject(failure) }
    const abort = () => fail(new DOMException("Local scene operation cancelled", "AbortError"))
    const timer = setTimeout(() => fail(new Error("Opening the local scene library timed out. Close other FRIDAY windows and retry.")), 15_000)
    signal?.addEventListener("abort", abort, { once: true })
    request.onupgradeneeded = () => {
      if (settled) { request.transaction?.abort(); return }
      request.result.createObjectStore("metadata", { keyPath: "id" }); request.result.createObjectStore("images")
    }
    request.onblocked = () => fail(new Error("Close other FRIDAY windows and reopen the local scene library."))
    request.onerror = () => fail(request.error || new Error("The local scene library could not open."))
    request.onsuccess = () => {
      const database = request.result
      if (settled) { database.close(); return }
      settled = true; cleanup(); database.onversionchange = () => database.close(); resolve(database)
    }
  })
}

async function readStored(store: string, id?: string, signal?: AbortSignal): Promise<unknown> {
  check(signal)
  const database = await openLibrary(signal)
  try {
    check(signal)
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(store, "readonly"), objectStore = transaction.objectStore(store)
      const request = id === undefined ? objectStore.getAll(undefined, MAX_LOCAL_SCENE_COUNT + 1) : objectStore.get(id)
      let failure: unknown
      const abort = () => { failure = new DOMException("Local scene operation cancelled", "AbortError"); transaction.abort() }
      const cleanup = () => signal?.removeEventListener("abort", abort)
      signal?.addEventListener("abort", abort, { once: true })
      transaction.oncomplete = () => { cleanup(); resolve(request.result) }
      transaction.onabort = () => { cleanup(); reject(failure || transaction.error || new Error("The local scene could not be read.")) }
      transaction.onerror = () => { failure ||= transaction.error || request.error }
    })
  } finally { database.close() }
}

export async function listLocalMockupScenes(signal = new AbortController().signal): Promise<LocalMockupScene[]> {
  const stored = z.array(indexSchema).max(MAX_LOCAL_SCENE_COUNT).parse(await readStored("metadata", undefined, signal))
  const scenes: LocalMockupScene[] = []
  for (const { scene, printAreas } of stored) {
    if (!printAreas && scene.faces.some(face => face.mask)) scenes.push((await readLocalMockupScene(scene.id, signal, true)).scene)
    else scenes.push({ ...scene, printAreas })
  }
  return scenes.sort((left, right) => left.title.localeCompare(right.title, undefined, { numeric: true }) || left.id.localeCompare(right.id))
}

/** Atomically replace matching scene ids while keeping the rest of the local library. */
export async function importLocalMockupScenePack(blob: Blob, signal: AbortSignal): Promise<LocalMockupScene[]> {
  const layouts = new Map<string, PrintAreas>()
  const prepared = await inspectLocalMockupScenePack(blob, signal, layouts)
  const database = await openLibrary(signal)
  try {
    check(signal)
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(["metadata", "images"], "readwrite"), metadata = transaction.objectStore("metadata"), images = transaction.objectStore("images")
      let failure: unknown
      const abort = () => { failure = new DOMException("Local scene import cancelled", "AbortError"); transaction.abort() }
      const cleanup = () => signal.removeEventListener("abort", abort)
      signal.addEventListener("abort", abort, { once: true })
      transaction.oncomplete = () => { cleanup(); resolve() }
      transaction.onabort = () => { cleanup(); reject(failure || transaction.error || new Error("Scene import could not be saved. The existing library was retained.")) }
      transaction.onerror = () => { failure ||= transaction.error }
      const request = metadata.getAll(undefined, MAX_LOCAL_SCENE_COUNT + 1)
      request.onsuccess = () => {
        try {
          check(signal)
          const known = z.array(indexSchema).max(MAX_LOCAL_SCENE_COUNT).parse(request.result), merged = new Map(known.map(item => [item.id, item]))
          const incoming = prepared.scenes.map(content => ({ id: content.scene.id, scene: content.scene, printAreas: layouts.get(content.scene.id), bytes: content.plate.size + Object.values(content.masks).reduce((sum, mask) => sum + mask.size, 0) }))
          for (const item of incoming) merged.set(item.id, item)
          const values = [...merged.values()]
          if (merged.size > MAX_LOCAL_SCENE_COUNT || values.reduce((sum, item) => sum + item.scene.faces.length, 0) > MAX_LOCAL_SCENE_FACES || values.reduce((sum, item) => sum + item.bytes, 0) > MAX_LOCAL_SCENE_LIBRARY_BYTES) throw new Error("The local scene library holds 128 scenes, 512 print faces and 512 MiB. Remove an unused scene before importing more.")
          for (const [index, content] of prepared.scenes.entries()) { metadata.put(incoming[index]); images.put(content, content.scene.id) }
        } catch (error) { failure = error; transaction.abort() }
      }
    })
    return prepared.scenes.map(({ scene }) => ({ ...scene, printAreas: layouts.get(scene.id) }))
  } finally { database.close() }
}

/** Recheck stored bytes against their manifest before a compositor receives them. */
export async function readLocalMockupScene(id: string, signal: AbortSignal, measure = false): Promise<LocalMockupSceneContent> {
  idSchema.parse(id)
  const stored = await readStored("images", id, signal)
  const content = z.object({ scene: localMockupSceneSchema, plate: z.instanceof(Blob), masks: z.record(z.instanceof(Blob)) }).strict().parse(stored)
  if (content.scene.id !== id) throw new Error("The stored scene identity changed. Import its original pack again.")
  const required = content.scene.faces.filter(face => face.mask)
  if (Object.keys(content.masks).length !== required.length || required.some(face => !Object.hasOwn(content.masks, face.id))) throw new Error("A required local scene mask is missing or changed.")
  const checked = async (blob: Blob, reference: { file: string; sha256: string }, inspect?: ImageInspection) => {
    const mime = reference.file.endsWith(".png") ? "image/png" : "image/jpeg"
    if (!blob.size || blob.size > MAX_PNG_BYTES || blob.type !== mime) throw new Error("A saved scene image changed. Import its original pack again.")
    return checkedImage(new Uint8Array(await bounded(() => blob.arrayBuffer(), signal)), reference.sha256, reference.file, content.scene.width, content.scene.height, signal, inspect)
  }
  const plate = await checked(content.plate, content.scene.plate)
  const masks: Array<[string, Blob]> = []
  const printAreas: PrintAreas = {}
  for (const face of required) masks.push([face.id, await checked(content.masks[face.id], face.mask!, measure
    ? image => measureMask(image, content.scene.width, content.scene.height, [face], printAreas) : undefined)])
  check(signal)
  return { scene: measure ? { ...content.scene, printAreas } : content.scene, plate, masks: Object.fromEntries(masks) }
}

export async function removeLocalMockupScene(id: string): Promise<void> {
  idSchema.parse(id)
  const database = await openLibrary()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(["metadata", "images"], "readwrite")
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error || new Error("The local scene could not be removed."))
      transaction.objectStore("metadata").delete(id); transaction.objectStore("images").delete(id)
    })
  } finally { database.close() }
}
