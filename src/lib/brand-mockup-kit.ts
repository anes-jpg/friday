import { strToU8, zip, zipSync } from "fflate"
import { brandBoardApplications, brandBoardSchema, type BrandBoard, type BrandBoardAsset, type BrandBoardAssetLoader } from "./brand-board"
import { brandDraftSchema, type BrandKit } from "./brand-kit"
import { inspectMockupPsd, type LocalMockupFile } from "./mockup-template-files"

export interface RealMockupSource {
  id: string
  title: string
  category: "Stationery" | "Packaging" | "Signage"
  description: string
  url: string
  creator: string
  licenseUrl: string
  format: string
  instructions: string
}

function checkSignal(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException("Mockup preparation cancelled", "AbortError")
}

function loadBounded(loader: BrandBoardAssetLoader, board: BrandBoard, asset: BrandBoardAsset, signal: AbortSignal): Promise<Blob> {
  checkSignal(signal)
  return new Promise((resolve, reject) => {
    const cleanup = () => { clearTimeout(timer); signal.removeEventListener("abort", abort) }
    const abort = () => { cleanup(); reject(new DOMException("Mockup preparation cancelled", "AbortError")) }
    const timer = setTimeout(() => { cleanup(); reject(new Error(`Could not load ${asset.name}. Check saved assets and retry.`)) }, 15_000)
    signal.addEventListener("abort", abort, { once: true })
    Promise.resolve().then(() => { checkSignal(signal); return loader(board.assetNamespace, asset) }).then(blob => { cleanup(); resolve(blob) }, failure => { cleanup(); reject(failure) })
  })
}

async function verifiedArtworkBytes(loader: BrandBoardAssetLoader, board: BrandBoard, asset: BrandBoardAsset, signal: AbortSignal): Promise<Uint8Array> {
  const blob = await loadBounded(loader, board, asset, signal)
  checkSignal(signal)
  if (blob.size !== asset.bytes) throw new Error(`The saved ${asset.name} size changed. Reimport the original.`)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(value => value.toString(16).padStart(2, "0")).join("")
  checkSignal(signal)
  if (hash !== asset.sha256) throw new Error(`The saved ${asset.name} bytes changed. Reimport the original.`)
  return bytes
}

/** A portable set of the user's finished application images, without recompression. */
export async function exportFinishedMockupSet(input: BrandBoard, name: string, loader: BrandBoardAssetLoader, signal: AbortSignal): Promise<Blob> {
  const board = brandBoardSchema.parse(input), applications = brandBoardApplications(board).flatMap((asset, slot) => asset ? [{ asset, slot }] : [])
  checkSignal(signal)
  if (!applications.length) throw new Error("Import finished application images before exporting a set.")
  if (applications.reduce((total, item) => total + item.asset.bytes, 0) > 64_000_000) throw new Error("This set exceeds 64 MB. Download the originals individually.")
  const extensions: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/svg+xml": "svg" }
  const files: Record<string, Uint8Array> = {}, manifest = []
  for (const { asset, slot } of applications) {
    const file = `images/${String(slot + 1).padStart(2, "0")}-application.${extensions[asset.mime]}`
    files[file] = await verifiedArtworkBytes(loader, board, asset, signal)
    manifest.push({ file, slot: slot + 1, originalName: asset.name, bytes: asset.bytes, sha256: asset.sha256, width: asset.width, height: asset.height })
  }
  files["applications.json"] = strToU8(JSON.stringify({ brand: name, images: manifest }, null, 2))
  files["README.txt"] = strToU8("Finished brand application images, in board order. Original bytes are preserved without resizing or recompression. applications.json maps the numbered files to their original names and SHA-256 hashes.\n")
  checkSignal(signal)
  return new Blob([zipSync(files, { level: 0 }).slice().buffer as ArrayBuffer], { type: "application/zip" })
}

