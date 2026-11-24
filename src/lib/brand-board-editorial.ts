import { brandBoardSupportingFont, brandBoardSupportingTypeface, type BrandBoardMedia, type BrandBoardSnapshot, type BrandColorRamp } from "./brand-board"

type Rect = { x: number; y: number; width: number; height: number }
const ink = "#111211", paper = "#f4f3ef"
const familyName = (font: string) => `"${font.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}" , "Segoe UI", sans-serif`
function plate(context: CanvasRenderingContext2D, rect: Rect, color: string | CanvasGradient, radius = 0) {
  context.beginPath(); context.roundRect(rect.x, rect.y, rect.width, rect.height, radius); context.fillStyle = color; context.fill()
}
function line(context: CanvasRenderingContext2D, x: number, y: number, x2: number, y2: number, color: string, width = 1) {
  context.beginPath(); context.moveTo(x, y); context.lineTo(x2, y2); context.strokeStyle = color; context.lineWidth = width; context.stroke()
}
function text(context: CanvasRenderingContext2D, value: string, x: number, y: number, size: number, color: string, font: string, width: number, weight = 400) {
  context.fillStyle = color; context.textBaseline = "top"; context.textAlign = "left"
  context.direction = /^[^\p{Letter}]*[\u0600-\u06ff]/u.test(value) ? "rtl" : "ltr"
  let fitted = size
  context.font = `${weight} ${fitted}px ${familyName(font)}`
  if (context.measureText(value).width > width) {
    fitted = Math.max(10, fitted * width / Math.max(1, context.measureText(value).width))
    context.font = `${weight} ${fitted}px ${familyName(font)}`
  }
  let visible = value
  if (context.measureText(visible).width > width) {
    const characters = Array.from(visible)
    while (characters.length && context.measureText(`${characters.join("")}…`).width > width) characters.pop()
    visible = `${characters.join("")}…`
  }
  context.fillText(visible, x, y)
}
function wrapped(context: CanvasRenderingContext2D, value: string, rect: Rect, size: number, color: string, font: string, maximumLines = 4) {
  context.font = `400 ${size}px ${familyName(font)}`
  const lines: string[] = []
  let current = ""
  for (const paragraph of value.split(/\r?\n/)) {
    for (const word of paragraph.split(/\s+/)) {
      const next = current ? `${current} ${word}` : word
      if (current && context.measureText(next).width > rect.width) { lines.push(current); current = word } else current = next
    }
    lines.push(current); current = ""
  }
  const count = Math.min(maximumLines, Math.floor(rect.height / (size * 1.45)))
  lines.slice(0, count).forEach((value, index) => text(context, index === count - 1 && lines.length > count ? `${value}…` : value, rect.x, rect.y + index * size * 1.45, size, color, font, rect.width))
}
function fittedImage(image: HTMLImageElement, rect: Rect, fit: "contain" | "cover"): Rect {
  const ratio = fit === "cover" ? Math.max(rect.width / image.naturalWidth, rect.height / image.naturalHeight) : Math.min(rect.width / image.naturalWidth, rect.height / image.naturalHeight)
  const width = image.naturalWidth * ratio, height = image.naturalHeight * ratio
  return { x: rect.x + (rect.width - width) / 2, y: rect.y + (rect.height - height) / 2, width, height }
}
function imageIn(context: CanvasRenderingContext2D, image: HTMLImageElement, rect: Rect, fit: "contain" | "cover", monochrome?: string) {
  const fitted = fittedImage(image, rect, fit)
  context.save(); context.beginPath(); context.rect(rect.x, rect.y, rect.width, rect.height); context.clip()
  if (monochrome) {
    const matrix = context.getTransform(), scale = Math.hypot(matrix.a, matrix.b)
    const layer = document.createElement("canvas")
    layer.width = Math.max(1, Math.ceil(fitted.width * scale)); layer.height = Math.max(1, Math.ceil(fitted.height * scale))
    const tint = layer.getContext("2d")
    if (!tint) throw new Error("A 2D canvas is required for monochrome logo samples.")
    tint.drawImage(image, 0, 0, layer.width, layer.height); tint.globalCompositeOperation = "source-in"; tint.fillStyle = monochrome; tint.fillRect(0, 0, layer.width, layer.height)
    context.drawImage(layer, fitted.x, fitted.y, fitted.width, fitted.height)
    layer.width = 0; layer.height = 0
  } else context.drawImage(image, fitted.x, fitted.y, fitted.width, fitted.height)
  context.restore()
}
function contrast(color: string) {
  const channels = [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16) / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
  const luminance = .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2]
  return luminance > .179 ? ink : "#ffffff"
}
function rgb(hex: string) { return [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16)).join(" / ") }
function missing(context: CanvasRenderingContext2D, rect: Rect, label: string, font: string, light = false, suppliedInk?: string) {
  const color = suppliedInk || (light ? "#65706d" : "#a4aba8")
  line(context, rect.x + 24, rect.y + rect.height / 2 - 28, rect.x + rect.width - 24, rect.y + rect.height / 2 - 28, color)
  wrapped(context, label, { x: rect.x + 24, y: rect.y + rect.height / 2 - 8, width: rect.width - 48, height: 88 }, 18, color, font, 3)
}
function suppliedContext(input: BrandBoardSnapshot) {
  const board = input.board
  const audience = "audience" in board && typeof board.audience === "string" ? board.audience.trim() : ""
  const personality = "personality" in board && typeof board.personality === "string" ? board.personality.trim() : ""
  return [board.tagline.trim(), audience ? `Audience: ${audience}` : "", personality ? `Personality: ${personality}` : ""].filter(Boolean).join("\n\n")
}
function colorLedger(context: CanvasRenderingContext2D, rect: Rect, color: string, label: string, font: string, compact = false) {
  plate(context, rect, color)
  const colorInk = contrast(color), inset = compact ? 16 : 32
  text(context, label, rect.x + inset, rect.y + inset, compact ? 12 : 17, colorInk, font, rect.width - inset * 2, 500)
  if (compact) {
    text(context, "RGB", rect.x + inset, rect.y + rect.height - 74, 10, colorInk, font, rect.width - inset * 2)
    text(context, rgb(color).replaceAll(" / ", " "), rect.x + inset, rect.y + rect.height - 54, 11, colorInk, font, rect.width - inset * 2)
  } else text(context, `RGB ${rgb(color)}`, rect.x + inset, rect.y + rect.height - 74, 17, colorInk, font, rect.width - inset * 2)
  text(context, `HEX ${color.toUpperCase()}`, rect.x + inset, rect.y + rect.height - (compact ? 27 : 42), compact ? 12 : 18, colorInk, font, rect.width - inset * 2)
}

