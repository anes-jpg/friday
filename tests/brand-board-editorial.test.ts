import { afterEach, describe, expect, it, vi } from "vitest"
import { renderEditorialBoard } from "../src/lib/brand-board-editorial"
import { BrandBoardMedia, brandColorRamp, newBrandBoard, type BrandBoardSnapshot } from "../src/lib/brand-board"

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
function canvas() {
  const texts: string[] = [], images: CanvasImageSource[] = []
  const context = {
    font: "", fillStyle: "", strokeStyle: "", lineWidth: 1, textBaseline: "", textAlign: "", direction: "",
    beginPath: vi.fn(), roundRect: vi.fn(), rect: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), clip: vi.fn(), fill: vi.fn(), stroke: vi.fn(), strokeRect: vi.fn(), fillRect: vi.fn(),
    save: vi.fn(), restore: vi.fn(), getTransform: () => ({ a: 1, b: 0 }),
    measureText: (value: string) => ({ width: value.length * (parseFloat(context.font.split(" ")[1]) || 16) * .5 }),
    fillText: (value: string) => texts.push(value), drawImage: (value: CanvasImageSource) => images.push(value),
    createLinearGradient: () => ({ addColorStop: vi.fn() }),
  }
  return { context: context as unknown as CanvasRenderingContext2D, texts, images, spies: context }
}
function input(layout: "typography" | "architecture" | "guidelines"): BrandBoardSnapshot {
  return { name: "Atlas", board: { ...newBrandBoard("owned-project", "#fa4821"), layout, tagline: "Supplied tagline", audience: "Supplied audience", personality: "Supplied personality" } as BrandBoardSnapshot["board"] }
}
function uploadedMedia() {
  const media = new BrandBoardMedia()
  const logo = { naturalWidth: 512, naturalHeight: 256 } as HTMLImageElement, screenshot = { naturalWidth: 800, naturalHeight: 1200 } as HTMLImageElement, texture = { naturalWidth: 1200, naturalHeight: 600 } as HTMLImageElement
  media.items.set("logo", logo); media.items.set("screenshot", screenshot); media.items.set("texture", texture)
  vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: vi.fn(), fillRect: vi.fn(), globalCompositeOperation: "", fillStyle: "" }) }) })
  return { media, logo, screenshot, texture }
}
describe("reference-specific editorial brand boards", () => {
  it("uses original uploaded applications and exact RGB/HEX palette atoms in the typography family", () => {
    const c = canvas(), m = uploadedMedia(), source = input("typography"), ramp = brandColorRamp(source.board.baseColor)
    renderEditorialBoard(c.context, source, m.media, ramp, "Manrope")
    expect(c.images).toContain(m.screenshot); expect(c.images).toContain(m.texture)
    expect(c.texts).toContain("Regular"); expect(c.texts).toContain("Medium"); expect(c.texts).toContain("SemiBold")
    expect(c.texts).toContain("RGB 250 / 72 / 33"); expect(c.texts).toContain("HEX #FA4821")
    expect(c.spies.save).toHaveBeenCalled(); expect(c.spies.restore.mock.calls.length).toBe(c.spies.save.mock.calls.length)
  })
  it("keeps a supporting typeface label honest when no second font file is loaded", () => {
    const c = canvas(), source = input("typography")
    source.board.supportingTypeface = "Atkinson Hyperlegible Next"
    renderEditorialBoard(c.context, source, new BrandBoardMedia(), brandColorRamp(source.board.baseColor), "Manrope")
    expect(c.texts.join(" ")).toContain("Atkinson Hyperlegible Next")
    expect(c.texts.join(" ")).toContain("Reference label")
  })
  it("derives construction bounds from the actual logo and uses all three uploaded application media", () => {
    const c = canvas(), m = uploadedMedia(), source = input("architecture")
    renderEditorialBoard(c.context, source, m.media, brandColorRamp(source.board.baseColor), "Manrope")
    expect(c.images).toContain(m.logo); expect(c.images).toContain(m.screenshot); expect(c.images).toContain(m.texture)
    expect(c.texts).toContain("512 × 256 px original asset")
    expect(c.texts).toContain("01 / MARK PLACEMENT GRID")
    expect(c.spies.lineTo).toHaveBeenCalled()
  })
  it("includes the exact original mark in guidelines even when monochrome application mode is selected", () => {
    const c = canvas(), m = uploadedMedia(), source = input("guidelines")
    source.board.logoMode = "monochrome"
    renderEditorialBoard(c.context, source, m.media, brandColorRamp(source.board.baseColor), "Manrope")
    expect(c.images).toContain(m.logo)
    expect(c.texts).toContain("04 / Original logo"); expect(c.texts).toContain("05 / Monochrome")
    expect(c.texts).toContain("08 / Clearspace proposal"); expect(c.texts).toContain("09 / Size & legibility samples")
    expect(c.texts).toContain("24px"); expect(c.texts).toContain("48px"); expect(c.texts).toContain("72px")
    expect(c.texts.join(" ")).toContain("Supplied audience"); expect(c.texts.join(" ")).toContain("Supplied personality")
    expect(c.texts.join(" ")).not.toContain("To revolutionize")
  })
  it("labels missing application assets and never fabricates a photo or uploaded mark", () => {
    for (const layout of ["typography", "architecture", "guidelines"] as const) {
      const c = canvas(), source = input(layout)
      renderEditorialBoard(c.context, source, new BrandBoardMedia(), brandColorRamp(source.board.baseColor), "Manrope")
      expect(c.images).toHaveLength(0)
      expect(c.texts.join(" ")).toMatch(/Upload|Add original logo/)
    }
  })
  it("prefers actual contextual application gallery images in the architectural triptych", () => {
    const c = canvas(), m = uploadedMedia(), source = input("architecture")
    const photos = [0, 1, 2].map(() => ({ naturalWidth: 1024, naturalHeight: 1280 }) as HTMLImageElement)
    photos.forEach((photo, index) => m.media.items.set(`application:${index}`, photo))
    renderEditorialBoard(c.context, source, m.media, brandColorRamp(source.board.baseColor), "Manrope")
    for (const photo of photos) expect(c.images).toContain(photo)
    expect(c.images).not.toContain(m.screenshot); expect(c.images).not.toContain(m.texture)
  })
  it("rejects an unrelated layout without leaking saved canvas state", () => {
    const c = canvas(), source = { name: "Atlas", board: newBrandBoard("owned-project") }
    expect(() => renderEditorialBoard(c.context, source, new BrandBoardMedia(), brandColorRamp(source.board.baseColor), "Manrope")).toThrow(/editorial renderer requires/)
    expect(c.spies.save).toHaveBeenCalledOnce(); expect(c.spies.restore).toHaveBeenCalledOnce()
  })
})
