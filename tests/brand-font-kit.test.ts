import { describe, expect, it, vi } from "vitest"
import { strFromU8, unzipSync } from "fflate"
import { newBrandBoard, type BrandBoardAsset } from "../src/lib/brand-board"
import { exportBrandFontKit } from "../src/lib/brand-font-kit"
import { FONT_LIBRARY_COMMIT } from "../src/lib/font-library"

async function fixture() {
  const blob = new Blob(["font original"], { type: "font/ttf" }), text = "SIL OPEN FONT LICENSE Version 1.1"
  const hash = async (data: ArrayBuffer) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))].map(byte => byte.toString(16).padStart(2, "0")).join("")
  const asset: BrandBoardAsset = { id: crypto.randomUUID(), name: 'Type "sample".ttf', mime: "font/ttf", bytes: blob.size, sha256: await hash(await blob.arrayBuffer()), license: { spdx: "OFL-1.1", text, sha256: await hash(new TextEncoder().encode(text).buffer), sourceUrl: `https://github.com/google/fonts/tree/${FONT_LIBRARY_COMMIT}/ofl/amiri`, commit: FONT_LIBRARY_COMMIT } }
  const board = { ...newBrandBoard("owned-project"), font: "custom" as const, customFont: asset, supportingFont: { ...asset, id: crypto.randomUUID() } }
  return { board, blob, asset }
}

describe("portable licensed brand font handoff", () => {
  it("retains both originals and matching family declarations with license hashes", async () => {
    const { board, blob, asset } = await fixture()
    const kit = unzipSync(new Uint8Array(await (await exportBrandFontKit(board, async () => blob, new AbortController().signal)).arrayBuffer()))
    expect(kit["fonts/primary.ttf"]).toEqual(new Uint8Array(await blob.arrayBuffer()))
    expect(kit["fonts/supporting.ttf"]).toEqual(kit["fonts/primary.ttf"])
    expect(strFromU8(kit["licenses/primary-OFL.txt"])).toBe(asset.license?.text)
    const faces = strFromU8(kit["font-faces.css"]), tokens = strFromU8(kit["brand-theme.css"])
    expect(faces).toContain('font-family: "Type \\"sample\\"";')
    expect(tokens).toContain('--font-brand: "Type \\"sample\\""')
    expect(faces).toContain('src: url("./fonts/primary.ttf") format("truetype")')
    const manifest = JSON.parse(strFromU8(kit["font-manifest.json"])) as { originals: Array<{ sha256: string; license: { sha256: string } }> }
    expect(manifest.originals).toHaveLength(2)
    expect(manifest.originals[0]).toMatchObject({ sha256: asset.sha256, license: { sha256: asset.license?.sha256 } })
  })
  it("preserves the legacy archive inventory and exact original/license contents", async () => {
    const { board, blob, asset } = await fixture()
    const files = unzipSync(new Uint8Array(await (await exportBrandFontKit(board, async () => blob, new AbortController().signal)).arrayBuffer()))
    expect(Object.keys(files).sort()).toEqual(["README.txt", "brand-theme.css", "brand-tokens.json", "font-faces.css", "font-manifest.json", "fonts/primary.ttf", "fonts/supporting.ttf", "licenses/primary-OFL.txt", "licenses/supporting-OFL.txt"])
    expect(files["fonts/primary.ttf"]).toEqual(new Uint8Array(await blob.arrayBuffer()))
    expect(files["fonts/supporting.ttf"]).toEqual(files["fonts/primary.ttf"])
    expect(strFromU8(files["licenses/primary-OFL.txt"])).toBe(asset.license?.text)
    expect(files["licenses/supporting-OFL.txt"]).toEqual(files["licenses/primary-OFL.txt"])
    expect(JSON.parse(strFromU8(files["font-manifest.json"]))).toEqual({
      version: 1,
      originals: (["primary", "supporting"] as const).map(role => ({
        role, family: role === "primary" ? 'Type "sample"' : "BrandSupporting_" + board.supportingFont.id.replaceAll("-", ""),
        file: "fonts/" + role + ".ttf", originalName: asset.name, bytes: asset.bytes, sha256: asset.sha256,
        license: { file: "licenses/" + role + "-OFL.txt", spdx: asset.license?.spdx, sha256: asset.license?.sha256, sourceUrl: asset.license?.sourceUrl, commit: FONT_LIBRARY_COMMIT },
      })),
    })
    expect(strFromU8(files["README.txt"])).toBe("BRAND FONT KIT\n\nExact selected font originals and their verified SIL Open Font Licenses. Original names and hashes are in font-manifest.json. Keep each license with the corresponding font when sharing.\n\nLoad font-faces.css before your styles and use the families recorded in brand-tokens.json. brand-theme.css contains Tailwind theme tokens; adapt them to your actual stack. Bundled/system fonts selected outside this collection are not included.\n\nNo logos, contact details, business notes or PSD templates are included.\n")
  })
  it("rejects unlicensed originals before reading any files", async () => {
    const { board } = await fixture(), loader = vi.fn()
    board.supportingFont = { ...board.supportingFont, license: undefined }
    await expect(exportBrandFontKit(board, loader, new AbortController().signal)).rejects.toThrow("no recorded redistribution license")
    expect(loader).not.toHaveBeenCalled()
  })
  it("rejects font corruption and changed license text", async () => {
    const { board, blob } = await fixture()
    await expect(exportBrandFontKit(board, async () => new Blob(["changed"]), new AbortController().signal)).rejects.toThrow("font changed")
    board.customFont.license = { ...board.customFont.license!, text: "Changed license" }
    await expect(exportBrandFontKit(board, async () => blob, new AbortController().signal)).rejects.toThrow("license changed")
  })
  it("cancels a stalled read without waiting for native completion", async () => {
    const { board } = await fixture(), controller = new AbortController()
    const pending = exportBrandFontKit(board, () => new Promise(() => {}), controller.signal)
    const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" })
    controller.abort(); await rejected
  })
  it("freezes the selected fonts before async original reads", async () => {
    const { board, blob } = await fixture()
    let finish: () => void = () => undefined
    const gate = new Promise<void>(resolve => { finish = resolve })
    const pending = exportBrandFontKit(board, async () => { await gate; return blob }, new AbortController().signal)
    board.customFont.name = "Later name.ttf"
    finish()
    const files = unzipSync(new Uint8Array(await (await pending).arrayBuffer()))
    expect(strFromU8(files["font-manifest.json"])).not.toContain("Later name")
  })
})
