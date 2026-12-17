import { strToU8, zipSync } from "fflate"
import { z } from "zod"
import { IdentityTypography } from "./brand-identity-typography"
import { warpMockupArtwork, warpMockupMeshArtwork, type MockupQuad } from "./brand-mockup-perspective"
import { compileIdentityCanvas, identityCanvasEditsSchema, identityCanvasNode, type IdentityCanvasElement, type IdentityTextRender } from "./brand-identity-canvas"
import { buildIdentityPreflight, identityPreflightHtml } from "./brand-identity-preflight"
import { IDENTITY_MASTER_ROLES, IDENTITY_STUDY_VARIANTS, type BrandIdentityStudy, type IdentityMasterRole, type IdentityStudyVariant } from "./brand-board"
import { identityStudyManifestSchema, snapshotIdentityStudySources, type IdentityStudySources, type IdentityStudySourceSnapshot } from "./brand-identity-study"
import { identityReferenceTemplateIdSchema, identityReferenceTemplate, identityReferenceTemplateCanvasId, identityReferenceTemplateLayout, type IdentityReferenceTemplate } from "./brand-reference-templates"
import type { PreparedReferenceApplication } from "./brand-reference-mockups"
import { readLocalMockupScene, type LocalMockupScene, type LocalMockupSceneMesh } from "./brand-mockup-scene-library"
import { buildDesignProfileDocuments, snapshotDesignProfile, type DesignProfileSnapshot } from "./brand-design-profile"

export type { IdentityCanvasElement } from "./brand-identity-canvas"

const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i)

export const identityRecipeSchema = z.object({
  direction: z.enum(["signal", "atelier", "monument"]),
  layoutVersion: z.enum(["classic", "directional"]).default("classic"),
  localPrintLayout: z.literal("visible-v1").optional(),
  referenceTemplateId: identityReferenceTemplateIdSchema.optional(),
  /** Missing on legacy recipes means the original, immutable composition. */
  referenceTemplateVersion: z.number().int().min(1).max(99).optional(),
  mockupAssignments: z.record(z.string().regex(/^[a-z0-9][a-z0-9-]{0,95}$/), z.string().regex(/^[a-z0-9][a-z0-9-]{0,95}$/)).refine(value => Object.keys(value).length <= 64).optional(),
  name: z.string().max(160),
  tagline: z.string().max(200),
  industry: z.string().max(120),
  audience: z.string().max(400),
  headline: z.string().max(160),
  accent: hexColor,
  paper: hexColor,
  ink: hexColor,
  typeface: z.enum(["sans", "serif", "mono"]),
  fontSource: z.literal("board").optional(),
  mark: z.enum(["orbit", "ribbon", "monogram"]),
  markVariation: z.number().int().min(0).max(3).default(0),
  canvasEdits: identityCanvasEditsSchema.optional(),
  canvasEditArchive: z.object({
    classic: identityCanvasEditsSchema.optional(),
    "directional-signal": identityCanvasEditsSchema.optional(),
    "directional-atelier": identityCanvasEditsSchema.optional(),
    "directional-monument": identityCanvasEditsSchema.optional(),
  }).strict().optional(),
}).superRefine((recipe, context) => {
  if (!recipe.referenceTemplateId) {
    if (recipe.referenceTemplateVersion !== undefined) context.addIssue({ code: z.ZodIssueCode.custom, path: ["referenceTemplateVersion"], message: "Choose a reference template before selecting its layout." })
    return
  }
  const template = identityReferenceTemplate(recipe.referenceTemplateId)
  const version = recipe.referenceTemplateVersion ?? 1
  if (!template || !identityReferenceTemplateLayout(template, version)) context.addIssue({ code: z.ZodIssueCode.custom, path: ["referenceTemplateVersion"], message: "This reference-template layout is not available." })
})

export type IdentityRecipe = z.infer<typeof identityRecipeSchema>
export interface IdentityDirection {
  id: IdentityRecipe["direction"]
  title: string
  note: string
  accent: string
  paper: string
  ink: string
  typeface: IdentityRecipe["typeface"]
  mark: IdentityRecipe["mark"]
}
export interface IdentityMarkVariation { index: number; name: string; note: string }
export interface IdentityScene {
  id: string
  title: string
  description: string
  filename: string
  svg: string
  width: number
  height: number
  elements: IdentityCanvasElement[]
}
export interface IdentityLogoSource {
  dataUrl: string
  name: string
  bytes?: Uint8Array
  mime: string
}
export interface IdentityMockupFace {
  id: string
  canvasId: string
  limitedPrintArea?: boolean
  title: string
  width: number
  height: number
  quad: MockupQuad
  svg: string
  elements: IdentityCanvasElement[]
  mesh?: LocalMockupSceneMesh
}
export interface IdentityMockup {
  id: string
  localSceneId?: string
  category?: LocalMockupScene["category"]
  title: string
  description: string
  filename: string
  width: number
  height: number
  imagePath: string
  sourceArchive: string
  sourceArchiveSha256: string
  sourceArtworkSha256: string
  sourceLayer: string
  license: string
  licenseFile: string
  faces: IdentityMockupFace[]
}
export interface IdentityKit {
  recipe: IdentityRecipe
  scenes: IdentityScene[]
  logos: IdentityScene[]
  originalLogo?: IdentityLogoSource
  identityStudy?: IdentityStudySources
  applications?: IdentityLogoSource[]
  mockups: IdentityMockup[]
  typography?: IdentityTypography
  referenceMockupsReady?: boolean
}

export const IDENTITY_DIRECTIONS: readonly IdentityDirection[] = [
  { id: "signal", title: "Signal", note: "Confident scale, precise geometry, a bright editorial interruption.", accent: "#C5E779", paper: "#ECEDE7", ink: "#1D2321", typeface: "sans", mark: "orbit" },
  { id: "atelier", title: "Atelier", note: "Warm paper, expressive curves, the restraint of a printed journal.", accent: "#B75B42", paper: "#F0E8DB", ink: "#302925", typeface: "serif", mark: "ribbon" },
  { id: "monument", title: "Monument", note: "Architectural proportion, mineral color, a substantial typographic voice.", accent: "#9DAFB9", paper: "#E1DDD4", ink: "#242829", typeface: "sans", mark: "monogram" },
]

export const IDENTITY_MARK_VARIATIONS: Readonly<Record<IdentityRecipe["mark"], readonly IdentityMarkVariation[]>> = {
  orbit: [
    { index: 0, name: "Crossing axis", note: "Balanced lines meet at one center." },
    { index: 1, name: "Open compass", note: "Four quiet corners frame a direction." },
    { index: 2, name: "Interlock", note: "Two forms share a single opening." },
    { index: 3, name: "Orbit field", note: "An open ring moves around a core." },
  ],
  ribbon: [
    { index: 0, name: "Continuous loop", note: "One uninterrupted path turns inward." },
    { index: 1, name: "Crossing thread", note: "Two strokes weave without closing." },
    { index: 2, name: "Open weave", note: "Parallel curves leave room to breathe." },
    { index: 3, name: "Soft current", note: "A broad curve shifts through the frame." },
  ],
  monogram: [
    { index: 0, name: "Corner frame", note: "The initial sits inside open brackets." },
    { index: 1, name: "Counterline", note: "A single rule anchors the letterform." },
    { index: 2, name: "Seal", note: "A light ring gives the initial a home." },
    { index: 3, name: "Axis letter", note: "A fine axis offsets the initial." },
  ],
}

/** The same description drives the renderer, reviewed generation and exported handoff. */
export function identityGraphicSystem(input: IdentityRecipe, suppliedLogo = false, study?: BrandIdentityStudy) {
  const recipe = identityRecipeSchema.parse(input)
  const protection = "Keep primary signatures and clear-space studies complete, upright and uncropped."
  const referenceTemplate = identityReferenceTemplate(recipe.referenceTemplateId)
  const reference = referenceTemplate ? identityReferenceTemplateLayout(referenceTemplate, recipe.referenceTemplateVersion ?? 1) : undefined
  const layout = {
    layoutVersion: recipe.layoutVersion,
    ...(reference ? {
      referenceTemplate: reference.version === 1 ? referenceTemplate : {
        ...referenceTemplate!,
        title: reference.title,
        description: reference.description,
        slots: reference.slots,
      },
      referenceTemplateLayoutVersion: reference.version,
      referenceTemplateLayoutTitle: reference.title,
      referenceTemplateCanvasId: identityReferenceTemplateCanvasId(referenceTemplate!, reference.version),
    } : {}),
    pageComposition: recipe.layoutVersion === "classic" ? "The original shared board, browser and campaign arrangement." : {
      signal: "A compact signature header, narrow information rail and offset graphic field; digital and campaign copy precede a graphic crop that ends at a visible edge.",
      atelier: "A paper-led editorial masthead, full-width single-row frieze and unequal application panels; wide display copy leads the digital and campaign studies.",
      monument: "A vertical signature rail beside an architectural field; the same rail-and-field relationship carries into digital and campaign studies.",
    }[recipe.direction],
  }
  if (study) return {
    ...layout,
    source: "authored-study" as const,
    markFamily: null,
    markVariation: null,
    markName: study.name,
    treatment: "authored-symbol-expression" as const,
    composition: "The adopted symbol stays whole: Signal aligns one contained symbol to the field edge, Atelier repeats separated complete symbols, and Monument centers one complete symbol. Wordmark and horizontal lockup use their own complete authored masters; no substitute lettering or procedural mark is introduced.",
    repeatPolicy: "Repeat the complete authored symbol with its original colors and proportions. Use only declared background variants; unmatched grounds receive one primary-background plate for the field and remain flagged for review.",
    signatureProtection: `${protection} Authored paths and colors are protected. Expressive crops remain separate from complete signatures.`,
  }
  if (suppliedLogo) return {
    ...layout,
    source: "supplied-logo" as const,
    markFamily: null,
    markVariation: null,
    markName: "Supplied original",
    treatment: "original-placements" as const,
    composition: "Place the complete supplied logo inside the artwork area without cropping, recoloring or redrawing it.",
    repeatPolicy: "Repeat complete original placements on an aligned grid; preserve original colors and proportions.",
    signatureProtection: protection,
  }
  const composition = {
    signal: { treatment: "focal-crop" as const, description: recipe.layoutVersion === "directional" ? "An enlarged crop of the selected mark creates one bold focal form at a visible panel boundary. Complete signatures occupy separate clear-space zones." : "An enlarged crop of the selected mark creates one bold focal form, balanced by a complete small echo." },
    atelier: { treatment: "continuous-frieze" as const, description: recipe.layoutVersion === "directional" ? "The selected mark repeats in a single broad row with a visible gutter between forms; the frieze ends at the panel boundaries." : "The selected mark repeats at a fixed overlapping interval in two offset rows, creating a continuous frieze." },
    monument: { treatment: "modular-grid" as const, description: "One centered enlargement of the selected mark is divided by a narrow cross gutter into four registered modules. The quadrants reconstruct the same geometry." },
  }[recipe.direction]
  return {
    ...layout,
    source: "generated-mark" as const,
    markFamily: recipe.mark,
    markVariation: recipe.markVariation,
    markName: IDENTITY_MARK_VARIATIONS[recipe.mark][recipe.markVariation].name,
    treatment: composition.treatment,
    composition: composition.description,
    repeatPolicy: recipe.direction === "atelier" ? recipe.layoutVersion === "directional" ? "The expressive frieze uses one row with visible spacing. Small motif fields use alternating half-cell offsets. Preserve mark geometry without incidental rotations or weight changes." : "Repeat the complete selected mark at one size with alternating half-cell offsets; no incidental rotations or weight changes." : "Repeat the complete selected mark at one size on an aligned grid; no incidental rotations or weight changes.",
    signatureProtection: `${protection} Cropping belongs only to the separate expressive graphic, never the signature.`,
  }
}

export const FONTS: Record<IdentityRecipe["typeface"], string> = {
  sans: "Arial, Helvetica, sans-serif",
  serif: "Georgia, 'Times New Roman', serif",
  mono: "'Courier New', Courier, monospace",
}
export const UTILITY_FONT = "Arial, Helvetica, sans-serif"
const MAX_LOGO_BYTES = 12_000_000