function renderTypography(context: CanvasRenderingContext2D, input: BrandBoardSnapshot, media: BrandBoardMedia, ramp: BrandColorRamp, font: string) {
  const board = input.board, name = input.name.trim() || "Your brand", screen = media.items.get("screenshot"), texture = media.items.get("texture"), logo = media.items.get("logo"), application = media.items.get("application:0"), supportingTypeface = brandBoardSupportingTypeface(board), supportingFont = board.supportingFont ? brandBoardSupportingFont(board) : "Segoe UI"
  plate(context, { x: 0, y: 0, width: 1200, height: 1800 }, "#080a09")
  if (application) imageIn(context, application, { x: 0, y: 0, width: 1200, height: 592 }, "cover")
  else if (texture) imageIn(context, texture, { x: 0, y: 0, width: 1200, height: 592 }, "cover")
  text(context, name, 40, 32, 24, paper, font, 660, 500)
  text(context, "TYPE & COLOR STUDY", 884, 36, 14, paper, font, 280)
  const viewport = { x: 176, y: 96, width: 864, height: 432 }
  if (application) {
    plate(context, { x: 32, y: 488, width: 1136, height: 72 }, "#111211")
    text(context, name, 56, 508, 30, paper, font, 1088, 500)
  } else if (screen) {
    plate(context, { x: viewport.x - 16, y: viewport.y - 16, width: viewport.width + 32, height: viewport.height + 32 }, "#191c1b", 8)
    imageIn(context, screen, viewport, board.screenshotFit)
  } else if (logo) {
    plate(context, viewport, ramp[500], 8)
    imageIn(context, logo, { x: 396, y: 152, width: 424, height: 288 }, "contain", board.logoMode === "monochrome" ? contrast(ramp[500]) : undefined)
    text(context, "Logo application · add a screen image for the digital specimen", 216, 480, 16, contrast(ramp[500]), font, 784)
  } else missing(context, viewport, "Upload a screen image or logo to complete this application.", font)
  line(context, 0, 592, 1200, 592, "#434644")
  const left = { x: 0, y: 592, width: 520, height: 704 }
  text(context, board.font === "custom" ? board.customFont?.name || "Custom font" : board.font, 40, 672, 72, paper, font, 440, 400)
  text(context, "Typography", 40, 784, 64, paper, font, 440, 600)
  line(context, 0, 896, 520, 896, "#434644")
  text(context, name, 40, 920, 17, paper, font, 440, 500)
  wrapped(context, suppliedContext(input) || board.specimen, { x: 40, y: 992, width: 440, height: 232 }, 20, "#b8bcb9", font, 7)
  // Manrope's bundled variable face has these real weights. Imported faces and
  // the single Archivo Black file do not establish a multi-weight family.
  const weights = board.font === "Manrope"
    ? [{ name: "Regular", detail: "400", value: 400, family: font, glyph: "a", size: 360 }, { name: "Medium", detail: "500", value: 500, family: font, glyph: "a", size: 360 }, { name: "SemiBold", detail: "600", value: 600, family: font, glyph: "a", size: 360 }]
    : [{ name: "Primary", detail: "Selected face", value: 400, family: font, glyph: "a", size: 360 }, { name: "Supporting", detail: board.supportingFont ? "Imported font file" : "Reference label · Segoe UI preview", value: 400, family: supportingFont, glyph: "a", size: 360 }, { name: "Body", detail: "Segoe UI fallback", value: 400, family: "Segoe UI", glyph: "Aa 0123", size: 96 }]
  for (const [index, weight] of weights.entries()) {
    const x = left.width + index * (680 / 3), width = 680 / 3
    line(context, x, 592, x, 1296, "#434644")
    text(context, weight.name, x + 20, 624, 16, paper, font, width - 40)
    text(context, weight.detail, x + 20, 672, 13, "#a4aba8", font, width - 40)
    if (weight.name === "Supporting") {
      text(context, weight.detail, x + 20, 692, 10, "#a4aba8", font, width - 40)
      text(context, supportingTypeface, x + 20, 708, 11, "#a4aba8", font, width - 40)
    }
    text(context, weight.glyph, x + 10, 1000, weight.size, paper, weight.family, width - 20, weight.value)
  }
  if (board.supportingTypeface?.trim() && board.font === "Manrope") {
    text(context, board.supportingFont ? "Imported font file" : "Reference label · Segoe UI preview", 40, 1240, 10, "#a4aba8", font, 440)
    text(context, supportingTypeface, 40, 1258, 11, "#a4aba8", supportingFont, 440)
  }
  const palette = context.createLinearGradient(0, 0, 1200, 0)
  palette.addColorStop(0, ramp[950]); palette.addColorStop(.48, ramp[600]); palette.addColorStop(1, ramp[100])
  plate(context, { x: 0, y: 1296, width: 1200, height: 168 }, palette)
  text(context, `HEX ${ramp[950].toUpperCase()}`, 32, 1424, 14, contrast(ramp[950]), font, 310)
  text(context, `HEX ${ramp[100].toUpperCase()}`, 890, 1424, 14, contrast(ramp[100]), font, 278)
  colorLedger(context, { x: 0, y: 1464, width: 240, height: 224 }, ramp[100], "LIGHT", font)
  colorLedger(context, { x: 240, y: 1464, width: 416, height: 224 }, ramp[950], "INK", font)
  colorLedger(context, { x: 656, y: 1464, width: 544, height: 224 }, ramp[500], "PRIMARY", font)
  const neutral = context.createLinearGradient(0, 0, 1200, 0)
  neutral.addColorStop(0, "#111211"); neutral.addColorStop(1, "#e4e4e1")
  plate(context, { x: 0, y: 1688, width: 1200, height: 112 }, neutral)
  text(context, "NEUTRAL REFERENCE", 32, 1752, 13, paper, font, 320)
  text(context, "Working identity proposal", 852, 1752, 13, ink, font, 316)
}

