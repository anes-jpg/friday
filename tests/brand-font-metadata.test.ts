import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { inspectBrandFont, missingBrandGlyphs } from "../src/lib/brand-font-metadata"

const original = (name: string) => new Uint8Array(readFileSync(new URL(`../src/assets/fonts/${name}`, import.meta.url)))
function table(bytes: Uint8Array, name: string): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let i = 0; i < view.getUint16(4); i++) {
    const at = 12 + i * 16
    if (String.fromCharCode(...bytes.slice(at, at + 4)) === name) return view.getUint32(at + 8)
  }
  throw new Error(`Missing table: ${name}`)
}

describe("identity font metadata from original OpenType bytes", () => {
  it("reads the real static face instead of advertising synthetic weights", () => {
    const metrics = inspectBrandFont(original("ArchivoBlack-Regular.ttf"))
    expect(metrics.weight).toBe(400)
    expect(metrics.weightRange).toEqual([400, 400])
    expect(metrics.style).toBe("normal")
    expect(metrics.axes).toEqual([])
    expect(missingBrandGlyphs(metrics, "Élan, français — Aa 0123")).toEqual([])
    expect(missingBrandGlyphs(metrics, "مرحبا").length).toBeGreaterThan(0)
    expect(missingBrandGlyphs(metrics, "é e\u0301\n\t\u200d\ufe0f")).toEqual([])
    expect(metrics.hasGlyph(0x10ffff)).toBe(false)
    expect(metrics.hasGlyph(0xffff)).toBe(false)
  })
  it("reads the actual weight axis from the real variable font", () => {
    const metrics = inspectBrandFont(original("Manrope-Variable.ttf"))
    expect(metrics.axes.map(axis => axis.tag)).toEqual(["wght"])
    expect(metrics.weightRange[0]).toBeLessThan(metrics.weightRange[1])
    expect(metrics.weightRange).toEqual([metrics.axes[0].min, metrics.axes[0].max])
    expect(missingBrandGlyphs(metrics, "Friday français")).toEqual([])
  })
  it("refuses unsupported containers, truncated tables and out-of-range pointers", () => {
    expect(() => inspectBrandFont(original("IBMPlexSans-Regular.woff2"))).toThrow("OpenType metadata")
    const bytes = original("ArchivoBlack-Regular.ttf"), corrupt = bytes.slice()
    new DataView(corrupt.buffer).setUint32(20, bytes.length + 1)
    for (const input of [bytes.slice(0, 9), bytes.slice(0, bytes.length / 2), corrupt]) expect(() => inspectBrandFont(input)).toThrow("OpenType metadata")
  })
  it("refuses restricted embedding and labels italic from the font's own flags", () => {
    const bytes = original("ArchivoBlack-Regular.ttf"), at = table(bytes, "OS/2"), view = new DataView(bytes.buffer)
    for (const flag of [2, 4, 512]) {
      view.setUint16(at + 8, flag)
      expect(() => inspectBrandFont(bytes)).toThrow("embedding flags")
    }
    view.setUint16(at + 8, 0); view.setUint16(at + 62, 1)
    expect(inspectBrandFont(bytes).style).toBe("italic")
    view.setUint16(at + 62, 512)
    expect(() => inspectBrandFont(bytes)).toThrow("Oblique")
  })
  it("fails closed on additional variable axes and invalid axis ranges", () => {
    const bytes = original("Manrope-Variable.ttf"), at = table(bytes, "fvar"), view = new DataView(bytes.buffer)
    const axis = at + view.getUint16(at + 4)
    bytes.set(new TextEncoder().encode("opsz"), axis)
    expect(() => inspectBrandFont(bytes)).toThrow("opsz variation axis")
    bytes.set(new TextEncoder().encode("wght"), axis)
    view.setInt32(axis + 4, 1001 * 65536)
    expect(() => inspectBrandFont(bytes)).toThrow("OpenType metadata")
  })
})