function xml(value: string): string {
  return clean(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;")
}
function validUnicode(value: string): string {
  let result = ""
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        result += value[index] + value[index + 1]
        index += 1
      } else result += "\uFFFD"
    } else if (code >= 0xdc00 && code <= 0xdfff) result += "\uFFFD"
    else result += value[index]
  }
  return result
}
function clean(value: string): string {
  return validUnicode(value).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/g, "").trim()
}
function abortIfNeeded(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException("Identity export cancelled", "AbortError")
}
function directionFor(recipe: IdentityRecipe): IdentityDirection {
  return IDENTITY_DIRECTIONS.find(direction => direction.id === recipe.direction) || IDENTITY_DIRECTIONS[0]
}
function foreground(color: string): string {
  const values = [1, 3, 5].map(index => Number.parseInt(color.slice(index, index + 2), 16) / 255)
    .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
  return values[0] * .2126 + values[1] * .7152 + values[2] * .0722 > .179 ? "#171A18" : "#FFFFFF"
}
function rgb(color: string): number[] {
  return [1, 3, 5].map(index => Number.parseInt(color.slice(index, index + 2), 16))
}
function luminance(color: string): number {
  const channels = rgb(color).map(channel => channel / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
  return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722
}
function contrast(first: string, second: string): number {
  const values = [luminance(first), luminance(second)].sort((a, b) => b - a)
  return (values[0] + .05) / (values[1] + .05)
}
function mix(first: string, second: string, amount: number): string {
  return `#${[1, 3, 5].map(index => Math.round(Number.parseInt(first.slice(index, index + 2), 16) * (1 - amount) + Number.parseInt(second.slice(index, index + 2), 16) * amount).toString(16).padStart(2, "0")).join("")}`
}

const graphemeSegmenter = typeof Intl.Segmenter === "undefined" ? undefined : new Intl.Segmenter(undefined, { granularity: "grapheme" })
function graphemes(value: string): string[] {
  if (graphemeSegmenter) return Array.from(graphemeSegmenter.segment(value), item => item.segment)
  return Array.from(value)
}

let measurementContext: CanvasRenderingContext2D | null | undefined
function textMeasurer(font: string, weight: number, style?: "normal" | "italic"): (value: string) => number {
  if (measurementContext === undefined && typeof document !== "undefined") measurementContext = document.createElement("canvas").getContext("2d")
  const context = measurementContext
  if (context) context.font = `${style ? style + " " : ""}${weight} 1000px ${font}`
  const widths = new Map<string, number>()
  return value => {
    const cached = widths.get(value)
    if (cached !== undefined) return cached
    const measured = context ? context.measureText(value).width / 1000 : graphemes(value).reduce((total, character) => {
      if (/^\s$/u.test(character)) return total + .34
      if (/^[ilI1.,'!:;|]$/u.test(character)) return total + .38
      if (/^[MW@%&]$/u.test(character)) return total + 1.03
      if (/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|\p{Extended_Pictographic}/u.test(character)) return total + 1.1
      return total + (font === FONTS.mono ? .64 : .73)
    }, 0)
    widths.set(value, measured)
    return measured
  }
}

/** Keeps every grapheme as editable text, with explicit paragraph breaks and bounded line lengths. */
interface IdentityTextOptions { height?: number; fill?: string; weight?: number; font?: string; fontStyle?: "normal" | "italic"; align?: "start" | "center" | "end"; spacing?: number; balance?: boolean }
function text(drawing: Drawing, value: string, x: number, y: number, width: number, size: number, options: IdentityTextOptions = {}): string {
  const font = options.font || utilityFont(drawing), resolved = drawing.typography?.resolve(font, options.weight || 400)
  const settings = { ...options, font, weight: resolved?.weight ?? (options.weight || 400), ...(resolved?.style ? { fontStyle: resolved.style } : {}) }
  const content = drawing.typography ? value.normalize("NFC") : value
  return identityCanvasNode({ kind: "text", label: clean(content).slice(0, 72) || "Empty text", x, y, width, height: options.height || size * 1.3, text: clean(content), fill: options.fill, fontSize: size, font, weight: settings.weight, ...(settings.fontStyle ? { fontStyle: settings.fontStyle } : {}), ...(options.align ? { align: options.align } : {}), spacing: options.spacing || 0 }, renderText(content, x, y, width, size, settings).svg)
}
function renderText(value: string, x: number, y: number, width: number, size: number, options: IdentityTextOptions = {}): IdentityTextRender {
  const content = clean(options.fontStyle ? value.normalize("NFC") : value)
  if (!content) return { svg: "" }
  const availableHeight = options.height || size * 1.3
  const font = options.font || UTILITY_FONT, weight = options.weight || 400
  const measure = textMeasurer(font, weight, options.fontStyle)
  const spacing = options.spacing || 0
  const lineWidth = (line: string, fittedSize: number) => Math.max(0, measure(line) * fittedSize + (spacing ? Math.max(0, graphemes(line).length - 1) * spacing : 0))
  const wrap = (fittedSize: number): string[] => content.split("\n").flatMap(paragraph => {
    if (!paragraph.trim()) return [""]
    const lines: string[] = []
    let line = ""
    for (const word of paragraph.trim().split(/\s+/u)) {
      const joined = line ? `${line} ${word}` : word
      if (lineWidth(joined, fittedSize) <= width * .97) { line = joined; continue }
      if (line) { lines.push(line); line = "" }
      for (const character of graphemes(word)) {
        if (line && lineWidth(line + character, fittedSize) > width * .97) { lines.push(line); line = "" }
        line += character
      }
    }
    if (line) lines.push(line)
    // Balance display copy within each paragraph without adding breaks to the
    // editable source. The classic route retains its original wrapping.
    if (options.balance && lines.length > 1 && paragraph.trim().split(/\s+/u).every(word => lineWidth(word, fittedSize) <= width * .97)) {
      for (let pass = 0; pass < 4; pass++) {
        let changed = false
        for (let index = lines.length - 2; index >= 0; index--) {
          const words = `${lines[index]} ${lines[index + 1]}`.split(/\s+/u)
          if (words.length < 3) continue
          const score = (left: string, right: string) => {
            const first = lineWidth(left, fittedSize), second = lineWidth(right, fittedSize)
            return (first - second) ** 2 + (index + 2 === lines.length && second < width * .3 ? width ** 2 : 0)
          }
          let best = score(lines[index], lines[index + 1]), split = -1
          for (let position = 1; position < words.length; position++) {
            const first = words.slice(0, position).join(" "), second = words.slice(position).join(" ")
            if (lineWidth(first, fittedSize) > width * .97 || lineWidth(second, fittedSize) > width * .97) continue
            const candidate = score(first, second)
            if (candidate + .01 < best) { best = candidate; split = position }
          }
          if (split !== -1) { lines[index] = words.slice(0, split).join(" "); lines[index + 1] = words.slice(split).join(" "); changed = true }
        }
        if (!changed) break
      }
    }
    return lines
  })
  let fittedSize = size, lines = wrap(fittedSize)
  for (let attempt = 0; attempt < 90 && lines.length * fittedSize * 1.3 > availableHeight; attempt++) {
    fittedSize *= .9
    lines = wrap(fittedSize)
  }
  const firstLetter = content.match(/\p{Letter}/u)?.[0] || ""
  const rtl = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/u.test(firstLetter)
  const inset = Math.min(width * .015, fittedSize * .04)
  const origin = options.align === "center" ? x + width / 2 : options.align === "end" ? (rtl ? x + inset : x + width - inset) : rtl ? x + width - inset : x + inset
  const anchor = options.align === "center" ? "middle" : options.align === "end" ? "end" : undefined
  const svg = `<text data-identity-text-box="${x} ${y} ${width} ${availableHeight}" x="${origin}" y="${y + fittedSize}" font-size="${fittedSize.toFixed(2)}" font-family="${xml(font)}" font-weight="${weight}"${options.fontStyle ? ` font-style="${options.fontStyle}"` : ""} fill="${options.fill || "currentColor"}"${spacing ? ` letter-spacing="${spacing}"` : ""}${rtl ? ' direction="rtl" unicode-bidi="plaintext"' : ""}${anchor || rtl ? ` text-anchor="${anchor || "start"}"` : ""}>${lines.map((line, index) => `<tspan x="${origin}" dy="${index ? (fittedSize * 1.16).toFixed(2) : 0}"${line ? ` textLength="${Math.min(width * .97, lineWidth(line, fittedSize)).toFixed(2)}" lengthAdjust="spacingAndGlyphs"` : ""}>${xml(line)}</tspan>`).join("")}</text>`
  const lineBoxHeight = lines.length * fittedSize * 1.3
  return { svg, textFit: { fontSize: Number(fittedSize.toFixed(2)), lineCount: lines.length, lineBoxHeight, availableHeight, fitsHeight: lineBoxHeight <= availableHeight } }
}
function rule(x: number, y: number, width: number, color: string): string {
  return identityCanvasNode({ kind: "shape", label: "Divider", x, y: y - .5, width, height: 1, fill: color }, `<path d="M${x} ${y}h${width}" fill="none" stroke="${color}" stroke-opacity=".25"/>`)
}
function label(drawing: Drawing, value: string, x: number, y: number, color: string, width = 900): string {
  return text(drawing, value, x, y, width, 13, { fill: color, weight: 600, spacing: 1.7 })
}
function rect(x: number, y: number, width: number, height: number, color: string): string {
  return identityCanvasNode({ kind: "shape", label: "Color surface", x, y, width, height, fill: color }, `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${color}"/>`)
}
function roundedRect(x: number, y: number, width: number, height: number, color: string, radius: number, stroke?: string): string {
  const outline = stroke ? ` stroke="${stroke}" stroke-width="2"` : ""
  return identityCanvasNode({ kind: "shape", label: "Rounded color surface", x, y, width, height, fill: color }, `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="${color}"${outline}/>`)
}

function logoBytes(source: IdentityLogoSource): Uint8Array {
  const separator = source.dataUrl.indexOf(",")
  const header = source.dataUrl.slice(0, separator)
  const encoded = source.dataUrl.slice(separator + 1)
  if (/;base64$/i.test(header)) {
    const binary = atob(encoded)
    return Uint8Array.from(binary, character => character.charCodeAt(0))
  }
  return strToU8(decodeURIComponent(encoded))
}
function checkedLogo(source: IdentityLogoSource): IdentityLogoSource {
  if (!["image/png", "image/jpeg", "image/webp", "image/svg+xml"].includes(source.mime)) throw new Error("Choose a PNG, JPEG, WebP or SVG logo.")
  if (!source.dataUrl.startsWith(`data:${source.mime}`) || !/^data:image\/(?:png|jpeg|webp|svg\+xml)(?:;charset=[\w-]+)?(?:;base64)?,/i.test(source.dataUrl)) throw new Error("The logo must be an embedded image data URL.")
  if (source.dataUrl.length > MAX_LOGO_BYTES * 1.5) throw new Error("Choose a logo below 12 MB.")
  let bytes: Uint8Array
  try { bytes = logoBytes(source) } catch { throw new Error("The embedded logo could not be read.") }
  if (!bytes.length || bytes.byteLength > MAX_LOGO_BYTES) throw new Error("Choose a non-empty logo below 12 MB.")
  if (source.bytes && (source.bytes.length !== bytes.length || source.bytes.some((value, index) => value !== bytes[index]))) throw new Error("The logo file bytes do not match its embedded preview.")
  return { dataUrl: source.dataUrl, name: clean(source.name), mime: source.mime, bytes }
}

interface Drawing { recipe: IdentityRecipe; logo?: IdentityLogoSource; study?: IdentityStudySourceSnapshot; typography?: IdentityTypography }
function displayFont(drawing: Drawing): string { return drawing.typography?.font("primary")?.cssFamily || FONTS[drawing.recipe.typeface] }
function utilityFont(drawing: Drawing): string { return drawing.typography?.font("supporting")?.cssFamily || UTILITY_FONT }
function embeddedFonts(drawing: Drawing): string { return drawing.typography ? `<style>${drawing.typography.embeddedCss}</style>` : "" }

function studyVariant(drawing: Drawing, ground: string | undefined): { variant: IdentityStudyVariant; plate: boolean } {
  if (!drawing.study || !ground) throw new Error("An authored identity placement needs its actual background.")
  for (const variant of IDENTITY_STUDY_VARIANTS) {
    if (drawing.study.study.variants[variant]?.background.toLowerCase() === ground.toLowerCase()) return { variant, plate: false }
  }
  return { variant: "primary", plate: true }
}
function studyImage(drawing: Drawing, role: IdentityMasterRole, variant: IdentityStudyVariant, x: number, y: number, width: number, height: number): string {
  const source = drawing.study?.variants[variant]?.[role]
  if (!source) throw new Error("The authored identity master is unavailable. Reopen or replace the study.")
  return `<use data-identity-study="${xml(drawing.study!.study.id)}" data-identity-role="${role}" data-identity-variant="${variant}" href="#identity-study-${variant}-${role}" x="${x}" y="${y}" width="${width}" height="${height}"/>`
}
function studyDefinitions(drawing: Drawing, content: string): string {
  if (!drawing.study) return ""
  const definitions = IDENTITY_STUDY_VARIANTS.flatMap(variant => IDENTITY_MASTER_ROLES.flatMap(role => {
    const id = `identity-study-${variant}-${role}`, source = drawing.study?.variants[variant]?.[role]
    return source && content.includes(`href="#${id}"`) ? [`<symbol id="${id}"><title>${xml(source.name)}</title><image href="${xml(source.dataUrl)}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet"/></symbol>`] : []
  }))
  return `<defs>${definitions.join("")}</defs>`
}
function placeIdentityMaster(drawing: Drawing, role: IdentityMasterRole, x: number, y: number, width: number, height: number, ground: string | undefined): string {
  const { variant, plate } = studyVariant(drawing, ground)
  const background = drawing.study!.study.variants.primary.background
  const content = (plate ? `<rect data-identity-study-plate="${xml(ground!)}" x="${x}" y="${y}" width="${width}" height="${height}" fill="${background}"/>` : "") + studyImage(drawing, role, variant, x, y, width, height)
  return identityCanvasNode({ kind: "image", label: `Authored ${role === "horizontalLockup" ? "horizontal lockup" : role}`, x, y, width, height }, content)
}

/** Normalized 100 × 100 geometry shared by the signature and expressive graphics. */
function markGeometry(drawing: Drawing, color: string): string {
  const monogram = text(drawing, graphemes(clean(drawing.recipe.name))[0] || "?", 10, 0, 80, 78, { height: 100, font: displayFont(drawing), fill: color, weight: 700 })
  const marks: Record<IdentityRecipe["mark"], readonly string[]> = {
    orbit: [
      `<path d="M50 10 62 38 90 50 62 62 50 90 38 62 10 50 38 38z M50 37a13 13 0 1 0 0 26a13 13 0 1 0 0-26z" fill-rule="evenodd"/><path d="M20 80 80 20" fill="none" stroke="${color}" stroke-width="3"/>`,
      `<path d="M18 40V18h22M60 18h22v22M82 60v22H60M40 82H18V60" fill="none" stroke="${color}" stroke-width="8" stroke-linecap="square"/><circle cx="50" cy="50" r="13"/>`,
      `<path d="M18 32 50 14 82 32 82 68 50 86 18 68z" fill="none" stroke="${color}" stroke-width="7"/><path d="M31 50 50 39 69 50 50 61z"/>`,
      `<ellipse cx="50" cy="50" rx="36" ry="19" transform="rotate(-34 50 50)" fill="none" stroke="${color}" stroke-width="7"/><circle cx="50" cy="50" r="12"/><circle cx="78" cy="30" r="5"/>`,
    ],
    ribbon: [
      `<path d="M19 68C4 35 35 8 61 19c31 13 21 50-7 54-23 3-36-23-19-39 13-12 33-5 34 9" fill="none" stroke="${color}" stroke-width="9" stroke-linecap="round"/>`,
      `<path d="M16 70C32 24 61 10 80 25c17 13 7 36-8 35-12-1-15-16-6-22M20 82C36 36 58 18 72 21" fill="none" stroke="${color}" stroke-width="8" stroke-linecap="round"/>`,
      `<path d="M18 74C30 45 30 27 50 27s20 46 40 46M18 51C30 51 35 39 50 39s20 23 32 23" fill="none" stroke="${color}" stroke-width="7" stroke-linecap="round"/>`,
      `<path d="M18 69C38 69 33 26 53 26s10 48 29 48M20 49C37 49 38 16 56 16s20 36 25 36" fill="none" stroke="${color}" stroke-width="7" stroke-linecap="round"/>`,
    ],
    monogram: [
      `<path d="M16 26V16h20M64 16h20v20M84 64v20H64M36 84H16V64" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="square"/>${monogram}`,
      `<path d="M15 78h70" fill="none" stroke="${color}" stroke-width="4"/><path d="M78 15v70" fill="none" stroke="${color}" stroke-width="2" opacity=".62"/>${monogram}`,
      `<circle cx="50" cy="50" r="43" fill="none" stroke="${color}" stroke-width="3"/><circle cx="50" cy="50" r="37" fill="none" stroke="${color}" stroke-width="1" opacity=".52"/>${monogram}`,
      `<path d="M16 22h68M50 14v72" fill="none" stroke="${color}" stroke-width="2" opacity=".78"/>${monogram}`,
    ],
  }
  return marks[drawing.recipe.mark][drawing.recipe.markVariation] || marks[drawing.recipe.mark][0]
}
function symbol(drawing: Drawing, x: number, y: number, size: number, color: string, ground?: string): string {
  if (drawing.study) return placeIdentityMaster(drawing, "symbol", x, y, size, size, ground)
  if (drawing.logo) return identityCanvasNode({ kind: "image", label: "Original logo", x, y, width: size, height: size }, `<use data-identity-asset="original" href="#identity-original" x="${x}" y="${y}" width="${size}" height="${size}"/>`)
  return identityCanvasNode({ kind: "artwork", label: "Brand symbol", x, y, width: size, height: size, fill: color }, `<g data-identity-mark="${drawing.recipe.mark}" data-identity-mark-variant="${drawing.recipe.markVariation}" transform="translate(${x} ${y}) scale(${size / 100})" fill="${color}">${markGeometry(drawing, color)}</g>`)
}

export function identityMarkVariationPreview(input: IdentityRecipe, variation: number, preparedTypography?: IdentityTypography): string {
  const recipe = identityRecipeSchema.parse({ ...input, markVariation: variation })
  const drawing: Drawing = { recipe, ...(recipe.fontSource === "board" && preparedTypography instanceof IdentityTypography && preparedTypography.ready ? { typography: preparedTypography } : {}) }
  const artwork = symbol(drawing, 4, 4, 92, recipe.ink).replace(/<!--identity-canvas:[\s\S]*?-->|<!--\/identity-canvas-->/g, "")
  // Inline picker SVGs use the session's already loaded faces; keep font
  // binaries in the self-contained export artwork, not four DOM thumbnails.
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" role="img" aria-label="${xml(IDENTITY_MARK_VARIATIONS[recipe.mark][variation]?.name || "Brand mark")}"><rect width="100" height="100" fill="${recipe.paper}"/>${artwork}</svg>`
}
function wordmark(drawing: Drawing, x: number, y: number, width: number, height: number, color: string, size = 100, ground?: string, align?: IdentityTextOptions["align"]): string {
  if (drawing.study) return placeIdentityMaster(drawing, "wordmark", x, y, width, height, ground)
  if (drawing.logo) return identityCanvasNode({ kind: "image", label: "Original logo", x, y, width, height }, `<use data-identity-asset="original" href="#identity-original" x="${x}" y="${y}" width="${width}" height="${height}"/>`)
  return text(drawing, drawing.recipe.name, x, y, width, size, { height, fill: color, font: displayFont(drawing), weight: drawing.recipe.direction === "atelier" ? 400 : 700, align })
}
function pattern(drawing: Drawing, x: number, y: number, width: number, height: number, color: string, size = 100, ground?: string): string {
  const marks: string[] = []
  const cell = Math.min(size, width, height), pitch = cell * 1.2
  const stagger = (!drawing.logo || drawing.study) && drawing.recipe.direction === "atelier"
  const offset = stagger ? pitch / 2 : 0
  const columns = Math.max(1, Math.floor((width - offset + pitch - cell) / pitch)), rows = Math.max(1, Math.floor((height + pitch - cell) / pitch))
  const gridWidth = (columns - 1) * pitch + cell + (rows > 1 ? offset : 0), gridHeight = (rows - 1) * pitch + cell
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    const cellX = x + (width - gridWidth) / 2 + column * pitch + (row % 2 ? offset : 0), cellY = y + (height - gridHeight) / 2 + row * pitch
    marks.push(drawing.study ? studyImage(drawing, "symbol", studyVariant(drawing, ground).variant, cellX, cellY, cell, cell) : symbol(drawing, cellX, cellY, cell, color))
  }
  if (drawing.study) {
    const { plate } = studyVariant(drawing, ground)
    const background = plate ? `<rect data-identity-study-plate="${xml(ground!)}" x="${x}" y="${y}" width="${width}" height="${height}" fill="${drawing.study.study.variants.primary.background}"/>` : ""
    return identityCanvasNode({ kind: "image", label: "Authored symbol motif", x, y, width, height }, `${background}<g data-identity-motif="authored">${marks.join("")}</g>`)
  }
  return identityCanvasNode({ kind: drawing.logo ? "image" : "artwork", label: "Repeated brand motif", x, y, width, height, ...(drawing.logo ? {} : { fill: color }) }, `<g data-identity-motif="${drawing.logo ? "supplied" : `${drawing.recipe.mark}-${drawing.recipe.markVariation}`}" data-identity-motif-rhythm="${stagger ? "half-step" : "aligned"}">${marks.join("")}</g>`)
}
function artwork(drawing: Drawing, x: number, y: number, width: number, height: number, color: string, ground?: string): string {
  return identityCanvasNode({ kind: drawing.study ? "image" : "artwork", label: drawing.study ? "Authored symbol expression" : "Geometric illustration", x, y, width, height, ...(drawing.logo || drawing.study ? {} : { fill: color }) }, renderArtwork(drawing, x, y, width, height, color, ground))
}
function renderArtwork(drawing: Drawing, x: number, y: number, width: number, height: number, color: string, ground?: string): string {
  const { recipe } = drawing
  const system = identityGraphicSystem(recipe, !!drawing.logo, drawing.study?.study)
  const attributes = `data-identity-graphic="${drawing.study ? "authored" : drawing.logo ? "supplied" : `${recipe.mark}-${recipe.markVariation}`}" data-identity-graphic-direction="${recipe.direction}" data-identity-graphic-treatment="${system.treatment}" data-identity-graphic-bounds="${x} ${y} ${width} ${height}"`
  if (drawing.study) {
    const { variant, plate } = studyVariant(drawing, ground)
    const margin = Math.min(width, height) * .08
    const size = Math.min(width - margin * 2, height - margin * 2)
    const mark = (left: number, top: number) => studyImage(drawing, "symbol", variant, left, top, size, size)
    let content: string
    if (recipe.direction === "atelier") {
      const gap = size * .24, columns = Math.max(1, Math.floor((width - margin * 2 + gap) / (size + gap)))
      const start = (width - columns * size - (columns - 1) * gap) / 2
      content = Array.from({ length: columns }, (_, column) => mark(start + column * (size + gap), (height - size) / 2)).join("")
    } else {
      content = mark(recipe.direction === "signal" ? width - margin - size : (width - size) / 2, (height - size) / 2)
    }
    // Authored source geometry has no permission to be cropped, quartered or
    // overlapped. Keep the field atomic so existing canvas edit targets survive.
    const background = plate ? `<rect data-identity-study-plate="${xml(ground!)}" x="${x}" y="${y}" width="${width}" height="${height}" fill="${drawing.study.study.variants.primary.background}"/>` : ""
    return `<g ${attributes}>${background}<g transform="translate(${x} ${y})">${content}</g></g>`
  }
  if (drawing.logo && !drawing.study) return `<g ${attributes}><use data-identity-asset="original" href="#identity-original" x="${x + width * .04}" y="${y + height * .08}" width="${width * .92}" height="${height * .84}"/></g>`
  const clipId = `identity-graphic-${recipe.mark}-${recipe.markVariation}-${recipe.direction}-${x}-${y}-${width}-${height}`
  const geometry = markGeometry(drawing, color)
  const mark = (left: number, top: number, size: number): string => `<g data-identity-graphic-source="${recipe.mark}-${recipe.markVariation}" transform="translate(${left} ${top}) scale(${size / 100})" fill="${color}">${geometry}</g>`
  let content: string
  if (recipe.direction === "atelier") {
    if (recipe.layoutVersion === "directional") {
      const size = height * 1.05, pitch = size * .96, columns = Math.ceil(width / pitch) + 2
      content = Array.from({ length: columns }, (_, column) => mark(column * pitch - size * .4, (height - size) / 2, size)).join("")
    } else {
      const size = height * .9, pitch = size * .68
      const columns = Math.ceil(width / pitch) + 1
      content = [0, 1].map(row => Array.from({ length: columns }, (_, column) => mark(column * pitch - size * .28 - row * pitch / 2, row * height * .48 - size * .15, size)).join("")).join("")
    }
  } else if (recipe.direction === "monument") {
    const gutter = Math.min(width, height) * .035, cellWidth = (width - gutter) / 2, cellHeight = (height - gutter) / 2
    const size = Math.min(width, height) * 1.08, markLeft = (width - size) / 2, markTop = (height - size) / 2
    content = [0, 1, 2, 3].map(index => {
      const column = index % 2, row = Math.floor(index / 2), left = column * (cellWidth + gutter), top = row * (cellHeight + gutter)
      const cellClip = `${clipId}-cell-${index}`
      return `<defs><clipPath id="${cellClip}" clipPathUnits="userSpaceOnUse"><rect x="${left}" y="${top}" width="${cellWidth}" height="${cellHeight}"/></clipPath></defs><g clip-path="url(#${cellClip})">${mark(markLeft, markTop, size)}</g>`
    }).join("")
  } else {
    const size = Math.max(width * .92, height * 1.62)
    content = mark(width * .65 - size / 2, height * .53 - size / 2, size) + (recipe.layoutVersion === "directional" ? "" : mark(width * .015, height * .015, Math.min(width, height) * .23))
  }
  return `<g ${attributes}><defs><clipPath id="${clipId}" clipPathUnits="userSpaceOnUse"><rect x="${x}" y="${y}" width="${width}" height="${height}"/></clipPath></defs><g clip-path="url(#${clipId})"><g transform="translate(${x} ${y})">${content}</g></g></g>`
}
function palette(drawing: Drawing, x: number, y: number, width: number, height: number, locate = (left: number, _width: number) => left): string {
  const { recipe } = drawing
  return [["01 / Ink", recipe.ink], ["02 / Paper", recipe.paper], ["03 / Accent", recipe.accent], ["04 / Mist", mix(recipe.paper, recipe.ink, .16)]].map(([name, color], index) => {
    const start = locate(x + index * width / 4, width / 4)
    return rect(start, y, width / 4, height, color) + label(drawing, name, start + 24, y + 22, foreground(color), width / 4 - 48) + text(drawing, color.toUpperCase(), start + 24, y + height - 48, width / 4 - 48, 17, { fill: foreground(color), font: FONTS.mono })
  }).join("")
}
function scene(drawing: Drawing, id: string, title: string, description: string, width: number, height: number, content: string, transparent = false, backgroundFill = drawing.recipe.paper): IdentityScene {
  const balance = drawing.recipe.layoutVersion === "directional" && ["01-identity-board", "03-digital", "04-campaign"].includes(id)
  const canvas = compileIdentityCanvas((transparent ? "" : identityCanvasNode({ kind: "shape", label: "Canvas background", x: 0, y: 0, width, height, fill: backgroundFill, background: true }, `<rect x="0" y="0" width="${width}" height="${height}" fill="${backgroundFill}"/>`)) + content, id, drawing.recipe.canvasEdits, node => renderText(node.text || "", node.x, node.y, node.width, node.fontSize || 16, { height: node.height, fill: node.fill, font: node.font, weight: node.weight, fontStyle: node.fontStyle, align: node.align, spacing: node.spacing, balance: balance && (node.fontSize || 16) >= 32 }), balance && compositionRtl(drawing) ? node => width - node.x - node.width : undefined)
  return { id, title, description, filename: `${id}.svg`, width, height, elements: canvas.elements,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="identity-title identity-description"><title id="identity-title">${xml(drawing.recipe.name)} — ${xml(title)}</title><desc id="identity-description">${xml(description)} Editable identity concept. ${xml(drawing.recipe.tagline)}</desc>${embeddedFonts(drawing)}${studyDefinitions(drawing, canvas.svg)}${drawing.logo ? `<defs><symbol id="identity-original"><title>${xml(drawing.logo.name)}</title><image href="${xml(drawing.logo.dataUrl)}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet"/></symbol></defs>` : ""}<g color="${drawing.recipe.ink}" font-family="${utilityFont(drawing)}">${canvas.svg}</g></svg>` }
}

/** Context studies keep their material planes and printing separately editable. */
function referenceApplicationContext(drawing: Drawing, context: NonNullable<IdentityReferenceTemplate["slots"][number]["applicationContext"]>, box: { x: number; y: number; width: number; height: number }): string {
  const r = drawing.recipe, { x, y, width: w, height: h } = box
  const plane = (label: string, left: number, top: number, width: number, height: number, fill: string, radius = 0): string => identityCanvasNode(
    { kind: "shape", label, x: left, y: top, width, height, fill },
    `<rect x="${left}" y="${top}" width="${width}" height="${height}" rx="${radius}" fill="${fill}"/>`,
  )
  const copy = (value: string, left: number, top: number, width: number, height: number, size: number, ground: string, supporting = false): string => text(drawing, value, left, top, width, size, { height, fill: foreground(ground), font: supporting ? utilityFont(drawing) : displayFont(drawing), weight: supporting ? 400 : 600, balance: true })
  const signature = (left: number, top: number, width: number, height: number, ground: string): string => {
    if (drawing.study) return placeIdentityMaster(drawing, "horizontalLockup", left, top, width, height, ground)
    if (drawing.logo) return wordmark(drawing, left, top, width, height, foreground(ground), height * .55, ground)
    const size = Math.min(height * .72, width * .18), gap = size * .3
    const nameWidth = width - size - gap, weight = r.direction === "atelier" ? 400 : 700
    const measure = textMeasurer(displayFont(drawing), weight)
    let nameSize = height * .44
    while (measure(r.name) * nameSize > nameWidth * .94 && nameSize > 5) nameSize *= .9
    const wrappedName = nameSize < 14 && clean(r.name).split(/\s+/u).length > 1
    const lettering = wrappedName
      ? text(drawing, r.name, left + size + gap, top + height * .04, nameWidth, Math.min(height * .32, nameWidth * .94 / Math.max(...clean(r.name).split(/\s+/u).map(measure))), { height: height * .92, fill: foreground(ground), font: displayFont(drawing), weight, balance: true })
      : wordmark(drawing, left + size + gap, top + height / 2 - nameSize * .36, nameWidth, nameSize * 1.3, foreground(ground), nameSize, ground)
    return symbol(drawing, left, top + (height - size) / 2, size, contrast(r.accent, ground) >= 3 ? r.accent : foreground(ground), ground)
      + lettering
  }
  let content = ""
  if (context === "paired-cards") {
    content += plane("Business card stage", x, y, w, h, mix(r.paper, r.ink, .07))
    const back = { x: x + w * .11, y: y + h * .16, width: w * .76, height: h * .36 }
    const front = { x: x + w * .06, y: y + h * .49, width: w * .82, height: h * .37 }
    content += plane("Business card stock edges", back.x + 4, back.y + 5, back.width, back.height, mix(r.ink, r.paper, .2))
      + plane("Business card reverse", back.x, back.y, back.width, back.height, r.ink)
      + signature(back.x + back.width * .1, back.y + back.height * .34, back.width * .8, back.height * .32, r.ink)
    content += plane("Business card front stock edge", front.x + 4, front.y + 5, front.width, front.height, mix(r.paper, r.ink, .24))
      + plane("Business card front", front.x, front.y, front.width, front.height, r.paper)
      + wordmark(drawing, front.x + front.width * .08, front.y + front.height * .16, front.width * .68, front.height * .23, foreground(r.paper), 23, r.paper)
      + copy(r.industry, front.x + front.width * .08, front.y + front.height * .43, front.width * .68, front.height * .18, 13, r.paper, true)
      + copy(r.tagline, front.x + front.width * .08, front.y + front.height * .73, front.width * .84, front.height * .17, 12, r.paper, true)
    const markSize = front.width * .13
    content += symbol(drawing, front.x + front.width * .79, front.y + front.height * .18, markSize, contrast(r.accent, r.paper) >= 3 ? r.accent : foreground(r.paper), r.paper)
  } else if (context === "architectural-sign") {
    const wall = mix(r.paper, r.ink, .09), recess = mix(r.paper, r.ink, .32)
    content += plane("Architectural wall", x, y, w, h, wall)
      + plane("Recessed facade", x + w * .79, y, w * .21, h, recess)
      + plane("Facade reveal", x + w * .775, y, w * .015, h, mix(r.ink, r.paper, .35))
      + plane("Wall lower course", x, y + h * .87, w * .775, h * .13, mix(wall, r.ink, .07))
    const sign = { x: x + w * .07, y: y + h * .32, width: w * .83, height: h * .32 }
    content += plane("Sign mounting depth", sign.x + 6, sign.y + 8, sign.width, sign.height, mix(r.ink, r.paper, .23))
      + plane("Exterior sign face", sign.x, sign.y, sign.width, sign.height, r.ink)
      + signature(sign.x + sign.width * .08, sign.y + sign.height * .23, sign.width * .84, sign.height * .54, r.ink)
      + copy(r.industry, x + w * .07, y + h * .13, w * .62, h * .12, 16, wall, true)
  } else {
    content += plane("Device study ground", x, y, w, h, mix(r.paper, r.ink, .09))
    const device = { x: x + w * .23, y: y + h * .035, width: w * .54, height: h * .93 }
    const frame = r.ink, screen = mix(r.ink, r.paper, .035), bezel = w * .018
    content += plane("Device edge", device.x + 3, device.y + 2, device.width, device.height, mix(r.ink, r.paper, .4), 25)
      + plane("Device frame", device.x, device.y, device.width, device.height, frame, 25)
      + plane("Device screen", device.x + bezel, device.y + bezel, device.width - bezel * 2, device.height - bezel * 2, screen, 20)
      + plane("Device speaker", device.x + device.width * .36, device.y + h * .025, device.width * .28, h * .009, mix(frame, r.paper, .27), 3)
    const tileSize = device.width * .48, tileX = device.x + (device.width - tileSize) / 2, tileY = device.y + device.height * .24
    content += plane("Application icon tile", tileX, tileY, tileSize, tileSize, r.accent, tileSize * .23)
      + symbol(drawing, tileX + tileSize * .15, tileY + tileSize * .15, tileSize * .7, foreground(r.accent), r.accent)
      + wordmark(drawing, device.x + device.width * .1, device.y + device.height * .57, device.width * .8, device.height * .15, foreground(screen), 20, screen)
      + copy(r.tagline, device.x + device.width * .13, device.y + device.height * .78, device.width * .74, device.height * .12, 12, screen, true)
  }
  return `<g data-reference-context="${context}">${content}</g>`
}

/** Reference compositions reuse real editable artwork, never a flattened reference JPG. */
function referenceBoard(drawing: Drawing, template: IdentityReferenceTemplate, applications: IdentityLogoSource[], layoutVersion = 1, referenceApplications: Record<string, PreparedReferenceApplication> = {}, assignments: Record<string, string> = {}): IdentityScene {
  const layout = identityReferenceTemplateLayout(template, layoutVersion)
  if (!layout) throw new Error("The selected reference-template layout is not available.")
  const r = drawing.recipe
  let applicationIndex = 0
  const roundedBoard = template.id === "serro"
  const refinedApplications = template.id === "inova" && layoutVersion >= 2
  const fittedNameSize = (width: number, desired: number, weight = 600) => {
    const measure = textMeasurer(displayFont(drawing), weight)
    let size = desired
    while (size > 10 && measure(r.name) * size > width * .94) size *= .9
    return size
  }
  const panels = layout.slots.map(sourceSlot => {
    const scaleX = roundedBoard ? (template.width - 32) / template.width : 1
    const scaleY = roundedBoard ? (template.height - 32) / template.height : 1
    const slot = roundedBoard ? { ...sourceSlot, x: 16 + sourceSlot.x * scaleX, y: 16 + sourceSlot.y * scaleY, width: sourceSlot.width * scaleX, height: sourceSlot.height * scaleY } : sourceSlot
    const ground = r[slot.ground]
    const color = contrast(r.ink, ground) >= 4.5 ? r.ink : contrast(r.paper, ground) >= 4.5 ? r.paper : foreground(ground)
    const graphicColor = contrast(r.accent, ground) >= 3 ? r.accent : color
    const pad = Math.min(40, slot.width * .075, slot.height * .12)
    const x = slot.x + pad, y = slot.y + pad, width = slot.width - 2 * pad, height = slot.height - 2 * pad
    const copy = (value: string, size: number, family = displayFont(drawing), weight = 400) => text(drawing, value, x, y, width, size, { height, fill: color, font: family, weight, balance: true })
    let content = roundedBoard ? roundedRect(slot.x, slot.y, slot.width, slot.height, ground, 30, r.accent) : rect(slot.x, slot.y, slot.width, slot.height, ground)
    switch (slot.kind) {
      case "signature": {
        if (drawing.study) content += placeIdentityMaster(drawing, "horizontalLockup", x, y, width, height, ground)
        else if (drawing.logo) content += wordmark(drawing, x, y, width, height, color, slot.size || 100, ground)
        else {
          const size = Math.min(height * .65, width * .18)
          content += symbol(drawing, x, y + (height - size) / 2, size, graphicColor, ground)
          const wordmarkWidth = width - size * 1.3
          const nameSize = fittedNameSize(wordmarkWidth, slot.size || Math.min(130, height * .34), r.direction === "atelier" ? 400 : 700)
          const nameTop = refinedApplications ? y + height / 2 - nameSize * .36 : y + height * .24
          const nameHeight = refinedApplications ? nameSize * 1.3 : height * .6
          content += wordmark(drawing, x + size * 1.3, nameTop, wordmarkWidth, nameHeight, color, nameSize, ground)
        }
        break
      }
      case "symbol": {
        const size = Math.min(width, height) * .7
        content += symbol(drawing, x + (width - size) / 2, y + (height - size) / 2, size, color, ground)
        break
      }
      case "pattern":
        content += pattern(drawing, x, y, width, height, graphicColor, Math.min(height * .8, width / 4), ground)
        break
      case "graphic":
        content += artwork(drawing, slot.x, slot.y, slot.width, slot.height, graphicColor, ground)
        break
      case "construction": {
        const size = Math.min(width, height) * .65, sx = x + (width - size) / 2, sy = y + (height - size) / 2
        const grid = Array.from({ length: 7 }, (_, index) => `<path d="M${sx + index * size / 6} ${sy}v${size}M${sx} ${sy + index * size / 6}h${size}" fill="none" stroke="${color}" stroke-opacity=".2"/>`).join("")
        content += identityCanvasNode({ kind: "artwork", label: "Proportion study grid", x: sx, y: sy, width: size, height: size, fill: color }, grid)
        content += symbol(drawing, sx + size * .1, sy + size * .1, size * .8, color, ground)
        break
      }
      case "application": {
        const applicationStart = content.length
        const application = applications[applicationIndex++ % Math.max(1, applications.length)]
        if (application) content += identityCanvasNode({ kind: "image", label: application.name || "Application artwork", x, y, width, height }, `<image href="${xml(application.dataUrl)}" x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid meet"/>`)
        else if (slot.mockupId) {
          const photograph = referenceApplications[slot.id]
          if (photograph) {
            if (photograph.mockupId !== (assignments[slot.id] || slot.mockupId) || photograph.mime !== "image/png" || !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(photograph.dataUrl)) throw new Error("The prepared photograph does not match this template panel.")
            content += identityCanvasNode({ kind: "image", photoFit: "fill", label: `Supplied mockup / ${photograph.name}`, x: slot.x, y: slot.y, width: slot.width, height: slot.height }, `<image data-reference-mockup="${xml(photograph.mockupId)}" href="${xml(photograph.dataUrl)}" x="${slot.x}" y="${slot.y}" width="${slot.width}" height="${slot.height}" preserveAspectRatio="xMidYMid slice"/>`)
          } else content += `<text x="${slot.x + slot.width / 2}" y="${slot.y + slot.height / 2}" text-anchor="middle" fill="${color}" font-size="16">Preparing supplied mockup</text>`
        }
        else if (slot.applicationContext) content += referenceApplicationContext(drawing, slot.applicationContext, slot)
        else {
          const id = slot.id, role = slot.applicationRole, darkPlate = contrast(r.ink, ground) >= 4.5 ? r.ink : r.paper
          const lightPlate = contrast(r.paper, darkPlate) >= 4.5 ? r.paper : ground
          // Later layouts inset printing to the narrowest lower face. Keep v1
          // geometry unchanged so its persisted element addresses remain valid.
          const centeredPackagingPrint = layoutVersion >= 2 && !role && (id.includes("bag") || id.includes("product") || id.includes("merchandise") || id.includes("packaging"))
          const applicationName = (left: number, top: number, nameWidth: number, nameHeight: number, size: number, background: string, balance = false): string => drawing.study
            ? wordmark(drawing, left, top, nameWidth, nameHeight, foreground(background), size, background)
            : text(drawing, r.name, left, top, nameWidth, size, { height: nameHeight, fill: foreground(background), font: displayFont(drawing), weight: 600, ...(balance ? { balance } : {}), ...(role === "reusable-bottle" || role === "crewneck" || role === "t-shirt" || centeredPackagingPrint ? { align: "center" as const } : {}) })
          if (id.includes("mobile") || id.includes("digital")) {
            const deviceWidth = Math.min(width * .62, height * .48), deviceHeight = Math.min(height * .92, deviceWidth * 1.8)
            const deviceX = x + (width - deviceWidth) / 2, deviceY = y + (height - deviceHeight) / 2
            content += roundedRect(deviceX, deviceY, deviceWidth, deviceHeight, darkPlate, Math.min(24, deviceWidth * .09))
            const screenInset = deviceWidth * .065, screenX = deviceX + screenInset, screenY = deviceY + screenInset * 1.35
            const screenWidth = deviceWidth - screenInset * 2, screenHeight = deviceHeight - screenInset * 2.2
            content += roundedRect(screenX, screenY, screenWidth, screenHeight, lightPlate, Math.min(17, screenWidth * .08))
            const markSize = Math.min(screenWidth * .38, screenHeight * .25)
            content += symbol(drawing, screenX + (screenWidth - markSize) / 2, screenY + screenHeight * .17, markSize, color, lightPlate)
            content += applicationName(screenX + 8, screenY + screenHeight * .5, screenWidth - 16, Math.min(32, screenHeight * .16), fittedNameSize(screenWidth - 16, Math.min(24, screenWidth * .19)), lightPlate, true)
            content += roundedRect(screenX + screenWidth * .18, screenY + screenHeight * .73, screenWidth * .64, Math.max(5, screenHeight * .055), r.accent, 8)
          } else if (id.includes("card") || id.includes("profile")) {
            const cardWidth = Math.min(width * .94, height * 1.55), cardHeight = Math.min(height * .66, cardWidth * .65)
            const cardX = x + (width - cardWidth) / 2, cardY = y + (height - cardHeight) / 2
            content += roundedRect(cardX, cardY, cardWidth, cardHeight, darkPlate, Math.min(22, cardHeight * .12), roundedBoard ? r.accent : undefined)
            const markSize = Math.min(cardHeight * .48, cardWidth * .22), markX = cardX + cardWidth * .09
            content += symbol(drawing, markX, cardY + (cardHeight - markSize) / 2, markSize, contrast(r.accent, darkPlate) >= 3 ? r.accent : foreground(darkPlate), darkPlate)
            const nameX = markX + markSize * 1.22, nameWidth = cardWidth - (nameX - cardX) - cardWidth * .08
            content += applicationName(nameX, cardY + cardHeight * .32, nameWidth, cardHeight * .28, fittedNameSize(nameWidth, Math.min(30, cardHeight * .2)), darkPlate)
            content += roundedRect(nameX, cardY + cardHeight * .7, nameWidth * .6, Math.max(3, cardHeight * .025), r.accent, 4)
          } else if (role === "reusable-bottle" || role === "crewneck" || id.includes("bag") || id.includes("product") || id.includes("merchandise") || id.includes("packaging")) {
            const packWidth = role === "reusable-bottle" && refinedApplications ? Math.min(width * .84, height * .64) : role === "t-shirt" && refinedApplications ? slot.width * .98 : Math.min(width * .72, height * .82)
            const packHeight = refinedApplications && (role === "reusable-bottle" || role === "t-shirt") ? Math.min(slot.height * .98, packWidth * 1.8) : Math.min(height * .74, packWidth * 1.05)
            const packX = x + (width - packWidth) / 2
            const packY = refinedApplications && (role === "reusable-bottle" || role === "t-shirt")
              ? Math.min(Math.max(slot.y, y + (height - packHeight) / 2), slot.y + slot.height - packHeight)
              : y + (height - packHeight) / 2
            const bottleWidth = packWidth * (refinedApplications ? .8 : .5), bottleHeight = packHeight * .96
            const bottleX = packX + (packWidth - bottleWidth) / 2, bottleY = packY + (packHeight - bottleHeight) / 2
            const bodyPath = role === "reusable-bottle"
                ? `<path data-application-shape="reusable-bottle" d="M${bottleX + bottleWidth * .43} ${bottleY + bottleHeight * .04}h${bottleWidth * .14}v${bottleHeight * .12}q${bottleWidth * .25} ${bottleHeight * .05} ${bottleWidth * .25} ${bottleHeight * .18}v${bottleHeight * .46}q0 ${bottleHeight * .16} -${bottleWidth * .12} ${bottleHeight * .16}h-${bottleWidth * .4}q-${bottleWidth * .12} 0 -${bottleWidth * .13} -${bottleHeight * .16}v-${bottleHeight * .46}q0 -${bottleHeight * .13} ${bottleWidth * .25} -${bottleHeight * .18}Z" fill="${darkPlate}" stroke="${color}" stroke-width="2"/><path d="M${bottleX + bottleWidth * .29} ${bottleY + bottleHeight * .54}q${bottleWidth * .21} -${bottleHeight * .06} ${bottleWidth * .42} 0v${bottleHeight * .15}q-${bottleWidth * .21} ${bottleHeight * .05} -${bottleWidth * .42} 0z" fill="${lightPlate}" fill-opacity=".12" stroke="${lightPlate}" stroke-opacity=".36" stroke-width="1"/><path d="M${bottleX + bottleWidth * .73} ${bottleY + bottleHeight * .38}v${bottleHeight * .2}" stroke="${lightPlate}" stroke-opacity=".38" stroke-width="3"/>`
              : role === "crewneck"
                ? `<path data-application-shape="crewneck" d="M${packX + packWidth * .32} ${packY + packHeight * .08}L${packX + packWidth * .2} ${packY + packHeight * .14} ${packX + packWidth * .04} ${packY + packHeight * .34} ${packX + packWidth * .16} ${packY + packHeight * .5} ${packX + packWidth * .27} ${packY + packHeight * .41}L${packX + packWidth * .24} ${packY + packHeight * .95}H${packX + packWidth * .76}L${packX + packWidth * .73} ${packY + packHeight * .41} ${packX + packWidth * .84} ${packY + packHeight * .5} ${packX + packWidth * .96} ${packY + packHeight * .34} ${packX + packWidth * .8} ${packY + packHeight * .14}L${packX + packWidth * .68} ${packY + packHeight * .08}Q${packX + packWidth * .62} ${packY + packHeight * .24} ${packX + packWidth * .5} ${packY + packHeight * .24}Q${packX + packWidth * .38} ${packY + packHeight * .24} ${packX + packWidth * .32} ${packY + packHeight * .08}Z" fill="${darkPlate}" stroke="${color}" stroke-width="2"/><path d="M${packX + packWidth * .34} ${packY + packHeight * .1}Q${packX + packWidth * .5} ${packY + packHeight * .31} ${packX + packWidth * .66} ${packY + packHeight * .1}M${packX + packWidth * .29} ${packY + packHeight * .44}l-${packWidth * .08} ${packHeight * .08}m${packWidth * .5} -${packHeight * .08}l${packWidth * .08} ${packHeight * .08}" fill="none" stroke="${lightPlate}" stroke-opacity=".56" stroke-width="2"/>`
                : role === "t-shirt"
                  ? `<path data-application-shape="t-shirt" fill-rule="evenodd" d="M${packX + packWidth * .29} ${packY + packHeight * .07}Q${packX + packWidth * .22} ${packY + packHeight * .07} ${packX + packWidth * .16} ${packY + packHeight * .13}L${packX + packWidth * .04} ${packY + packHeight * .21}L${packX + packWidth * .17} ${packY + packHeight * .5}L${packX + packWidth * .29} ${packY + packHeight * .43}L${packX + packWidth * .26} ${packY + packHeight * .96}H${packX + packWidth * .74}L${packX + packWidth * .71} ${packY + packHeight * .43}L${packX + packWidth * .83} ${packY + packHeight * .5}L${packX + packWidth * .96} ${packY + packHeight * .21}L${packX + packWidth * .84} ${packY + packHeight * .13}Q${packX + packWidth * .78} ${packY + packHeight * .07} ${packX + packWidth * .71} ${packY + packHeight * .07}Q${packX + packWidth * .65} ${packY + packHeight * .22} ${packX + packWidth * .5} ${packY + packHeight * .22}Q${packX + packWidth * .35} ${packY + packHeight * .22} ${packX + packWidth * .29} ${packY + packHeight * .07}Z" fill="${darkPlate}" stroke="${color}" stroke-width="2"/>`
                : `<path d="M${packX + packWidth * .1} ${packY + packHeight * .2}h${packWidth * .8}l-${packWidth * .06} ${packHeight * .78}h-${packWidth * .68}z" fill="${darkPlate}" stroke="${color}" stroke-width="2"/>`
            const objectLabel = role === "reusable-bottle" ? "Reusable bottle concept silhouette" : role === "crewneck" ? "Crewneck concept silhouette" : role === "t-shirt" ? "T-shirt concept silhouette" : "Packaging concept silhouette"
            const detailLabel = role === "reusable-bottle" ? "Reusable bottle cap and neck detail" : role === "crewneck" ? "Crewneck collar and seam detail" : role === "t-shirt" ? "T-shirt neckline and seams" : "Packaging handle"
            const detailPath = role === "reusable-bottle"
              ? `<rect x="${bottleX + bottleWidth * .4}" y="${bottleY + bottleHeight * .025}" width="${bottleWidth * .2}" height="${bottleHeight * .08}" rx="${bottleWidth * .03}" fill="${darkPlate}" stroke="${color}" stroke-width="2"/><path d="M${bottleX + bottleWidth * .39} ${bottleY + bottleHeight * .145}h${bottleWidth * .22}m-${bottleWidth * .2} ${bottleHeight * .04}h${bottleWidth * .18}" stroke="${lightPlate}" stroke-opacity=".55" stroke-width="2"/>`
              : role === "crewneck"
                ? `<path d="M${packX + packWidth * .33} ${packY + packHeight * .09}Q${packX + packWidth * .5} ${packY + packHeight * .3} ${packX + packWidth * .67} ${packY + packHeight * .09}" fill="none" stroke="${color}" stroke-width="3"/>`
                : role === "t-shirt"
                  ? `<path d="M${packX + packWidth * .31} ${packY + packHeight * .1}Q${packX + packWidth * .5} ${packY + packHeight * .24} ${packX + packWidth * .69} ${packY + packHeight * .1}M${packX + packWidth * .2} ${packY + packHeight * .46}l${packWidth * .1} ${packHeight * .07}v${packHeight * .39}m${packWidth * .4} -${packHeight * .39}v${packHeight * .39}M${packX + packWidth * .28} ${packY + packHeight * .93}h${packWidth * .44}" fill="none" stroke="${color}" stroke-opacity=".66" stroke-width="2"/>`
                : `<path d="M${packX + packWidth * .35} ${packY + packHeight * .23}v-${packHeight * .11}q0 -${packHeight * .2} ${packWidth * .15} -${packHeight * .2}t${packWidth * .15} ${packHeight * .2}v${packHeight * .11}" fill="none" stroke="${color}" stroke-width="3"/>`
            content += identityCanvasNode({ kind: "artwork", label: objectLabel, x: packX, y: packY, width: packWidth, height: packHeight, fill: darkPlate }, bodyPath)
            content += identityCanvasNode({ kind: "artwork", label: detailLabel, x: role === "t-shirt" ? packX : packX + packWidth * .35, y: packY, width: role === "t-shirt" ? packWidth : packWidth * .3, height: role === "t-shirt" ? packHeight : packHeight * .24, fill: "none" }, detailPath)
            const markSize = Math.min(packWidth * (role === "reusable-bottle" && refinedApplications ? .28 : role === "t-shirt" ? .14 : .42), packHeight * (role === "reusable-bottle" && refinedApplications ? .22 : role === "t-shirt" ? .12 : .32))
            content += symbol(drawing, packX + (packWidth - markSize) / 2, packY + packHeight * (role === "t-shirt" ? .39 : .35), markSize, contrast(r.accent, darkPlate) >= 3 ? r.accent : foreground(darkPlate), darkPlate)
            const nameTop = role === "t-shirt" ? .60 : .75
            const nameSize = Math.min(22, packWidth * (role === "reusable-bottle" ? .16 : role === "crewneck" ? .16 : role === "t-shirt" ? .12 : .16))
            const nameWidth = packWidth * (refinedApplications && role === "t-shirt" ? .36 : refinedApplications && role === "reusable-bottle" ? .34 : centeredPackagingPrint ? .58 : .76)
            const fittedNameWidth = centeredPackagingPrint || refinedApplications && (role === "t-shirt" || role === "reusable-bottle") ? nameWidth : packWidth * (role === "reusable-bottle" ? .32 : role === "crewneck" ? .48 : .76)
            const nameX = refinedApplications || centeredPackagingPrint ? packX + (packWidth - nameWidth) / 2 : packX + packWidth * .12
            content += applicationName(nameX, packY + packHeight * nameTop, nameWidth, packHeight * .12, fittedNameSize(fittedNameWidth, nameSize), darkPlate)
          } else if (id.includes("signage") || id.includes("banner")) {
            const boardWidth = Math.min(width * .94, height * 1.8), boardHeight = Math.min(height * .7, boardWidth * .62)
            const boardX = x + (width - boardWidth) / 2, boardY = y + (height - boardHeight) / 2
            content += roundedRect(boardX, boardY, boardWidth, boardHeight, darkPlate, Math.min(20, boardHeight * .12), roundedBoard ? r.accent : undefined)
            const markSize = Math.min(boardHeight * .42, boardWidth * .18)
            content += symbol(drawing, boardX + boardWidth * .09, boardY + (boardHeight - markSize) / 2, markSize, contrast(r.accent, darkPlate) >= 3 ? r.accent : foreground(darkPlate), darkPlate)
            const nameX = boardX + boardWidth * .09 + markSize * 1.25, nameWidth = boardWidth - (nameX - boardX) - boardWidth * .08
            content += applicationName(nameX, boardY + boardHeight * .31, nameWidth, boardHeight * .35, fittedNameSize(nameWidth, Math.min(36, boardHeight * .25)), darkPlate)
          } else {
            const frameWidth = width * .94, frameHeight = height * .78
            const frameX = x + (width - frameWidth) / 2, frameY = y + (height - frameHeight) / 2
            content += roundedRect(frameX, frameY, frameWidth, frameHeight, darkPlate, Math.min(20, frameHeight * .08))
            content += roundedRect(frameX + frameWidth * .06, frameY + frameHeight * .08, frameWidth * .88, Math.max(6, frameHeight * .045), r.accent, 5)
            const markSize = Math.min(frameHeight * .48, frameWidth * .28)
            content += symbol(drawing, frameX + frameWidth * .1, frameY + frameHeight * .24, markSize, contrast(r.accent, darkPlate) >= 3 ? r.accent : foreground(darkPlate), darkPlate)
            const nameX = frameX + frameWidth * .1 + markSize * 1.16, nameWidth = frameWidth * .78 - markSize
            content += applicationName(nameX, frameY + frameHeight * .37, nameWidth, frameHeight * .3, fittedNameSize(nameWidth, Math.min(36, frameHeight * .18)), darkPlate)
            content += roundedRect(frameX + frameWidth * .1, frameY + frameHeight * .84, frameWidth * .34, Math.max(4, frameHeight * .025), lightPlate, 4)
          }
        }
        if (slot.applicationRole) content = `${content.slice(0, applicationStart)}<g data-reference-application-role="${slot.applicationRole}">${content.slice(applicationStart)}</g>`
        break
      }
      case "headline": content += copy(r.headline, slot.size || Math.min(100, height * .29), displayFont(drawing), 600); break
      case "tagline": content += copy(r.tagline, slot.size || Math.min(42, height * .2)); break
      case "industry": content += copy(r.industry, slot.size || Math.min(30, height * .25), utilityFont(drawing)); break
      case "audience": content += copy(r.audience, slot.size || Math.min(26, height * .14), utilityFont(drawing)); break
      case "type": {
        const supporting = slot.id.includes("secondary"), weight = slot.id.includes("semibold") ? 600 : slot.id.includes("bold") ? 700 : slot.id.includes("medium") ? 500 : 400
        if (slot.width < 280) {
          const specimen = slot.id.includes("medium") ? "Medium" : slot.id.includes("semibold") ? "Semibold" : "Regular"
          content += text(drawing, specimen, x, y + 12, width, 15, { height: 26, fill: color, font: utilityFont(drawing), weight: 500 })
          const glyphSize = Math.min(height * .84, width * 1.62)
          content += text(drawing, "a", x + 5, y + height - glyphSize - 6, width - 10, glyphSize, { height: glyphSize * 1.2, fill: color, font: displayFont(drawing), weight })
        } else content += copy(supporting ? "Aa Bb\nCc Dd\n012345" : "Aa Bb Cc\nDd Ee Ff\n0123456789", Math.min(slot.size || 72, height * .2, width / 5.3), supporting ? utilityFont(drawing) : displayFont(drawing), weight)
        break
      }
      case "palette": {
        if (slot.id === "secondary-color-band") {
          const steps = 16, swatchWidth = slot.width / steps, rampY = slot.y + slot.height * .18, rampHeight = slot.height * .64
          const swatches = Array.from({ length: steps }, (_, index) => {
            const shade = mix(r.ink, "#CACACA", index / (steps - 1)), left = slot.x + index * swatchWidth
            const radius = index === 0 || index === steps - 1 ? 18 : 0
            return roundedBoard && radius ? roundedRect(left, rampY, swatchWidth, rampHeight, shade, radius) : rect(left, rampY, swatchWidth, rampHeight, shade)
          }).join("")
          content += swatches
          content += text(drawing, r.ink.toUpperCase(), slot.x + 12, slot.y + 6, 180, 14, { height: 22, fill: color, font: utilityFont(drawing) })
          content += text(drawing, "#CACACA", slot.x + slot.width - 190, slot.y + 6, 178, 14, { height: 22, fill: color, font: utilityFont(drawing) })
          break
        }
        const colors = [["Ink", r.ink], ["Paper", r.paper], ["Accent", r.accent]]
        const vertical = slot.height > slot.width * 1.3
        const cell = (vertical ? slot.height : slot.width) / colors.length
        content = colors.map(([name, value], index) => {
          const swatchWidth = vertical ? slot.width : cell, swatchHeight = vertical ? cell : slot.height
          const inset = Math.min(20, swatchWidth * .08), left = slot.x + (vertical ? 0 : index * cell), top = slot.y + (vertical ? index * cell : 0)
          const radius = roundedBoard ? 22 : 0
          const swatch = radius ? roundedRect(left, top, swatchWidth, swatchHeight, value, radius) : rect(left, top, swatchWidth, swatchHeight, value)
          return swatch + text(drawing, `${name}\n${value.toUpperCase()}`, left + inset, top + swatchHeight * .25, swatchWidth - inset * 2, Math.min(22, swatchHeight * .16), { height: swatchHeight * .65, fill: foreground(value), font: utilityFont(drawing) })
        }).join("")
        break
      }
    }
    const clip = slot.mockupId ? `reference-photo-${template.id}-${layoutVersion}-${slot.id}` : ""
    return `${clip ? `<defs><clipPath id="${clip}"><rect x="${slot.x}" y="${slot.y}" width="${slot.width}" height="${slot.height}"${roundedBoard ? ' rx="30"' : ""}/></clipPath></defs>` : ""}<g data-reference-slot="${slot.id}" data-reference-role="${slot.kind}"${clip ? ` clip-path="url(#${clip})"` : ""}>${content}</g>`
  }).join("")
  const canvasId = identityReferenceTemplateCanvasId(template, layoutVersion)
  const treatment = layout.slots.some(slot => slot.mockupId) ? "Supplied photographic mockup scenes with separately editable surface artwork. Finished photographs remain raster images; brand text, graphics and image placement are editable." : "Reference-inspired composition; reference logos, lettering and photographs are not included. Uses the current identity and supplied application images; empty application panels show vector concepts."
  return scene(drawing, canvasId, `${layout.title} / editable board`, `${layout.description} ${treatment} The proportion grid is a placement study, not authored logo construction.`, template.width, template.height, panels, false, roundedBoard ? r.ink : r.paper)
}