function grid(context: CanvasRenderingContext2D, rect: Rect, step: number, color: string) {
  for (let x = rect.x; x <= rect.x + rect.width; x += step) line(context, x, rect.y, x, rect.y + rect.height, color)
  for (let y = rect.y; y <= rect.y + rect.height; y += step) line(context, rect.x, y, rect.x + rect.width, y, color)
}
function markBounds(context: CanvasRenderingContext2D, image: HTMLImageElement, rect: Rect, color: string) {
  const box = fittedImage(image, rect, "contain")
  for (const x of [box.x, box.x + box.width]) line(context, x, rect.y - 24, x, rect.y + rect.height + 24, color)
  for (const y of [box.y, box.y + box.height]) line(context, rect.x - 24, y, rect.x + rect.width + 24, y, color)
  line(context, box.x, box.y + box.height / 2, box.x + box.width, box.y + box.height / 2, color)
  return box
}
function renderArchitecture(context: CanvasRenderingContext2D, input: BrandBoardSnapshot, media: BrandBoardMedia, ramp: BrandColorRamp, font: string) {
  const name = input.name.trim() || "Your brand", board = input.board, logo = media.items.get("logo"), screen = media.items.get("screenshot"), texture = media.items.get("texture")
  plate(context, { x: 0, y: 0, width: 1200, height: 1800 }, "#1b1c1b")
  text(context, "BRAND IDENTITY", 56, 40, 14, paper, font, 300)
  text(context, board.industry || "ARCHITECTURE STUDY", 824, 40, 14, paper, font, 320)
  line(context, 56, 80, 1144, 80, "#767b75")
  if (logo) {
    imageIn(context, logo, { x: 264, y: 128, width: 672, height: 200 }, "contain", board.logoMode === "monochrome" ? ramp[100] : undefined)
    text(context, name, 72, 360, 84, ramp[100], font, 1056, 600)
  } else {
    text(context, name, 72, 192, 156, ramp[100], font, 1056, 600)
    text(context, "Wordmark study · upload your original mark for construction views", 72, 384, 19, "#adb2ab", font, 1056)
  }
  for (const [index, shade] of ([50, 200, 600, 950] as const).entries()) {
    const x = index * 300, color = ramp[shade]
    plate(context, { x, y: 480, width: 300, height: 64 }, color)
    text(context, color.toUpperCase(), x + 28, 502, 18, contrast(color), font, 244)
  }
  const left = { x: 0, y: 548, width: 600, height: 528 }, right = { x: 600, y: 548, width: 600, height: 528 }
  grid(context, left, 64, "#474b46"); grid(context, right, 64, "#474b46")
  line(context, 600, 548, 600, 1076, paper, 2)
  text(context, "01 / MARK PLACEMENT GRID", 32, 576, 15, paper, font, 528)
  if (logo) {
    const rect = { x: 140, y: 668, width: 320, height: 272 }
    imageIn(context, logo, rect, "contain", board.logoMode === "monochrome" ? ramp[100] : undefined)
    markBounds(context, logo, rect, ramp[200])
    text(context, `${logo.naturalWidth} × ${logo.naturalHeight} px original asset`, 32, 1016, 15, paper, font, 528)
  } else missing(context, { x: 72, y: 672, width: 456, height: 288 }, "Upload a logo for its measured placement grid.", font)
  text(context, "02 / WORDMARK & TYPE GRID", 632, 576, 15, paper, font, 528)
  text(context, name, 640, 728, 90, ramp[100], font, 520, 600)
  const measure = context.measureText(name), width = Math.min(520, measure.width)
  line(context, 640, 720, 640 + width, 720, ramp[200]); line(context, 640, 832, 640 + width, 832, ramp[200])
  line(context, 640, 680, 640, 904, ramp[200]); line(context, 640 + width, 680, 640 + width, 904, ramp[200])
  text(context, `${font} · displayed wordmark width ${Math.round(width)} px`, 632, 1016, 15, paper, font, 528)
  const panels = [{ x: 0, y: 1080, width: 400, height: 480 }, { x: 404, y: 1080, width: 392, height: 480 }, { x: 800, y: 1080, width: 400, height: 480 }]
  plate(context, panels[0], ramp[50]); plate(context, panels[1], ramp[900]); plate(context, panels[2], paper)
  const applications = [media.items.get("application:0"), media.items.get("application:1"), media.items.get("application:2")]
  if (applications[0]) imageIn(context, applications[0], panels[0], "cover")
  else if (screen) {
    plate(context, { x: 40, y: 1112, width: 320, height: 392 }, ink, 12)
    imageIn(context, screen, { x: 52, y: 1124, width: 296, height: 368 }, board.screenshotFit)
  } else missing(context, panels[0], "Upload a screen image for the digital application.", font, true)
  if (applications[1]) imageIn(context, applications[1], panels[1], "cover")
  else if (texture) imageIn(context, texture, panels[1], "cover")
  else missing(context, panels[1], "Upload your material or application photograph.", font)
  if (applications[2]) imageIn(context, applications[2], panels[2], "cover")
  else if (logo) {
    imageIn(context, logo, { x: 856, y: 1176, width: 288, height: 264 }, "contain", board.logoMode === "monochrome" ? ink : undefined)
    text(context, name, 832, 1472, 24, ink, font, 336, 600)
  } else missing(context, panels[2], "Upload the logo for print application samples.", font, true)
  plate(context, { x: 0, y: 1560, width: 1200, height: 240 }, "#1b1c1b")
  text(context, `BRAND IDENTITY / ${name}`, 56, 1608, 22, paper, font, 1088, 500)
  wrapped(context, suppliedContext(input) || "Artwork and application proposals for review. Original logo geometry is preserved; guides show its placement bounds.", { x: 56, y: 1664, width: 820, height: 96 }, 17, "#b8bcb9", font, 4)
  if (logo) imageIn(context, logo, { x: 964, y: 1664, width: 180, height: 80 }, "contain", board.logoMode === "monochrome" ? ramp[100] : undefined)
}

