import { describe, expect, it } from "vitest"
import { strFromU8, strToU8, unzipSync } from "fflate"
import { buildIdentityKit, defaultIdentityRecipe, exportIdentityKit, IDENTITY_DIRECTIONS, identityRecipeSchema, type IdentityLogoSource } from "../src/lib/brand-identity-kit"
import { identityCanvasElementBounds, identityCanvasElementTransform, patchIdentityCanvasElement, resetIdentityCanvasElement, type IdentityCanvasElement } from "../src/lib/brand-identity-canvas"

const VECTOR_EXPORT = { renderPhotographicApplications: false }
function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Expected an identity canvas element.")
  return value
}
function originalSource(): IdentityLogoSource {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><path fill="#ee4000" d="M0 0h400v100H0z"/></svg>'
  return { name: "Exact logo.svg", mime: "image/svg+xml", dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, bytes: strToU8(svg) }
}
function liveText(svg: string): string[] {
  return [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map(([, body]) => [...body.matchAll(/<tspan\b[^>]*>([^<]*)<\/tspan>/g)].map(([, value]) => value).join(""))
}

describe("identity template canvas edits", () => {
  it.each(IDENTITY_DIRECTIONS)("describes every editable node and keeps nested $title motifs atomic", direction => {
    const kit = buildIdentityKit({ ...defaultIdentityRecipe(), direction: direction.id, mark: direction.mark })
    for (const canvas of [...kit.scenes, ...kit.logos, ...kit.mockups.flatMap(item => item.faces)]) {
      expect(canvas.elements.length).toBeGreaterThan(0)
      expect(new Set(canvas.elements.map(element => element.id)).size).toBe(canvas.elements.length)
      expect([...canvas.svg.matchAll(/data-identity-element="/g)]).toHaveLength(canvas.elements.length)
      expect(canvas.svg).not.toContain("<!--identity-canvas:")
      for (const element of canvas.elements) {
        expect([element.x, element.y, element.width, element.height].every(Number.isFinite)).toBe(true)
        expect(element.width).toBeGreaterThan(0)
        expect(element.height).toBeGreaterThan(0)
      }
    }
    expect(kit.logos[1].elements).toHaveLength(1)
    expect(kit.logos[1].elements[0].kind).toBe("artwork")
  })

  it("keeps element IDs stable across changed copy, colors and initially empty text", () => {
    const recipe = { ...defaultIdentityRecipe("Short"), layoutVersion: "classic" as const }, first = buildIdentityKit(recipe)
    const changed = buildIdentityKit({ ...recipe, name: "A longer name", tagline: "", headline: "", accent: "#123456" })
    for (const [index, scene] of first.scenes.entries()) expect(changed.scenes[index].elements.map(element => element.id)).toEqual(scene.elements.map(element => element.id))
    const blank = required(changed.scenes[0].elements.find(element => element.kind === "text" && element.x === 64 && element.y === 383))
    expect(blank.text).toBe("")
    const filled = buildIdentityKit(patchIdentityCanvasElement(changed.recipe, changed.scenes[0].id, blank.id, { text: "Restored directly" }))
    expect(filled.scenes[0].elements.find(element => element.id === blank.id)?.text).toBe("Restored directly")
  })

  it("applies text, fill and center-based movement only to the selected canvas", () => {
    const recipe = defaultIdentityRecipe(), first = buildIdentityKit(recipe), scene = first.scenes[0]
    const target = required(scene.elements.find(element => element.text === recipe.tagline))
    const patch = { text: "An edited line", dx: 48, dy: -16, scale: 1.25, fill: "#AA3300" }
    const updated = patchIdentityCanvasElement(recipe, scene.id, target.id, patch), kit = buildIdentityKit(updated)
    expect(recipe.canvasEdits).toBeUndefined()
    expect(kit.scenes[0].svg).toContain(`transform="${identityCanvasElementTransform(target, patch)}"`)
    expect(kit.scenes[0].svg).toContain('fill="#AA3300"')
    expect(kit.scenes[0].elements.find(element => element.id === target.id)?.text).toBe(patch.text)
    expect(kit.scenes[1].svg).toBe(first.scenes[1].svg)
    expect(kit.logos[0].svg).toBe(first.logos[0].svg)
    expect(identityCanvasElementBounds(target, patch)).toEqual({ x: target.x - target.width * .125 + 48, y: target.y - target.height * .125 - 16, width: target.width * 1.25, height: target.height * 1.25 })
  })

  it("escapes canvas text and refits long Unicode/RTL copy without dropping graphemes", () => {
    const kit = buildIdentityKit({ ...defaultIdentityRecipe(), layoutVersion: "classic" }), scene = kit.scenes[1]
    const target = required(scene.elements.find(element => element.kind === "text" && element.x === 70 && element.y === 100))
    const text = `${"مرحبا".repeat(30)} 👩‍🚀 <script>alert("x")</script> & ${"東京".repeat(20)}`
    const edited = buildIdentityKit(patchIdentityCanvasElement(kit.recipe, scene.id, target.id, { text }))
    expect(edited.scenes[1].svg).not.toContain("<script>")
    expect(edited.scenes[1].svg).toContain("&lt;script&gt;")
    expect(edited.scenes[1].svg).toContain('direction="rtl"')
    const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    expect(liveText(edited.scenes[1].svg).map(value => value.replace(/\s+/gu, ""))).toContain(escaped.replace(/\s+/gu, ""))
    const group = required(edited.scenes[1].svg.split(`data-identity-element="${target.id}"`)[1]).split("</text>")[0]
    for (const [, width] of group.matchAll(/textLength="([^"]+)"/g)) expect(Number(width)).toBeLessThanOrEqual(target.width)
  })

  it("keeps a cleared or hidden node addressable and restores one element or the whole page", () => {
    const recipe = defaultIdentityRecipe(), first = buildIdentityKit(recipe), scene = first.scenes[0]
    const target = required(scene.elements.find(element => element.text === recipe.tagline)), other = scene.elements[0]
    let edited = patchIdentityCanvasElement(recipe, scene.id, target.id, { text: "", hidden: true })
    edited = patchIdentityCanvasElement(edited, scene.id, other.id, { fill: "#ABCDEF" })
    edited = patchIdentityCanvasElement(edited, first.scenes[1].id, target.id, { dx: 12 })
    const kit = buildIdentityKit(edited)
    expect(kit.scenes[0].svg).toContain(`<g data-identity-element="${target.id}" display="none"></g>`)
    expect(kit.scenes[0].elements.find(element => element.id === target.id)).toMatchObject({ text: "", hidden: true })
    const oneReset = resetIdentityCanvasElement(edited, scene.id, target.id)
    expect(oneReset.canvasEdits?.[scene.id]?.[target.id]).toBeUndefined()
    expect(oneReset.canvasEdits?.[scene.id]?.[other.id]).toEqual({ fill: "#ABCDEF" })
    const pageReset = resetIdentityCanvasElement(oneReset, scene.id)
    expect(pageReset.canvasEdits?.[first.scenes[1].id]).toBeDefined()
    expect(resetIdentityCanvasElement(pageReset, first.scenes[1].id)).toEqual(recipe)
  })

  it("removes neutral patches and preserves unrelated edits when merging", () => {
    const recipe = defaultIdentityRecipe()
    expect(patchIdentityCanvasElement(recipe, "page", "element", { dx: 0, dy: 0, scale: 1, hidden: false })).toEqual(recipe)
    const moved = patchIdentityCanvasElement(recipe, "page", "element", { dx: 20, text: "Keep this copy" })
    expect(patchIdentityCanvasElement(moved, "page", "element", { dx: 0 }).canvasEdits?.page?.element).toEqual({ text: "Keep this copy" })
    expect(patchIdentityCanvasElement(moved, "page", "element", { dx: 0, text: undefined })).toEqual(recipe)
  })

  it("recolors only declared motif channels and leaves none/secondary tones intact", () => {
    const first = buildIdentityKit(defaultIdentityRecipe()), scene = first.scenes[3]
    const target = required(scene.elements.find(element => element.label === "Geometric illustration"))
    const edited = buildIdentityKit(patchIdentityCanvasElement(first.recipe, scene.id, target.id, { fill: "#0F45DA" }))
    expect(edited.scenes[3].svg).toContain('stroke="#0F45DA"')
    expect(edited.scenes[3].svg).toContain('fill="none"')
    expect(edited.scenes[3].svg).toContain(`fill="${first.recipe.ink}"`)
  })

  it("preserves exact uploaded bytes, colors and aspect ratio while editing placements", () => {
    const source = originalSource(), first = buildIdentityKit(defaultIdentityRecipe(), source, [source])
    const logo = required(first.scenes[0].elements.find(element => element.kind === "image")), gallery = first.scenes[6]
    const application = required(gallery.elements.find(element => element.kind === "image"))
    let recipe = patchIdentityCanvasElement(first.recipe, first.scenes[0].id, logo.id, { dx: 40, scale: 1.5, fill: "#000000" })
    recipe = patchIdentityCanvasElement(recipe, gallery.id, application.id, { dy: 24, scale: .7, fill: "#000000" })
    const edited = buildIdentityKit(recipe, source, [source])
    expect(edited.originalLogo?.bytes).toEqual(source.bytes)
    expect(edited.applications?.[0].bytes).toEqual(source.bytes)
    expect(edited.scenes[0].svg).toContain(source.dataUrl)
    expect(edited.scenes[6].svg).toContain(source.dataUrl)
    expect(edited.scenes[6].svg).toContain('preserveAspectRatio="xMidYMid meet"')
    expect(edited.scenes[0].elements.find(element => element.id === logo.id)?.fill).toBeUndefined()
    expect(edited.scenes[6].elements.find(element => element.id === application.id)?.fill).toBeUndefined()
  })

  it("keeps signboard and shipping-box faces independently editable", () => {
    const first = buildIdentityKit(defaultIdentityRecipe()), faces = first.mockups.flatMap(item => item.faces)
    expect(new Set(faces.map(face => face.canvasId)).size).toBe(4)
    const face = first.mockups[1].faces[1], target = required(face.elements.find(element => element.text === first.recipe.headline))
    const edited = buildIdentityKit(patchIdentityCanvasElement(first.recipe, face.canvasId, target.id, { text: "Package only", dx: 12 }))
    expect(liveText(edited.mockups[1].faces[1].svg)).toContain("Package only")
    expect(edited.mockups[0].faces[0].svg).toBe(first.mockups[0].faces[0].svg)
    expect(edited.mockups[1].faces[0].svg).toBe(first.mockups[1].faces[0].svg)
    expect(edited.scenes[3].svg).toBe(first.scenes[3].svg)
  })

  it("persists edited SVGs and the same structured recipe in the offline ZIP", async () => {
    const first = buildIdentityKit(defaultIdentityRecipe()), scene = first.scenes[3]
    const target = required(scene.elements.find(element => element.text === first.recipe.headline))
    const recipe = patchIdentityCanvasElement(first.recipe, scene.id, target.id, { text: "Saved from the canvas", dx: 32, fill: "#AB1200" })
    const edited = buildIdentityKit(identityRecipeSchema.parse(JSON.parse(JSON.stringify(recipe))))
    const archive = await exportIdentityKit(edited, undefined, VECTOR_EXPORT), files = unzipSync(new Uint8Array(await archive.arrayBuffer()))
    expect(JSON.parse(strFromU8(files["recipe.json"]))).toEqual(recipe)
    expect(strFromU8(files[`scenes/${scene.filename}`])).toBe(edited.scenes[3].svg)
    const manifest = JSON.parse(strFromU8(files["manifest.json"])) as { scenes: { elements: IdentityCanvasElement[] }[] }
    expect(manifest.scenes[3].elements).toEqual(JSON.parse(JSON.stringify(edited.scenes[3].elements)))
  })

  it("accepts old recipes and rejects arbitrary fields, invalid keys and unbounded patches", () => {
    const recipe = defaultIdentityRecipe()
    expect(identityRecipeSchema.parse(recipe)).toEqual(recipe)
    for (const patch of [{ dx: NaN }, { dy: Infinity }, { dx: -10001 }, { dy: 10001 }, { scale: 0 }, { scale: 5.01 }, { text: "x".repeat(2001) }, { fill: "url(https://example.com)" }, { svg: "<script/>" }, { href: "https://example.com" }]) {
      expect(identityRecipeSchema.safeParse({ ...recipe, canvasEdits: { page: { element: patch } } }).success).toBe(false)
    }
    for (const key of ["../page", "Upper Case", "x".repeat(97), "__proto__"]) expect(identityRecipeSchema.safeParse({ ...recipe, canvasEdits: { [key]: { element: { dx: 1 } } } }).success).toBe(false)
    expect(identityRecipeSchema.safeParse({ ...recipe, canvasEdits: Object.fromEntries(Array.from({ length: 545 }, (_, index) => [`page-${index}`, {}])) }).success).toBe(false)
    expect(identityRecipeSchema.safeParse({ ...recipe, canvasEdits: { page: Object.fromEntries(Array.from({ length: 257 }, (_, index) => [`element-${index}`, {}])) } }).success).toBe(false)
    const oversized = Object.fromEntries(Array.from({ length: 9 }, (_, page) => [`page-${page}`, Object.fromEntries(Array.from({ length: 256 }, (_, element) => [`element-${element}`, {}]))]))
    expect(identityRecipeSchema.safeParse({ ...recipe, canvasEdits: oversized }).success).toBe(false)
  })

  it("retains edits for 512 imported surfaces alongside the existing 32 canvases without expanding the total element limit", () => {
    const pages = Object.fromEntries(Array.from({ length: 544 }, (_, index) => [`page-${index}`, { element: { dx: index + 1 } }]))
    const recipe = identityRecipeSchema.parse({ ...defaultIdentityRecipe(), canvasEdits: pages })
    const edited = patchIdentityCanvasElement(recipe, "page-543", "element", { text: "Last supplied face" })
    expect(identityRecipeSchema.parse(JSON.parse(JSON.stringify(edited))).canvasEdits?.["page-543"]?.element).toEqual({ dx: 544, text: "Last supplied face" })
    expect(() => patchIdentityCanvasElement(edited, "one-extra-page", "element", { dx: 1 })).toThrow(/edited canvases/)
    const totalLimit = Object.fromEntries(Array.from({ length: 8 }, (_, page) => [`page-${page}`, Object.fromEntries(Array.from({ length: 256 }, (_, element) => [`element-${element}`, { dx: 1 }]))]))
    const atLimit = identityRecipeSchema.parse({ ...defaultIdentityRecipe(), canvasEdits: totalLimit })
    expect(() => patchIdentityCanvasElement(atLimit, "extra-element-page", "element", { dx: 1 })).toThrow(/2048 element edits/)
  })
})