function compositionRtl(drawing: Drawing): boolean {
  const letter = `${drawing.recipe.name} ${drawing.recipe.headline}`.match(/\p{Letter}/u)?.[0] || ""
  return /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/u.test(letter)
}
/** Mirror allocated blocks for RTL copy, never the lettering or supplied art. */
function composition(drawing: Drawing, pageWidth: number) {
  const rtl = compositionRtl(drawing)
  const left = (x: number, width: number) => rtl ? pageWidth - x - width : x
  const signature = (x: number, y: number, width: number, height: number, color: string, size: number, ground: string) => {
    // Keep a wordmark's individual words whole in narrow architectural rails.
    // The signature masters and Classic arrangement retain their own sizing.
    const weight = drawing.recipe.direction === "atelier" ? 400 : 700, font = displayFont(drawing)
    const resolved = drawing.typography?.resolve(font, weight), measure = textMeasurer(font, resolved?.weight ?? weight, resolved?.style)
    const longest = Math.max(...clean(drawing.recipe.name).split(/\s+/u).map(word => measure(word)), .01)
    return wordmark(drawing, left(x, width), y, width, height, color, drawing.logo || drawing.study ? size : Math.min(size, width * .95 / longest), ground)
  }
  return {
    panel: (x: number, y: number, width: number, height: number, color: string) => rect(left(x, width), y, width, height, color),
    copy: (value: string, x: number, y: number, width: number, size: number, options: IdentityTextOptions = {}) => text(drawing, value, left(x, width), y, width, size, { balance: size >= 32, ...options }),
    caption: (value: string, x: number, y: number, color: string, width: number) => label(drawing, value, left(x, width), y, color, width),
    signature,
    lockup: (x: number, y: number, width: number, height: number, ground: string) => placeIdentityMaster(drawing, "horizontalLockup", left(x, width), y, width, height, ground),
    mark: (x: number, y: number, size: number, color: string, ground: string) => symbol(drawing, left(x, size), y, size, color, ground),
    graphic: (x: number, y: number, width: number, height: number, color: string, ground: string) => artwork(drawing, left(x, width), y, width, height, color, ground),
    repeat: (x: number, y: number, width: number, height: number, color: string, size: number, ground: string) => pattern(drawing, left(x, width), y, width, height, color, size, ground),
    divider: (x: number, y: number, width: number, color: string) => rule(left(x, width), y, width, color),
    colors: (x: number, y: number, width: number, height: number) => palette(drawing, x, y, width, height, left),
  }
}