function renderGuidelines(context: CanvasRenderingContext2D, input: BrandBoardSnapshot, media: BrandBoardMedia, ramp: BrandColorRamp, font: string) {
  const name = input.name.trim() || "Your brand", logo = media.items.get("logo"), screen = media.items.get("screenshot"), texture = media.items.get("texture"), board = input.board, supportingTypeface = brandBoardSupportingTypeface(board)
  plate(context, { x: 0, y: 0, width: 1200, height: 1600 }, ink)
  text(context, name, 32, 48, 56, paper, font, 880, 600)
  text(context, "BRAND GUIDELINES / WORKING PROPOSAL", 32, 128, 15, "#b8bcb9", font, 1104)
  const tile = (index: number, title: string, fill = "#080909"): Rect => {
    const rect = { x: 32 + index % 3 * 384, y: 184 + Math.floor(index / 3) * 272, width: 368, height: 256 }
    plate(context, rect, fill); text(context, title, rect.x + 16, rect.y + 16, 14, contrast(fill), font, rect.width - 32, 500)
    return rect
  }
  const drawLogo = (rect: Rect, label: string, monochrome?: string, background = paper) => {
    if (logo) imageIn(context, logo, rect, "contain", monochrome)
    else missing(context, rect, label, font, true, contrast(background))
  }
  const cover = tile(0, "01 / Identity", ramp[500])
  drawLogo({ x: cover.x + 100, y: cover.y + 56, width: 168, height: 112 }, "Add original logo", board.logoMode === "monochrome" ? contrast(ramp[500]) : undefined, ramp[500])
  text(context, name, cover.x + 16, cover.y + 192, 24, contrast(ramp[500]), font, 336, 600)
  const contents = tile(1, "02 / Contents")
  for (const [index, label] of ["01  Identity & context", "02  Logo & application geometry", "03  Color & typography", "04  Screen & material applications"].entries()) text(context, label, contents.x + 16, contents.y + 72 + index * 40, 16, paper, font, 336)
  const introduction = tile(2, "03 / Context", "#181b18")
  wrapped(context, suppliedContext(input) || "Add your audience, personality and positioning.", { x: introduction.x + 16, y: introduction.y + 64, width: 336, height: 176 }, 17, paper, font, 7)
  const original = tile(3, "04 / Original logo", paper)
  drawLogo({ x: original.x + 48, y: original.y + 64, width: 272, height: 132 }, "Upload your original logo")
  text(context, board.logo?.name || "Original asset not supplied", original.x + 16, original.y + 220, 12, ink, font, 336)
  const mono = tile(4, "05 / Monochrome")
  drawLogo({ x: mono.x + 48, y: mono.y + 64, width: 272, height: 132 }, "Upload logo for monochrome sample", "#ffffff", "#080909")
  text(context, "Original shape · single-ink sample", mono.x + 16, mono.y + 220, 12, paper, font, 336)
  const lockup = tile(5, "06 / Lockup study", ramp[950])
  drawLogo({ x: lockup.x + 24, y: lockup.y + 88, width: 88, height: 88 }, "Logo needed", "#ffffff", ramp[950])
  text(context, name, lockup.x + 132, lockup.y + 108, 30, contrast(ramp[950]), font, 216, 600)
  text(context, "Type-and-mark arrangement proposal", lockup.x + 16, lockup.y + 220, 12, contrast(ramp[950]), font, 336)
  const variants = tile(6, "07 / Color applications", "#252825")
  for (const [index, fill] of [paper, ramp[500], ramp[950]].entries()) {
    const box = { x: variants.x + 16 + index * 112, y: variants.y + 80, width: 104, height: 104 }
    plate(context, box, fill)
    if (logo) imageIn(context, logo, { x: box.x + 12, y: box.y + 12, width: 80, height: 80 }, "contain", index === 0 ? undefined : contrast(fill))
  }
  text(context, logo ? "Original / color-field / reversed samples" : "Upload logo to populate the three samples", variants.x + 16, variants.y + 220, 12, paper, font, 336)
  const space = tile(7, "08 / Clearspace proposal", paper)
  if (logo) {
    const rect = { x: space.x + 96, y: space.y + 76, width: 176, height: 112 }, bounds = fittedImage(logo, rect, "contain"), padding = bounds.height / 4
    imageIn(context, logo, rect, "contain")
    context.strokeStyle = "#7e847e"; context.lineWidth = 1; context.strokeRect(bounds.x - padding, bounds.y - padding, bounds.width + 2 * padding, bounds.height + 2 * padding)
    markBounds(context, logo, rect, "#7e847e")
    text(context, "X", bounds.x - padding + 2, bounds.y - padding + 2, 13, ink, font, 28)
  } else missing(context, { x: space.x + 16, y: space.y + 64, width: 336, height: 128 }, "Upload logo to measure clearspace.", font, true)
  text(context, "Proposed X = ¼ displayed mark height", space.x + 16, space.y + 220, 12, ink, font, 336)
  const minimum = tile(8, "09 / Size & legibility samples", "#292b29")
  for (const [index, size] of [24, 48, 72].entries()) {
    const x = minimum.x + 40 + index * 108
    if (logo) imageIn(context, logo, { x, y: minimum.y + 96 + (72 - size) / 2, width: size, height: size }, "contain", "#ffffff")
    text(context, `${size}px`, x, minimum.y + 192, 13, paper, font, 80)
  }
  text(context, logo ? "Review at actual size before approving a minimum" : "Upload logo to inspect actual-size samples", minimum.x + 16, minimum.y + 228, 11, paper, font, 336)
  const colors = tile(9, "10 / Primary palette", "#181b18")
  for (const [index, shade] of ([50, 500, 950] as const).entries()) colorLedger(context, { x: colors.x + 16 + index * 112, y: colors.y + 64, width: 112, height: 176 }, ramp[shade], String(shade), font, true)
  const type = tile(10, "11 / Typeface")
  text(context, board.font === "custom" ? board.customFont?.name || "Custom font" : board.font, type.x + 16, type.y + 64, 26, paper, font, 336, 500)
  text(context, "Aa", type.x + 16, type.y + 112, 80, ramp[500], font, 150, 400)
  text(context, "Aa", type.x + 184, type.y + 112, 80, ramp[500], board.font === "Manrope" ? font : "Segoe UI", 150, board.font === "Manrope" ? 600 : 400)
  text(context, board.font === "Manrope" ? `Regular 400 / SemiBold 600 · Supporting: ${supportingTypeface}` : `Selected face / Supporting: ${supportingTypeface} · Segoe UI fallback`, type.x + 16, type.y + 220, 12, paper, font, 336)
  const scale = tile(11, "12 / Type hierarchy")
  for (const [index, size] of [32, 24, 18, 14].entries()) text(context, `${size}px / ${index === 0 ? name : ["", "Heading", "Body", "Caption"][index]}`, scale.x + 16, scale.y + 60 + index * 44, size, index === 0 ? paper : ramp[300], font, 336, index === 0 ? 600 : 400)
  const digital = tile(12, "13 / Screen application", paper)
  const digitalMedia = media.items.get("application:0") || screen
  if (digitalMedia) imageIn(context, digitalMedia, { x: digital.x + 16, y: digital.y + 56, width: 336, height: 184 }, board.screenshotFit)
  else missing(context, { x: digital.x + 16, y: digital.y + 56, width: 336, height: 184 }, "Upload a screen image for this application.", font, true)
  const material = tile(13, "14 / Material application", "#181b18")
  const materialMedia = media.items.get("application:1") || texture
  if (materialMedia) imageIn(context, materialMedia, { x: material.x + 16, y: material.y + 56, width: 336, height: 184 }, "cover")
  else missing(context, { x: material.x + 16, y: material.y + 56, width: 336, height: 184 }, "Upload your material or application photo.", font)
  const application = tile(14, "15 / Mark application", ramp[500])
  const applicationMedia = media.items.get("application:2")
  if (applicationMedia) imageIn(context, applicationMedia, { x: application.x + 16, y: application.y + 56, width: 336, height: 184 }, "cover")
  else {
    drawLogo({ x: application.x + 80, y: application.y + 64, width: 208, height: 112 }, "Add original logo", board.logoMode === "monochrome" ? contrast(ramp[500]) : undefined, ramp[500])
    text(context, name, application.x + 16, application.y + 204, 25, contrast(ramp[500]), font, 336, 600)
  }
  text(context, "Review original artwork, type, colors, sample sizes and applications before final delivery.", 32, 1560, 14, "#a4aba8", font, 1136)
}

/** Distinct static reference families: EVO type/color, NARKA geometry and AfterCube guideline sheets. */
export function renderEditorialBoard(context: CanvasRenderingContext2D, input: BrandBoardSnapshot, media: BrandBoardMedia, ramp: BrandColorRamp, font: string): void {
  const layout = String(input.board.layout)
  context.save()
  try {
    if (layout === "typography") renderTypography(context, input, media, ramp, font)
    else if (layout === "architecture") renderArchitecture(context, input, media, ramp, font)
    else if (layout === "guidelines") renderGuidelines(context, input, media, ramp, font)
    else throw new Error("This editorial renderer requires typography, architecture or guidelines layout.")
  } finally { context.restore() }
}
