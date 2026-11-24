import { describe, expect, it } from "vitest"
import { strToU8, unzipSync, zipSync } from "fflate"
import { extractMockupArchive, inspectMockupPsd, MAX_TEMPLATE_BYTES, MAX_TEMPLATE_COUNT } from "../src/lib/mockup-template-files"
import { prepareMockupArtworkKit, exportFinishedMockupSet } from "../src/lib/brand-mockup-kit"
import { newBrandBoard, type BrandBoardAsset } from "../src/lib/brand-board"
import { emptyBrand } from "../src/lib/brand-kit"
import { REAL_MOCKUP_SOURCES } from "../src/lib/brand-mockup-sources"

function psd(marker = 1) {
  const bytes = new Uint8Array(43), header = new DataView(bytes.buffer)
  header.setUint32(0, 0x38425053); header.setUint16(4, 1); header.setUint16(12, 3)
  header.setUint32(14, 1); header.setUint32(18, 1); header.setUint16(22, 8); header.setUint16(24, 3)
  bytes[40] = marker
  return bytes
}
const blob = (bytes: Uint8Array) => new Blob([bytes.slice().buffer])

async function branded() {
  const original = new Blob(["<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'><path d='M0 0h1v1z'/></svg>"], { type: "image/svg+xml" })
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await original.arrayBuffer())), value => value.toString(16).padStart(2, "0")).join("")
  const asset: BrandBoardAsset = { id: crypto.randomUUID(), name: "original.svg", mime: "image/svg+xml", bytes: original.size, sha256 }
  const board = { ...newBrandBoard("project-a"), logo: asset }
  return { original, asset, board, brand: { ...emptyBrand(), name: "Atelier Atlas", board, contacts: "PRIVATE CONTACT", facts: "PRIVATE NOTES" } }
}

