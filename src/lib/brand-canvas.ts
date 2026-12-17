import { brandBoardDimensions, type BrandBoard } from "./brand-board"

export type BrandCanvasTarget = "identity" | "context" | "tagline" | "font" | "supportingFont" | "color" | "logo" | "screenshot" | "texture" | `application:${number}`
export type BrandCanvasRegion = { id: string; label: string; target: BrandCanvasTarget; x: number; y: number; width: number; height: number }
export function brandCanvasRegions(board: BrandBoard): BrandCanvasRegion[] {
  const region = (id: string, label: string, target: BrandCanvasTarget, x: number, y: number, width: number, height: number): BrandCanvasRegion => ({ id, label, target, x, y, width, height })
  const name = (x: number, y: number, w: number, h: number) => region("lockup", "Edit board wordmark", "identity", x, y, w, h)
  const logo = (id: string, x: number, y: number, w: number, h: number) => region(id, "Edit original logo" + (id === "emblem" ? "" : " · " + id), "logo", x, y, w, h)
  const color = (x: number, y: number, w: number, h: number) => region("colors", "Edit board base color", "color", x, y, w, h)
  const font = (x: number, y: number, w: number, h: number) => region("type", "Edit board typography", "font", x, y, w, h)
  const image = (id: string, label: string, target: BrandCanvasTarget, x: number, y: number, w: number, h: number) => region(id, label, target, x, y, w, h)
  const layout = board.layout || "landscape"
  if (layout === "portrait") return [image("device", "Edit mobile screenshot", "screenshot", 24, 24, 400, 480), logo("emblem", 448, 24, 728, 480), name(24, 528, 776, 228), font(824, 528, 352, 480), color(24, 780, 776, 228), image("material", "Edit material image", "texture", 24, 1032, 1152, 444)]
  if (layout === "landscape") return [image("device", "Edit mobile screenshot", "screenshot", 40, 80, 380, 460), logo("emblem", 440, 80, 400, 280), name(440, 380, 400, 160), font(860, 80, 300, 280), color(860, 380, 300, 160), image("material", "Edit material image", "texture", 40, 560, 1120, 300)]
  if (layout === "personal") return [logo("emblem", 24, 24, 564, 400), name(24, 424, 564, 348), region("wordmark-variant", "Edit wordmark variation", "identity", 612, 24, 564, 354), logo("dark-mark", 612, 402, 270, 370), logo("color-mark", 906, 402, 270, 370), font(24, 796, 658, 414), region("supporting", "Edit supporting typography", "supportingFont", 706, 796, 470, 414), color(24, 1234, 1152, 242)]
  if (layout === "campaign") return [image("hero", "Edit campaign hero image", "application:0", 24, 24, 468, 866), name(516, 24, 660, 294), logo("emblem", 516, 342, 314, 352), region("tagline", "Edit campaign tagline", "tagline", 854, 342, 322, 352), color(516, 718, 660, 172), image("digital", "Edit digital application", "application:1", 24, 914, 696, 462), font(744, 914, 432, 462), image("stationery", "Edit stationery or packaging image", "application:2", 24, 1400, 564, 376), image("environment", "Edit environment or signage image", "application:3", 612, 1400, 564, 376)]
  if (layout === "typography") return [image("hero", "Edit type study application", "application:0", 0, 0, 1200, 592), font(0, 592, 520, 304), region("context", "Edit brand context", "context", 0, 896, 520, 400), region("primary-sample", "Edit primary type sample", "font", 520, 592, 226, 704), region("supporting", "Edit supporting typography", "supportingFont", 746, 592, 228, 704), color(0, 1296, 1200, 392)]
  if (layout === "architecture") return [logo("emblem", 56, 96, 1088, 248), name(56, 344, 1088, 120), color(0, 480, 1200, 64), logo("placement-grid", 0, 548, 600, 528), region("type", "Edit board typography", "font", 600, 548, 600, 528), image("digital", "Edit digital application", "application:0", 0, 1080, 400, 480), image("material", "Edit material application", "application:1", 404, 1080, 392, 480), image("print", "Edit print application", "application:2", 800, 1080, 400, 480), region("context", "Edit brand context", "context", 0, 1560, 1200, 240)]
  const targets: Array<[string, BrandCanvasTarget]> = [["Identity", "logo"], ["Contents and brand context", "context"], ["Context", "context"], ["Original logo", "logo"], ["Monochrome logo", "logo"], ["Lockup study", "identity"], ["Color applications", "color"], ["Clearspace logo", "logo"], ["Logo size samples", "logo"], ["Primary palette", "color"], ["Typeface", "font"], ["Type hierarchy", "font"], ["Screen application", "application:0"], ["Material application", "application:1"], ["Mark application", "application:2"]]
  return [name(32, 32, 1136, 128), ...targets.map(([label, target], index) => region(`guideline-${index}`, `Edit ${label.toLowerCase()}`, target, 32 + index % 3 * 384, 184 + Math.floor(index / 3) * 272, 368, 256)).filter(region => region.id !== "guideline-1")]
}

export function brandCanvasImageTarget(target: BrandCanvasTarget): { role: "logo" | "screenshot" | "texture" | "application"; slot?: number } | undefined {
  if (target === "logo" || target === "screenshot" || target === "texture") return { role: target }
  if (/^application:[0-5]$/.test(target)) return { role: "application", slot: Number(target.split(":")[1]) }
}

export function brandCanvasRegionsFit(board: BrandBoard): boolean {
  const size = brandBoardDimensions(board)
  return brandCanvasRegions(board).every(r => r.x >= 0 && r.y >= 0 && r.width > 0 && r.height > 0 && r.x + r.width <= size.width && r.y + r.height <= size.height)
}
