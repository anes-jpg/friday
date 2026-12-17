import { describe, expect, it, vi } from "vitest"
import { strFromU8, unzipSync } from "fflate"
import { newBrandBoard, type BrandBoardAsset } from "../src/lib/brand-board"
import { emptyBrand } from "../src/lib/brand-kit"
import { checkFinishedMockupFiles, exportFinishedMockupSet, prepareMockupArtworkKit, type RealMockupSource } from "../src/lib/brand-mockup-kit"

const source: RealMockupSource = { id: "fixture", title: "Fixture stationery", category: "Stationery", description: "Test template", url: "https://example.com/template", creator: "Fixture", licenseUrl: "https://example.com/license", format: "PSD", instructions: "Replace the design smart object." }

async function original() {
  const blob = new Blob(["<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'><path d='M0 0h1v1z'/></svg>"], { type: "image/svg+xml" })
  const sha256 = [...new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()))].map(value => value.toString(16).padStart(2, "0")).join("")
  const asset: BrandBoardAsset = { id: crypto.randomUUID(), name: "../../client-logo.svg", mime: "image/svg+xml", bytes: blob.size, sha256 }
  return { asset, blob, board: { ...newBrandBoard("project-a"), logo: asset } }
}

describe("real mockup artwork handoff", () => {
  it("packages exact originals and source instructions without unsafe paths, private notes or fonts", async () => {
    const { asset, blob, board } = await original()
    const kit = await prepareMockupArtworkKit({ ...emptyBrand(), name: "Atelier أطلس", board, contacts: "PRIVATE CONTACT", facts: "PRIVATE BUSINESS NOTES" }, board, source, async () => blob, new AbortController().signal)
    const files = unzipSync(new Uint8Array(await kit.arrayBuffer()))
    expect(Object.keys(files).sort()).toEqual(["START-HERE.txt", "artwork/logo.svg", "brand.json", "template-source.json"])
    expect(files["artwork/logo.svg"]).toEqual(new Uint8Array(await blob.arrayBuffer()))
    const manifest = JSON.parse(strFromU8(files["brand.json"])) as { name: string; originals: Array<{ sha256: string; originalName: string }> }
    expect(manifest.name).toBe("Atelier أطلس")
    expect(manifest.originals[0]).toMatchObject({ sha256: asset.sha256, originalName: asset.name })
    const text = Object.values(files).map(value => strFromU8(value)).join("\n")
    expect(text).not.toContain("PRIVATE CONTACT")
    expect(text).not.toContain("PRIVATE BUSINESS NOTES")
    expect(text).toContain(source.url)
    expect(text).toContain("FRIDAY does not edit PSD smart objects")
  })

  it("refuses corrupted bytes and another board's artwork", async () => {
    const { blob, board } = await original()
    const changed = new Blob([new Uint8Array(blob.size)])
    await expect(prepareMockupArtworkKit({ ...emptyBrand(), board }, board, source, async () => changed, new AbortController().signal)).rejects.toThrow(/bytes changed/)
    await expect(prepareMockupArtworkKit({ ...emptyBrand(), board: newBrandBoard("project-b") }, board, source, async () => blob, new AbortController().signal)).rejects.toThrow(/different brand board/)
  })

  it("cancels a pending read promptly and never starts already-cancelled work", async () => {
    const { board } = await original()
    const controller = new AbortController(), loader = vi.fn(() => new Promise<Blob>(() => {}))
    const pending = prepareMockupArtworkKit(emptyBrand(), board, source, loader, controller.signal)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: "AbortError" })
    loader.mockClear()
    await expect(prepareMockupArtworkKit(emptyBrand(), board, source, loader, controller.signal)).rejects.toMatchObject({ name: "AbortError" })
    expect(loader).not.toHaveBeenCalled()
  })

  it("rejects PSDs and overflowing batches before importing files", async () => {
    const { board, asset } = await original()
    expect(() => checkFinishedMockupFiles(board, [new File(["8BPS"], "mockup.psd")])).toThrow(/PSD editor/)
    expect(() => checkFinishedMockupFiles(board, [new File(["zip"], "mockup.zip")])).toThrow(/PSD editor/)
    expect(() => checkFinishedMockupFiles({ ...board, applications: Array.from({ length: 6 }, () => ({ ...asset, id: crypto.randomUUID() })) }, [new File(["png"], "finished.png")])).toThrow(/six application/)
    expect(() => checkFinishedMockupFiles({ ...board, assetImports: 127 }, [new File(["png"], "a.png"), new File(["png"], "b.png")])).toThrow(/storage limit/)
    expect(() => checkFinishedMockupFiles(board, [new File(["png"], "finished.png"), new File(["jpg"], "finished.jpg")])).not.toThrow()
  })

  it("exports finished application originals in order without filename collisions or recompression", async () => {
    const { asset, blob, board } = await original()
    const applications = [{ ...asset, name: "same.svg" }, { ...asset, id: crypto.randomUUID(), name: "same.svg" }]
    const kit = await exportFinishedMockupSet({ ...board, applications }, "Atlas", async () => blob, new AbortController().signal)
    const files = unzipSync(new Uint8Array(await kit.arrayBuffer()))
    expect(Object.keys(files).sort()).toEqual(["README.txt", "applications.json", "images/01-application.svg", "images/02-application.svg"])
    expect(files["images/01-application.svg"]).toEqual(new Uint8Array(await blob.arrayBuffer()))
    expect(files["images/02-application.svg"]).toEqual(files["images/01-application.svg"])
    const manifest = JSON.parse(strFromU8(files["applications.json"])) as { images: Array<{ originalName: string; sha256: string }> }
    expect(manifest.images.map(image => image.originalName)).toEqual(["same.svg", "same.svg"])
    expect(manifest.images.map(image => image.sha256)).toEqual([asset.sha256, asset.sha256])
  })

  it("rejects an oversized finished set before reading any image", async () => {
    const { asset, board } = await original()
    const loader = vi.fn()
    const applications = Array.from({ length: 6 }, () => ({ ...asset, id: crypto.randomUUID(), bytes: 12_000_000 }))
    await expect(exportFinishedMockupSet({ ...board, applications }, "Atlas", loader, new AbortController().signal)).rejects.toThrow(/64 MB/)
    expect(loader).not.toHaveBeenCalled()
  })

  it("exports sparse and reused canvas placements using their exact slot numbers", async () => {
    const { asset, blob, board } = await original()
    const placed = { ...board, applications: [asset], applicationSlots: [asset.id, null, null, asset.id, null, null] }
    const kit = await exportFinishedMockupSet(placed, "Atlas", async () => blob, new AbortController().signal)
    const files = unzipSync(new Uint8Array(await kit.arrayBuffer()))
    expect(Object.keys(files).sort()).toEqual(["README.txt", "applications.json", "images/01-application.svg", "images/04-application.svg"])
    const manifest = JSON.parse(strFromU8(files["applications.json"])) as { images: Array<{ slot: number }> }
    expect(manifest.images.map(image => image.slot)).toEqual([1, 4])
    expect(files["images/01-application.svg"]).toEqual(files["images/04-application.svg"])
    expect(() => checkFinishedMockupFiles({ ...board, applications: [asset], applicationSlots: Array(6).fill(asset.id) }, [new File(["png"], "finished.png")])).toThrow(/six application/)
  })
})
