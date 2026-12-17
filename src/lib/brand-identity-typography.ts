import { strToU8 } from "fflate"
import { brandBoardSchema, type BrandBoard, type BrandBoardAssetLoader } from "./brand-board"
import { inspectBrandFont, missingBrandGlyphs, type BrandFontMetrics } from "./brand-font-metadata"
import { prepareBrandFonts, type PreparedBrandFont } from "./brand-font-preparation"

export interface IdentityFontRecord {
  readonly role: "primary" | "supporting"
  readonly family: string
  readonly cssFamily: string
  readonly file: string
  readonly originalName: string
  readonly bytes: number
  readonly sha256: string
  readonly weightRange: readonly [number, number]
  readonly style: "normal" | "italic"
  readonly axes: readonly Readonly<{ tag: string; min: number; default: number; max: number }>[]
  readonly license: Readonly<{ file: string; spdx: string; sha256: string; sourceUrl: string; commit: string }>
}

function check(signal: AbortSignal): void { if (signal.aborted) throw new DOMException("Identity font preparation cancelled", "AbortError") }
function bounded<T>(read: () => Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (error: unknown, value?: T) => {
      if (settled) return
      settled = true; clearTimeout(timer); signal.removeEventListener("abort", abort)
      error ? reject(error) : resolve(value as T)
    }
    const abort = () => finish(new DOMException("Identity font preparation cancelled", "AbortError"))
    const timer = setTimeout(() => finish(new Error("The identity font did not become ready in time.")), 15_000)
    signal.addEventListener("abort", abort, { once: true })
    if (signal.aborted) { abort(); return }
    try { void read().then(value => finish(null, value), error => finish(error)) } catch (error) { finish(error) }
  })
}
function base64(bytes: Uint8Array): string {
  let binary = ""
  for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
  return btoa(binary)
}

/** Only verified originals can construct this session. Raw bytes stay private. */
export class IdentityTypography {
  readonly fonts: readonly IdentityFontRecord[]
  readonly embeddedCss: string
  readonly fingerprint: string
  private readonly originals: PreparedBrandFont[]
  private readonly metrics: BrandFontMetrics[]
  private faces: FontFace[] = []
  private disposed = false
  private loaded = false

  get ready(): boolean { return this.loaded && !this.disposed }

  private constructor(originals: PreparedBrandFont[], fingerprint: string) {
    this.originals = originals
    this.metrics = originals.map(font => inspectBrandFont(font.bytes))
    this.fingerprint = fingerprint
    this.fonts = Object.freeze(originals.map((font, index): IdentityFontRecord => {
      const metrics = this.metrics[index], family = `FridayIdentity_${font.role}_${font.asset.sha256}`
      return Object.freeze({ role: font.role, family, cssFamily: `'${family}'`, file: font.file, originalName: font.asset.name, bytes: font.bytes.length, sha256: font.asset.sha256,
        weightRange: Object.freeze([...metrics.weightRange]) as readonly [number, number], style: metrics.style,
        axes: Object.freeze(metrics.axes.map(axis => Object.freeze({ ...axis }))),
        license: Object.freeze({ file: font.licenseFile, spdx: font.license.spdx, sha256: font.license.sha256, sourceUrl: font.license.sourceUrl, commit: font.license.commit }) })
    }))
    this.embeddedCss = this.fonts.map((font, index) => this.faceCss(font, `data:font/ttf;base64,${base64(originals[index].bytes)}`)).join("\n") + "\ntext{font-synthesis:none}"
  }

  static async prepare(input: BrandBoard, loader: BrandBoardAssetLoader, signal: AbortSignal): Promise<IdentityTypography> {
    check(signal)
    const board = brandBoardSchema.parse(input)
    const originals = await prepareBrandFonts(board, loader, signal)
    check(signal)
    if (!originals.length) throw new Error("Choose a licensed primary or supporting font in the board editor first, or select a system typeface.")
    // Every SVG must be self-contained when used as an image. Bound the repeated
    // embedding cost while preserving exact, unsubsetted originals.
    if (originals.reduce((total, font) => total + font.bytes.length, 0) > 2_000_000) throw new Error("Identity font embedding supports up to 2 MB of selected originals. Choose smaller collection fonts or a system typeface; the separate font kit retains its 16 MB limit.")
    if (originals.some(font => font.asset.mime !== "font/ttf")) throw new Error("Portable identity typography currently needs TTF originals from the verified collection. Choose a collection font or a system typeface.")
    return new IdentityTypography(originals, JSON.stringify([board.projectId, board.assetNamespace, ...originals.map(font => [font.role, font.asset.id, font.asset.sha256, font.license])]))
  }

  font(role: IdentityFontRecord["role"]): IdentityFontRecord | undefined { return this.fonts.find(font => font.role === role) }
  resolve(cssFamily: string, requestedWeight: number): { weight: number; style?: "normal" | "italic" } {
    const font = this.fonts.find(item => item.cssFamily === cssFamily)
    return font ? { weight: Math.min(font.weightRange[1], Math.max(font.weightRange[0], requestedWeight)), style: font.style } : { weight: requestedWeight }
  }
  missing(cssFamily: string, text: string): string[] {
    const index = this.fonts.findIndex(font => font.cssFamily === cssFamily)
    return index < 0 ? [] : missingBrandGlyphs(this.metrics[index], text)
  }
  private faceCss(font: IdentityFontRecord, url: string): string {
    const weight = font.weightRange[0] === font.weightRange[1] ? String(font.weightRange[0]) : font.weightRange.join(" ")
    return `@font-face{font-family:${font.cssFamily};src:url("${url}") format("truetype");font-weight:${weight};font-style:${font.style};font-display:block;}`
  }
  archiveFiles(): Record<string, Uint8Array> {
    const files: Record<string, Uint8Array> = {}
    for (const original of this.originals) { files[original.file] = original.bytes.slice(); files[original.licenseFile] = original.licenseBytes.slice() }
    files["font-faces.css"] = strToU8(this.fonts.map(font => this.faceCss(font, `./${font.file}`)).join("\n") + "\n")
    files["font-manifest.json"] = strToU8(JSON.stringify({ version: 1, fonts: this.fonts, coverage: "Unicode cmap presence checked for selected-font text. Shaping and visual language review remain required." }, null, 2))
    return files
  }
  async load(signal: AbortSignal): Promise<void> {
    check(signal)
    if (this.disposed) throw new Error("Identity font preparation was disposed.")
    if (typeof FontFace === "undefined" || typeof document === "undefined" || !document.fonts) throw new Error("Identity font loading requires the browser font renderer.")
    try {
      for (let index = 0; index < this.fonts.length; index++) {
        const font = this.fonts[index]
        const face = new FontFace(font.family, this.originals[index].bytes.slice().buffer, { weight: font.weightRange[0] === font.weightRange[1] ? String(font.weightRange[0]) : font.weightRange.join(" "), style: font.style })
        await bounded(() => face.load(), signal)
        check(signal)
        if (this.disposed) throw new Error("Identity font preparation was disposed.")
        document.fonts.add(face); this.faces.push(face)
      }
      check(signal)
      this.loaded = true
    } catch (error) { this.dispose(); throw error }
  }
  dispose(): void {
    this.disposed = true
    this.loaded = false
    if (typeof document !== "undefined" && document.fonts) for (const face of this.faces) document.fonts.delete(face)
    this.faces = []
  }
}
