import { describe, expect, it } from "vitest"
import { FRIDAY_SATELLITE_STYLE, getFridayMapStyle, getFridayMapRoutePaint } from "../src/lib/map-style"

function colors(value: unknown): string[] {
  if (typeof value === "string") return /^#[\da-f]{6}$/i.test(value) ? [value] : []
  if (Array.isArray(value)) return value.flatMap(colors)
  return value && typeof value === "object" ? Object.values(value).flatMap(colors) : []
}

describe("neutral cartography in the saved app theme", () => {
  it.each(["carbon", "terrain"] as const)("keeps %s base layers achromatic in both themes", preset => {
    for (const theme of ["dark", "bright"] as const) {
      const palette = getFridayMapStyle(preset, theme).layers.flatMap(layer => colors(layer.paint))
      expect(palette.length).toBeGreaterThan(8)
      for (const color of palette) {
        expect(color.slice(1, 3)).toBe(color.slice(3, 5))
        expect(color.slice(3, 5)).toBe(color.slice(5, 7))
      }
    }
  })

  it("changes the canvas and label contrast without losing real vector/elevation layers", () => {
    const dark = getFridayMapStyle("terrain", "dark"), bright = getFridayMapStyle("terrain", "bright")
    expect(bright.layers.find(layer => layer.type === "background")?.paint).not.toEqual(dark.layers.find(layer => layer.type === "background")?.paint)
    expect(bright.layers.find(layer => layer.id === "place-labels")?.paint).not.toEqual(dark.layers.find(layer => layer.id === "place-labels")?.paint)
    expect(bright.sources).toEqual(dark.sources)
    expect(bright.terrain).toEqual(dark.terrain)
    expect(bright.layers.some(layer => layer.type === "fill-extrusion")).toBe(true)
  })

  it("removes the green cast from raster street tiles without recoloring satellite imagery", () => {
    const dark = getFridayMapStyle("vector", "dark")
    const bright = getFridayMapStyle("vector", "bright")
    const darkStreets = dark.layers.find(layer => layer.type === "raster")
    const brightStreets = bright.layers.find(layer => layer.type === "raster")
    expect(darkStreets?.paint?.["raster-saturation"]).toBe(-1)
    expect(brightStreets?.paint?.["raster-saturation"]).toBe(-1)
    expect(bright.sources).toEqual(dark.sources)
    expect(bright.layers.find(layer => layer.id === "background")?.paint).not.toEqual(dark.layers.find(layer => layer.id === "background")?.paint)
    expect(darkStreets?.paint?.["raster-brightness-max"]).toBe(0.7)
    expect(brightStreets?.paint?.["raster-brightness-min"]).toBe(0.2)
    expect(getFridayMapStyle("satellite", "bright")).toBe(FRIDAY_SATELLITE_STYLE)
  })

  it("keeps inactive routes neutral and reserves signal color for an explicit active route", () => {
    const dark = getFridayMapRoutePaint({ color: "#9333ea" }, "dark")
    const bright = getFridayMapRoutePaint({}, "bright")
    expect(colors(dark)[0].slice(1, 3)).toBe(colors(dark)[0].slice(3, 5))
    expect(bright["line-color"]).not.toBe(dark["line-color"])
    const active = getFridayMapRoutePaint({ active: true, width: 5, dashed: true }, "dark")
    expect(active["line-color"]).not.toBe(dark["line-color"])
    expect(active["line-width"]).toBe(5)
    expect(active["line-dasharray"]).toEqual([2, 2])
    expect("line-dasharray" in getFridayMapRoutePaint({ active: false, dashed: false }, "dark")).toBe(false)
  })
})
