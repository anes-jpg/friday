import type { BrandBoard, BrandBoardAsset } from "./brand-board"
import { getAsset, putAsset, removeAsset } from "./creative/storage"

export type BrandAssetRole = "logo" | "screenshot" | "texture" | "customFont" | "supportingFont" | "application"
export type BrandAssetImporter = (board: BrandBoard, role: BrandAssetRole, file: File) => Promise<BrandBoardAsset>
export type BrandAssetPublisher = (commit: () => boolean | void) => void
const elements = new Set(["svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "defs", "linearGradient", "radialGradient", "stop", "clipPath", "mask", "use", "title", "desc"])
const attributes = new Set("id viewBox width height x y x1 y1 x2 y2 cx cy r rx ry d points transform fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset opacity clip-path clip-rule mask gradientUnits gradientTransform spreadMethod offset stop-color stop-opacity fx fy fr preserveAspectRatio color vector-effect".split(" "))

function importStep<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => { cleanup(); reject(new DOMException("Import cancelled", "AbortError")) }
    const timeout = setTimeout(() => { cleanup(); reject(new Error("Import timed out. Check local storage and try the original file again.")) }, 15_000)
    const cleanup = () => { clearTimeout(timeout); signal.removeEventListener("abort", abort) }
    signal.addEventListener("abort", abort, { once: true })
    if (signal.aborted) abort()
    promise.then(value => { cleanup(); resolve(value) }, failure => { cleanup(); reject(failure) })
  })
}

