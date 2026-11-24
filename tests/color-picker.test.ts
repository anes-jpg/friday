import { describe, expect, it } from "vitest"
import { paletteColors, parseColor, updatePalette, withAlpha } from "../src/lib/color-picker"

describe("client brand color parsing", () => {
  it("accepts shorthand, alpha, palette names and finite RGB", () => {
    expect(parseColor("#abc")).toEqual({ hex: "#aabbcc", alpha: 1 })
    expect(parseColor("#1234")?.hex).toBe("#112233")
    expect(parseColor("BLUE-500")?.hex).toBe("#2b7fff")
    expect(parseColor("rgba(300, 0, 16, 50%)")).toEqual({ hex: "#ff0010", alpha: .5 })
    expect(withAlpha("#abc", 0)).toBe("#aabbcc00")
    expect(withAlpha("#abc", 1)).toBe("#aabbcc")
  })
  it("rejects malformed colors and unrelated CSS", () => {
    for (const value of ["#12345", "#1234567", "blue-42", "rgba(NaN, 0, 0, 1)", "url(https://example.com)", "linear-gradient(red, blue)"]) expect(parseColor(value)).toBeNull()
    expect(() => withAlpha("#fff", NaN)).toThrow()
  })
})

describe("editing a free-form brand palette", () => {
  it("preserves role notes and changes only the selected occurrence", () => {
    const text = "Ink #111; paper #fff; footer #111 — owner approved"
    const colors = paletteColors(text)
    expect(colors).toHaveLength(3)
    expect(updatePalette(text, "#246", colors[2])).toBe("Ink #111; paper #fff; footer #224466 — owner approved")
  })
  it("adds without erasing names or duplicating equivalent existing colors", () => {
    expect(updatePalette("Owner's warm paper", "#fed")).toBe("Owner's warm paper; #ffeedd")
    expect(updatePalette("Ink #000", "#000000")).toBe("Ink #000")
    expect(updatePalette("", "#abc")).toBe("#aabbcc")
    expect(paletteColors("bad #12345 and #abcxyz")).toEqual([])
  })
  it("rejects a stale target and bounds the existing persisted field", () => {
    const target = paletteColors("Ink #fff")[0]
    expect(() => updatePalette("Ink #000", "#abc", target)).toThrow("palette changed")
    expect(() => updatePalette("x".repeat(499), "#abc")).toThrow("500 characters")
  })
})
