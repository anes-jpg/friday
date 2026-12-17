import { afterEach, describe, expect, it, vi } from "vitest"
import { newBrandBoard, type BrandBoard, type BrandBoardAsset } from "../src/lib/brand-board"
import { prepareBrandFonts } from "../src/lib/brand-font-preparation"
import { FONT_LIBRARY_COMMIT } from "../src/lib/font-library"

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

async function hash(bytes: Uint8Array): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice().buffer))].map(byte => byte.toString(16).padStart(2, "0")).join("")
}

async function fixture() {
  const blob = new Blob(["font original"], { type: "font/ttf" }), bytes = new Uint8Array(await blob.arrayBuffer())
  const text = "SIL OPEN FONT LICENSE Version 1.1"
  const asset: BrandBoardAsset = { id: crypto.randomUUID(), name: "Amiri-Regular.ttf", mime: "font/ttf", bytes: blob.size, sha256: await hash(bytes), license: { spdx: "OFL-1.1", text, sha256: await hash(new TextEncoder().encode(text)), sourceUrl: "https://github.com/google/fonts/tree/" + FONT_LIBRARY_COMMIT + "/ofl/amiri", commit: FONT_LIBRARY_COMMIT } }
  const board: BrandBoard = { ...newBrandBoard("owned-project"), layout: "campaign", font: "custom", customFont: asset, supportingFont: { ...asset, id: crypto.randomUUID(), license: { ...asset.license! } } }
  return { board, blob, bytes, asset }
}

class ControlledFontBlob extends Blob {
  constructor(parts: BlobPart[], private readonly read: () => Promise<ArrayBuffer>) { super(parts, { type: "font/ttf" }) }
  override arrayBuffer(): Promise<ArrayBuffer> { return this.read() }
}

function stallHash(callNumber: number): { entered: Promise<void>; finish: () => void } {
  const digest = crypto.subtle.digest.bind(crypto.subtle)
  let enter: () => void = () => undefined, finish: (value: ArrayBuffer) => void = () => undefined, calls = 0
  const entered = new Promise<void>(resolve => { enter = resolve })
  vi.spyOn(crypto.subtle, "digest").mockImplementation((algorithm, data) => {
    calls += 1
    if (calls !== callNumber) return digest(algorithm, data)
    return new Promise<ArrayBuffer>(resolve => { finish = resolve; enter() })
  })
  return { entered, finish: () => finish(new ArrayBuffer(32)) }
}

