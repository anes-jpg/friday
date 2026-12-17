import { describe, expect, it } from "vitest"
import { readBrandCanvasPaste } from "../src/lib/brand-canvas-paste"

const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12"><path d="M0 0h12v12H0z"/></svg>'
const clipboard = (files: File[] = [], text = "", svgText = "") => ({ files, text, svg: svgText })

describe("brand canvas paste intent", () => {
  for (const [extension, type] of [["png", "image/png"], ["jpg", "image/jpeg"], ["webp", "image/webp"], ["svg", "image/svg+xml"]]) {
    it(`retains the original ${extension} file for the checked importer`, () => {
      const file = new File(["original bytes"], `artwork.${extension}`, { type })
      expect(readBrandCanvasPaste(clipboard([file]))).toEqual({ file })
    })
  }
  it("accepts image files without MIME metadata and prefers the file over clipboard text", () => {
    const file = new File(["original bytes"], "Original.PNG")
    expect(readBrandCanvasPaste(clipboard([file], svg))).toEqual({ file })
  })
  it("rejects multiple files without silently choosing a tile's artwork", () => {
    const file = new File(["x"], "a.png", { type: "image/png" })
    expect(readBrandCanvasPaste(clipboard([file, file]))).toEqual({ error: "Paste one image at a time into this tile." })
  })
  it("rejects nonimage files, empty files and oversized clipboard files", () => {
    for (const file of [new File(["source"], "source.psd"), new File([], "empty.png"), new File([new Uint8Array(12_000_001)], "huge.png")]) {
      expect(readBrandCanvasPaste(clipboard([file]))).toHaveProperty("error")
    }
  })
  it("turns plain or fenced generated SVG into an original file without executing it", async () => {
    for (const text of [svg, `  ${svg}\n`, "```svg\n" + svg + "\n```", "```xml\n" + svg + "\n```", '<?xml version="1.0"?>\n' + svg]) {
      const result = readBrandCanvasPaste(clipboard([], text))
      expect(result).toHaveProperty("file")
      if ("file" in result) {
        expect(result.file.name).toBe("pasted-artwork.svg")
        expect(result.file.type).toBe("image/svg+xml")
        expect(await result.file.text()).toContain(svg)
      }
    }
  })
  it("prefers an explicit SVG clipboard representation over a plain description", async () => {
    const result = readBrandCanvasPaste(clipboard([], "A copied vector", svg))
    expect(result).toHaveProperty("file")
    if ("file" in result) expect(await result.file.text()).toBe(svg)
  })
  it("rejects HTML, URLs and ordinary text instead of inserting live markup", () => {
    for (const text of ["", "New brand name", "https://example.com/logo.svg", "<html><svg></svg></html>", "Here is a logo:\n" + svg, "<svgish></svgish>"]) {
      expect(readBrandCanvasPaste(clipboard([], text))).toHaveProperty("error")
    }
  })
  it("bounds generated SVG bytes before invoking asynchronous image validation", () => {
    expect(readBrandCanvasPaste(clipboard([], "<svg>" + "x".repeat(1_000_000) + "</svg>"))).toHaveProperty("error")
    expect(readBrandCanvasPaste(clipboard([], "<svg>" + "é".repeat(600_000) + "</svg>"))).toHaveProperty("error")
  })
  it("passes SVG data to the existing strict importer rather than treating it as trusted", async () => {
    const source = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><script>alert(1)</script></svg>'
    const result = readBrandCanvasPaste(clipboard([], source))
    if (!("file" in result)) throw new Error("Expected an import candidate")
    expect(await result.file.text()).toBe(source)
  })
})