// Uploaded SVG stays an image, never live application markup. Keep the original
// bytes in managed storage; this derived document is used only for decoding.
export function sanitizeBrandSvg(source: string): string {
  if (source.length > 1_000_000 || /<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(source)) throw new Error("Use a plain SVG without external documents, up to 1 MB.")
  const document = new DOMParser().parseFromString(source, "image/svg+xml")
  if (document.querySelector("parsererror") || document.documentElement.localName !== "svg") throw new Error("The logo is not a readable SVG.")
  const root = document.documentElement
  for (const element of [...root.querySelectorAll("*"), root]) {
    if (element.namespaceURI && element.namespaceURI !== "http://www.w3.org/2000/svg") throw new Error("Use SVG shapes in the standard SVG namespace.")
    if (!elements.has(element.localName)) throw new Error(`Export a plain-path SVG: ${element.localName} is not supported.`)
    for (const attribute of [...element.attributes]) {
      const key = attribute.localName, value = attribute.value
      if (/^on/i.test(key)) throw new Error("SVG event handlers are not supported.")
      if (key === "href") {
        if (!/^#[a-zA-Z_][\w:.-]*$/.test(value)) throw new Error("SVG links must reference shapes inside this file.")
        continue
      }
      if (key === "style") {
        for (const rule of value.split(";").filter(rule => rule.trim())) {
          const colon = rule.indexOf(":"), property = rule.slice(0, colon).trim(), content = rule.slice(colon + 1).trim()
          if (colon < 0 || !attributes.has(property) || /[<>]|@|expression\s*\(/i.test(content)) throw new Error("Export an SVG with plain fill and stroke attributes.")
          element.setAttribute(property, content)
        }
        element.removeAttributeNode(attribute)
      } else if (attribute.name !== "xmlns" && attribute.prefix !== "xmlns" && !attributes.has(key)) element.removeAttributeNode(attribute)
    }
    for (const attribute of [...element.attributes]) {
      if (/url\s*\(/i.test(attribute.value) && !/^url\(\s*['"]?#[a-zA-Z_][\w:.-]*['"]?\s*\)$/.test(attribute.value)) throw new Error("SVG paint sources must stay inside this file.")
    }
  }
  if (!root.hasAttribute("viewBox")) {
    const width = Number(root.getAttribute("width")?.replace(/px$/, "")), height = Number(root.getAttribute("height")?.replace(/px$/, ""))
    if (!(width > 0 && height > 0)) throw new Error("The SVG needs a viewBox or numeric width and height.")
    root.setAttribute("viewBox", `0 0 ${width} ${height}`)
  }
  const bounds = (root.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number)
  if (bounds.length !== 4 || bounds.some(value => !Number.isFinite(value)) || bounds[2] <= 0 || bounds[3] <= 0 || bounds[2] > 40_000 || bounds[3] > 40_000) throw new Error("The SVG viewBox is invalid or too large.")
  root.setAttribute("xmlns", "http://www.w3.org/2000/svg")
  const ratio = Math.min(1, 2048 / Math.max(bounds[2], bounds[3]))
  root.setAttribute("width", String(bounds[2] * ratio))
  root.setAttribute("height", String(bounds[3] * ratio))
  return new XMLSerializer().serializeToString(root)
}

async function assetHash(blob: Blob): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()))].map(value => value.toString(16).padStart(2, "0")).join("")
}

async function rollbackBrandAssets(assets: Array<{ namespace: string; id: string }>, failure: unknown): Promise<never> {
  const cleanups = await Promise.allSettled(assets.map(asset => removeAsset(asset.namespace, asset.id)))
  const failures = cleanups.flatMap(result => result.status === "rejected" ? [result.reason as unknown] : [])
  if (failures.length) {
    const message = (value: unknown) => value instanceof Error ? value.message : String(value)
    throw new AggregateError([failure, ...failures], `Brand import failed: ${message(failure)}. Imported-asset cleanup also failed: ${failures.map(message).join("; ")}`, { cause: failure })
  }
  throw failure
}

/** Roll back only this operation's unpublished UUIDs, never prior board artwork. */
export async function withBrandAssetImports<T>(signal: AbortSignal, action: (importAsset: BrandAssetImporter, publish: BrandAssetPublisher) => Promise<T>): Promise<T> {
  const assets: Array<{ namespace: string; id: string }> = [], pending: Array<Promise<void>> = [], importFailures: unknown[] = []
  let published = false, importing = 0
  const importAsset: BrandAssetImporter = (board, role, file) => {
    if (published) return Promise.reject(new Error("Finish importing artwork before publishing the brand draft."))
    importing += 1
    const imported = importBrandAsset(board, role, file, signal).then(asset => {
      assets.push({ namespace: board.assetNamespace, id: asset.id })
      return asset
    }).finally(() => { importing -= 1 })
    pending.push(imported.then(() => undefined, failure => { importFailures.push(failure) }))
    return imported
  }
  const publish: BrandAssetPublisher = commit => {
    if (published || importing) throw new Error("Finish importing artwork before publishing the brand draft.")
    if (importFailures.length) throw importFailures[0]
    if (signal.aborted) throw new DOMException("Import cancelled", "AbortError")
    // A throwing callback may already have updated in-memory or recovery state.
    // Keep its artwork unless it explicitly reports that publication was rejected.
    published = true
    if (commit() === false) { published = false; throw new Error("The brand draft rejected the imported artwork. Your current draft was kept.") }
  }
  try {
    const result = await action(importAsset, publish)
    if (importing) throw new Error("Wait for every artwork import before completing the brand draft.")
    if (importFailures.length) throw importFailures[0]
    return result
  }
  catch (failure) {
    // Promise.all can reject while another import's non-abortable write is pending.
    await Promise.all(pending)
    if (published) throw failure
    return rollbackBrandAssets(assets, failure)
  }
}

export async function loadBrandAsset(namespace: string, asset: BrandBoardAsset, signal?: AbortSignal): Promise<Blob> {
  const loaded = (async () => {
    const blob = await getAsset(namespace, asset.id, asset.mime)
    if (blob.size !== asset.bytes || await assetHash(blob) !== asset.sha256) throw new Error(`The saved ${asset.name} bytes do not match this brand. Reimport the original file.`)
    return blob
  })()
  return signal ? importStep(loaded, signal) : loaded
}

export async function importBrandAsset(board: BrandBoard, role: BrandAssetRole, file: File, signal: AbortSignal): Promise<BrandBoardAsset> {
  const check = () => { if (signal.aborted) throw new DOMException("Import cancelled", "AbortError") }
  check()
  if (board.assetImports >= 128) throw new Error("This board has reached its 128-upload storage limit. Export your work before creating a new board.")
  if (file.size === 0 || file.size > (["customFont", "supportingFont"].includes(role) ? 8_000_000 : 12_000_000)) throw new Error("Use a nonempty image up to 12 MB, or font up to 8 MB.")
  const header = new Uint8Array(await file.slice(0, 16).arrayBuffer())
  let mime: BrandBoardAsset["mime"] | "" = "", width: number | undefined, height: number | undefined
  if (role === "customFont" || role === "supportingFont") {
    if (header[0] === 0x77 && header[1] === 0x4f && header[2] === 0x46 && header[3] === 0x32) mime = "font/woff2"
    else if (header[0] === 0 && header[1] === 1 && header[2] === 0 && header[3] === 0) mime = "font/ttf"
    else throw new Error("Use a valid WOFF2 or TrueType font file.")
    const font = new FontFace("FridayBrandImportCheck", await file.arrayBuffer())
    await importStep(font.load(), signal)
  } else {
    if (/\.svg$/i.test(file.name) || file.type === "image/svg+xml") mime = "image/svg+xml"
    else if (header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47) mime = "image/png"
    else if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) mime = "image/jpeg"
    else if (String.fromCharCode(...header.slice(0, 4)) === "RIFF" && String.fromCharCode(...header.slice(8, 12)) === "WEBP") mime = "image/webp"
    else throw new Error("Use an SVG, PNG, JPEG or WebP image.")
    const visual = mime === "image/svg+xml" ? new Blob([sanitizeBrandSvg(await file.text())], { type: mime }) : new Blob([file], { type: mime })
    const url = URL.createObjectURL(visual)
    try {
      const image = new Image(); image.src = url; await importStep(image.decode(), signal)
      width = image.naturalWidth; height = image.naturalHeight
      if (!width || !height || width > 8192 || height > 8192 || width * height > 16_000_000) throw new Error("Use an image under 16 megapixels and 8192 pixels per side.")
    } finally { URL.revokeObjectURL(url) }
  }
  check()
  const blob = new Blob([file], { type: mime }), sha256 = await assetHash(blob), id = crypto.randomUUID()
  check()
  const metadata: BrandBoardAsset = { id, name: file.name.slice(0, 180), mime, bytes: blob.size, sha256, width, height }
  const write = putAsset(board.assetNamespace, id, blob)
  try {
    await importStep(write, signal)
    check()
    await importStep(loadBrandAsset(board.assetNamespace, metadata), signal)
    check()
    return metadata
  } catch (failure) {
    // Aborting the bounded wait cannot abort native IPC. Delete only after the
    // write settles, otherwise a late successful write would recreate the orphan.
    await Promise.allSettled([write])
    return rollbackBrandAssets([{ namespace: board.assetNamespace, id }], failure)
  }
}
