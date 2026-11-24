import { brandBoardSchema, type BrandBoardAsset, type BrandBoardAssetLoader, type BrandBoardSnapshot } from "./brand-board"
import { sanitizeBrandSvg } from "./brand-board-assets"
import { mockupHomography, projectMockupPoint, warpMockupArtwork, type MockupQuad } from "./brand-mockup-perspective"

export type MockupTemplateId = "phone" | "laptop" | "billboard" | "storefront"
export type MockupSourceRole = "logo" | "screenshot" | "texture" | `application:${number}`
export interface BrandMockupTemplate {
  id: MockupTemplateId
  name: string
  description: string
  photoUrl: string
  width: number
  height: number
  quad: MockupQuad
  artworkWidth: number
  artworkHeight: number
  defaultSourceRole: "logo" | "screenshot"
  source: { url: string; author: string; license: string; licenseUrl: string }
}

/** These are actual photographs, packaged locally for offline use. */
export const BRAND_MOCKUP_TEMPLATES: readonly BrandMockupTemplate[] = [
  { id: "phone", name: "Phone", description: "Angled iPhone on a desk, with the original bezel and camera notch.", photoUrl: "/brand-mockups/phone.jpg", width: 1600, height: 1600,
    quad: [[807, 150], [1221, 389], [654, 1252], [247, 1020]], artworkWidth: 600, artworkHeight: 1300, defaultSourceRole: "screenshot",
    source: { url: "https://images.unsplash.com/photo-1511707171634-5f897ff02aa9", author: "Unsplash", license: "Unsplash License", licenseUrl: "https://unsplash.com/license" } },
  { id: "laptop", name: "Laptop", description: "A photographed silver laptop on a wooden desk.", photoUrl: "/brand-mockups/laptop.jpg", width: 1600, height: 1067,
    quad: [[526, 307], [1062, 301], [1074, 657], [521, 658]], artworkWidth: 1440, artworkHeight: 960, defaultSourceRole: "screenshot",
    source: { url: "https://images.unsplash.com/photo-1496181133206-80ce9b88a853", author: "Unsplash", license: "Unsplash License", licenseUrl: "https://unsplash.com/license" } },
  { id: "billboard", name: "Billboard", description: "A real illuminated street billboard in Tokyo at night.", photoUrl: "/brand-mockups/billboard.jpg", width: 1600, height: 1174,
    quad: [[1243, 609], [1398, 593], [1397, 813], [1238, 832]], artworkWidth: 600, artworkHeight: 880, defaultSourceRole: "logo",
    source: { url: "https://www.shopify.com/stock-photos/photos/bright-lights-japan", author: "Scott Murdoch", license: "CC0 1.0", licenseUrl: "https://www.shopify.com/stock-photos/licenses/creative-commons" } },
  { id: "storefront", name: "Storefront", description: "Your identity printed on the awning of a real flower shop.", photoUrl: "/brand-mockups/storefront.jpg", width: 1600, height: 1089,
    quad: [[0, 215], [1600, 218], [1600, 300], [0, 298]], artworkWidth: 1600, artworkHeight: 84, defaultSourceRole: "logo",
    source: { url: "https://www.shopify.com/stock-photos/photos/flower-shop-front", author: "Samantha Hurley", license: "Burst Some Rights Reserved", licenseUrl: "https://www.shopify.com/stock-photos/licenses/shopify-some-rights-reserved" } },
]

export function brandMockupTemplate(id: MockupTemplateId): BrandMockupTemplate {
  const template = BRAND_MOCKUP_TEMPLATES.find(value => value.id === id)
  if (!template) throw new Error("Choose a supported photographic mockup.")
  return template
}

export function brandMockupAsset(snapshot: BrandBoardSnapshot, role: MockupSourceRole): BrandBoardAsset | undefined {
  const board = brandBoardSchema.parse(snapshot.board)
  if (role === "logo" || role === "screenshot" || role === "texture") return board[role]
  const match = /^application:([0-5])$/.exec(role)
  return match ? board.applications?.[Number(match[1])] : undefined
}