function directionalBoard(drawing: Drawing): IdentityScene {
  const r = drawing.recipe, c = composition(drawing, 1200), reverse = foreground(r.ink), accentInk = foreground(r.accent)
  const specimen = /[\u0600-\u06FF]/u.test(r.name) ? "أب" : "Aa"
  const typeNote = drawing.typography?.font("primary")?.originalName.replace(/\.[^.]+$/, "").replace(/\[[^\]]*\]/g, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]/g, " ") || `${r.typeface === "serif" ? "Serif" : r.typeface === "mono" ? "Monospaced" : "Sans serif"} / System typeface`
  let content: string
  if (r.direction === "atelier") {
    content = c.signature(56, 64, 936, 188, r.ink, 144, r.paper) + c.mark(1040, 88, 96, r.ink, r.paper) +
      c.copy(r.tagline, 64, 304, 1072, 30, { height: 80, fill: r.ink }) +
      c.panel(0, 460, 1200, 384, r.ink) + c.graphic(0, 460, 1200, 384, r.accent, r.ink) +
      c.panel(0, 844, 456, 596, r.accent) + c.copy(r.headline, 48, 920, 360, 63, { height: 282, font: displayFont(drawing), fill: accentInk }) +
      c.copy(r.industry, 48, 1320, 360, 18, { height: 72, fill: accentInk }) +
      c.panel(456, 844, 744, 596, mix(r.paper, r.ink, .05)) + c.panel(520, 908, 616, 256, r.ink) +
      c.mark(552, 940, 62, reverse, r.ink) + c.signature(552, 1030, 552, 80, reverse, 42, r.ink) +
      c.copy(specimen, 520, 1232, 208, 112, { height: 144, font: displayFont(drawing), fill: r.ink }) +
      c.copy(typeNote, 768, 1264, 368, 20, { height: 96, fill: r.ink }) +
      c.colors(0, 1440, 1200, 144) + c.panel(0, 1584, 1200, 216, r.ink) +
      (drawing.study ? c.lockup(64, 1636, 1072, 108, r.ink) : c.mark(64, 1636, 108, reverse, r.ink) + c.signature(232, 1636, 904, 108, reverse, 68, r.ink))
  } else if (r.direction === "monument") {
    content = c.panel(0, 0, 400, 1800, r.ink) + c.mark(104, 144, 192, reverse, r.ink) +
      c.signature(48, 424, 304, 216, reverse, 74, r.ink) + c.copy(r.tagline, 48, 700, 304, 27, { height: 144, fill: reverse }) +
      c.repeat(48, 1032, 304, 230, reverse, 88, r.ink) +
      c.copy(specimen, 48, 1450, 304, 144, { height: 192, font: displayFont(drawing), fill: reverse }) +
      c.copy(typeNote, 48, 1680, 304, 17, { height: 72, fill: reverse }) +
      c.copy(r.headline, 464, 64, 672, 84, { height: 272, font: displayFont(drawing), fill: r.ink, weight: 700 }) +
      c.panel(400, 400, 800, 600, r.accent) + c.graphic(400, 400, 800, 600, accentInk, r.accent) +
      c.colors(400, 1000, 800, 160) + c.panel(464, 1224, 672, 360, r.ink) +
      c.mark(504, 1264, 80, reverse, r.ink) + c.signature(504, 1424, 592, 112, reverse, 56, r.ink) +
      c.copy(r.industry, 464, 1680, 672, 23, { height: 72, fill: r.ink })
  } else {
    content = c.panel(0, 0, 1200, 344, r.ink) + c.signature(56, 56, 928, 140, reverse, 112, r.ink) + c.mark(1040, 72, 96, reverse, r.ink) +
      c.copy(r.tagline, 64, 248, 1072, 26, { height: 72, fill: reverse }) +
      c.mark(96, 424, 208, r.ink, r.paper) + c.copy(r.headline, 48, 728, 304, 48, { height: 248, font: displayFont(drawing), fill: r.ink, weight: 700 }) +
      c.panel(400, 344, 800, 680, r.accent) + c.graphic(400, 344, 800, 680, accentInk, r.accent) +
      c.colors(0, 1024, 1200, 144) + c.panel(0, 1168, 720, 432, mix(r.paper, r.ink, .07)) + c.panel(48, 1224, 624, 320, r.ink) +
      c.mark(80, 1256, 72, reverse, r.ink) + c.signature(80, 1384, 560, 104, reverse, 54, r.ink) +
      c.copy(specimen, 768, 1216, 384, 136, { height: 176, font: displayFont(drawing), fill: r.ink }) +
      c.copy(typeNote, 768, 1456, 384, 20, { height: 88, fill: r.ink }) +
      c.panel(0, 1600, 1200, 200, r.ink) + c.repeat(48, 1624, 1104, 152, reverse, 112, r.ink)
  }
  return scene(drawing, "01-identity-board", "The identity, at a glance", `${directionFor(r).title} composition: signature, mark-derived graphics, typography, palette and stationery concept.`, 1200, 1800, content)
}

