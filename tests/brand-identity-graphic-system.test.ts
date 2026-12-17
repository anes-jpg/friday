import { describe, expect, it } from "vitest"
import { strFromU8, strToU8, unzipSync } from "fflate"
import { buildIdentityKit, defaultIdentityRecipe, exportIdentityKit, identityGraphicSystem, IDENTITY_DIRECTIONS, IDENTITY_MARK_VARIATIONS, type IdentityLogoSource } from "../src/lib/brand-identity-kit"
import { identityCanvasElementTransform, patchIdentityCanvasElement, type IdentityCanvasElement } from "../src/lib/brand-identity-canvas"

const MARKS = ["orbit", "ribbon", "monogram"] as const
const CASES = IDENTITY_DIRECTIONS.flatMap(direction => MARKS.map(mark => ({ direction: direction.id, mark })))

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Expected brand graphic artwork.")
  return value
}

/** Read a controlled generated group, including nested groups, without a DOM dependency. */
function groupWith(svg: string, attribute: string, value: string): string {
  const marker = `${attribute}="${value}"`, markerIndex = svg.indexOf(marker)
  if (markerIndex < 0) throw new Error(`Missing SVG group: ${marker}`)
  const start = svg.lastIndexOf("<g ", markerIndex)
  let depth = 0
  for (const match of svg.slice(start).matchAll(/<\/?g\b[^>]*>/g)) {
    depth += match[0].startsWith("</") ? -1 : 1
    if (depth === 0) return svg.slice(start, start + required(match.index) + match[0].length)
  }
  throw new Error(`Unclosed SVG group: ${marker}`)
}

function graphicGeometry(svg: string, marker: string): string {
  return groupWith(svg, "data-identity-graphic", marker)
    .replace(/\sdata-[\w-]+="[^"]*"|\sid="[^"]*"/g, "")
    .replace(/url\(#[^)]+\)/g, "url(#local-clip)")
}

function assertLocalSvgReferences(svg: string): void {
  const ids = [...svg.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id)
  expect(new Set(ids).size).toBe(ids.length)
  for (const [, href, url] of svg.matchAll(/(?:href|xlink:href)="#([^"]+)"|url\(\s*#([^\s)]+)\s*\)/g)) {
    expect(ids, `Unresolved local SVG reference: ${href || url}`).toContain(href || url)
  }
  expect(svg).not.toMatch(/(?:NaN|Infinity|undefined)/)
  for (const [, viewBox] of svg.matchAll(/\bviewBox="([^"]+)"/g)) {
    const values = viewBox.split(/\s+/).map(Number)
    expect(values).toHaveLength(4)
    expect(values.every(Number.isFinite)).toBe(true)
    expect(values[2]).toBeGreaterThan(0)
    expect(values[3]).toBeGreaterThan(0)
  }
}

function artworkElement(elements: IdentityCanvasElement[]): IdentityCanvasElement {
  return required(elements.find(element => element.label === "Geometric illustration"))
}

