import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { previewLibraryFont } from "../src/lib/font-preview"
import { FONT_LIBRARY_COMMIT, readLibraryFont, type LibraryFamily } from "../src/lib/font-library"

vi.mock("../src/lib/font-library", async importOriginal => {
  const original = await importOriginal<typeof import("../src/lib/font-library")>()
  return { ...original, readLibraryFont: vi.fn() }
})
const font = { family: "Amiri", fullName: "Amiri Regular", style: "Regular", file: "ofl/amiri/Regular.ttf", bytes: 4, sha256: "0".repeat(64) }
const family: LibraryFamily = { id: "amiri", name: "Amiri", category: "SERIF", subsets: ["latin", "arabic"], license: "ofl/amiri/OFL.txt", licenseSha256: "0".repeat(64), fonts: [font] }
let loadFace: (face: FontFace) => Promise<FontFace>
const faces = new Set<FontFace>(), add = vi.fn((face: FontFace) => faces.add(face)), remove = vi.fn((face: FontFace) => faces.delete(face))
function canvas() {
  const context = { fillStyle: "", font: "", textBaseline: "", textAlign: "", direction: "", fillText: vi.fn(), clearRect: vi.fn() }
  return { context, element: { width: 1, height: 1, getContext: () => context } as unknown as HTMLCanvasElement }
}
beforeEach(() => {
  faces.clear(); add.mockClear(); remove.mockClear(); loadFace = async face => face
  vi.stubGlobal("document", { fonts: { add, delete: remove } })
  vi.stubGlobal("getComputedStyle", () => ({ color: "rgb(245, 245, 245)" }))
  vi.stubGlobal("FontFace", class { family: string; constructor(name: string) { this.family = name } load() { return loadFace(this as unknown as FontFace) } })
  vi.mocked(readLibraryFont).mockResolvedValue({ file: new File(["font"], "Regular.ttf", { type: "font/ttf" }), typeface: "Amiri", license: { spdx: "OFL-1.1", text: "SIL OPEN FONT LICENSE", sha256: "0".repeat(64), sourceUrl: "https://github.com/google/fonts", commit: FONT_LIBRARY_COMMIT } })
})
afterEach(() => { vi.resetAllMocks(); vi.unstubAllGlobals() })

describe("temporary font specimens", () => {
  it("renders Latin and Arabic in the selected face and disposes it exactly once", async () => {
    const { element, context } = canvas(), controller = new AbortController()
    const dispose = await previewLibraryFont(element, family, font, controller.signal)
    expect(element.width).toBe(640); expect(element.height).toBe(208)
    expect(context.fillText).toHaveBeenCalledTimes(3)
    expect(context.fillText.mock.calls[2][0]).toContain("هوية")
    expect(context.direction).toBe("rtl")
    expect(context.font).toContain("FridayFontPreview_")
    expect(faces.size).toBe(1)
    dispose(); controller.abort(); dispose()
    expect(faces.size).toBe(0); expect(remove).toHaveBeenCalledTimes(1)
    expect(context.clearRect).toHaveBeenCalledWith(0, 0, 640, 208)
  })
  it("limits the specimen to verified script coverage", async () => {
    const { element, context } = canvas()
    const dispose = await previewLibraryFont(element, { ...family, subsets: ["latin"] }, font, new AbortController().signal)
    expect(element.height).toBe(144)
    expect(context.fillText).toHaveBeenCalledTimes(2)
    expect(context.direction).toBe("ltr")
    dispose()
  })
  it("cleans a ready specimen immediately when its request is aborted", async () => {
    const { element, context } = canvas(), controller = new AbortController()
    await previewLibraryFont(element, family, font, controller.signal)
    controller.abort()
    expect(faces.size).toBe(0); expect(context.clearRect).toHaveBeenCalledTimes(1)
  })
  it("does not register a late decoded font after cancellation", async () => {
    const { element } = canvas(), controller = new AbortController()
    let finish: (value: FontFace) => void = () => undefined
    let pendingFace: FontFace | undefined
    loadFace = face => { pendingFace = face; return new Promise(resolve => { finish = resolve }) }
    const preview = previewLibraryFont(element, family, font, controller.signal)
    const rejected = expect(preview).rejects.toMatchObject({ name: "AbortError" })
    await vi.waitFor(() => expect(pendingFace).toBeDefined())
    controller.abort(); await rejected
    finish(pendingFace!)
    await Promise.resolve()
    expect(add).not.toHaveBeenCalled()
  })
  it("cleans registered faces if rendering fails", async () => {
    const { element, context } = canvas()
    context.fillText.mockImplementation(() => { throw new Error("Canvas unavailable") })
    await expect(previewLibraryFont(element, family, font, new AbortController().signal)).rejects.toThrow("Canvas unavailable")
    expect(faces.size).toBe(0); expect(remove).toHaveBeenCalledTimes(1)
  })
})