function directionalDigital(drawing: Drawing): IdentityScene {
  const r = drawing.recipe, c = composition(drawing, 1400), reverse = foreground(r.ink), accentInk = foreground(r.accent)
  const controlsX = compositionRtl(drawing) ? 1282 : 88
  let content = c.caption("DIGITAL / COMPOSITION STUDY", 70, 48, r.ink, 1260) +
    c.panel(70, 140, 1260, 790, mix(r.paper, r.ink, .13)) + c.panel(72, 172, 1256, 756, r.paper) +
    identityCanvasNode({ kind: "shape", label: "Browser window controls", x: controlsX, y: 153, width: 30, height: 6, fill: r.ink }, `<circle cx="${controlsX + 3}" cy="156" r="3" fill="${r.ink}"/><circle cx="${controlsX + 15}" cy="156" r="3" fill="${r.ink}"/><circle cx="${controlsX + 27}" cy="156" r="3" fill="${r.ink}"/>`)
  if (r.direction === "atelier") {
    content += c.signature(112, 208, 870, 72, r.ink, 46, r.paper) + c.mark(1194, 208, 72, r.ink, r.paper) + c.divider(112, 312, 1170, r.ink) +
      c.copy(r.headline, 144, 358, 1104, 72, { height: 168, font: displayFont(drawing), fill: r.ink }) +
      c.copy(r.tagline, 144, 546, 1104, 23, { height: 72, fill: r.ink }) +
      c.panel(72, 654, 1256, 210, r.ink) + c.graphic(72, 654, 1256, 210, r.accent, r.ink) +
      c.copy(r.industry, 112, 884, 1170, 15, { height: 28, fill: r.ink })
  } else if (r.direction === "monument") {
    content += c.panel(72, 172, 320, 756, r.ink) + c.signature(108, 228, 248, 132, reverse, 40, r.ink) + c.mark(108, 420, 96, reverse, r.ink) +
      c.copy(r.industry, 108, 660, 248, 18, { height: 160, fill: reverse }) +
      c.copy(r.headline, 448, 286, 368, 66, { height: 300, font: displayFont(drawing), fill: r.ink, weight: 700 }) +
      c.copy(r.tagline, 448, 646, 368, 23, { height: 112, fill: r.ink }) +
      c.panel(880, 276, 448, 560, r.accent) + c.graphic(880, 276, 448, 560, accentInk, r.accent)
  } else {
    content += c.panel(72, 172, 1256, 756, r.ink) + c.signature(112, 208, 850, 72, reverse, 46, r.ink) + c.mark(1200, 208, 72, reverse, r.ink) + c.divider(112, 308, 1170, reverse) +
      c.copy(r.headline, 112, 372, 610, 78, { height: 280, font: displayFont(drawing), fill: reverse, weight: 700 }) +
      c.copy(r.tagline, 112, 714, 610, 24, { height: 88, fill: reverse }) +
      c.panel(830, 308, 498, 548, r.accent) + c.graphic(830, 308, 498, 548, accentInk, r.accent) +
      c.copy(r.industry, 112, 876, 1170, 15, { height: 32, fill: reverse })
  }
  content += c.caption("BROWSER STUDY / EDITABLE CONCEPT", 70, 960, r.ink, 1260)
  return scene(drawing, "03-digital", "A considered digital presence", `${directionFor(r).title} digital composition using supplied brand copy and mark-derived graphics. A visual concept with no live navigation.`, 1400, 1000, content)
}

function directionalCampaign(drawing: Drawing): IdentityScene {
  const r = drawing.recipe, c = composition(drawing, 1200), reverse = foreground(r.ink), accentInk = foreground(r.accent)
  let content: string
  if (r.direction === "atelier") {
    content = c.signature(64, 64, 930, 112, r.ink, 78, r.paper) + c.mark(1040, 72, 96, r.ink, r.paper) +
      c.copy(r.tagline, 64, 230, 1072, 25, { height: 76, fill: r.ink }) +
      c.copy(r.headline, 64, 390, 1072, 108, { height: 326, font: displayFont(drawing), fill: r.ink }) +
      c.panel(0, 832, 1200, 432, r.ink) + c.graphic(0, 832, 1200, 432, r.accent, r.ink) +
      c.divider(64, 1344, 1072, r.ink) + c.copy(r.industry, 64, 1408, 1072, 18, { height: 44, fill: r.ink })
  } else if (r.direction === "monument") {
    content = c.panel(0, 0, 288, 1500, r.ink) + c.mark(88, 80, 112, reverse, r.ink) +
      c.copy(r.industry, 48, 1260, 192, 18, { height: 160, fill: reverse }) +
      c.signature(352, 64, 784, 156, r.ink, 76, r.paper) +
      c.copy(r.headline, 352, 322, 784, 100, { height: 360, font: displayFont(drawing), fill: r.ink, weight: 700 }) +
      c.panel(288, 748, 912, 510, r.accent) + c.graphic(288, 748, 912, 510, accentInk, r.accent) +
      c.copy(r.tagline, 352, 1324, 784, 24, { height: 90, fill: r.ink })
  } else {
    content = c.panel(0, 0, 1200, 1500, r.ink) + c.signature(64, 64, 930, 112, reverse, 78, r.ink) + c.mark(1040, 72, 96, reverse, r.ink) +
      c.copy(r.headline, 64, 274, 1072, 112, { height: 360, font: displayFont(drawing), fill: reverse, weight: 700 }) +
      c.panel(416, 742, 784, 510, r.accent) + c.graphic(416, 742, 784, 510, accentInk, r.accent) +
      c.copy(r.tagline, 64, 1300, 1072, 25, { height: 82, fill: reverse }) +
      c.copy(r.industry, 64, 1430, 1072, 18, { height: 44, fill: reverse })
  }
  return scene(drawing, "04-campaign", "A statement in public", `${directionFor(r).title} typographic campaign with mark-derived graphics. An editable vector concept, not a photographed billboard.`, 1200, 1500, content)
}

function identityBoard(drawing: Drawing): IdentityScene {
  if (drawing.recipe.layoutVersion === "directional") return directionalBoard(drawing)
  const r = drawing.recipe, reverse = foreground(r.ink), accentInk = foreground(r.accent)
  return scene(drawing, "01-identity-board", "The identity, at a glance", "A complete identity board: primary signature, positive and reverse marks, pattern, type, palette and two applications.", 1200, 1800,
    rect(0, 0, 1200, 520, r.ink) + label(drawing, "IDENTITY SYSTEM / 01", 64, 50, reverse) + wordmark(drawing, 58, 125, 1080, 220, reverse, 148, r.ink) +
    text(drawing, r.tagline, 64, 383, 820, 26, { height: 70, fill: reverse }) + label(drawing, directionFor(r).title.toUpperCase(), 920, 465, reverse, 220) +
    palette(drawing, 0, 520, 1200, 140) +
    label(drawing, "THE SIGNATURE", 48, 696, r.ink) + symbol(drawing, 185, 758, 225, r.ink, r.paper) +
    rect(600, 660, 600, 390, r.ink) + label(drawing, drawing.logo && !drawing.study ? "ORIGINAL / DARK GROUND" : "REVERSE / REPEAT", 636, 696, reverse, 520) + pattern(drawing, 648, 765, 520, 250, reverse, 96, r.ink) +
    rule(48, 1090, 1104, r.ink) + label(drawing, "TYPE / CHARACTER AND CLARITY", 48, 1118, r.ink) +
    text(drawing, "Aa", 48, 1160, 320, 130, { height: 160, font: displayFont(drawing), fill: r.ink }) +
    text(drawing, r.name, 430, 1175, 700, 44, { height: 90, font: displayFont(drawing), fill: r.ink, weight: 600 }) +
    text(drawing, drawing.typography?.font("primary") ? `Verified weight ${drawing.typography.font("primary")!.weightRange.join("–")} / ${drawing.typography.font("primary")!.style}` : "Regular / Medium / Bold", 430, 1280, 700, 18, { fill: r.ink }) +
    rect(0, 1360, 600, 440, mix(r.paper, r.ink, .08)) + rect(60, 1448, 470, 275, r.ink) +
    (drawing.study ? placeIdentityMaster(drawing, "horizontalLockup", 91, 1500, 370, 140, r.ink) : symbol(drawing, 91, 1482, 65, reverse, r.ink) + wordmark(drawing, 91, 1580, 370, 70, reverse, 37, r.ink)) + label(drawing, "01 / STATIONERY CONCEPT", 48, 1750, r.ink, 510) +
    rect(600, 1360, 600, 440, r.accent) + artwork(drawing, 780, 1390, 300, 220, accentInk, r.accent) +
    text(drawing, r.headline, 640, 1620, 500, 38, { height: 94, fill: accentInk, font: displayFont(drawing), weight: 600 }) + label(drawing, "02 / CAMPAIGN CONCEPT", 640, 1750, accentInk, 510))
}

function stationery(drawing: Drawing): IdentityScene {
  const r = drawing.recipe, reverse = foreground(r.ink), accentInk = foreground(r.accent)
  return scene(drawing, "02-stationery", "A quiet introduction", "Front and reverse business-card compositions on an editorial layout. Vector concept artwork, with no photographic material or production dieline.", 1400, 1000,
    label(drawing, "02 / STATIONERY", 70, 55, r.ink) + text(drawing, "Small format.\nLasting impression.", 70, 100, 890, 66, { height: 155, font: displayFont(drawing), fill: r.ink, weight: 600 }) +
    rect(70, 330, 690, 400, r.ink) + (drawing.study ? placeIdentityMaster(drawing, "horizontalLockup", 110, 420, 590, 170, r.ink) : symbol(drawing, 110, 372, 95, reverse, r.ink) + wordmark(drawing, 110, 520, 590, 110, reverse, 64, r.ink)) +
    text(drawing, r.tagline, 110, 658, 590, 19, { height: 46, fill: reverse }) +
    rect(810, 460, 520, 310, r.accent) + symbol(drawing, 846, 494, 70, accentInk, r.accent) +
    (drawing.study ? wordmark(drawing, 846, 600, 440, 72, accentInk, 29, r.accent) : text(drawing, r.name, 846, 600, 440, 29, { height: 72, font: displayFont(drawing), fill: accentInk, weight: 600 })) +
    text(drawing, r.industry, 846, 700, 440, 16, { height: 40, fill: accentInk }) +
    rule(70, 851, 1260, r.ink) + label(drawing, "FRONT / PRIMARY SIGNATURE", 70, 880, r.ink, 660) + label(drawing, "REVERSE / CONTACT LAYOUT", 810, 880, r.ink, 520) +
    text(drawing, "Replace the contact layout with approved names and details before use. Dimensions and finishes are intentionally unspecified.", 70, 927, 1260, 16, { height: 45, fill: r.ink }))
}

function digital(drawing: Drawing): IdentityScene {
  if (drawing.recipe.layoutVersion === "directional") return directionalDigital(drawing)
  const r = drawing.recipe, accentInk = foreground(r.accent)
  return scene(drawing, "03-digital", "A considered digital presence", drawing.study ? "A browser layout concept using adopted identity masters and supplied copy. Navigation and content blocks are visual examples." : "A browser layout concept using the identity, real supplied copy and original procedural artwork. Navigation and content blocks are visual examples.", 1400, 1000,
    label(drawing, "03 / DIGITAL EXPRESSION", 70, 48, r.ink) + text(drawing, "A place for the brand to live.", 70, 87, 1250, 54, { height: 100, fill: r.ink, font: displayFont(drawing) }) +
    rect(70, 220, 1260, 690, mix(r.paper, r.ink, .13)) + rect(72, 252, 1256, 656, r.paper) +
    identityCanvasNode({ kind: "shape", label: "Browser window controls", x: 88, y: 233, width: 30, height: 6, fill: r.ink }, `<circle cx="91" cy="236" r="3" fill="${r.ink}"/><circle cx="103" cy="236" r="3" fill="${r.ink}"/><circle cx="115" cy="236" r="3" fill="${r.ink}"/>`) +
    wordmark(drawing, 112, 282, 425, 54, r.ink, 34, r.paper) + label(drawing, "ABOUT  /  APPROACH  /  CONTACT", 828, 305, r.ink, 460) + rule(112, 365, 1170, r.ink) +
    text(drawing, r.headline, 112, 410, 620, 74, { height: 230, fill: r.ink, font: displayFont(drawing), weight: 600 }) +
    text(drawing, r.tagline, 112, 675, 595, 23, { height: 86, fill: r.ink }) +
    rect(830, 405, 452, 362, r.accent) + artwork(drawing, 875, 425, 355, 315, accentInk, r.accent) +
    rule(112, 806, 1170, r.ink) + label(drawing, r.industry || "A NEW PERSPECTIVE", 112, 837, r.ink, 650) + symbol(drawing, 1214, 828, 45, r.ink, r.paper) +
    label(drawing, "BROWSER COMPOSITION / EDITABLE CONCEPT", 70, 944, r.ink, 1260))
}

function campaign(drawing: Drawing): IdentityScene {
  if (drawing.recipe.layoutVersion === "directional") return directionalCampaign(drawing)
  const r = drawing.recipe, reverse = foreground(r.ink)
  return scene(drawing, "04-campaign", "A statement in public", "A typographic campaign poster with original geometric illustration. An editable concept, not a photographed billboard.", 1200, 1500,
    rect(0, 0, 1200, 1500, r.ink) + wordmark(drawing, 64, 64, 850, 140, reverse, 94, r.ink) + symbol(drawing, 1010, 74, 110, reverse, r.ink) +
    artwork(drawing, 210, 260, 770, 570, r.accent, r.ink) +
    text(drawing, r.headline, 64, 892, 1060, 112, { height: 300, font: displayFont(drawing), fill: reverse, weight: 600 }) +
    rule(64, 1260, 1066, reverse) + text(drawing, r.tagline, 64, 1290, 830, 25, { height: 86, fill: reverse }) +
    label(drawing, "CAMPAIGN / CONCEPT 01", 64, 1422, reverse, 1066))
}

function typography(drawing: Drawing): IdentityScene {
  const r = drawing.recipe
  const weights = [...new Set([400, 500, 700].map(weight => drawing.typography?.resolve(displayFont(drawing), weight).weight ?? weight))]
  return scene(drawing, "05-type-and-color", "Typography & color", drawing.typography?.font("primary") ? "A live specimen of the selected original font at its available weights, a named palette and a hierarchy example." : "A live type specimen with regular, medium and bold roles, a four-color named palette and a hierarchy example.", 1400, 1100,
    label(drawing, "05 / TYPOGRAPHY & COLOR", 64, 46, r.ink) +
    weights.map((weight, index) => {
      const x = 64 + index * 445
      return text(drawing, "Aa", x, 126, 400, 184, { height: 230, font: displayFont(drawing), fill: r.ink, weight }) + rule(x, 388, 382, r.ink) +
        label(drawing, drawing.typography?.font("primary") ? `AVAILABLE / ${weight}` : ["REGULAR / 400", "MEDIUM / 500", "BOLD / 700"][index], x, 414, r.ink, 390) + text(drawing, drawing.typography?.font("primary") ? `${drawing.typography.font("primary")!.style} / Original font face.` : ["Body and longer reading.", "Navigation and labels.", "Headlines and emphasis."][index], x, 454, 382, 18, { height: 55, fill: r.ink })
    }).join("") +
    palette(drawing, 0, 566, 1400, 236) +
    symbol(drawing, 64, 864, 100, r.ink, r.paper) + text(drawing, r.headline, 235, 843, 1080, 52, { height: 125, fill: r.ink, font: displayFont(drawing), weight: 700 }) +
    text(drawing, `${r.tagline} / ${r.industry}`, 235, 1005, 1080, 20, { height: 52, fill: r.ink }))
}

function markUsage(drawing: Drawing): IdentityScene {
  const r = drawing.recipe, reverse = foreground(r.ink)
  if (drawing.study) return scene(drawing, "06-mark-usage", "Authored masters & placement", "The adopted symbol is reproduced without redrawing. These placements do not establish construction geometry, approved clear space or minimum sizes.", 1400, 1000,
    label(drawing, "06 / AUTHORED SIGNATURE GUIDANCE", 64, 50, r.ink) +
    text(drawing, "Protect the authored identity.", 64, 91, 1240, 60, { height: 110, font: displayFont(drawing), fill: r.ink }) +
    symbol(drawing, 140, 280, 340, r.ink, r.paper) +
    wordmark(drawing, 620, 280, 710, 140, r.ink, 80, r.paper) +
    placeIdentityMaster(drawing, "horizontalLockup", 620, 500, 710, 140, r.paper) +
    label(drawing, "SYMBOL / COMPLETE MASTER", 140, 674, r.ink, 440) +
    label(drawing, "WORDMARK / HORIZONTAL LOCKUP", 620, 674, r.ink, 710) +
    rule(64, 812, 1266, r.ink) +
    text(drawing, "Use each master for its declared role. Preserve its colors and proportions. Unmatched backgrounds use the primary ground inside the placement; review these plates before production.", 64, 844, 770, 23, { height: 110, fill: r.ink }) +
    text(drawing, "Clear space: unmeasured\nMinimum size: unmeasured", 920, 852, 410, 18, { height: 100, fill: r.ink }))
  const grid = Array.from({ length: 11 }, (_, index) => `<path d="M${140 + index * 40} 240v400M140 ${240 + index * 40}h400" stroke="${r.ink}" stroke-opacity=".12"/>`).join("")
  return scene(drawing, "06-mark-usage", drawing.logo ? "Original asset & clear space" : "The mark, in proportion", drawing.logo ? "The supplied logo is preserved. The diagram proposes a clear-space area around its bounds; it does not invent construction geometry for the original." : "A geometric mark on a proportion grid, clear-space recommendation and positive/reverse usage.", 1400, 1000,
    label(drawing, "06 / SIGNATURE GUIDANCE", 64, 50, r.ink) + text(drawing, drawing.logo ? "Respect the original." : "Give the signature room.", 64, 91, 1240, 60, { height: 110, font: displayFont(drawing), fill: r.ink }) +
    identityCanvasNode({ kind: "artwork", label: "Clear-space guide", x: 140, y: 202, width: 400, height: 438, fill: r.ink }, grid + `<rect x="160" y="260" width="360" height="360" fill="none" stroke="${r.ink}" stroke-dasharray="5 6"/><path d="M140 210h400M140 202v16M540 202v16" stroke="${r.ink}"/>`) +
    symbol(drawing, 220, 320, 240, r.ink) + label(drawing, "1x", 555, 425, r.ink, 80) + label(drawing, "CLEAR SPACE / ¼ SYMBOL HEIGHT", 140, 674, r.ink, 520) +
    rect(720, 240, 610, 215, mix(r.paper, r.ink, .06)) + symbol(drawing, 935, 276, 140, r.ink) +
    rect(720, 479, 610, 215, r.ink) + symbol(drawing, 935, 516, 140, reverse) +
    label(drawing, drawing.logo ? "ORIGINAL / LIGHT & DARK GROUNDS" : "POSITIVE / REVERSE", 720, 721, r.ink, 610) +
    rule(64, 812, 1266, r.ink) +
    text(drawing, drawing.logo ? "Keep the supplied logo’s proportions and colors. These ground studies preserve the image; approve contrast for its actual colors before use." : "Keep the geometry intact. Use a clear ground, preserve the surrounding space, and inspect small sizes before use.", 64, 844, 770, 23, { height: 100, fill: r.ink }) +
    text(drawing, drawing.logo ? "Construction: original artwork\nClear space: proposed, pending approval" : "Digital starting point: 24 px symbol height\nClear space: ¼ symbol height", 920, 852, 410, 18, { height: 100, fill: r.ink }))
}

