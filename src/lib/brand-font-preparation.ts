import { brandBoardFontSources, brandBoardSchema, type BrandBoard, type BrandBoardAsset, type BrandBoardAssetLoader } from "./brand-board"
import { FONT_LIBRARY_COMMIT, type FontLicense } from "./font-library"

export interface PreparedBrandFont {
  readonly role: "primary" | "supporting"
  readonly family: string
  readonly file: string
  readonly css: string
  readonly asset: BrandBoardAsset & { license: FontLicense }
  readonly bytes: Uint8Array
  readonly license: FontLicense
  readonly licenseFile: string
  readonly licenseBytes: Uint8Array
}

const MAX_FONT_BYTES = 8_000_000
const MAX_HANDOFF_BYTES = 16_000_000
const PINNED_FONT_SOURCE = new RegExp("^https://github\\.com/google/fonts/tree/" + FONT_LIBRARY_COMMIT + "/ofl/[a-z0-9]{1,100}$")

function cancelled(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException("Font kit export cancelled", "AbortError")
}

function boundedRead<T>(read: () => Promise<T>, signal: AbortSignal, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (failure: Error | null, value?: T) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener("abort", abort)
      failure ? reject(failure) : resolve(value as T)
    }
    const abort = () => finish(new DOMException("Font kit export cancelled", "AbortError"))
    const timer = setTimeout(() => finish(new Error(message)), 15_000)
    signal.addEventListener("abort", abort, { once: true })
    if (signal.aborted) { abort(); return }
    try {
      void read().then(value => finish(null, value), failure => finish(failure instanceof Error ? failure : new Error(String(failure))))
    } catch (failure) {
      finish(failure instanceof Error ? failure : new Error(String(failure)))
    }
  })
}

async function sha256(bytes: Uint8Array): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice().buffer))].map(byte => byte.toString(16).padStart(2, "0")).join("")
}

/**
 * Snapshot and verify the selected portable originals, independently of board
 * layout. This prepares bytes and provenance; browser face loading belongs to
 * the caller. A recorded license is required for every returned font.
 */
export async function prepareBrandFonts(input: BrandBoard, loader: BrandBoardAssetLoader, signal: AbortSignal): Promise<PreparedBrandFont[]> {
  cancelled(signal)
  const board = brandBoardSchema.parse(input), sources = brandBoardFontSources(board)
  if (sources.reduce((total, source) => total + source.asset.bytes, 0) > MAX_HANDOFF_BYTES) throw new Error("Selected fonts exceed the 16 MB handoff limit. Download the originals individually.")
  const licensed = sources.map(source => {
    const { asset } = source, license = asset.license
    if (asset.bytes > MAX_FONT_BYTES) throw new Error(asset.name + " exceeds the 8 MB font limit. Choose a smaller original.")
    if (!license) throw new Error(asset.name + " has no recorded redistribution license. Download that original individually for your own use, or choose a licensed collection font.")
    if (!PINNED_FONT_SOURCE.test(license.sourceUrl)) throw new Error("The saved font source does not match the pinned Google Fonts collection: " + asset.name)
    if (!license.text.toUpperCase().includes("SIL OPEN FONT LICENSE")) throw new Error("The saved font license changed: " + asset.name)
    return { ...source, asset: { ...asset, license }, license }
  })
  const prepared: PreparedBrandFont[] = []
  for (const source of licensed) {
    const { asset, license } = source
    // The loader gets a copy so it cannot change verification metadata.
    const blob = await boundedRead(() => loader(board.assetNamespace, { ...asset, license: { ...license } }), signal, "Font original could not be read in time.")
    cancelled(signal)
    if (blob.size !== asset.bytes) throw new Error("The saved font changed: " + asset.name)
    const buffer = await boundedRead(() => blob.arrayBuffer(), signal, "Font original bytes could not be read in time.")
    cancelled(signal)
    if (buffer.byteLength !== asset.bytes || buffer.byteLength > MAX_FONT_BYTES) throw new Error("The saved font changed: " + asset.name)
    const bytes = new Uint8Array(buffer).slice(), licenseBytes = new TextEncoder().encode(license.text)
    if (await boundedRead(() => sha256(bytes), signal, "Font original hash could not be verified in time.") !== asset.sha256) throw new Error("The saved font changed: " + asset.name)
    cancelled(signal)
    if (await boundedRead(() => sha256(licenseBytes), signal, "Font license hash could not be verified in time.") !== license.sha256) throw new Error("The saved font license changed: " + asset.name)
    cancelled(signal)
    prepared.push({ ...source, bytes: bytes.slice(), licenseFile: "licenses/" + source.role + "-OFL.txt", licenseBytes })
  }
  return prepared
}