describe("shared prepared brand font verification", () => {
  it("prepares exact primary and supporting originals independently of board layout", async () => {
    const { board, blob, bytes } = await fixture(), loader = vi.fn(async (_namespace: string, _asset: BrandBoardAsset) => blob)
    const fonts = await prepareBrandFonts(board, loader, new AbortController().signal)
    expect(fonts).toHaveLength(2)
    expect(fonts.map(font => [font.role, font.file, font.licenseFile])).toEqual([
      ["primary", "fonts/primary.ttf", "licenses/primary-OFL.txt"],
      ["supporting", "fonts/supporting.ttf", "licenses/supporting-OFL.txt"],
    ])
    expect(fonts[0].family).toBe("Amiri-Regular")
    expect(fonts[1].family).toBe("BrandSupporting_" + board.supportingFont?.id.replaceAll("-", ""))
    for (const font of fonts) {
      expect(font.bytes).toEqual(bytes)
      expect(font.licenseBytes).toEqual(new TextEncoder().encode(font.license.text))
      expect(font.asset.license).toEqual(font.license)
      expect(font.css).toContain('src: url("./' + font.file + '") format("truetype")')
    }
    expect(fonts[0].asset).not.toBe(board.customFont)
    expect(fonts[0].license).not.toBe(board.customFont?.license)
    expect(fonts[0].bytes).not.toBe(fonts[1].bytes)
    expect(loader).toHaveBeenCalledTimes(2)
    expect(loader.mock.calls[0][0]).toBe(board.assetNamespace)
  })

  it("returns no originals for a system-only board without reading assets", async () => {
    const loader = vi.fn()
    await expect(prepareBrandFonts(newBrandBoard("owned-project"), loader, new AbortController().signal)).resolves.toEqual([])
    expect(loader).not.toHaveBeenCalled()
  })

  it("excludes a retained custom original when a system primary is selected", async () => {
    const { board, blob } = await fixture()
    board.font = "Arial"
    const loader = vi.fn(async (_namespace: string, _asset: BrandBoardAsset) => blob)
    const fonts = await prepareBrandFonts(board, loader, new AbortController().signal)
    expect(fonts.map(font => font.role)).toEqual(["supporting"])
    expect(loader).toHaveBeenCalledTimes(1)
    expect(loader.mock.calls[0][1].id).toBe(board.supportingFont?.id)
  })

  it("rejects any missing license before reading either selected original", async () => {
    const { board } = await fixture(), loader = vi.fn()
    board.supportingFont = { ...board.supportingFont!, license: undefined }
    await expect(prepareBrandFonts(board, loader, new AbortController().signal)).rejects.toThrow("no recorded redistribution license")
    expect(loader).not.toHaveBeenCalled()
  })

  it.each([
    "https://example.com/fonts/amiri",
    "https://github.com/google/fonts/tree/main/ofl/amiri",
    "https://github.com/google/fonts/tree/" + FONT_LIBRARY_COMMIT + "/ofl/amiri?raw=1",
    "https://github.com/google/fonts/tree/" + FONT_LIBRARY_COMMIT + "/ofl/amiri/",
    "https://github.com/google/fonts/tree/" + FONT_LIBRARY_COMMIT + "/ofl/../amiri",
  ])("rejects an unpinned or noncanonical font source before reads: %s", async sourceUrl => {
    const { board } = await fixture(), loader = vi.fn()
    board.supportingFont!.license!.sourceUrl = sourceUrl
    await expect(prepareBrandFonts(board, loader, new AbortController().signal)).rejects.toThrow("pinned Google Fonts")
    expect(loader).not.toHaveBeenCalled()
  })

  it("rejects individual and combined size limits before any asset reads", async () => {
    const { board } = await fixture(), loader = vi.fn()
    board.customFont!.bytes = 8_000_001
    await expect(prepareBrandFonts(board, loader, new AbortController().signal)).rejects.toThrow("8 MB")
    board.supportingFont!.bytes = 8_000_001
    await expect(prepareBrandFonts(board, loader, new AbortController().signal)).rejects.toThrow("16 MB")
    expect(loader).not.toHaveBeenCalled()
  })

  it("checks font byte size, exact font hash, and exact license hash", async () => {
    const { board, blob } = await fixture()
    const read = vi.fn(async () => new ArrayBuffer(0))
    await expect(prepareBrandFonts(board, async () => new ControlledFontBlob(["x"], read), new AbortController().signal)).rejects.toThrow("font changed")
    expect(read).not.toHaveBeenCalled()
    await expect(prepareBrandFonts(board, async () => new Blob(["Font original"]), new AbortController().signal)).rejects.toThrow("font changed")
    board.customFont!.license!.text += " changed"
    await expect(prepareBrandFonts(board, async () => blob, new AbortController().signal)).rejects.toThrow("font license changed")
    board.customFont!.license!.text = "No license marker"
    await expect(prepareBrandFonts(board, async () => blob, new AbortController().signal)).rejects.toThrow("font license changed")
  })

  it.each([0, 8_000_001])("rejects an unexpected %i-byte arrayBuffer before allocating a copy", async length => {
    const { board, bytes } = await fixture(), buffer = new ArrayBuffer(length)
    const slice = vi.spyOn(Uint8Array.prototype, "slice")
    await expect(prepareBrandFonts(board, async () => new ControlledFontBlob([bytes], async () => buffer), new AbortController().signal)).rejects.toThrow("font changed")
    expect(slice.mock.contexts.some(value => value instanceof Uint8Array && value.buffer === buffer)).toBe(false)
  })

  it("snapshots namespace, both role selections and licenses before the first await", async () => {
    const { board, blob } = await fixture(), original = JSON.parse(JSON.stringify(board)) as BrandBoard
    let finish: () => void = () => undefined
    const gate = new Promise<void>(resolve => { finish = resolve })
    const loader = vi.fn(async (_namespace: string, _asset: BrandBoardAsset) => { await gate; return blob })
    const pending = prepareBrandFonts(board, loader, new AbortController().signal)
    board.assetNamespace = crypto.randomUUID()
    for (const asset of [board.customFont!, board.supportingFont!]) {
      asset.id = crypto.randomUUID(); asset.name = "changed.ttf"; asset.sha256 = "0".repeat(64)
      asset.license!.text = "changed"; asset.license!.sourceUrl = "https://example.com/changed"
    }
    finish()
    const fonts = await pending
    expect(fonts[0].asset).toEqual(original.customFont)
    expect(fonts[1].asset).toEqual(original.supportingFont)
    expect(loader.mock.calls.map(call => call[0])).toEqual([original.assetNamespace, original.assetNamespace])
  })

  it("does not let the loader mutate verification metadata", async () => {
    const { board, blob, asset } = await fixture()
    const fonts = await prepareBrandFonts(board, async (_namespace, selected) => {
      selected.sha256 = "0".repeat(64); selected.name = "changed.ttf"; selected.license!.text = "changed"
      return blob
    }, new AbortController().signal)
    expect(fonts[0].asset.name).toBe(asset.name)
    expect(fonts[0].asset.sha256).toBe(asset.sha256)
    expect(fonts[0].license.text).toBe(asset.license?.text)
  })

  it("copies borrowed buffers before asynchronous hashing can expose later mutations", async () => {
    const { board, bytes } = await fixture(), borrowed = bytes.slice()
    board.supportingFont = undefined
    const digest = crypto.subtle.digest.bind(crypto.subtle)
    vi.spyOn(crypto.subtle, "digest").mockImplementation((algorithm, data) => {
      borrowed.fill(0)
      return digest(algorithm, data)
    })
    const fonts = await prepareBrandFonts(board, async () => new ControlledFontBlob([bytes], async () => borrowed.buffer), new AbortController().signal)
    expect(borrowed).not.toEqual(bytes)
    expect(fonts[0].bytes).toEqual(bytes)
  })

  it("does not start a loader for an already aborted request", async () => {
    const { board } = await fixture(), loader = vi.fn(), controller = new AbortController()
    controller.abort()
    await expect(prepareBrandFonts(board, loader, controller.signal)).rejects.toMatchObject({ name: "AbortError" })
    expect(loader).not.toHaveBeenCalled()
  })

  it("cancels a pending blob read and ignores its late completion", async () => {
    const { board, blob } = await fixture(), controller = new AbortController()
    let finish: (value: Blob) => void = () => undefined
    const loader = vi.fn(() => new Promise<Blob>(resolve => { finish = resolve }))
    const pending = prepareBrandFonts(board, loader, controller.signal)
    const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" })
    controller.abort(); await rejected
    finish(blob); await Promise.resolve()
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it("cancels a pending byte read and never starts the next role after late completion", async () => {
    const { board, bytes } = await fixture(), controller = new AbortController()
    let finish: (value: ArrayBuffer) => void = () => undefined
    const read = vi.fn(() => new Promise<ArrayBuffer>(resolve => { finish = resolve }))
    const loader = vi.fn(async () => new ControlledFontBlob([bytes], read))
    const pending = prepareBrandFonts(board, loader, controller.signal)
    const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" })
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1))
    controller.abort(); await rejected
    finish(bytes.slice().buffer); await Promise.resolve()
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it("bounds a stalled blob read", async () => {
    const { board } = await fixture()
    vi.useFakeTimers()
    const pending = prepareBrandFonts(board, () => new Promise<Blob>(() => {}), new AbortController().signal)
    const rejected = expect(pending).rejects.toThrow("Font original could not be read in time")
    await vi.advanceTimersByTimeAsync(15_001); await rejected
  })

  it("bounds a stalled arrayBuffer read separately from its resolved blob", async () => {
    const { board, bytes } = await fixture()
    vi.useFakeTimers()
    const read = vi.fn(() => new Promise<ArrayBuffer>(() => {}))
    const pending = prepareBrandFonts(board, async () => new ControlledFontBlob([bytes], read), new AbortController().signal)
    const rejected = expect(pending).rejects.toThrow("Font original bytes could not be read in time")
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1))
    await vi.advanceTimersByTimeAsync(15_001); await rejected
  })

  it.each([[1, "font"], [2, "license"]] as const)("cancels digest %i (%s) and ignores late completion", async callNumber => {
    const { board, blob } = await fixture(), controller = new AbortController(), stalled = stallHash(callNumber)
    const loader = vi.fn(async () => blob)
    const pending = prepareBrandFonts(board, loader, controller.signal)
    const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" })
    await stalled.entered
    controller.abort(); await rejected
    stalled.finish(); await Promise.resolve(); await Promise.resolve()
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it.each([[1, "font"], [2, "license"]] as const)("bounds stalled digest %i (%s)", async callNumber => {
    const { board, blob } = await fixture()
    vi.useFakeTimers()
    const stalled = stallHash(callNumber), loader = vi.fn(async () => blob)
    const pending = prepareBrandFonts(board, loader, new AbortController().signal)
    const rejected = expect(pending).rejects.toThrow(callNumber === 1 ? "Font original hash could not be verified in time" : "Font license hash could not be verified in time")
    await stalled.entered
    await vi.advanceTimersByTimeAsync(15_001); await rejected
    stalled.finish(); await Promise.resolve(); await Promise.resolve()
    expect(loader).toHaveBeenCalledTimes(1)
  })
})