function checkSignal(signal: AbortSignal) { if (signal.aborted) throw new DOMException("Mockup cancelled", "AbortError") }
function cancellable<T>(work: Promise<T>, signal: AbortSignal, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => { cleanup(); reject(new DOMException("Mockup cancelled", "AbortError")) }
    const timer = setTimeout(() => { cleanup(); reject(new Error(label)) }, 15_000)
    const cleanup = () => { clearTimeout(timer); signal.removeEventListener("abort", abort) }
    signal.addEventListener("abort", abort, { once: true })
    if (signal.aborted) abort()
    work.then(value => { cleanup(); resolve(value) }, error => { cleanup(); reject(error) })
  })
}
async function decode(blob: Blob, signal: AbortSignal): Promise<HTMLImageElement> {
  checkSignal(signal)
  const url = URL.createObjectURL(blob), image = new Image()
  try {
    image.src = url
    await cancellable(image.decode(), signal, "The mockup image could not be decoded.")
    checkSignal(signal)
    if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 16_000_000) throw new Error("Mockup images must be below 16 megapixels.")
    return image
  } finally { URL.revokeObjectURL(url) }
}
async function loadArtwork(snapshot: BrandBoardSnapshot, role: MockupSourceRole, loader: BrandBoardAssetLoader, signal: AbortSignal): Promise<HTMLImageElement> {
  const asset = brandMockupAsset(snapshot, role)
  if (!asset) throw new Error("Import a logo or artwork image before creating this mockup.")
  const blob = await cancellable(loader(snapshot.board.assetNamespace, asset), signal, "The saved artwork could not be loaded.")
  checkSignal(signal)
  const bytes = await blob.arrayBuffer(), digest = await crypto.subtle.digest("SHA-256", bytes)
  const sha256 = [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("")
  if (blob.size !== asset.bytes || sha256 !== asset.sha256) throw new Error("The selected artwork bytes changed. Reimport the original image.")
  const visual = asset.mime === "image/svg+xml" ? new Blob([sanitizeBrandSvg(await blob.text())], { type: asset.mime }) : new Blob([bytes], { type: asset.mime })
  return decode(visual, signal)
}

function artworkCanvas(snapshot: BrandBoardSnapshot, template: BrandMockupTemplate, role: MockupSourceRole, image: HTMLImageElement): HTMLCanvasElement {
  const layer = document.createElement("canvas")
  layer.width = template.artworkWidth; layer.height = template.artworkHeight
  const context = layer.getContext("2d")
  if (!context) throw new Error("A 2D canvas is required to create the mockup.")
  const width = layer.width, height = layer.height
  context.save()
  if (template.id === "phone") { context.beginPath(); context.roundRect(0, 0, width, height, 64); context.clip() }
  context.fillStyle = role === "logo" ? snapshot.board.baseColor : "#152027"
  context.fillRect(0, 0, width, height)
  const identity = role === "logo"
  const boundWidth = identity ? width * (template.id === "storefront" ? 0.23 : 0.72) : width
  const boundHeight = identity ? height * (template.id === "storefront" ? 0.75 : 0.52) : height
  const factor = identity || snapshot.board.screenshotFit === "contain" ? Math.min(boundWidth / image.naturalWidth, boundHeight / image.naturalHeight) : Math.max(width / image.naturalWidth, height / image.naturalHeight)
  const imageWidth = image.naturalWidth * factor, imageHeight = image.naturalHeight * factor
  context.drawImage(image, (width - imageWidth) / 2, (height - imageHeight) / 2 - (identity && template.id === "billboard" ? height * 0.11 : 0), imageWidth, imageHeight)
  if (identity && template.id === "billboard" && snapshot.name.trim()) {
    context.fillStyle = "#f4f6f2"; context.textAlign = "center"; context.textBaseline = "middle"
    context.font = '600 42px "Segoe UI", sans-serif'
    context.fillText(snapshot.name.trim(), width / 2, height * 0.7, width * 0.8)
  }
  // Static optical light is composed once; it does not animate or recolor the original mark.
  const reflection = context.createLinearGradient(0, 0, width, height)
  reflection.addColorStop(0, "rgba(255,255,255,0.14)"); reflection.addColorStop(0.5, "rgba(255,255,255,0)"); reflection.addColorStop(1, "rgba(0,0,0,0.08)")
  context.fillStyle = reflection; context.fillRect(0, 0, width, height)
  if (template.id === "phone") {
    context.globalCompositeOperation = "destination-out"
    context.beginPath(); context.roundRect(width * 0.24, -30, width * 0.52, 83, 27); context.fill()
  }
  context.restore()
  return layer
}

/** Finite, demand-driven composition; never schedules an idle animation loop. */
export async function renderBrandMockup(canvas: HTMLCanvasElement, input: BrandBoardSnapshot, templateId: MockupTemplateId, sourceRole: MockupSourceRole, loader: BrandBoardAssetLoader, signal: AbortSignal, scale = 1): Promise<void> {
  const snapshot = { board: brandBoardSchema.parse(input.board), name: input.name }, template = brandMockupTemplate(templateId)
  if (!Number.isFinite(scale) || scale < 0.25 || scale > 2 || template.width * template.height * scale ** 2 > 16_000_000) throw new Error("Choose a mockup scale from 0.25 to 2, below 16 megapixels.")
  checkSignal(signal)
  const photoResponse = await cancellable(fetch(template.photoUrl, { signal }), signal, "The bundled photograph could not be loaded.")
  if (!photoResponse.ok) throw new Error("The bundled mockup photograph is missing. Repair the application installation.")
  const photo = await decode(await photoResponse.blob(), signal)
  if (photo.naturalWidth !== template.width || photo.naturalHeight !== template.height) throw new Error("The bundled photograph dimensions changed.")
  const image = await loadArtwork(snapshot, sourceRole, loader, signal)
  checkSignal(signal)
  const layer = artworkCanvas(snapshot, template, sourceRole, image)
  try {
    canvas.width = Math.round(template.width * scale); canvas.height = Math.round(template.height * scale)
    const context = canvas.getContext("2d")
    if (!context) throw new Error("A 2D canvas is required to create the mockup.")
    context.setTransform(scale, 0, 0, scale, 0, 0)
    context.drawImage(photo, 0, 0)
    warpMockupArtwork(context, layer, template.quad, signal)
    checkSignal(signal)
  } finally { layer.width = 0; layer.height = 0 }
}

export async function exportBrandMockupPng(snapshot: BrandBoardSnapshot, templateId: MockupTemplateId, sourceRole: MockupSourceRole, loader: BrandBoardAssetLoader, signal: AbortSignal, scale = 1): Promise<Blob> {
  const canvas = document.createElement("canvas")
  try {
    await renderBrandMockup(canvas, snapshot, templateId, sourceRole, loader, signal, scale)
    checkSignal(signal)
    const blob = await cancellable(new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("The mockup PNG could not be encoded.")), "image/png")), signal, "The PNG export timed out.")
    checkSignal(signal)
    return blob
  } finally { canvas.width = 0; canvas.height = 0 }
}

export { mockupHomography, projectMockupPoint }
