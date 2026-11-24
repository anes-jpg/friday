import { unzipSync, type UnzipFileInfo } from "fflate"

export const MAX_TEMPLATE_BYTES = 128 * 1024 * 1024
export const MAX_TEMPLATE_TOTAL = 512 * 1024 * 1024
export const MAX_TEMPLATE_COUNT = 24
export interface LocalMockupTemplate {
  id: string
  name: string
  bytes: number
  width: number
  height: number
  depth: number
  sha256: string
}
export interface LocalMockupFile {
  template: LocalMockupTemplate
  blob: Blob
  license?: { name: string; blob: Blob }
}
export function checkMockupSignal(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException("Template operation cancelled", "AbortError")
}
export async function inspectMockupPsd(blob: Blob, name: string, signal?: AbortSignal): Promise<LocalMockupFile> {
  checkMockupSignal(signal)
  if (!/\.psd$/i.test(name) || blob.size < 40 || blob.size > MAX_TEMPLATE_BYTES) throw new Error("Choose a complete PSD file up to 128 MiB.")
  const header = new DataView(await blob.slice(0, 26).arrayBuffer())
  if (header.getUint32(0) !== 0x38425053 || header.getUint16(4) !== 1 || Array.from(new Uint8Array(header.buffer, 6, 6)).some(value => value !== 0)) throw new Error("This is not a supported PSD file. PSB files need an external editor.")
  const channels = header.getUint16(12), height = header.getUint32(14), width = header.getUint32(18), depth = header.getUint16(22)
  if (channels < 1 || channels > 56 || !width || !height || width > 30000 || height > 30000 || width * height > 64_000_000 || ![1, 8, 16, 32].includes(depth) || ![0, 1, 2, 3, 4, 7, 8, 9].includes(header.getUint16(24))) throw new Error("This PSD has unsupported dimensions, channels or color data. Keep scenes under 64 megapixels.")
  let offset = 26
  for (let section = 0; section < 3; section++) {
    checkMockupSignal(signal)
    if (offset + 4 > blob.size) throw new Error("The PSD is incomplete. Import the original download again.")
    const size = new DataView(await blob.slice(offset, offset + 4).arrayBuffer()).getUint32(0)
    offset += 4 + size
  }
  if (offset + 2 >= blob.size || new DataView(await blob.slice(offset, offset + 2).arrayBuffer()).getUint16(0) > 3) throw new Error("The PSD is incomplete or has unsupported image compression.")
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer())
  checkMockupSignal(signal)
  const sha256 = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("")
  return { blob, template: { id: sha256, sha256, name: name.split(/[\\/]/).at(-1) || "mockup.psd", bytes: blob.size, width, height, depth } }
}

export function extractMockupArchive(bytes: Uint8Array): Array<{ name: string; blob: Blob; license?: { name: string; blob: Blob } }> {
  if (bytes.length > 256 * 1024 * 1024) throw new Error("Keep each template ZIP under 256 MiB.")
  const entries: UnzipFileInfo[] = [], names = new Set<string>()
  let count = 0, total = 0
  unzipSync(bytes, { filter: entry => {
    count++
    if (count > 128) throw new Error("A template archive can contain at most 128 entries.")
    const name = entry.name.replaceAll("\\", "/")
    if (name.startsWith("/") || /^[a-z]:/i.test(name) || name.includes("\0") || name.split("/").includes("..") || names.has(name)) throw new Error("The template ZIP contains unsafe or duplicate paths.")
    names.add(name)
    if (/\.psd$/i.test(name)) {
      total += entry.originalSize
      if (entries.length >= MAX_TEMPLATE_COUNT || entry.originalSize < 40 || entry.originalSize > MAX_TEMPLATE_BYTES || total > MAX_TEMPLATE_TOTAL) throw new Error("Import at most 24 PSDs, 128 MiB each and 512 MiB in total.")
      if (![0, 8].includes(entry.compression)) throw new Error("This ZIP compression needs an external extractor.")
      entries.push(entry)
    }
    return false
  } })
  if (!entries.length) throw new Error("This ZIP contains no PSD templates.")
  let license: { name: string; blob: Blob } | undefined
  let foundLicense = false
  const licenses = unzipSync(bytes, { filter: entry => {
    if (foundLicense || !/(?:^|[/\\])licen[cs]e(?:[ ._-][^/\\]*)?\.(?:txt|pdf)$/i.test(entry.name) || entry.originalSize > 2 * 1024 * 1024) return false
    foundLicense = true
    return true
  } })
  const licenseEntry = Object.entries(licenses)[0]
  if (licenseEntry) license = { name: licenseEntry[0].split(/[\\/]/).at(-1) || "license.txt", blob: new Blob([licenseEntry[1].slice().buffer]) }
  return entries.map(entry => {
    const data = unzipSync(bytes, { filter: candidate => candidate.name === entry.name })[entry.name]
    if (!data || data.length !== entry.originalSize) throw new Error("An extracted PSD is incomplete. Download the original archive again.")
    return { name: entry.name, blob: new Blob([data.slice().buffer], { type: "image/vnd.adobe.photoshop" }), license }
  })
}
