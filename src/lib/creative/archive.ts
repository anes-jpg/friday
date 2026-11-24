import { strToU8, strFromU8, zipSync, unzipSync } from "fflate"
import { getAsset, putAsset } from "./storage"
import { parseCreative, type CreativeDocument } from "./schema"
export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob), link = document.createElement("a")
  link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
export async function creativeArchive(doc: CreativeDocument): Promise<Blob> {
  const files: Record<string, Uint8Array> = { "creative.json": strToU8(JSON.stringify(parseCreative(doc), null, 2)) }
  let total = files["creative.json"].length
  for (const asset of doc.assets) {
    const blob = await getAsset(doc.id, asset.id, asset.mime); total += blob.size
    if (total > 64_000_000) throw new Error("Package exceeds 64 MB; export fewer assets")
    files[`assets/${asset.id}`] = new Uint8Array(await blob.arrayBuffer())
  }
  return new Blob([zipSync(files, { level: 0 }).slice().buffer as ArrayBuffer], { type: "application/zip" })
}
export function readCreativeArchive(bytes: Uint8Array): { document: CreativeDocument; files: Record<string, Uint8Array> } {
  if (bytes.length > 64_000_000) throw new Error("Package exceeds 64 MB")
  let total = 0, count = 0
  const names = new Set<string>()
  const files = unzipSync(bytes, { filter: file => {
    if (++count > 130 || names.has(file.name)) throw new Error("Package has duplicate or excessive entries")
    names.add(file.name)
    if (file.name !== "creative.json" && !/^assets\/[0-9a-f-]{36}$/i.test(file.name)) throw new Error("Unexpected path in creative package")
    total += file.originalSize
    if (file.originalSize > 32_000_000 || total > 64_000_000) throw new Error("Package expands beyond the asset limit")
    return true
  } })
  if (!files["creative.json"] || files["creative.json"].length > 2_000_000) throw new Error("Package needs a bounded creative.json")
  const document = parseCreative(JSON.parse(strFromU8(files["creative.json"])))
  for (const asset of document.assets) if (files[`assets/${asset.id}`]?.length !== asset.bytes) throw new Error(`Missing or damaged asset: ${asset.name}`)
  return { document, files }
}
export async function importCreativeArchive(file: File): Promise<CreativeDocument> {
  const { document, files } = readCreativeArchive(new Uint8Array(await file.arrayBuffer()))
  const imported = { ...document, workflow: undefined, id: crypto.randomUUID(), projectId: undefined, revision: 0, name: `${document.name.slice(0, 108)} (imported)` }
  for (const asset of imported.assets) await putAsset(imported.id, asset.id, new Blob([files[`assets/${asset.id}`].slice().buffer as ArrayBuffer], { type: asset.mime }))
  return parseCreative(imported)
}