describe("local PSD mockup templates", () => {
  it("keeps exact PSD bytes and dimensions with a stable content identity", async () => {
    const bytes = psd(), file = await inspectMockupPsd(blob(bytes), "download/card.psd")
    expect(file.template).toMatchObject({ name: "card.psd", width: 1, height: 1, depth: 8, bytes: 43 })
    expect(file.template.sha256).toMatch(/^[a-f0-9]{64}$/)
    expect(file.template.id).toBe(file.template.sha256)
    expect(new Uint8Array(await file.blob.arrayBuffer())).toEqual(bytes)
    expect((await inspectMockupPsd(blob(bytes), "renamed.psd")).template.id).toBe(file.template.id)
  })
  it("refuses incomplete, renamed, PSB and implausibly large PSDs", async () => {
    await expect(inspectMockupPsd(blob(psd()), "renamed.exe")).rejects.toThrow("complete PSD")
    await expect(inspectMockupPsd(blob(psd().slice(0, 38)), "short.psd")).rejects.toThrow("complete PSD")
    const psb = psd(); new DataView(psb.buffer).setUint16(4, 2)
    await expect(inspectMockupPsd(blob(psb), "large.psd")).rejects.toThrow("PSB")
    const badSection = psd(); new DataView(badSection.buffer).setUint32(26, 100000)
    await expect(inspectMockupPsd(blob(badSection), "broken.psd")).rejects.toThrow("incomplete")
    const huge = psd(); new DataView(huge.buffer).setUint32(18, 30000); new DataView(huge.buffer).setUint32(14, 30000)
    await expect(inspectMockupPsd(blob(huge), "huge.psd")).rejects.toThrow("64 megapixels")
  })
  it("extracts all five scenes, preserves the license and ignores unrelated files", async () => {
    const files: Record<string, Uint8Array> = { "collection/license.pdf": strToU8("%PDF-1.7 source license"), "collection/preview.jpg": strToU8("preview"), "collection/run.exe": strToU8("do not run") }
    for (let index = 1; index <= 5; index++) files["collection/card-" + index + ".psd"] = psd(index)
    const extracted = extractMockupArchive(zipSync(files))
    expect(extracted).toHaveLength(5)
    for (const [index, item] of extracted.entries()) {
      expect(item.name).toBe("collection/card-" + (index + 1) + ".psd")
      expect(new Uint8Array(await item.blob.arrayBuffer())).toEqual(psd(index + 1))
      expect(await item.license?.blob.text()).toBe("%PDF-1.7 source license")
    }
  })
  it.each(["../escape.psd", "/absolute.psd", "C:/drive.psd", "folder/../../escape.psd", "folder\\..\\escape.psd"])("rejects an unsafe ZIP path: %s", name => {
    expect(() => extractMockupArchive(zipSync({ [name]: psd() }))).toThrow("unsafe")
  })
  it("refuses empty, truncated and excessively large collections before extracting", () => {
    expect(() => extractMockupArchive(zipSync({ "readme.txt": strToU8("No PSD") }))).toThrow("no PSD")
    expect(() => extractMockupArchive(zipSync({ "card.psd": psd() }).slice(0, 35))).toThrow()
    const many = Object.fromEntries(Array.from({ length: MAX_TEMPLATE_COUNT + 1 }, (_, index) => [index + ".psd", psd()]))
    expect(() => extractMockupArchive(zipSync(many))).toThrow("24 PSDs")
    const oversized = zipSync({ "card.psd": psd() }), view = new DataView(oversized.buffer)
    for (let offset = 0; offset <= oversized.length - 46; offset++) if (view.getUint32(offset, true) === 0x02014b50) { view.setUint32(offset + 24, MAX_TEMPLATE_BYTES + 1, true); break }
    expect(() => extractMockupArchive(oversized)).toThrow("128 MiB")
  })
  it("honors cancellation before reading a PSD", async () => {
    const controller = new AbortController(); controller.abort()
    await expect(inspectMockupPsd(blob(psd()), "card.psd", controller.signal)).rejects.toMatchObject({ name: "AbortError" })
  })
  it("pairs a local original and license with brand artwork without private notes", async () => {
    const { original, board, brand } = await branded()
    const local = { ...await inspectMockupPsd(blob(psd()), "../../../card.psd"), license: { name: "license.txt", blob: new Blob(["Creator terms"]) } }
    const output = await prepareMockupArtworkKit(brand, board, REAL_MOCKUP_SOURCES[0], async () => original, new AbortController().signal, local)
    const files = unzipSync(new Uint8Array(await output.arrayBuffer()))
    expect(Object.keys(files).sort()).toEqual(["START-HERE.txt", "artwork/logo.svg", "brand.json", "template-source.json", "template/LICENSE.txt", "template/mockup.psd"].sort())
    expect(files["template/mockup.psd"]).toEqual(psd())
    expect(files["artwork/logo.svg"]).toEqual(new Uint8Array(await original.arrayBuffer()))
    const notes = new TextDecoder().decode(files["START-HERE.txt"])
    expect(notes).toContain("FOR YOUR OWN EDITING")
    expect(notes).toContain("does not edit PSD smart objects")
    expect(notes).not.toContain("template is not included")
    const allText = Object.values(files).map(value => new TextDecoder().decode(value)).join("\n")
    expect(allText).not.toContain("PRIVATE CONTACT"); expect(allText).not.toContain("PRIVATE NOTES")
    const manifest = JSON.parse(new TextDecoder().decode(files["template-source.json"])) as { sha256: string; kind: string }
    expect(manifest).toMatchObject({ sha256: local.template.sha256, kind: "local-working-copy" })
  })
  it("rejects changed PSD bytes and keeps source templates out of client exports", async () => {
    const { original, asset, board, brand } = await branded(), local = await inspectMockupPsd(blob(psd()), "card.psd")
    await expect(prepareMockupArtworkKit(brand, board, REAL_MOCKUP_SOURCES[0], async () => original, new AbortController().signal, { ...local, blob: blob(psd(2)) })).rejects.toThrow("bytes changed")
    const output = await exportFinishedMockupSet({ ...board, applications: [asset] }, brand.name, async () => original, new AbortController().signal)
    expect(Object.keys(unzipSync(new Uint8Array(await output.arrayBuffer()))).some(name => /\.psd$/i.test(name))).toBe(false)
  })
})
