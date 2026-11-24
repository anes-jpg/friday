import { brandBoardSupportingFont, brandBoardSupportingTypeface, type BrandBoardMedia, type BrandBoardSnapshot, type BrandColorRamp } from "./brand-board"
import { imageIn, plate, rounded, text, wrappedText, type Rect } from "./brand-board-drawing"

const BLACK = "#111211"
function mark(context: CanvasRenderingContext2D, input: BrandBoardSnapshot, media: BrandBoardMedia, rect: Rect, color: string, font: string) {
  const logo = media.items.get("logo")
  if (logo) imageIn(context, logo, rect, "contain", input.board.logoMode === "monochrome" ? color : undefined)
  else text(context, (input.name.trim() || "?").slice(0, 1).toLocaleUpperCase(), rect.x, rect.y, rect.height * .86, color, font, rect.width)
}
function mediaPanel(context: CanvasRenderingContext2D, image: HTMLImageElement | undefined, rect: Rect, title: string, caption: string, ramp: BrandColorRamp, font: string) {
  plate(context, rect, ramp[100], 24)
  context.save(); rounded(context, rect, 24); context.clip()
  if (image) imageIn(context, image, rect, "cover")
  else {
    text(context, title, rect.x + 32, rect.y + 32, 22, BLACK, font, rect.width - 64, 500)
    wrappedText(context, caption, rect.x + 32, rect.y + rect.height - 115, rect.width - 64, 18, font, 3, BLACK)
  }
  context.restore()
}

/** Personal identity: lockup variations and paired type, without a repeated device/emblem template. */
export function renderPersonalBoard(context: CanvasRenderingContext2D, input: BrandBoardSnapshot, media: BrandBoardMedia, ramp: BrandColorRamp, font: string): void {
  const name = input.name.trim() || "Your brand", board = input.board, supportingTypeface = brandBoardSupportingTypeface(board), supportingFont = board.supportingFont ? brandBoardSupportingFont(board) : "Segoe UI", hasSupportingLabel = Boolean(board.supportingTypeface?.trim() || board.supportingFont)
  context.fillStyle = BLACK; context.fillRect(0, 0, 1200, 1500)
  const hero = { x: 24, y: 24, width: 564, height: 748 }
  const glow = context.createLinearGradient(hero.x, hero.y + 260, hero.x + 360, hero.y + hero.height)
  glow.addColorStop(0, BLACK); glow.addColorStop(.62, ramp[700]); glow.addColorStop(1, ramp[500]); plate(context, hero, glow, 24)
  text(context, "PERSONAL IDENTITY", 56, 58, 15, ramp[100], font, 490, 400)
  mark(context, input, media, { x: 180, y: 202, width: 250, height: 200 }, ramp[50], font)
  wrappedText(context, name, 72, 440, 465, 62, font, 3, ramp[50])
  text(context, board.industry || "Brand concept", 72, 690, 19, ramp[100], font, 465, 400)
  plate(context, { x: 612, y: 24, width: 564, height: 354 }, ramp[500], 24)
  wrappedText(context, name, 650, 130, 488, 57, font, 3, "#ffffff")
  const variant = { x: 612, y: 402, width: 270, height: 370 }, reverse = { x: 906, y: 402, width: 270, height: 370 }
  plate(context, variant, ramp[200], 24); plate(context, reverse, ramp[50], 24)
  mark(context, input, media, { x: 655, y: 462, width: 184, height: 188 }, BLACK, font)
  mark(context, input, media, { x: 949, y: 462, width: 184, height: 188 }, ramp[500], font)
  text(context, board.logoMode === "original" ? "Original mark" : "Dark silhouette", 636, 703, 18, BLACK, font, 222, 400)
  text(context, board.logoMode === "original" ? "Original mark" : "Color silhouette", 930, 703, 18, BLACK, font, 222, 400)
  const primary = { x: 24, y: 796, width: 658, height: 414 }, secondary = { x: 706, y: 796, width: 470, height: 414 }
  plate(context, primary, ramp[500], 24); plate(context, secondary, ramp[50], 24)
  text(context, "Aa", 65, 822, 188, "#ffffff", font, 560, 400)
  text(context, "PRIMARY FONT", 65, 1063, 14, "#ffffff", font, 560, 400)
  text(context, board.font === "custom" ? board.customFont?.name.replace(/\.(ttf|woff2)$/i, "") || "Custom" : font, 65, 1101, 36, "#ffffff", font, 560, 400)
  text(context, "Aa", 746, 822, 176, BLACK, supportingFont, 378, 400)
  text(context, hasSupportingLabel ? (board.supportingFont ? "SUPPORTING TYPE · IMPORTED FILE" : "SUPPORTING TYPE · REFERENCE LABEL") : "SUPPORTING TYPE", 746, 1063, 14, BLACK, "Segoe UI", 378, 400)
  text(context, supportingTypeface, 746, 1101, 36, BLACK, supportingFont, 378, 400)
  const swatches = [ramp[950], ramp[500], ramp[200], ramp[50]]
  for (const [index, color] of swatches.entries()) {
    const x = 24 + index * 288
    plate(context, { x, y: 1234, width: 288, height: 242 }, color, 0)
    text(context, color.toUpperCase(), x + 32, 1366, 19, index < 2 ? "#ffffff" : BLACK, font, 224, 400)
  }
}