describe("mark-derived identity graphics", () => {
  it.each(CASES)("changes actual $mark graphics across all four variations in $direction", ({ direction, mark }) => {
    const geometryByCanvas = new Map<string, string[]>()
    for (const variation of IDENTITY_MARK_VARIATIONS[mark]) {
      const recipe = { ...defaultIdentityRecipe("Northstar"), direction, mark, markVariation: variation.index }
      const kit = buildIdentityKit(recipe), marker = `${mark}-${variation.index}`
      const canvases = [...kit.scenes.filter(scene => ["01-identity-board", "03-digital", "04-campaign"].includes(scene.id)), ...kit.mockups.flatMap(item => item.faces.filter(face => face.id === "top" || item.id === "signboard"))]
      expect(canvases).toHaveLength(5)
      for (const canvas of canvases) {
        const graphic = graphicGeometry(canvas.svg, marker)
        expect(canvas.svg).toContain(`data-identity-graphic-direction="${direction}"`)
        expect(graphic).toMatch(/<(?:path|circle|ellipse|rect|polygon|text)\b/)
        const key = "canvasId" in canvas ? canvas.canvasId : canvas.id
        geometryByCanvas.set(key, [...geometryByCanvas.get(key) || [], graphic])
      }
      for (const canvas of [...kit.scenes, ...kit.logos, ...kit.mockups.flatMap(item => item.faces)]) assertLocalSvgReferences(canvas.svg)
      expect(buildIdentityKit(recipe).scenes[3].svg).toBe(kit.scenes[3].svg)
      for (const signature of kit.logos) expect(signature.svg).not.toMatch(/<clipPath\b|data-identity-graphic=/)
      expect(kit.scenes[5].svg).not.toContain("data-identity-graphic=")
    }
    for (const [canvas, geometries] of geometryByCanvas) expect(new Set(geometries).size, `${canvas} must change its drawn geometry`).toBe(4)
  })

  it("uses a distinct composition in each direction while retaining its selected mark", () => {
    for (const mark of MARKS) for (const variation of IDENTITY_MARK_VARIATIONS[mark]) {
      const graphics = IDENTITY_DIRECTIONS.map(direction => graphicGeometry(buildIdentityKit({ ...defaultIdentityRecipe(), mark, markVariation: variation.index, direction: direction.id }).scenes[3].svg, `${mark}-${variation.index}`))
      expect(new Set(graphics).size).toBe(3)
    }
  })

  it.each(CASES)("keeps the $direction $mark graphic atomic and its saved edit address stable", ({ direction, mark }) => {
    const recipe = { ...defaultIdentityRecipe(), direction, mark }, first = buildIdentityKit(recipe)
    const scene = first.scenes[3], target = artworkElement(scene.elements)
    const originalGroup = groupWith(scene.svg, "data-identity-element", target.id)
    expect([...originalGroup.matchAll(/data-identity-element="/g)]).toHaveLength(1)
    expect(originalGroup).toContain('data-identity-graphic=')
    const patch = { dx: 24, dy: -18, scale: .85, fill: "#0F45DA" }
    for (const variation of IDENTITY_MARK_VARIATIONS[mark]) {
      const varied = { ...recipe, markVariation: variation.index }
      const edited = buildIdentityKit(patchIdentityCanvasElement(varied, scene.id, target.id, patch))
      expect(artworkElement(edited.scenes[3].elements)).toMatchObject({ id: target.id, x: target.x, y: target.y, width: target.width, height: target.height, fill: patch.fill })
      const group = groupWith(edited.scenes[3].svg, "data-identity-element", target.id)
      expect(group).toContain(`transform="${identityCanvasElementTransform(target, patch)}"`)
      expect(group).toContain(patch.fill)
      expect(group).not.toContain(recipe.accent)
      expect([...group.matchAll(/data-identity-element="/g)]).toHaveLength(1)
      expect(edited.scenes[2].svg).toBe(buildIdentityKit(varied).scenes[2].svg)
      const hidden = buildIdentityKit(patchIdentityCanvasElement(varied, scene.id, target.id, { hidden: true }))
      expect(groupWith(hidden.scenes[3].svg, "data-identity-element", target.id)).toContain('display="none"')
      expect(artworkElement(hidden.scenes[3].elements).hidden).toBe(true)
    }
  })

  it("retains intact supplied artwork across every direction and mark variation", () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><path fill="#ee4000" d="M0 0h400v100H0z"/></svg>'
    const source: IdentityLogoSource = { name: "Exact original.svg", mime: "image/svg+xml", bytes: strToU8(svg), dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` }
    for (const { direction, mark } of CASES) for (const variation of IDENTITY_MARK_VARIATIONS[mark]) {
      const kit = buildIdentityKit({ ...defaultIdentityRecipe(), direction, mark, markVariation: variation.index }, source)
      expect(kit.originalLogo?.bytes).toEqual(source.bytes)
      expect(kit.originalLogo?.dataUrl).toBe(source.dataUrl)
      for (const canvas of [...kit.scenes, ...kit.logos, ...kit.mockups.flatMap(item => item.faces)]) {
        expect(canvas.svg).toContain(source.dataUrl)
        expect(canvas.svg).toContain('preserveAspectRatio="xMidYMid meet"')
        expect(canvas.svg).not.toMatch(/data-identity-mark=|data-identity-graphic="(?:orbit|ribbon|monogram)-/)
        assertLocalSvgReferences(canvas.svg)
      }
    }
  })

  it.each([{ supplied: false }, { supplied: true }])("exports the actual graphic-system policy and one dedicated chapter (supplied: $supplied)", async ({ supplied }) => {
    const original = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><path fill="#ee4000" d="M0 0h400v100H0z"/></svg>'
    const source: IdentityLogoSource = { name: "Exact original.svg", mime: "image/svg+xml", bytes: strToU8(original), dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(original)}` }
    const recipe = { ...defaultIdentityRecipe("Northstar"), direction: "monument" as const, mark: "monogram" as const, markVariation: 3 }
    const kit = buildIdentityKit(recipe, supplied ? source : undefined)
    const archive = await exportIdentityKit(kit, undefined, { renderPhotographicApplications: false })
    const files = unzipSync(new Uint8Array(await archive.arrayBuffer()))
    const manifest = JSON.parse(strFromU8(files["manifest.json"])) as { graphicSystem: ReturnType<typeof identityGraphicSystem> }
    const expected = identityGraphicSystem(recipe, supplied)
    expect(manifest.graphicSystem).toEqual(expected)
    if (supplied) {
      expect(manifest.graphicSystem.source).toBe("supplied-logo")
      expect(manifest.graphicSystem.markFamily).toBeNull()
      expect(manifest.graphicSystem.markVariation).toBeNull()
      expect(manifest.graphicSystem.treatment).toBe("original-placements")
    } else {
      expect(manifest.graphicSystem.source).toBe("generated-mark")
      expect(manifest.graphicSystem.markFamily).toBe("monogram")
      expect(manifest.graphicSystem.markVariation).toBe(3)
      expect(manifest.graphicSystem.treatment).toBe("modular-grid")
    }
    const html = strFromU8(files["guidelines.html"])
    const chapters = html.split('<section class="page">').slice(1)
    expect(chapters.findIndex(chapter => chapter.includes("APPLICATION STUDIES /"))).toBe(4)
    expect(chapters[3]).toContain("SYSTEM RULES / GRAPHIC EXPRESSION")
    expect(html.split("SYSTEM RULES / GRAPHIC EXPRESSION")).toHaveLength(2)
    expect(html.split(expected.composition)).toHaveLength(2)
    expect(chapters[3]).toContain(expected.signatureProtection)
  })
})