export async function prepareMockupArtworkKit(value: BrandKit, input: BrandBoard, source: RealMockupSource, loader: BrandBoardAssetLoader, signal: AbortSignal, local?: LocalMockupFile): Promise<Blob> {
  const brand = brandDraftSchema.parse(value), board = brandBoardSchema.parse(input)
  if (brand.board && (brand.board.projectId !== board.projectId || brand.board.assetNamespace !== board.assetNamespace)) throw new Error("The artwork belongs to a different brand board.")
  checkSignal(signal)
  const assets = (["logo", "screenshot", "texture"] as const).flatMap(role => board[role] ? [{ role, asset: board[role] }] : [])
  if (!assets.length) throw new Error("Import your original logo or artwork in Board details before preparing a mockup kit.")
  if (assets.reduce((total, item) => total + item.asset.bytes, 0) > 48_000_000) throw new Error("The artwork kit is too large. Keep original artwork below 48 MB.")
  const extensions = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/svg+xml": "svg", "font/ttf": "ttf", "font/woff2": "woff2" }
  const files: Record<string, Uint8Array> = {}
  const originals: Array<{ file: string; originalName: string; bytes: number; sha256: string }> = []
  for (const { role, asset } of assets) {
    const bytes = await verifiedArtworkBytes(loader, board, asset, signal)
    const filename = `artwork/${role}.${extensions[asset.mime]}`
    files[filename] = bytes
    originals.push({ file: filename, originalName: asset.name, bytes: asset.bytes, sha256: asset.sha256 })
  }
  const typeface = board.font === "custom" ? board.customFont?.name || brand.typography : board.font
  files["brand.json"] = strToU8(JSON.stringify({ name: brand.name, arabicName: brand.arabicName, frenchName: brand.frenchName, baseColor: board.baseColor, palette: brand.palette, typography: brand.typography, typeface, tagline: board.tagline, audience: board.audience, personality: board.personality, originals }, null, 2))
  if (local) {
    const checked = await inspectMockupPsd(local.blob, local.template.name, signal)
    if (checked.template.sha256 !== local.template.sha256 || checked.template.bytes !== local.template.bytes) throw new Error("The local template bytes changed. Import the original PSD again.")
    files["template/mockup.psd"] = new Uint8Array(await local.blob.arrayBuffer())
    if (local.license && local.license.blob.size <= 2 * 1024 * 1024 && /\.(?:pdf|txt)$/i.test(local.license.name)) files[/\.pdf$/i.test(local.license.name) ? "template/LICENSE.pdf" : "template/LICENSE.txt"] = new Uint8Array(await local.license.blob.arrayBuffer())
  }
  files["template-source.json"] = strToU8(JSON.stringify(local ? { kind: "local-working-copy", ...local.template, file: "template/mockup.psd", license: local.license?.name || "Check the original template license before use or sharing." } : source, null, 2))
  files["START-HERE.txt"] = strToU8([
    `MOCKUP ARTWORK KIT — ${brand.name || "Untitled brand"}`,
    "",
    `Selected template: ${source.title}`,
    `Creator: ${source.creator}`,
    `Download the original: ${source.url}`,
    `Read the current terms: ${source.licenseUrl}`,
    "",
    "1. Download the PSD from the creator's page. The template is not included in this kit.",
    "2. Open the PSD in Photoshop or a compatible editor. Open its design smart object and place an original image from artwork/. Save that smart object to update the scene.",
    source.instructions,
    `Brand base color: ${board.baseColor}. Typeface: ${typeface}. Fonts are not included; use your licensed copy.`,
    "3. Export a finished PNG, JPEG or WebP, up to 12 MB, under 16 megapixels and 8192 pixels per side. Keep the layered PSD in your own working files.",
    "4. In FRIDAY, import finished mockups or replace the intended image tile directly on the canvas, then save the brand. New imports fill empty application slots; direct replacements keep neighboring tiles in place.",
    "",
    "The artwork/ files preserve your exact original bytes. brand.json records their filenames and SHA-256 hashes. Contacts, private business notes and fonts are excluded.",
    "FRIDAY does not edit PSD smart objects. Exported client images and reusable source templates have different license terms. Check the linked creator's current license before using or sharing a result.",
  ].join("\n"))
  checkSignal(signal)
  if (local) {
    files["START-HERE.txt"] = strToU8([
      "LOCAL MOCKUP WORKING KIT - " + (brand.name || "Untitled brand"),
      "Selected PSD: " + local.template.name,
      "Original PSD SHA-256: " + local.template.sha256,
      "FOR YOUR OWN EDITING. Keep this source kit out of client deliverables unless the original creator's license permits redistribution.",
      "1. Extract the ZIP. Open template/mockup.psd in Photoshop or a compatible PSD editor. The original PSD and any imported license are included.",
      "2. Open each design smart object in the Layers panel. Place your original files from artwork/ at the smart object's dimensions. Save it to update the scene, keeping the lighting and shadows.",
      "Brand base color: " + board.baseColor + ". Typeface: " + typeface + ". Fonts are not included; use your licensed copy.",
      "3. Export a flattened PNG, JPEG or WebP up to 12 MB, under 16 megapixels and 8192 pixels per side.",
      "4. Use Import finished mockups in FRIDAY, then save the brand. Export finished set contains the application images, without this PSD.",
      "Original bytes are preserved. brand.json records the artwork filenames and hashes; template-source.json records the local PSD and its hash. Contacts, private business notes and fonts are excluded.",
      "FRIDAY does not edit PSD smart objects. Read the original creator's terms before using or sharing a result. Imported license files are retained under template/ when available.",
    ].join("\n\n"))
    return new Promise<Blob>((resolve, reject) => {
      let terminate: (() => void) | undefined
      const abort = () => { terminate?.(); signal.removeEventListener("abort", abort); reject(new DOMException("Mockup preparation cancelled", "AbortError")) }
      signal.addEventListener("abort", abort, { once: true })
      terminate = zip(files, { level: 0 }, (failure, bytes) => {
        signal.removeEventListener("abort", abort)
        if (signal.aborted) { reject(new DOMException("Mockup preparation cancelled", "AbortError")); return }
        if (failure) reject(failure)
        else resolve(new Blob([bytes.slice().buffer], { type: "application/zip" }))
      })
    })
  }
  return new Blob([zipSync(files, { level: 0 }).slice().buffer as ArrayBuffer], { type: "application/zip" })
}

export function checkFinishedMockupFiles(board: BrandBoard, files: readonly File[]): void {
  if (!files.length) throw new Error("Choose a finished mockup image.")
  if (brandBoardApplications(board).filter(Boolean).length + files.length > 6) throw new Error("A brand holds six application images. Replace an image tile, remove an image or choose fewer files.")
  if (board.assetImports + files.length > 128) throw new Error("This board has reached its asset storage limit. Export your work before creating a new board.")
  for (const file of files) {
    if (/\.(psd|psb|zip)$/i.test(file.name)) throw new Error("Open the template in a PSD editor, replace its smart objects, and export a finished PNG, JPEG or WebP to import here.")
    if (!file.size || file.size > 12_000_000) throw new Error("Each finished mockup must be a nonempty image up to 12 MB.")
    if (!/\.(png|jpe?g|webp)$/i.test(file.name)) throw new Error("Import finished PNG, JPEG or WebP images. Original logo SVGs belong in Board details.")
  }
}