/** Campaign: photography/application panels dominate; uploaded finished mockups stay intact. */
export function renderCampaignBoard(context: CanvasRenderingContext2D, input: BrandBoardSnapshot, media: BrandBoardMedia, ramp: BrandColorRamp, font: string): void {
  const board = input.board, name = input.name.trim() || "Your brand"
  context.fillStyle = ramp[50]; context.fillRect(0, 0, 1200, 1800)
  mediaPanel(context, media.items.get("application:0") || media.items.get("texture"), { x: 24, y: 24, width: 468, height: 866 }, "Campaign hero", "Add an actual campaign photograph or branded signage mockup.", ramp, font)
  plate(context, { x: 516, y: 24, width: 660, height: 294 }, BLACK, 28)
  text(context, name, 552, 98, 65, ramp[50], font, 588, 500)
  text(context, board.industry || "Campaign identity", 552, 250, 19, ramp[100], font, 588, 400)
  plate(context, { x: 516, y: 342, width: 314, height: 352 }, ramp[500], 28)
  mark(context, input, media, { x: 578, y: 420, width: 190, height: 195 }, "#ffffff", font)
  plate(context, { x: 854, y: 342, width: 322, height: 352 }, BLACK, 28)
  wrappedText(context, board.tagline || name, 892, 407, 246, 32, font, 5, ramp[50])
  const colors = [ramp[500], BLACK, ramp[50]]
  for (const [index, color] of colors.entries()) {
    const x = 516 + index * 220
    plate(context, { x, y: 718, width: 220, height: 172 }, color, 0)
    text(context, color.toUpperCase(), x + 24, 834, 17, index < 2 ? "#ffffff" : BLACK, font, 172, 400)
  }
  mediaPanel(context, media.items.get("application:1") || media.items.get("screenshot"), { x: 24, y: 914, width: 696, height: 462 }, "Digital application", "Add a genuine mobile, laptop or app mockup showing this identity.", ramp, font)
  plate(context, { x: 744, y: 914, width: 432, height: 462 }, BLACK, 24)
  text(context, "Aa", 778, 964, 140, ramp[50], font, 354, 500)
  text(context, board.font === "custom" ? board.customFont?.name.replace(/\.(ttf|woff2)$/i, "") || "Custom" : font, 778, 1138, 29, ramp[50], font, 354, 400)
  wrappedText(context, board.personality || board.specimen, 778, 1199, 354, 20, font, 5, ramp[100])
  mediaPanel(context, media.items.get("application:2"), { x: 24, y: 1400, width: 564, height: 376 }, "Stationery / packaging", "Add actual branded cards, packaging or printed material.", ramp, font)
  mediaPanel(context, media.items.get("application:3"), { x: 612, y: 1400, width: 564, height: 376 }, "Environment / signage", "Add a real contextual application of this brand.", ramp, font)
}