function mockupFace(drawing: Drawing, canvasId: string, id: IdentityMockupFace["id"], title: string, width: number, height: number, quad: MockupQuad, content: string): IdentityMockupFace {
  const defs = drawing.logo ? `<defs><symbol id="identity-original"><title>${xml(drawing.logo.name)}</title><image href="${xml(drawing.logo.dataUrl)}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet"/></symbol></defs>` : ""
  const studyGround = drawing.study ? `<rect data-identity-study-surface="primary" width="${width}" height="${height}" fill="${drawing.study.study.variants.primary.background}"/>` : ""
  const canvas = compileIdentityCanvas(studyGround + content, canvasId, drawing.recipe.canvasEdits, node => renderText(node.text || "", node.x, node.y, node.width, node.fontSize || 16, { height: node.height, fill: node.fill, font: node.font, weight: node.weight, fontStyle: node.fontStyle, align: node.align, spacing: node.spacing }))
  return { id, canvasId, title, width, height, quad, elements: canvas.elements, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><title>${xml(drawing.recipe.name)} — ${xml(title)}</title><desc>Editable brand artwork for a supplied mockup surface.</desc>${embeddedFonts(drawing)}${studyDefinitions(drawing, canvas.svg)}${defs}<g font-family="${xml(utilityFont(drawing))}">${canvas.svg}</g></svg>` }
}

function identityMockups(drawing: Drawing): IdentityMockup[] {
  const { recipe } = drawing
  const ground = drawing.study?.study.variants.primary.background || recipe.paper
  const signboardFace = mockupFace(drawing, "mockup-signboard-front", "front", "Signboard face", 1500, 1500, [[522.74, 346], [1039.582, 262], [1044.779, 881.6], [519.14, 940]],
    symbol(drawing, 633, 142, 234, recipe.ink, ground) +
    wordmark(drawing, 135, 470, 1230, 174, recipe.ink, 162, ground) +
    text(drawing, recipe.tagline, 195, 700, 1110, 30, { height: 94, fill: recipe.ink, font: displayFont(drawing) }) +
    rule(475, 862, 550, recipe.ink) +
    artwork(drawing, 450, 970, 600, 310, recipe.accent, ground) +
    label(drawing, recipe.industry || "A DISTINCT POINT OF VIEW", 190, 1365, recipe.ink, 1120))
  const cartonTop = mockupFace(drawing, "mockup-shipping-box-top", "top", "Package lid", 1600, 1600, [[279.3278, 480.5873], [868.9286, 178.0087], [1344.1693, 566.3439], [740.2474, 894.7573]],
    symbol(drawing, 645, 192, 310, recipe.ink, ground) +
    wordmark(drawing, 180, 610, 1240, 196, recipe.ink, 165, ground) +
    text(drawing, recipe.tagline, 210, 880, 1180, 31, { height: 104, fill: recipe.ink, font: displayFont(drawing) }) +
    artwork(drawing, 475, 1090, 650, 290, recipe.accent, ground) +
    label(drawing, recipe.industry || "A CONSIDERED ORIGINAL", 185, 1455, recipe.ink, 1230))
  const cartonFront = mockupFace(drawing, "mockup-shipping-box-front", "front", "Package front", 1600, 260, [[740.2474, 894.7573], [1344.1693, 566.3439], [1337.4359, 688.3442], [742.8962, 1015.0601]],
    wordmark(drawing, 90, 74, 740, 110, recipe.ink, 76, ground) + symbol(drawing, 1418, 76, 100, recipe.ink, ground) +
    text(drawing, recipe.headline, 900, 94, 430, 21, { height: 76, fill: recipe.ink, font: displayFont(drawing) }))
  const cartonSide = mockupFace(drawing, "mockup-shipping-box-side", "side", "Package side", 1600, 260, [[279.3278, 480.5873], [740.2474, 894.7573], [742.8213, 1015.6386], [284.4728, 601.8769]],
    text(drawing, recipe.tagline, 110, 92, 1000, 29, { height: 82, fill: recipe.ink, font: displayFont(drawing) }) + pattern(drawing, 1220, 66, 280, 145, recipe.accent, 80, ground))

  return [
    { id: "signboard", title: "Illuminated signboard", description: "Original photographed wood, frame, face and lighting from your supplied signboard PSD. Editable vector art is composited into the real sign face.", filename: "signboard.png", width: 1600, height: 1200, imagePath: "/brand-identity-scenes/signboard.png", sourceArchive: "wanted result/mockups/MD1172_Signboard_Mockup.zip", sourceArchiveSha256: "073e041fece2ac45ec333903a57604d60712ad040e582123ab7532922f63ceb1", sourceArtworkSha256: "982e6292e20d350b52aaa165c6e9c3de45407e93df0faa4cc7e1175fdd2ecc4a", sourceLayer: "Design.psb / 1500 × 1500; Multiply; Smart Object; surface quad measured from the saved PSD transform.", license: "Mockups Design Royalty Free License. Commercial and private use and closed PNG/JPG output are permitted; editable PSD/template redistribution and sharing open formats are prohibited.", licenseFile: "MD1172_Signboard_Mockup/license.pdf", faces: [signboardFace] },
    { id: "shipping-box", title: "Sculpted shipping box", description: "The supplied square shipping-box scene, with its paper texture, hard shadow and three separately editable artwork faces.", filename: "shipping-box.png", width: 1600, height: 1200, imagePath: "/brand-identity-scenes/shipping-box.png", sourceArchive: "wanted result/mockups/MD1185_Square_Shipping_Box_Mockup.zip", sourceArchiveSha256: "4e2740ee086111791b2f8a07115cb088c44aaf57bc9e9cc0d892dd0274ad2214", sourceArtworkSha256: "e949c6492a4c72cfe3fd57e19a674308e4ddf32e382dc927db1df16e4552e4e2", sourceLayer: "Top.psb / 2363 × 2362; three-plane Perspective Warp; independently editable top, front and side artwork mapped to the saved physical face geometry.", license: "Mockups Design Royalty Free License. Commercial and private use and closed PNG/JPG output are permitted; editable PSD/template redistribution and sharing open formats are prohibited.", licenseFile: "MD1185_Square_Shipping_Box_Mockup/license.pdf", faces: [cartonTop, cartonFront, cartonSide] },
  ]
}

function localMockupCanvasIds(sources: readonly LocalMockupScene[]): Map<string, string> {
  const keys = sources.flatMap(source => source.faces.map(face => JSON.stringify([source.id, source.sourcePsdSha256, face.id]))).sort()
  const result = new Map<string, string>(), occupied = new Set<string>()
  for (const key of keys) {
    if (result.has(key)) continue
    // This is an address, not an integrity hash. Keep the full source/face identity
    // and resolve fingerprint collisions explicitly so edits can never merge.
    let first = 2166136261, second = 2246822519
    for (let index = 0; index < key.length; index++) {
      const code = key.charCodeAt(index)
      first = Math.imul(first ^ code, 16777619)
      second = Math.imul(second ^ code, 3266489917)
    }
    const base = `mockup-local-${(first >>> 0).toString(16).padStart(8, "0")}${(second >>> 0).toString(16).padStart(8, "0")}`
    let id = base, suffix = 1
    while (occupied.has(id)) id = `${base}-${++suffix}`
    result.set(key, id); occupied.add(id)
  }
  return result
}

function localIdentityMockups(drawing: Drawing, sources: readonly LocalMockupScene[]): IdentityMockup[] {
  const r = drawing.recipe
  const canvasIds = localMockupCanvasIds(sources)
  return sources.map(source => ({
    id: source.id, localSceneId: source.id, category: source.category,
    title: source.title, description: `Your supplied ${source.sourcePsd}. Editable artwork is mapped onto its original scene.`,
    filename: `${source.id}.png`, width: source.width, height: source.height, imagePath: `local-scene:${source.id}`,
    sourceArchive: source.sourceArchive, sourceArchiveSha256: source.sourceArchiveSha256,
    sourceArtworkSha256: source.sourcePsdSha256, sourceLayer: source.sourcePsd,
    license: "User-supplied local template. Original source terms apply; source plates and PSDs are excluded from exported kits.", licenseFile: "Original supplied archive",
    faces: source.faces.map(face => {
      const ratio = Math.min(1, 2000 / Math.max(face.width, face.height))
      const width = Math.max(1, Math.round(face.width * ratio)), height = Math.max(1, Math.round(face.height * ratio))
      const ground = drawing.study?.study.variants.primary.background || r.paper
      const area = r.localPrintLayout === "visible-v1" ? source.printAreas?.[face.id] : undefined
      const left = (area?.left ?? 0) * width, top = (area?.top ?? 0) * height
      const span = (area?.width ?? 1) * width, depth = (area?.height ?? 1) * height
      const color = foreground(ground), size = Math.min(span * .2, depth * .24)
      const wide = width / height > 3
      const nameLeft = left + span * .1, nameTop = top + depth * (wide ? .22 : .45)
      const nameWidth = span * .8, nameHeight = depth * (wide ? .56 : .2)
      const nameSize = Math.min(span * .1, depth * .15)
      const content = (source.category === "t-shirt" ? "" : rect(0, 0, width, height, ground))
        + (wide ? "" : symbol(drawing, left + (span - size) / 2, top + depth * .15, size, color, ground))
        + wordmark(drawing, nameLeft, nameTop, nameWidth, nameHeight, color, nameSize, ground, area ? "center" : undefined)
        + (height < 120 ? "" : text(drawing, r.tagline, left + span * .12, top + depth * .75, span * .76, Math.min(span * .025, depth * .045), { height: depth * .15, fill: color, font: displayFont(drawing), align: "center" }))
      const canvasId = canvasIds.get(JSON.stringify([source.id, source.sourcePsdSha256, face.id]))
      if (!canvasId) throw new Error("The local print surface has no persistent canvas address.")
      return { ...mockupFace(drawing, canvasId, face.id, face.title, width, height, face.quad, content), ...(face.mesh ? { mesh: face.mesh } : {}), ...(source.printAreas?.[face.id] === null ? { limitedPrintArea: true } : {}) }
    }),
  }))
}

function logoVariants(drawing: Drawing): IdentityScene[] {
  const r = drawing.recipe
  if (drawing.study) return IDENTITY_STUDY_VARIANTS.flatMap(variant => {
    const masters = drawing.study!.study.variants[variant]
    if (!masters) return []
    return IDENTITY_MASTER_ROLES.map(role => {
      const roleTitle = role === "horizontalLockup" ? "Horizontal lockup" : role === "symbol" ? "Symbol" : "Wordmark"
      return scene(drawing, `study-${variant}-${role === "horizontalLockup" ? "lockup" : role}`, `${variant === "primary" ? "Primary" : "Reverse"} / ${roleTitle}`, "Complete authored master on its declared background. Its original paths, colors and proportions are preserved; no synthetic monochrome variant is supplied.", 1200, 480,
        rect(0, 0, 1200, 480, masters.background) + placeIdentityMaster(drawing, role, 120, 100, 960, 280, masters.background), true)
    })
  })
  const options = drawing.logo
    ? [{ id: "logo-paper", title: "Original on paper", ground: r.paper, color: r.ink }, { id: "logo-ink", title: "Original on ink", ground: r.ink, color: foreground(r.ink) }, { id: "logo-accent", title: "Original on accent", ground: r.accent, color: foreground(r.accent) }]
    : [{ id: "logo-primary", title: "Primary signature", ground: r.paper, color: r.ink }, { id: "logo-symbol", title: "Symbol", ground: r.paper, color: r.ink }, { id: "logo-reverse", title: "Reverse signature", ground: r.ink, color: foreground(r.ink) }, { id: "logo-monochrome", title: "Monochrome signature", ground: "#FFFFFF", color: "#171A18" }]
  return options.map(option => scene(drawing, option.id, option.title, drawing.logo ? "Unmodified supplied logo on a palette ground. Original colors are retained." : "Editable vector symbol and live-text signature.", 1200, 480,
    (drawing.logo ? rect(0, 0, 1200, 480, option.ground) : "") + (drawing.logo ? wordmark(drawing, 120, 100, 960, 280, option.color) : option.id === "logo-symbol" ? symbol(drawing, 445, 85, 310, option.color) : symbol(drawing, 70, 147, 170, option.color) + wordmark(drawing, 290, 120, 835, 240, option.color, 105)), !drawing.logo))
}

function applicationGallery(drawing: Drawing, applications: IdentityLogoSource[]): IdentityScene {
  const columns = applications.length === 1 ? 1 : 2, rows = Math.ceil(applications.length / columns)
  const cellWidth = (1272 - (columns - 1) * 32) / columns
  const content = applications.map((application, index) => {
    const x = 64 + index % columns * (cellWidth + 32), y = 220 + Math.floor(index / columns) * 440
    return identityCanvasNode({ kind: "image", label: application.name || "Supplied application", x, y, width: cellWidth, height: 360 }, `<image data-identity-asset="application" href="${xml(application.dataUrl)}" x="${x}" y="${y}" width="${cellWidth}" height="360" preserveAspectRatio="xMidYMid meet"/>`) +
      text(drawing, `${String(index + 1).padStart(2, "0")} / ${application.name}`, x, y + 372, cellWidth, 17, { height: 52, fill: drawing.recipe.ink })
  }).join("")
  return scene(drawing, "07-application-gallery", "Supplied applications", "Supplied application artwork reproduced intact as embedded images. Its colors and proportions are retained; original files are included separately.", 1400, 240 + rows * 440,
    label(drawing, "07 / SUPPLIED APPLICATION ARTWORK", 64, 48, drawing.recipe.ink, 1272) + text(drawing, "The identity, in context.", 64, 90, 1272, 55, { height: 96, font: displayFont(drawing), fill: drawing.recipe.ink }) + content)
}
export function defaultIdentityRecipe(name = "FORMA"): IdentityRecipe {
  const direction = IDENTITY_DIRECTIONS[0]
  const fittedName = Array.from(clean(name) || "FORMA").reduce((result, character) => result.length + character.length <= 160 ? result + character : result, "")
  return identityRecipeSchema.parse({ direction: direction.id, layoutVersion: "directional", localPrintLayout: "visible-v1", name: fittedName, tagline: "A more deliberate way forward.", industry: "Independent ideas. Considered execution.", audience: "People who value clarity, craft and a distinct point of view.", headline: "Make room for what comes next.", accent: direction.accent, paper: direction.paper, ink: direction.ink, typeface: direction.typeface, mark: direction.mark })
}

export function buildIdentityKit(input: IdentityRecipe, source?: IdentityLogoSource, applications: IdentityLogoSource[] = [], preparedTypography?: IdentityTypography, identityStudy?: IdentityStudySources, referenceApplications: Record<string, PreparedReferenceApplication> = {}, localScenes: readonly LocalMockupScene[] = []): IdentityKit {
  const recipe = identityRecipeSchema.parse(input)
  if (!clean(recipe.name)) throw new Error("Give the identity a brand name.")
  if (applications.length > 6) throw new Error("Choose up to six application images for one identity kit.")
  const suppliedApplications = applications.map(application => checkedLogo(application))
  const originalLogo = source ? checkedLogo(source) : undefined
  if (recipe.fontSource === "board" && !(preparedTypography instanceof IdentityTypography)) throw new Error("Prepare the selected identity fonts before building the kit.")
  if (recipe.fontSource === "board" && !preparedTypography?.ready) throw new Error("Load the selected identity fonts before measuring the kit. Prepare them again if the selection changed.")
  const selectedTypography = recipe.fontSource === "board" ? preparedTypography : undefined
  const study = identityStudy ? snapshotIdentityStudySources(identityStudy, recipe.name.trim()) : undefined
  const drawing: Drawing = { recipe, logo: originalLogo, study, typography: selectedTypography }
  const scenes = [identityBoard(drawing), stationery(drawing), digital(drawing), campaign(drawing), typography(drawing), markUsage(drawing)]
  const reference = identityReferenceTemplate(recipe.referenceTemplateId)
  const mockups = [...localIdentityMockups(drawing, localScenes), ...identityMockups(drawing)].filter((item, index, all) => all.findIndex(candidate => candidate.id === item.id) === index)
  const assignments: Record<string, string> = {}
  const photoSlots = reference ? identityReferenceTemplateLayout(reference, recipe.referenceTemplateVersion ?? 1)?.slots.filter(slot => slot.mockupId) || [] : []
  for (const slot of photoSlots) assignments[slot.id] = recipe.mockupAssignments?.[slot.id] || mockups.find(item => item.category === slot.mockupId)?.id || slot.mockupId!
  if (reference) scenes.push(referenceBoard(drawing, reference, suppliedApplications, recipe.referenceTemplateVersion ?? 1, referenceApplications, assignments))
  if (suppliedApplications.length) scenes.push(applicationGallery(drawing, suppliedApplications))
  const referenceMockupsReady = suppliedApplications.length > 0 || photoSlots.every(slot => referenceApplications[slot.id]?.mockupId === assignments[slot.id])
  return { recipe, scenes, logos: logoVariants(drawing), originalLogo, applications: suppliedApplications.length ? suppliedApplications : undefined, mockups, ...(selectedTypography ? { typography: selectedTypography } : {}), ...(identityStudy ? { identityStudy } : {}), ...(photoSlots.length ? { referenceMockupsReady } : {}) }
}

export function identityTypographyIssues(kit: IdentityKit): string[] {
  if (!kit.typography) return []
  const issues: string[] = []
  const inspect = (label: string, font: string, value: string) => {
    const missing = kit.typography!.missing(font, value)
    if (missing.length) issues.push(`${label}: the selected font is missing ${missing.map(character => `U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`).join(", ")}. Choose a font with these glyphs or a system typeface before exporting.`)
  }
  for (const page of [...kit.scenes, ...kit.logos, ...kit.mockups.flatMap(mockup => mockup.faces.map(face => ({ ...face, title: `${mockup.title} / ${face.title}` })))]) {
    for (const element of page.elements) {
      if (element.kind !== "text" || element.hidden) continue
      inspect(`${page.title} / ${element.label}`, element.font || "", element.text || "")
    }
  }
  // Guidelines also render user copy outside the scene canvas, including the
  // audience. Its body/footer use the supporting face; its title uses primary.
  inspect("Guidelines / Identity name", kit.typography.font("primary")?.cssFamily || "", kit.recipe.name)
  const supporting = kit.typography.font("supporting")?.cssFamily || ""
  for (const [label, value] of [["Identity name and footer", kit.recipe.name], ["Brand line", kit.recipe.tagline], ["Industry", kit.recipe.industry], ["Audience", kit.recipe.audience], ["Campaign headline", kit.recipe.headline]]) inspect(`Guidelines / ${label}`, supporting, value)
  return issues
}

export function identitySvgDataUrl(svg: string): string { return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(validUnicode(svg))}` }

/** Supplied mockup photography leaves FRIDAY only as a finished raster image. */
export function identitySceneUsesMockupPhotography(item: IdentityScene): boolean { return /\bdata-reference-mockup="/.test(item.svg) }

function checkMockup(signal?: AbortSignal): void { abortIfNeeded(signal) }

async function decodeMockupImage(blob: Blob, signal?: AbortSignal): Promise<HTMLImageElement> {
  checkMockup(signal)
  const url = URL.createObjectURL(blob), image = new Image()
  try {
    image.src = url
    await cancellable(image.decode(), signal)
    checkMockup(signal)
    if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 16_000_000) throw new Error("Mockup imagery must be below 16 megapixels.")
    return image
  } finally { URL.revokeObjectURL(url) }
}

function validateIdentityMockup(item: IdentityMockup): void {
  if (item.localSceneId) {
    if (!/^[a-z0-9][a-z0-9-]{0,95}$/.test(item.localSceneId) || item.id !== item.localSceneId || item.imagePath !== `local-scene:${item.id}` || item.filename !== `${item.id}.png` || !item.faces.length || item.faces.length > 512) throw new Error("The local mockup scene is invalid.")
    if (item.faces.some(face => !face.svg.startsWith("<svg ") || /<script\b|<foreignObject\b|href="https?:/i.test(face.svg))) throw new Error("Mockup artwork contains invalid or remote content.")
    return
  }
  const expected = item.id === "signboard"
    ? { filename: "signboard.png", imagePath: "/brand-identity-scenes/signboard.png", width: 1600, height: 1200, faces: ["front"] }
    : item.id === "shipping-box"
      ? { filename: "shipping-box.png", imagePath: "/brand-identity-scenes/shipping-box.png", width: 1600, height: 1200, faces: ["top", "front", "side"] }
      : undefined
  if (!expected || item.filename !== expected.filename || item.imagePath !== expected.imagePath || item.width !== expected.width || item.height !== expected.height || item.faces.length !== expected.faces.length || expected.faces.some((id, index) => item.faces[index]?.id !== id)) throw new Error("The brand identity contains an unsupported photographic application.")
  if (item.faces.some(face => !Number.isInteger(face.width) || !Number.isInteger(face.height) || face.width <= 0 || face.height <= 0 || face.width * face.height > 16_000_000 || !face.svg.startsWith("<svg ") || /<script\b|<foreignObject\b|href="https?:/i.test(face.svg))) throw new Error("Mockup artwork contains invalid or remote content.")
}

/** Renders prepared scene photography with separately editable vector face artwork. */
export async function renderIdentityMockupPng(item: IdentityMockup, signal?: AbortSignal): Promise<Blob> {
  checkMockup(signal)
  validateIdentityMockup(item)
  if (typeof document === "undefined" || typeof Image === "undefined") throw new Error("Photographic mockup export needs the browser image renderer.")
  const local = item.localSceneId ? await readLocalMockupScene(item.localSceneId, signal || new AbortController().signal) : undefined
  if (local && (local.scene.sourcePsdSha256 !== item.sourceArtworkSha256 || local.scene.width !== item.width || local.scene.height !== item.height || local.scene.faces.length !== item.faces.length || local.scene.faces.some((face, index) => face.id !== item.faces[index]?.id || JSON.stringify(face.quad) !== JSON.stringify(item.faces[index]?.quad) || JSON.stringify(face.mesh) !== JSON.stringify(item.faces[index]?.mesh)))) throw new Error("The local mockup mapping changed. Open the latest scene again.")
  const photo = local ? local.plate : await (async () => {
    const response = await cancellable(fetch(item.imagePath, { signal }), signal)
    if (!response.ok) throw new Error("A supplied mockup scene is missing. Repair the application installation.")
    return response.blob()
  })()
  const plate = await decodeMockupImage(photo, signal)
  if (plate.naturalWidth !== item.width || plate.naturalHeight !== item.height) throw new Error("A supplied mockup scene changed dimensions.")
  const canvas = document.createElement("canvas"), surface = document.createElement("canvas")
  try {
    canvas.width = item.width; canvas.height = item.height
    surface.width = item.width; surface.height = item.height
    const context = canvas.getContext("2d"), surfaceContext = surface.getContext("2d")
    if (!context || !surfaceContext) throw new Error("A 2D canvas is required to render supplied mockup scenes.")
    context.drawImage(plate, 0, 0)
    // White is neutral under multiply. Flatten transparency onto it so expanded
    // mesh triangles cannot accumulate either color multiplication or opacity.
    surfaceContext.fillStyle = "#FFFFFF"
    surfaceContext.fillRect(0, 0, item.width, item.height)
    for (const face of item.faces) {
      checkMockup(signal)
      const artwork = await decodeMockupImage(new Blob([face.svg], { type: "image/svg+xml;charset=utf-8" }), signal)
      const layer = document.createElement("canvas")
      try {
        layer.width = face.width; layer.height = face.height
        const artworkContext = layer.getContext("2d")
        if (!artworkContext) throw new Error("Could not prepare editable mockup artwork.")
        artworkContext.fillStyle = "#FFFFFF"
        artworkContext.fillRect(0, 0, face.width, face.height)
        artworkContext.drawImage(artwork, 0, 0, face.width, face.height)
        if (local) {
          const warped = document.createElement("canvas")
          let mask: HTMLImageElement | undefined
          try {
            warped.width = item.width; warped.height = item.height
            const warpedContext = warped.getContext("2d")
            if (!warpedContext) throw new Error("Could not prepare the mapped print surface.")
            if (face.mesh) warpMockupMeshArtwork(warpedContext, layer, face.mesh, signal || new AbortController().signal)
            else warpMockupArtwork(warpedContext, layer, face.quad, signal || new AbortController().signal)
            if (local.masks[face.id]) {
              mask = await decodeMockupImage(local.masks[face.id], signal)
              warpedContext.globalCompositeOperation = "destination-in"
              warpedContext.drawImage(mask, 0, 0)
            }
            surfaceContext.drawImage(warped, 0, 0)
          } finally { if (mask) mask.src = ""; warped.width = 0; warped.height = 0 }
        } else warpMockupArtwork(surfaceContext, layer, face.quad, signal || new AbortController().signal)
      } finally { artwork.src = ""; layer.width = 0; layer.height = 0 }
    }
    checkMockup(signal)
    context.globalCompositeOperation = "multiply"
    context.drawImage(surface, 0, 0)
    return await cancellable(new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("Could not encode the mockup PNG.")), "image/png")), signal)
  } finally { plate.src = ""; canvas.width = 0; canvas.height = 0; surface.width = 0; surface.height = 0 }
}

function guidelines(kit: IdentityKit, designProfileSectionsHtml = "", designProfile?: DesignProfileSnapshot): string {
  const r = kit.recipe
  const study = kit.identityStudy ? snapshotIdentityStudySources(kit.identityStudy, r.name.trim()).study : undefined
  const profileLogo = designProfile?.profile.logo
  const graphicSystem = identityGraphicSystem(r, !!kit.originalLogo, study)
  const graphicRules = `<section class="page"><header><p>SYSTEM RULES / GRAPHIC EXPRESSION</p><h2>One form, across the system.</h2></header><h3>Source</h3><p>${study ? "The adopted study supplies separate symbol, wordmark and horizontal-lockup masters. These authored originals remain the active identity-kit source." : kit.originalLogo ? "The supplied original remains the source for every logo placement." : `${xml(graphicSystem.markName)} is variation ${r.markVariation + 1} of the ${xml(r.mark)} family. The signature, repeat motif and application graphics share its exact normalized geometry.`}</p><h3>Mark-derived expression</h3><p>${xml(graphicSystem.composition)} This ${xml(directionFor(r).title)} composition is used in the campaign, digital study, identity overview and editable photographic artwork.</p><h3>Repeat rhythm</h3><p>${xml(graphicSystem.repeatPolicy)}</p><h3>Protect the signature</h3><p>${xml(graphicSystem.signatureProtection)} Supplied application images retain their own artwork and colors.</p><h3>Editing</h3><p>The graphic is one selectable artwork element. Move, scale or hide it as a unit. ${study ? "Authored paths and colors are protected. Edit the separately included source masters in a vector editor; canvas edits change placement only." : kit.originalLogo ? "Original logo pixels and colors remain protected." : "Recolor the declared vector channels together; keep the transparent openings intact."} Review the result in the intended placement.</p><footer>${xml(r.name)} / Graphic system / ${xml(graphicSystem.treatment)}</footer></section>`
  const colors = [
    { name: "Ink", value: r.ink, role: "Primary type, the signature and dense information." },
    { name: "Paper", value: r.paper, role: "Primary ground and open space around content." },
    { name: "Accent", value: r.accent, role: "Campaign fields and a single point of emphasis; avoid long passages." },
    { name: "Mist", value: mix(r.paper, r.ink, .16), role: "Secondary fields and quiet separation." },
  ]
  const colorRows = colors.map(color => `<tr><th>${color.name}</th><td><code>${color.value.toUpperCase()}</code></td><td>${rgb(color.value).join(", ")}</td><td>${color.role}</td></tr>`).join("")
  const contrastRows = colors.flatMap((first, index) => colors.slice(index + 1).map(second => {
    const ratio = contrast(first.value, second.value)
    return `<tr><th>${first.name} / ${second.name}</th><td>${ratio.toFixed(2)}:1</td><td>${ratio >= 4.5 ? "Meets 4.5:1 for normal text" : ratio >= 3 ? "Large text only (3:1); avoid small text" : "Avoid text on this pair"}</td></tr>`
  })).join("")
  const pages = kit.scenes.map((item, index) => `<section class="page"><header><p>APPLICATION STUDIES / ${String(index + 1).padStart(2, "0")}</p><h2>${xml(item.title)}</h2><p>${xml(item.description)}</p></header><img src="scenes/${item.filename}" alt="${xml(item.title)}"><footer>${xml(r.name)} / ${xml(directionFor(r).title)} / Editable concept</footer></section>`).join("")
  const mockupPages = kit.mockups.map((item, index) => `<section class="page"><header><p>PHOTOGRAPHIC APPLICATIONS / ${String(index + 1).padStart(2, "0")}</p><h2>${xml(item.title)}</h2><p>${xml(item.description)}</p></header><img src="mockups/${item.filename}" alt="${xml(item.title)} for ${xml(r.name)}"><h3>Editable artwork</h3><p>${item.faces.map(face => `${xml(face.title)}: <code>mockups/artwork/${item.id}-${face.id}.svg</code>`).join(" · ")}</p><p>Source: ${xml(item.sourceArchive)} · ${xml(item.licenseFile)}. ${xml(item.license)}</p><p>The photo is a flattened PSD-derived scene. Edit the SVG artwork independently; source/archive ownership and template terms remain with the original creator.</p><footer>${xml(r.name)} / ${xml(directionFor(r).title)} / Flattened photographic mockup and editable SVG artwork</footer></section>`).join("")
  const profileChapter = designProfileSectionsHtml ? `<article class="profile"><header><p>CLIENT DESIGN PROFILE</p></header>${designProfileSectionsHtml}</article>` : ""
  const profileRules = profileLogo ? [
    profileLogo.usage.trim()
      ? `Recorded profile usage rule: <bdi>${xml(profileLogo.usage.trim())}</bdi> Review existing concept placements against this rule. It is not automatically enforced in artwork.`
      : "Unresolved: no client logo usage rule was recorded. No usage behavior is inferred from the recipe.",
    (profileLogo.clearSpace.trim()
      ? `Recorded profile clear-space rule: <bdi>${xml(profileLogo.clearSpace.trim())}</bdi>`
      : "Unresolved: no client clear-space rule was recorded.") + (study || kit.originalLogo
      ? " The imported artwork has not been measured against this text."
      : " The diagram in scenes/06-mark-usage.svg remains a one-quarter-symbol-height illustration and has not been adjusted to establish an approved measurement."),
    (profileLogo.minimumSize.trim()
      ? `Recorded profile minimum-size rule: <bdi>${xml(profileLogo.minimumSize.trim())}</bdi>`
      : "Unresolved: no client minimum-size rule was recorded.") + " No destination-size or physical legibility test has been performed.",
  ].map(rule => `<p>${rule}</p>`).join("") : ""
  const restrictions = profileLogo
    ? profileLogo.restrictions.trim()
      ? `Recorded profile restrictions: <bdi>${xml(profileLogo.restrictions.trim())}</bdi> Review existing concept placements against these restrictions. They are not automatically enforced in artwork.`
      : "Unresolved: no client logo restrictions were recorded. No restrictions are inferred from the recipe."
    : "Keep proportions, clear space, color roles and a strong text hierarchy. Use an approved high-contrast ground. Avoid stretching, rotating or adding effects to the signature; avoid placing it across busy details or pairing low-contrast palette colors as text."
  const signatureRules = study
    ? `<p>The adopted study contains separate authored symbol, wordmark and horizontal-lockup masters. Their byte-exact SVG originals and an importable manifest are included in <code>identity-study/</code>. These paths are preserved as complete images in scene files; edit the master SVG files to revise their geometry. No live type or procedural symbol substitutes for an authored master.</p><p>Declared variant grounds: ${xml(study.variants.primary.background)}${study.variants.reverse ? ` and ${xml(study.variants.reverse.background)}` : ""}. An unmatched ground uses the unchanged primary artwork on one bounded primary-background plate and remains flagged for review. ${profileLogo ? "Contrast within these masters remains unmeasured." : "Clear space, minimum size and contrast within these masters are unmeasured."} Their presence does not establish client approval.</p>${kit.originalLogo ? "<p>The previous supplied original is also preserved in originals/; it is not the active source for the adopted identity-kit placements.</p>" : ""}`
    : kit.originalLogo
    ? `<p>The supplied logo is embedded without recoloring. Its byte-exact source is included in <code>originals/</code>. The ground studies in <code>logos/</code> preserve its colors; they are not recolored signature variants.${profileLogo ? "" : " Use the original artwork for production and confirm its own clear-space and minimum-size rules with its designer."}</p><p>${profileLogo ? "" : "Pending that approval, keep an unobstructed area of at least one quarter of the placed logo height around its outer bounds. "}Inspect the actual supplied colors against every background; the palette contrast table does not measure colors inside the supplied asset.</p>`
    : `<p>The primary signature pairs the symbol with live brand-name text.${profileLogo ? "" : " Use the symbol alone when the name is already established in the same context. Use the reverse signature on dark grounds, and the monochrome signature when a single dark ink is required."} All four generated SVG variants have transparent backgrounds.</p><p>${profileLogo ? "" : "Reserve at least one quarter of the symbol height on all sides. Begin digital trials at 24 px symbol height and increase it until the shape and name are clear in the actual placement. This is a starting point, not a tested minimum or a print size. "}Keep the primary lockup's symbol-to-name relationship; scale it as one unit.</p>`
  const selected = kit.typography
  const display = selected?.font("primary")?.cssFamily || FONTS[r.typeface]
  const utility = selected?.font("supporting")?.cssFamily || UTILITY_FONT
  const fontDetails = selected?.fonts.map(font => `${font.role}: ${font.originalName}; weight ${font.weightRange.join("–")}; ${font.style}; ${font.license.spdx}; SHA-256 ${font.sha256}`).join(". ")
  const fontStyles = selected ? `${selected.embeddedCss}\nbody{font-synthesis:none}h1{font-style:${selected.font("primary")?.style || "normal"}}\n` : ""
  const fontOverview = fontDetails ? xml(fontDetails) : `${xml(FONTS[r.typeface])}. System fallbacks; no font files are included. Actual glyph coverage and medium weights depend on installed fonts.`
  const fontGuidance = fontDetails
    ? `${xml(fontDetails)}. Only actual original weight ranges/styles are used. Unicode cmap presence is checked for visible selected-font text; shaping and destination vector-editor compatibility remain review steps.`
    : `Display family: ${xml(FONTS[r.typeface])}. Utility family: ${xml(UTILITY_FONT)}. Use regular 400 for reading, medium 500 for short labels, and bold 700 for emphasis. A system font may synthesize the medium weight; review it on the destination device.`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${xml(r.name)} — Identity guidelines</title><style>
${fontStyles}*{box-sizing:border-box}body{margin:0;color:#242829;background:#deded8;font:16px/1.6 ${utility}}.page,.profile{max-width:1200px;margin:28px auto;padding:48px;background:#fff}h1{font:clamp(40px,7vw,88px)/1.05 ${display};overflow-wrap:anywhere}h2{font-size:32px;line-height:1.2}h3{font-size:20px;line-height:1.25;margin-top:30px}p,li{max-width:85ch;overflow-wrap:anywhere}header>p:first-child,footer{font-size:12px;letter-spacing:.12em}img{display:block;width:100%;height:auto;margin:30px 0}footer{border-top:1px solid #d4d4cf;padding-top:18px;margin-top:30px}.facts{display:grid;grid-template-columns:1fr 1fr;gap:32px}dt{font-weight:bold}dd{margin:0 0 20px;white-space:pre-wrap;overflow-wrap:anywhere}code{overflow-wrap:anywhere}table{width:100%;border-collapse:collapse;margin:18px 0;font-size:14px;table-layout:fixed}th,td{text-align:left;vertical-align:top;border-bottom:1px solid #d4d4cf;padding:10px 8px;overflow-wrap:anywhere}th{font-weight:600}thead th{font-size:12px;letter-spacing:.06em}.rules{break-inside:avoid}
.profile section+section{border-top:1px solid #d4d4cf;padding-top:16px;margin-top:24px}.profile h2{font-size:22px;margin:0 0 12px}.profile section:first-of-type h2{font-size:32px}.profile dl{margin:0}.profile dd{margin-bottom:12px}.profile ul{padding-inline-start:20px}.profile li{margin-bottom:8px}
@media(max-width:700px){.page,.profile{padding:24px;margin:0 0 16px}.facts{grid-template-columns:1fr}table{font-size:12px}th,td{padding:8px 4px}}@media print{@page{size:A4 portrait;margin:12mm}body{background:#fff;font-size:10pt}.page,.profile{width:auto;margin:0;padding:0;break-after:page;page-break-after:always}.page:last-child{break-after:auto}h1{font-size:44pt}h2{font-size:22pt}h3{font-size:14pt}header p{line-height:1.4}img{width:100%;max-height:215mm;object-fit:contain;margin:5mm 0}table{font-size:9pt}tr{break-inside:avoid}footer{font-size:8pt}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}@media print{body{line-height:1.4}h2{margin:5mm 0}h3{margin-top:5mm}p{margin:3mm 0}table{margin:3mm 0}th,td{padding:6px 8px}img{max-height:195mm}footer{margin-top:5mm;padding-top:3mm}}
@media print{.profile section{break-inside:avoid}.profile section+section{margin-top:4mm;padding-top:3mm}.profile h2,.profile section:first-of-type h2{font-size:14pt;margin:0 0 2mm;break-after:avoid}.profile dl,.profile ul{margin:0}.profile dt{break-after:avoid}.profile dd,.profile li{margin-bottom:1.5mm}.profile li{break-inside:avoid}}
</style></head><body>
<section class="page"><header><p>BRAND IDENTITY / EDITABLE CONCEPT SYSTEM</p><h1 dir="auto">${xml(r.name)}</h1><p dir="auto">${xml(r.tagline)}</p></header><div class="facts"><dl><dt>Direction</dt><dd>${xml(directionFor(r).title)}. ${xml(directionFor(r).note)}</dd><dt>Industry / offer</dt><dd dir="auto">${xml(r.industry)}</dd><dt>Audience</dt><dd dir="auto">${xml(r.audience)}</dd><dt>Campaign headline</dt><dd dir="auto">${xml(r.headline)}</dd></dl><dl><dt>Typography</dt><dd>${fontOverview}</dd><dt>Signature source</dt><dd>${study ? "Adopted authored study; separate symbol, wordmark and horizontal lockup originals included." : kit.originalLogo ? "Supplied logo preserved without recoloring; exact original included." : "Original procedural symbol with editable live brand-name text."}</dd><dt>Editing</dt><dd>Open vector files in scenes/ and logos/ in a vector editor. Photographic boards are finished PNGs; edit their independent SVG print artwork in mockups/artwork/ or reopen recipe.json in FRIDAY with your local scene library. ${study ? "Supporting copy remains editable. Authored masters retain their original paths in identity-study/ and their placement stays editable in scenes." : "Text and procedural geometry remain editable. Embedded original images retain their raster/vector properties."} recipe.json preserves inputs for regeneration in FRIDAY.</dd></dl></div><h2>Use and production</h2><p>These identity and application concepts need approval before production. Confirm names, language and symbol rights, then agree on actual dimensions, bleed, color profiles, substrates and finishes. Stationery contains no final contact information or production dielines; the digital study is a composition. ${selected ? "Exact selected font originals and full licenses are bundled; unselected roles use system fallbacks." : "No third-party font files are bundled."} Supplied application images retain their own visual content.</p><footer>${xml(r.name)} / Identity overview</footer></section>${profileChapter}<section class="page"><header><p>SYSTEM RULES / COLOR</p><h2>Color has a job.</h2><p>Use these sRGB values for digital artwork. Mist is a 16% mix of Ink into Paper. Physical color matching requires a separately approved print specification.</p></header><table><thead><tr><th>Name</th><th>HEX</th><th>RGB</th><th>Role</th></tr></thead><tbody>${colorRows}</tbody></table><h3>Calculated text contrast</h3><p>Ratios use sRGB relative luminance for these flat palette colors. Normal text needs at least 4.5:1; large text needs 3:1 (at least 24 CSS px regular or about 18.7 CSS px bold). Review the final size, weight and background in its real context.</p><table><thead><tr><th>Pair</th><th>Ratio</th><th>Text guidance</th></tr></thead><tbody>${contrastRows}</tbody></table><footer>${xml(r.name)} / Color system</footer></section>
<section class="page"><header><p>SYSTEM RULES / TYPE & SIGNATURE</p><h2>One voice, a clear hierarchy.</h2></header><p>${fontGuidance}</p><table><thead><tr><th>Role</th><th>Starting size</th><th>Use</th></tr></thead><tbody><tr><th>Display</th><td>52–96 px / 1.1</td><td>One concise headline. Let the available space set the size.</td></tr><tr><th>Section title</th><td>28–40 px / 1.2</td><td>Introduce a new subject, using display type.</td></tr><tr><th>Body</th><td>18–23 px / 1.5</td><td>Useful explanations with comfortable line lengths.</td></tr><tr><th>Label</th><td>13–16 px / 1.3</td><td>Short navigation and captions in the utility family.</td></tr></tbody></table><p>These sizes are starting points for new digital applications. SVG text stays live and fits the supplied copy into its designated region. Longer names use smaller type. After editing, inspect line breaks, script coverage and readability; confirm the font before outlining final artwork.</p><h3>Signature and clear space</h3>${signatureRules}${profileRules}<div class="rules"><h3>Keep / avoid</h3><p>${restrictions}</p></div><div class="rules"><h3>Applications</h3><p>Stationery: replace the contact layout with approved details and agree on physical production specifications. Digital: keep navigation secondary and use one headline with one focal artwork. Campaign: prioritize a short headline and inspect readability at the intended viewing distance. Generated studies use editable vector composition. Supplied application artwork remains embedded image content with editable placement.</p></div><footer>${xml(r.name)} / Type and signature system</footer></section>${graphicRules}${pages}${mockupPages}</body></html>`
}
function snapshotCanvasElement(element: IdentityCanvasElement): IdentityCanvasElement {
  return { ...element, ...(element.textFit ? { textFit: { ...element.textFit } } : {}) }
}
export async function exportIdentityKit(kit: IdentityKit, signal?: AbortSignal, options: { renderPhotographicApplications?: boolean; designProfile?: DesignProfileSnapshot } = {}): Promise<Blob> {
  abortIfNeeded(signal)
  if (kit.referenceMockupsReady === false) throw new Error("Wait for the supplied mockup photographs before exporting this template.")
  if (kit.recipe.fontSource === "board" && !(kit.typography instanceof IdentityTypography)) throw new Error("Prepare the selected identity fonts before exporting the kit.")
  // Snapshot source bytes before yielding so later edits cannot alter this handoff.
  const studySources = kit.identityStudy ? snapshotIdentityStudySources(kit.identityStudy, kit.recipe.name.trim()) : undefined
  const designProfile = options.designProfile ? snapshotDesignProfile(options.designProfile) : undefined
  const snapshot: IdentityKit = { typography: kit.typography, recipe: identityRecipeSchema.parse(kit.recipe), scenes: kit.scenes.map(item => ({ ...item, elements: item.elements.map(snapshotCanvasElement) })), logos: kit.logos.map(item => ({ ...item, elements: item.elements.map(snapshotCanvasElement) })), originalLogo: kit.originalLogo ? checkedLogo(kit.originalLogo) : undefined, applications: kit.applications?.map(application => checkedLogo(application)), identityStudy: kit.identityStudy, mockups: kit.mockups.map(item => ({ ...item, faces: item.faces.map(face => ({ ...face, elements: face.elements.map(snapshotCanvasElement), quad: face.quad.map(point => [...point] as [number, number]) as unknown as MockupQuad, ...(face.mesh ? { mesh: { ...face.mesh, points: face.mesh.points.map(point => [...point] as [number, number]) } } : {}) })) })) }
  const issues = identityTypographyIssues(snapshot)
  if (issues.length) throw new Error(issues[0])
  const preflight = buildIdentityPreflight(snapshot, new Date().toISOString(), designProfile)
  const files: Record<string, Uint8Array> = snapshot.typography?.archiveFiles() || {}
  const safeSceneFile = (item: IdentityScene): string => {
    if (!/^[a-z0-9-]+\.svg$/.test(item.filename)) throw new Error("The identity contains an invalid scene filename.")
    return item.filename
  }
  for (const item of snapshot.scenes) {
    const filename = safeSceneFile(item)
    if (identitySceneUsesMockupPhotography(item)) {
      const png = await renderIdentityScenePng(item, signal)
      item.filename = filename.replace(/\.svg$/, ".png")
      files[`scenes/${item.filename}`] = new Uint8Array(await png.arrayBuffer())
      abortIfNeeded(signal)
    } else files[`scenes/${filename}`] = strToU8(item.svg)
  }
  for (const item of snapshot.logos) files[`logos/${safeSceneFile(item)}`] = strToU8(item.svg)
  const identityStudy = studySources ? (() => {
    const roleFile = (variant: IdentityStudyVariant, role: IdentityMasterRole) => `${variant}-${role === "horizontalLockup" ? "horizontal-lockup" : role}.svg`
    const variantFiles = (variant: IdentityStudyVariant) => {
      const set = studySources.study.variants[variant]
      return set ? { background: set.background, symbol: roleFile(variant, "symbol"), wordmark: roleFile(variant, "wordmark"), horizontalLockup: roleFile(variant, "horizontalLockup") } : undefined
    }
    const manifest = identityStudyManifestSchema.parse({ format: "friday-identity-study", version: 1, name: studySources.study.name, rationale: studySources.study.rationale, provenance: studySources.study.provenance, variants: { primary: variantFiles("primary"), ...(studySources.variants.reverse ? { reverse: variantFiles("reverse") } : {}) } })
    const originals = IDENTITY_STUDY_VARIANTS.flatMap(variant => {
      const set = studySources.variants[variant], metadata = studySources.study.variants[variant]
      if (!set || !metadata) return []
      return IDENTITY_MASTER_ROLES.map(role => {
        const filename = `identity-study/${roleFile(variant, role)}`
        files[filename] = set[role].bytes.slice()
        return { variant, role, filename, originalName: set[role].name, bytes: set[role].bytes.length, sha256: metadata[role].sha256 }
      })
    })
    const filename = "identity-study/identity-study.json"
    files[filename] = strToU8(JSON.stringify(manifest, null, 2))
    return { id: studySources.study.id, filename, originals, renderTreatment: "Sanitized derived SVG documents are isolated as images in scenes. Exact authored master bytes are preserved separately; their colors and proportions are never rewritten." }
  })() : undefined
  const mockups = []
  for (const item of snapshot.mockups) {
    validateIdentityMockup(item)
    for (const face of item.faces) files[`mockups/artwork/${item.id}-${face.id}.svg`] = strToU8(face.svg)
    if (options.renderPhotographicApplications !== false) {
      const png = await renderIdentityMockupPng(item, signal)
      files[`mockups/${item.filename}`] = new Uint8Array(await png.arrayBuffer())
      abortIfNeeded(signal)
    }
    mockups.push({ ...item, faces: item.faces.map(({ svg: _svg, ...face }) => face), renderedFile: options.renderPhotographicApplications === false ? undefined : `mockups/${item.filename}` })
  }
  const r = snapshot.recipe
  const colors = { ink: r.ink, paper: r.paper, accent: r.accent, mist: mix(r.paper, r.ink, .16) }
  const profileLogo = designProfile?.profile.logo
  const clearSpace = designProfile
    ? profileLogo?.clearSpace.trim() || "Unresolved; no client clear-space rule is recorded."
    : studySources ? "Unmeasured; approve authored-master clear space separately." : "Proposed: one quarter of symbol height; approve supplied artwork guidance separately."
  const logoGuidance = designProfile ? {
    usage: profileLogo?.usage.trim() || "Unresolved; no client logo usage rule is recorded.",
    clearSpace,
    minimumSize: profileLogo?.minimumSize.trim() || "Unresolved; no client minimum-size rule is recorded.",
    restrictions: profileLogo?.restrictions.trim() || "Unresolved; no client logo restrictions are recorded.",
    artworkReview: "Existing artwork is not profile-adapted; review and update each placement before client handoff.",
  } : undefined
  const tokens = { colors, colorsRgb: Object.fromEntries(Object.entries(colors).map(([key, value]) => [key, rgb(value)])), typography: { display: snapshot.typography?.font("primary")?.cssFamily || FONTS[r.typeface], utility: snapshot.typography?.font("supporting")?.cssFamily || UTILITY_FONT, weights: snapshot.typography ? { originals: snapshot.typography.fonts.map(font => ({ role: font.role, range: font.weightRange, style: font.style })) } : { regular: 400, medium: 500, bold: 700 }, startingScalePx: { label: 13, body: 18, section: 28, display: 52, campaign: 96 } }, clearSpace, ...(logoGuidance ? { logoGuidance } : {}), ...(designProfile ? { designProfile: { file: "design-profile.json", brandRevision: designProfile.brandRevision, rule: "Client-authored profile decisions supersede recipe suggestions. Blank fields remain unresolved." } } : {}) }
  files["recipe.json"] = strToU8(JSON.stringify(r, null, 2))
  const reference = identityReferenceTemplate(r.referenceTemplateId)
  if (reference) {
    const referenceVersion = r.referenceTemplateVersion ?? 1
    const referenceLayout = identityReferenceTemplateLayout(reference, referenceVersion)
    const referenceCanvasId = identityReferenceTemplateCanvasId(reference, referenceVersion)
    if (!referenceLayout) throw new Error("The selected reference-template layout is not available.")
    const referenceScene = snapshot.scenes.find(item => item.id === referenceCanvasId)
    const photographic = referenceScene && identitySceneUsesMockupPhotography(referenceScene)
    files["reference-template.json"] = strToU8(JSON.stringify({ format: "friday-reference-template", version: 1, ...reference, layoutVersion: referenceVersion, layoutTitle: referenceLayout.title, layoutDescription: referenceLayout.description, slots: referenceLayout.slots, canvasId: referenceCanvasId, artwork: `scenes/${referenceScene?.filename || `${referenceCanvasId}.svg`}`, treatment: photographic ? "Finished board with supplied mockup photography, flattened to PNG. Independent editable brand artwork is in mockups/artwork/; recipe.json preserves board edits and scene assignments for FRIDAY. Original PSDs and reusable photographic plates are excluded." : "Reference-inspired layout using the current editable identity. Original reference logos, lettering and photographs are not included. Supplied application images remain embedded images; empty application panels contain vector concepts." }, null, 2))
  }
  files["tokens.json"] = strToU8(JSON.stringify(tokens, null, 2))
  files["tokens.css"] = strToU8(`${designProfile ? "/* Recipe tokens are concepts. Apply recorded client decisions from design-profile.json; blanks remain unresolved. */\n" : ""}:root {\n${Object.entries(colors).map(([key, value]) => `  --brand-${key}: ${value};`).join("\n")}\n  --font-brand: ${snapshot.typography?.font("primary")?.cssFamily || FONTS[r.typeface]};\n  --font-utility: ${snapshot.typography?.font("supporting")?.cssFamily || UTILITY_FONT};\n}\n`)
  let original: { filename: string; originalName: string; mime: string; bytes: number } | undefined
  if (snapshot.originalLogo) {
    const extensions: Record<string, string> = { "image/svg+xml": "svg", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }
    const filename = `originals/original-logo.${extensions[snapshot.originalLogo.mime]}`
    const bytes = logoBytes(snapshot.originalLogo)
    files[filename] = bytes
    original = { filename, originalName: snapshot.originalLogo.name, mime: snapshot.originalLogo.mime, bytes: bytes.byteLength }
  }
  const applications = snapshot.applications?.map((application, index) => {
    const extension = { "image/svg+xml": "svg", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[application.mime]
    const filename = `originals/application-${String(index + 1).padStart(2, "0")}.${extension}`
    const bytes = logoBytes(application)
    files[filename] = bytes
    return { filename, originalName: application.name, mime: application.mime, bytes: bytes.byteLength }
  })
  const profileDocuments = designProfile ? buildDesignProfileDocuments(designProfile) : undefined
  if (profileDocuments) {
    files["DESIGN.md"] = strToU8(profileDocuments.markdown)
    files["design-profile.json"] = strToU8(profileDocuments.json)
    files["design-profile.html"] = strToU8(profileDocuments.guidelinesHtml)
  }
  files["guidelines.html"] = strToU8(guidelines(options.renderPhotographicApplications === false ? { ...snapshot, mockups: [] } : snapshot, profileDocuments?.guidelinesSectionsHtml || "", designProfile))
  files["preflight.json"] = strToU8(JSON.stringify(preflight, null, 2))
  files["preflight.html"] = strToU8(identityPreflightHtml(preflight))
  files["manifest.json"] = strToU8(JSON.stringify({ format: "friday-brand-identity", version: 1, name: r.name, direction: r.direction, kind: "editable-concept", ...(designProfile ? { designProfile: { file: "design-profile.json", markdown: "DESIGN.md", html: "design-profile.html", brandRevision: designProfile.brandRevision, reviewedRevision: designProfile.reviewedRevision, draft: designProfile.draft } } : {}), graphicSystem: identityGraphicSystem(r, !!snapshot.originalLogo, studySources?.study), ...(identityStudy ? { identityStudy } : {}), originalLogo: original, applications, preflight: { json: "preflight.json", html: "preflight.html", status: preflight.status, counts: preflight.counts }, scenes: snapshot.scenes.map(({ svg: _svg, ...metadata }) => metadata), logos: snapshot.logos.map(({ svg: _svg, ...metadata }) => metadata), photographicApplications: mockups, fonts: snapshot.typography ? { originals: snapshot.typography.fonts, embedding: "Exact original bytes embedded in each self-contained SVG. Unicode cmap checked; language shaping and vector-editor compatibility require review." } : "System fallbacks only; no font binaries included.", imageTreatment: "Procedural vectors and editable mockup-face SVG artwork; photographic scene bases are flattened closed-format images. Any supplied application artwork is preserved as embedded images and exact originals." }, null, 2))
  files["README.md"] = strToU8(`# Brand identity kit\n\n${r.name}\n\nOpen guidelines.html in a browser for complete offline guidelines. Open preflight.html for the deterministic handoff review, or parse preflight.json in an automated pipeline. Print from the browser for a paginated reference. All ${snapshot.scenes.length} studies are in scenes/: vector compositions use SVG and boards containing supplied mockup photography use finished PNG. Signature variants are in logos/. Editable face artwork for the supplied photographic mockups is in mockups/artwork/. recipe.json preserves the editable inputs; tokens.json and tokens.css contain the palette and typography.\n\nThese are concepts, not print-certified artwork, final stationery contact details, a working website or production dielines. ${identityStudy ? "Graphics derive from the adopted symbol; its separate authored wordmark and horizontal lockup remain complete. identity-study/ contains the exact master originals and an importable manifest. Canvas edits preserve master paths and colors. Declared ground variants are selected exactly; unmatched grounds use a bounded primary-background plate flagged for review." : "Generated graphics derive from the selected mark and variation; manifest.json records the composition, repeat policy and signature protection."} The complete signature remains separate from expressive crops. Supplied application images retain their original content and remain embedded images in the gallery; byte-exact source files are in originals/. ${snapshot.typography ? "Text remains editable. Exact selected licensed TTF originals, their full licenses and source hashes are in fonts/, licenses/ and font-manifest.json. Each SVG embeds its exact font bytes for image/PNG parity; this intentionally duplicates embedded bytes across the independent files. Load font-faces.css before tokens.css when reusing the font tokens. Only each original face\'s available weight range/style is used; no synthetic bold/italic is advertised. Unselected roles use the explicit system fallback. Unicode cmap presence is checked for visible selected-font text, not language shaping or editorial quality. Review French/Arabic shaping, layout and the SVG in your destination vector editor before production." : `Text remains editable and uses system fonts (${FONTS[r.typeface]}); font files are not bundled. Installed fonts determine the final glyph shapes, language coverage and weight rendering.`}\n\nThe photographic mockup PNGs are flattened images from the scenes listed in manifest.json; their brand artwork remains editable in matching SVG files. Original mockup archives and license documents are not included. Keep the supplied source templates subject to their original license terms.\n\n${identityStudy ? `The adopted study is the active identity-kit source. Its symbol, wordmark and horizontal lockup remain separate roles. No synthetic monochrome or reverse variant is generated. Clear space and minimum sizes are unmeasured. ${original ? `The previous supplied original remains preserved at ${original.filename}.` : ""}\n\n` : original ? `The supplied logo is embedded without recoloring in every scene. The byte-exact source is preserved at ${original.filename}. Original artwork retains its own raster/vector properties and is not converted to editable paths.\n\n` : "The generated symbol is editable vector geometry. Wordmarks remain live text. Review naming and symbol rights before adopting the identity.\n\n"}Confirm actual contrast, clear space, minimum sizes, language, rights, physical dimensions, bleed, substrate, color profiles and finishes before production.\n`)
  if (designProfile) files["README.md"] = strToU8(`${new TextDecoder().decode(files["README.md"])}\n## Client design profile\n\nRead DESIGN.md for the captured implementation profile, design-profile.json for its structured snapshot, and design-profile.html for its standalone guidelines. The profile revision and internal review state appear in manifest.json. Client approval is not recorded by this export.\n`)
  await new Promise<void>(resolve => setTimeout(resolve, 0))
  abortIfNeeded(signal)
  const archive = zipSync(files, { level: 0 })
  abortIfNeeded(signal)
  return new Blob([archive.slice().buffer as ArrayBuffer], { type: "application/zip" })
}

function cancellable<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener("abort", abort) }
    const abort = () => { cleanup(); reject(new DOMException("Identity export cancelled", "AbortError")) }
    const timer = setTimeout(() => { cleanup(); reject(new Error("The identity image renderer timed out.")) }, 30_000)
    signal?.addEventListener("abort", abort, { once: true })
    if (signal?.aborted) abort()
    work.then(value => { cleanup(); resolve(value) }, error => { cleanup(); reject(error) })
  })
}

export async function renderIdentityScenePng(item: IdentityScene, signal?: AbortSignal): Promise<Blob> {
  abortIfNeeded(signal)
  if (typeof document === "undefined" || typeof Image === "undefined") throw new Error("Identity PNG export needs the browser image renderer.")
  if (!Number.isInteger(item.width) || !Number.isInteger(item.height) || item.width <= 0 || item.height <= 0 || item.width * item.height > 16_000_000) throw new Error("Choose an identity scene below 16 megapixels.")
  const url = URL.createObjectURL(new Blob([item.svg], { type: "image/svg+xml;charset=utf-8" }))
  const image = new Image(), canvas = document.createElement("canvas")
  try {
    image.src = url
    await cancellable(image.decode(), signal)
    abortIfNeeded(signal)
    canvas.width = item.width; canvas.height = item.height
    const context = canvas.getContext("2d", identitySceneUsesMockupPhotography(item) ? { willReadFrequently: true } : undefined)
    if (!context) throw new Error("Could not prepare the identity artwork canvas.")
    context.drawImage(image, 0, 0, item.width, item.height)
    const png = await cancellable(new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Could not encode the identity PNG.")), "image/png")), signal)
    abortIfNeeded(signal)
    return png
  } finally { image.src = ""; URL.revokeObjectURL(url); canvas.width = 0; canvas.height = 0 }
}
