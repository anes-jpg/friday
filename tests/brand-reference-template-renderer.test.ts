import { describe, expect, it } from "vitest"
import { strFromU8, strToU8, unzipSync } from "fflate"
import { buildIdentityKit, defaultIdentityRecipe, exportIdentityKit, identityGraphicSystem, identityRecipeSchema, IDENTITY_DIRECTIONS, type IdentityKit, type IdentityLogoSource, type IdentityRecipe } from "../src/lib/brand-identity-kit"
import { identityCanvasElementTransform, patchIdentityCanvasElement, resetIdentityCanvasElement } from "../src/lib/brand-identity-canvas"
import { buildIdentityPreflight } from "../src/lib/brand-identity-preflight"
import { IDENTITY_REFERENCE_TEMPLATES, identityReferenceTemplate, identityReferenceTemplateCanvasId, identityReferenceTemplateLayout, type IdentityReferenceTemplate } from "../src/lib/brand-reference-templates"

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Expected editable reference-template artwork.")
  return value
}

function referenceScene(kit: IdentityKit, template: IdentityReferenceTemplate, version = 1) {
  return required(kit.scenes.find(scene => scene.id === identityReferenceTemplateCanvasId(template, version)))
}

/** Read complete generated groups without treating nested artwork as another edit target. */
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

function assertLocalReferences(svg: string): void {
  const ids = [...svg.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id)
  expect(new Set(ids).size).toBe(ids.length)
  for (const [, href, url] of svg.matchAll(/(?:href|xlink:href)="#([^"]+)"|url\(\s*#([^\s)]+)\s*\)/g)) {
    expect(ids, `Unresolved SVG reference: ${href || url}`).toContain(href || url)
  }
  expect(svg).not.toMatch(/NaN|Infinity|undefined|<!--identity-canvas:/)
}

function artwork(name: string, color: string): IdentityLogoSource {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><path fill="${color}" d="M0 0h400v100H0z"/></svg>`
  return { name, mime: "image/svg+xml", bytes: strToU8(svg), dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` }
}

function savedEditCheck(kit: IdentityKit) {
  return required(buildIdentityPreflight(kit).checks.find(check => check.id === "canvas-edit-integrity"))
}

describe("editable reference-template rendering and handoff", () => {
  it.each(IDENTITY_REFERENCE_TEMPLATES)("adds a bounded $id canvas without changing any existing direction artwork", template => {
    for (const direction of IDENTITY_DIRECTIONS) {
      const recipe = { ...defaultIdentityRecipe("Northstar"), direction: direction.id, mark: direction.mark }
      const before = buildIdentityKit(recipe)
      const kit = buildIdentityKit({ ...recipe, referenceTemplateId: template.id })
      expect(kit.scenes).toHaveLength(7)
      expect(kit.scenes.slice(0, 6)).toEqual(before.scenes)
      expect(kit.logos).toEqual(before.logos)
      expect(kit.mockups).toEqual(before.mockups)
      const scene = referenceScene(kit, template)
      expect(scene).toMatchObject({ width: template.width, height: template.height, filename: `reference-${template.id}.svg` })
      expect(scene.svg).toContain(`viewBox="0 0 ${template.width} ${template.height}"`)
      expect(scene.elements.length).toBeGreaterThan(template.slots.length)
      expect(new Set(scene.elements.map(element => element.id)).size).toBe(scene.elements.length)
      expect([...scene.svg.matchAll(/data-identity-element="/g)]).toHaveLength(scene.elements.length)
      expect([...scene.svg.matchAll(/data-reference-slot="/g)]).toHaveLength(template.slots.length)
      expect(scene.svg).not.toContain("<image")
      for (const element of scene.elements) {
        expect([element.x, element.y, element.width, element.height].every(Number.isFinite)).toBe(true)
        expect(element.x).toBeGreaterThanOrEqual(0)
        expect(element.y).toBeGreaterThanOrEqual(0)
        expect(element.width).toBeGreaterThan(0)
        expect(element.height).toBeGreaterThan(0)
        expect(element.x + element.width).toBeLessThanOrEqual(scene.width + .001)
        expect(element.y + element.height).toBeLessThanOrEqual(scene.height + .001)
      }
      assertLocalReferences(scene.svg)
      expect(identityGraphicSystem(kit.recipe).referenceTemplate).toEqual(template)
    }
  })

  it.each(IDENTITY_REFERENCE_TEMPLATES)("renders $id text, color, movement, scaling and visibility edits after a recipe roundtrip", template => {
    const before = buildIdentityKit({ ...defaultIdentityRecipe("Northstar"), referenceTemplateId: template.id })
    const scene = referenceScene(before, template), target = required(scene.elements.find(element => element.kind === "text"))
    const originalGroup = groupWith(scene.svg, "data-identity-element", target.id)
    const patch = { text: "Canvas", fill: "#AA3300", dx: 12, dy: -8, scale: .85 }
    const recipe = patchIdentityCanvasElement(before.recipe, scene.id, target.id, patch)
    const loaded = identityRecipeSchema.parse(JSON.parse(JSON.stringify(recipe)))
    const edited = buildIdentityKit(loaded), result = referenceScene(edited, template)
    const group = groupWith(result.svg, "data-identity-element", target.id)
    expect([...group.matchAll(/<tspan\b[^>]*>([\s\S]*?)<\/tspan>/g)].map(([, copy]) => copy).join("")).toBe("Canvas")
    expect(group).toContain('fill="#AA3300"')
    expect(group).toContain(`transform="${identityCanvasElementTransform(target, patch)}"`)
    expect(group).not.toBe(originalGroup)
    expect(result.elements.find(element => element.id === target.id)).toMatchObject({ text: "Canvas", fill: patch.fill })
    expect(result.svg.replace(group, originalGroup)).toBe(scene.svg)
    expect(edited.scenes.slice(0, 6)).toEqual(before.scenes.slice(0, 6))
    expect(loaded.canvasEdits?.[scene.id]?.[target.id]).toEqual(patch)
    const hidden = referenceScene(buildIdentityKit(patchIdentityCanvasElement(loaded, scene.id, target.id, { hidden: true })), template)
    expect(groupWith(hidden.svg, "data-identity-element", target.id)).toContain('display="none"')
    expect(hidden.elements.find(element => element.id === target.id)?.hidden).toBe(true)
    const restored = buildIdentityKit(resetIdentityCanvasElement(loaded, scene.id, target.id))
    expect(referenceScene(restored, template).svg).toBe(scene.svg)
  })

  it.each(IDENTITY_REFERENCE_TEMPLATES)("preserves atomic supplied artwork and uses actual application images in $id", template => {
    const source = artwork("Exact original.svg", "#EE4000")
    const applications = [artwork("Application one.svg", "#014E8C"), artwork("Application two.svg", "#C49011")]
    const sourceBytes = source.bytes?.slice(), applicationBytes = applications.map(application => application.bytes?.slice())
    const before = buildIdentityKit({ ...defaultIdentityRecipe("Northstar"), referenceTemplateId: template.id }, source, applications)
    const scene = referenceScene(before, template)
    expect(scene.svg).toContain(source.dataUrl)
    expect(scene.svg).not.toMatch(/data-identity-mark=|data-identity-graphic="(?:orbit|ribbon|monogram)-/)
    expect(scene.svg).toContain('preserveAspectRatio="xMidYMid meet"')
    const slots = template.slots.filter(slot => slot.kind === "application")
    for (const [index, slot] of slots.entries()) {
      const panel = groupWith(scene.svg, "data-reference-slot", slot.id)
      expect(panel).toContain(applications[index % applications.length].dataUrl)
      expect([...panel.matchAll(/<image\b/g)]).toHaveLength(1)
    }
    const original = required(scene.elements.find(element => (element.kind === "image" || element.kind === "artwork") && groupWith(scene.svg, "data-identity-element", element.id).includes('href="#identity-original"')))
    const application = slots.length ? required(scene.elements.find(element => element.kind === "image" && element.label === applications[0].name)) : undefined
    if (!slots.length) expect(scene.elements.some(element => applications.some(item => item.name === element.label))).toBe(false)
    let recipe = patchIdentityCanvasElement(before.recipe, scene.id, original.id, { fill: "#112233", dx: 24, scale: .75 })
    if (application) recipe = patchIdentityCanvasElement(recipe, scene.id, application.id, { fill: "#112233", dy: 16, scale: .8 })
    const edited = buildIdentityKit(recipe, source, applications), result = referenceScene(edited, template)
    for (const element of application ? [original, application] : [original]) {
      const group = groupWith(result.svg, "data-identity-element", element.id)
      expect([...group.matchAll(/data-identity-element="/g)]).toHaveLength(1)
      expect(group).not.toContain("#112233")
      expect(group).toContain('transform="translate(')
      expect(result.elements.find(item => item.id === element.id)?.fill).toBeUndefined()
    }
    expect(edited.originalLogo?.bytes).toEqual(sourceBytes)
    expect(edited.originalLogo?.dataUrl).toBe(source.dataUrl)
    expect(edited.applications?.map(item => item.bytes)).toEqual(applicationBytes)
    expect(source.bytes).toEqual(sourceBytes)
    expect(applications.map(item => item.bytes)).toEqual(applicationBytes)
    assertLocalReferences(result.svg)
  })

  it.each(IDENTITY_REFERENCE_TEMPLATES)("escapes unsafe copy in the actual $id canvas", template => {
    const unsafe = '<script>alert("x")</script> & café'
    const recipe = { ...defaultIdentityRecipe(unsafe), referenceTemplateId: template.id, headline: unsafe, tagline: unsafe, industry: unsafe, audience: unsafe }
    const scene = referenceScene(buildIdentityKit(recipe), template)
    expect(scene.svg).not.toContain("<script>")
    expect(scene.svg).not.toMatch(/<foreignObject\b|href="https?:/)
    expect(scene.svg).toContain("&lt;script&gt;")
    expect(scene.svg).toContain("&amp;")
    const target = required(scene.elements.find(element => element.kind === "text"))
    const edited = referenceScene(buildIdentityKit(patchIdentityCanvasElement(recipe, scene.id, target.id, { text: unsafe })), template)
    const group = groupWith(edited.svg, "data-identity-element", target.id)
    expect(group).not.toContain("<script>")
    expect(group).toContain("&lt;script&gt;")
    expect(edited.elements.find(element => element.id === target.id)?.text).toBe(unsafe)
  })

  it.each(IDENTITY_REFERENCE_TEMPLATES)("exports $id edited masters, recipe, complete template metadata and exact originals", async template => {
    const source = artwork("Exact original.svg", "#EE4000"), application = artwork("Finished application.svg", "#014E8C")
    const initial = buildIdentityKit({ ...defaultIdentityRecipe("Northstar"), referenceTemplateId: template.id }, source, [application])
    const scene = referenceScene(initial, template), target = required(scene.elements.find(element => element.kind === "text") || scene.elements.find(element => element.kind === "shape"))
    const patch = { ...(target.kind === "text" ? { text: "Handoff" } : {}), dx: 16, fill: "#AA3300" }
    const recipe = patchIdentityCanvasElement(initial.recipe, scene.id, target.id, patch)
    const kit = buildIdentityKit(recipe, source, [application])
    expect(groupWith(referenceScene(kit, template).svg, "data-identity-element", target.id)).toContain('fill="#AA3300"')
    expect(groupWith(referenceScene(kit, template).svg, "data-identity-element", target.id)).toContain(`transform="${identityCanvasElementTransform(target, patch)}"`)
    const blob = await exportIdentityKit(kit, undefined, { renderPhotographicApplications: false })
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()))
    const metadata = JSON.parse(strFromU8(required(files["reference-template.json"]))) as IdentityReferenceTemplate & { format: string; version: number; canvasId: string; artwork: string; treatment: string }
    expect(metadata).toMatchObject({ ...template, format: "friday-reference-template", version: 1, canvasId: scene.id, artwork: `scenes/${scene.filename}` })
    expect(metadata.treatment).toContain("Reference-inspired")
    expect(metadata.treatment).toContain("embedded images")
    const loaded = identityRecipeSchema.parse(JSON.parse(strFromU8(required(files["recipe.json"]))))
    expect(loaded).toEqual(kit.recipe)
    expect(strFromU8(required(files[metadata.artwork]))).toBe(referenceScene(kit, template).svg)
    expect(referenceScene(buildIdentityKit(loaded, source, [application]), template).svg).toBe(referenceScene(kit, template).svg)
    const manifest = JSON.parse(strFromU8(required(files["manifest.json"]))) as { graphicSystem: ReturnType<typeof identityGraphicSystem>; scenes: Array<{ id: string; filename: string }> }
    expect(manifest.graphicSystem.referenceTemplate).toEqual(template)
    expect(manifest.scenes.find(item => item.id === scene.id)?.filename).toBe(scene.filename)
    expect(files["originals/original-logo.svg"]).toEqual(source.bytes)
    expect(files["originals/application-01.svg"]).toEqual(application.bytes)
    expect(Object.keys(files).some(path => /\.jpe?g$/i.test(path))).toBe(false)
    const preflight = JSON.parse(strFromU8(required(files["preflight.json"]))) as ReturnType<typeof buildIdentityPreflight>
    expect(preflight.checks.find(check => check.id === "canvas-edit-integrity")?.status).toBe("pass")
  })

  it("restores independent edits after switching templates and serializing the recipe", () => {
    const [first, second] = IDENTITY_REFERENCE_TEMPLATES
    let recipe: IdentityRecipe = { ...defaultIdentityRecipe("Northstar"), referenceTemplateId: first.id }
    const firstScene = referenceScene(buildIdentityKit(recipe), first), firstTarget = required(firstScene.elements.find(element => element.kind === "text"))
    recipe = patchIdentityCanvasElement(recipe, firstScene.id, firstTarget.id, { text: "First", dx: 24 })
    recipe = { ...recipe, referenceTemplateId: second.id }
    const secondScene = referenceScene(buildIdentityKit(recipe), second), secondTarget = required(secondScene.elements.find(element => element.kind === "text"))
    recipe = patchIdentityCanvasElement(recipe, secondScene.id, secondTarget.id, { text: "Second", fill: "#123456" })
    const loaded = identityRecipeSchema.parse(JSON.parse(JSON.stringify(recipe)))
    const active = buildIdentityKit(loaded), other = buildIdentityKit({ ...loaded, referenceTemplateId: first.id })
    expect(referenceScene(active, second).elements.find(element => element.id === secondTarget.id)).toMatchObject({ text: "Second", fill: "#123456" })
    expect(referenceScene(other, first).elements.find(element => element.id === firstTarget.id)?.text).toBe("First")
    expect(referenceScene(other, first).svg).toContain(`transform="${identityCanvasElementTransform(firstTarget, { dx: 24 })}"`)
    expect(savedEditCheck(active)).toMatchObject({ status: "pass" })
    expect(savedEditCheck(active).summary).toContain("retained for other reference templates")
    expect(savedEditCheck(other).status).toBe("pass")
    const unselected = buildIdentityKit({ ...loaded, referenceTemplateId: undefined })
    expect(unselected.scenes).toHaveLength(6)
    expect(savedEditCheck(unselected).status).toBe("pass")
    expect(unselected.recipe.canvasEdits).toEqual(loaded.canvasEdits)
  })

  it("still warns about unknown canvases and stale elements on the selected reference page", () => {
    const [first, second] = IDENTITY_REFERENCE_TEMPLATES
    const kit = buildIdentityKit({ ...defaultIdentityRecipe(), referenceTemplateId: first.id, canvasEdits: {
      [`reference-${first.id}`]: { "missing-element": { dx: 1 } },
      [`reference-${second.id}`]: { "retained-element": { dx: 2 } },
      "reference-unavailable": { "unknown-element": { dx: 3 } },
    } })
    expect(savedEditCheck(kit)).toMatchObject({ status: "warn", details: [`reference-${first.id}/missing-element`, "reference-unavailable/unknown-element"] })
    expect(identityRecipeSchema.safeParse({ ...kit.recipe, referenceTemplateId: "unavailable" }).success).toBe(false)
  })

  it("keeps the type specimen distinct and fits the short-reference signature in one line", () => {
    const specimen = identityReferenceTemplate("type-color")
    const specimenScene = referenceScene(buildIdentityKit({ ...defaultIdentityRecipe("Northstar"), referenceTemplateId: specimen.id }), specimen)
    for (const [id, weight] of [["type-regular", 400], ["type-medium", 500], ["type-semibold", 600]] as const) {
      const panel = groupWith(specimenScene.svg, "data-reference-slot", id)
      const sample = [...panel.matchAll(/<tspan\b[^>]*>([\s\S]*?)<\/tspan>/g)].map(([, value]) => value)
      expect(sample).toEqual([id.slice("type-".length).replace(/^./, character => character.toUpperCase()), "a"])
      expect(panel).toContain(`font-weight="${weight}"`)
    }
    const ramp = groupWith(specimenScene.svg, "data-reference-slot", "secondary-color-band")
    expect([...ramp.matchAll(/data-identity-element="shape-/g)]).toHaveLength(17) // One panel surface plus sixteen editable swatches.
    expect(ramp).toContain("#CACACA")

    const feminine = identityReferenceTemplate("feminine-luxury")
    const feminineScene = referenceScene(buildIdentityKit({ ...defaultIdentityRecipe("Northstar"), referenceTemplateId: feminine.id }), feminine)
    const compactSignature = groupWith(feminineScene.svg, "data-reference-slot", "compact-signature")
    const signatureLines = [...compactSignature.matchAll(/<tspan\b[^>]*>([\s\S]*?)<\/tspan>/g)].map(([, value]) => value)
    expect(signatureLines).toContain("Northstar")
    expect(signatureLines).not.toContain("Northst")
    expect(signatureLines).not.toContain("ar")
  })

  it("retains Serro's rounded lime-edged panels and uses distinct application silhouettes", () => {
    const serro = identityReferenceTemplate("serro")
    const serroKit = buildIdentityKit({ ...defaultIdentityRecipe("Northstar"), referenceTemplateId: serro.id })
    const serroScene = referenceScene(serroKit, serro)
    expect(serroScene.elements.find(element => element.background)?.fill).toBe(serroKit.recipe.ink)
    expect(serroScene.svg).toContain('rx="30"')
    expect(serroScene.svg).toContain(`stroke="${serroKit.recipe.accent}"`)

    const mosaic = identityReferenceTemplate("inova")
    const mosaicScene = referenceScene(buildIdentityKit({ ...defaultIdentityRecipe("Northstar"), referenceTemplateId: mosaic.id }), mosaic)
    expect(groupWith(mosaicScene.svg, "data-reference-slot", "mobile-application")).toContain("rx=")
    expect(groupWith(mosaicScene.svg, "data-reference-slot", "card-application")).toContain('data-reference-role="application"')
    const premium = identityReferenceTemplate("premium-mockup")
    const premiumScene = referenceScene(buildIdentityKit({ ...defaultIdentityRecipe("Northstar"), referenceTemplateId: premium.id }), premium)
    expect(premiumScene.elements.some(element => element.label === "Packaging handle")).toBe(true)
  })

  it("gives INOVA's applications distinct editable roles without orphaning saved element addresses", () => {
    const template = required(identityReferenceTemplate("inova"))
    const scene = referenceScene(buildIdentityKit({ ...defaultIdentityRecipe("Northstar"), referenceTemplateId: template.id }), template)
    const roles = [
      ["product-application", "reusable-bottle", "Reusable bottle concept silhouette", ["shape-v9wzmb-1", "artwork-ngxho9-1", "artwork-10t5wxr-1", "artwork-gdr2pi-1", "text-1hd88gq-1"]],
      ["merchandise-application", "crewneck", "Crewneck concept silhouette", ["shape-1jht57b-1", "artwork-1tfkdop-1", "artwork-16d6lvg-1", "artwork-1uclvb4-1", "text-1kqtjba-1"]],
    ] as const

    for (const [slotId, role, label, expectedIds] of roles) {
      const slot = required(template.slots.find(item => item.id === slotId))
      const panel = groupWith(scene.svg, "data-reference-slot", slotId)
      expect(slot.applicationRole).toBe(role)
      expect(panel).toContain(`data-reference-application-role="${role}"`)
      expect([...panel.matchAll(/data-identity-element="([^"]+)"/g)].map(([, id]) => id)).toEqual(expectedIds)
      expect(scene.elements.map(element => element.label)).toContain(label)
      const textId = expectedIds[expectedIds.length - 1]
      expect(scene.elements.find(element => element.id === textId)?.align).toBe("center")
      expect(groupWith(scene.svg, "data-identity-element", textId)).toContain('text-anchor="middle"')
      const silhouetteId = expectedIds[1], patch = { fill: "#336699", dx: 7, dy: -3, scale: .9 }
      const edited = referenceScene(buildIdentityKit(patchIdentityCanvasElement({ ...defaultIdentityRecipe("Northstar"), referenceTemplateId: template.id }, scene.id, silhouetteId, patch)), template)
      expect(groupWith(edited.svg, "data-identity-element", silhouetteId)).toContain('fill="#336699"')
      expect(edited.elements.find(element => element.id === silhouetteId)?.fill).toBe(patch.fill)
    }
    expect(new Set(roles.map(([, role]) => role)).size).toBe(roles.length)
  })

  it("renders the INOVA v2 mosaic at the supplied two-thirds portrait ratio with isolated editable applications", () => {
    const template = required(identityReferenceTemplate("inova")), layout = required(identityReferenceTemplateLayout(template, 2))
    expect(template.width / template.height).toBeCloseTo(2 / 3, 6)
    const recipe: IdentityRecipe = { ...defaultIdentityRecipe("Northstar"), referenceTemplateId: template.id, referenceTemplateVersion: 2 }
    const kit = buildIdentityKit(recipe), scene = referenceScene(kit, template, 2)
    expect(scene).toMatchObject({ id: "reference-inova-v2", title: `${layout.title} / editable board`, width: template.width, height: template.height, filename: "reference-inova-v2.svg" })
    expect(scene.elements.length).toBeGreaterThan(layout.slots.length)
    expect([...scene.svg.matchAll(/data-reference-slot="/g)]).toHaveLength(layout.slots.length)
    for (const slot of layout.slots) {
      expect(slot.x).toBeGreaterThanOrEqual(0)
      expect(slot.y).toBeGreaterThanOrEqual(0)
      expect(slot.x + slot.width).toBeLessThanOrEqual(template.width)
      expect(slot.y + slot.height).toBeLessThanOrEqual(template.height)
    }
    expect(identityGraphicSystem(recipe).referenceTemplateLayoutVersion).toBe(2)
    expect(identityGraphicSystem(recipe).referenceTemplateCanvasId).toBe("reference-inova-v2")
    expect(identityGraphicSystem(recipe).referenceTemplate?.slots).toEqual(layout.slots)
    expect(identityRecipeSchema.safeParse({ ...recipe, referenceTemplateVersion: 99 }).success).toBe(false)

    const tShirtSlot = required(layout.slots.find(slot => slot.id === "merchandise-application"))
    const tShirtPanel = groupWith(scene.svg, "data-reference-slot", tShirtSlot.id)
    expect(tShirtSlot.applicationRole).toBe("t-shirt")
    expect(tShirtPanel).toContain('data-reference-application-role="t-shirt"')
    expect(tShirtPanel).toContain('data-application-shape="t-shirt"')
    expect(scene.elements.map(element => element.label)).toContain("T-shirt concept silhouette")
    for (const element of scene.elements.filter(element => element.label.includes("T-shirt"))) {
      expect(element.x).toBeGreaterThanOrEqual(tShirtSlot.x)
      expect(element.y).toBeGreaterThanOrEqual(tShirtSlot.y)
      expect(element.x + element.width).toBeLessThanOrEqual(tShirtSlot.x + tShirtSlot.width + .001)
      expect(element.y + element.height).toBeLessThanOrEqual(tShirtSlot.y + tShirtSlot.height + .001)
    }
    const garment = required(scene.elements.find(element => element.label === "T-shirt concept silhouette"))
    const shirtName = required(scene.elements.find(element => element.kind === "text" && element.label === recipe.name && element.x >= tShirtSlot.x && element.y >= tShirtSlot.y))
    expect(shirtName.x).toBeGreaterThan(garment.x + garment.width * .3)
    expect(shirtName.x + shirtName.width).toBeLessThan(garment.x + garment.width * .7)
    expect(scene.svg).not.toContain("<image")
    assertLocalReferences(scene.svg)
  })

  it("changes only INOVA's card, exterior sign and device applications in the contextual revision", () => {
    const template = required(identityReferenceTemplate("inova")), layout = required(identityReferenceTemplateLayout(template, 3))
    const recipe: IdentityRecipe = { ...defaultIdentityRecipe("Northstar"), referenceTemplateId: template.id, referenceTemplateVersion: 3 }
    const kit = buildIdentityKit(recipe), scene = referenceScene(kit, template, 3)
    const previous = referenceScene(buildIdentityKit({ ...recipe, referenceTemplateVersion: 2 }), template, 2)
    expect(scene).toMatchObject({ id: "reference-inova-v3", title: `${layout.title} / editable board`, filename: "reference-inova-v3.svg", width: template.width, height: template.height })
    expect(scene.elements.length).toBeGreaterThan(layout.slots.length)
    expect([...scene.svg.matchAll(/data-reference-slot="/g)]).toHaveLength(15)
    const changed = new Set(["card-application", "signage-application", "mobile-application"])
    for (const slot of layout.slots) {
      const panel = groupWith(scene.svg, "data-reference-slot", slot.id)
      const oldPanel = groupWith(previous.svg, "data-reference-slot", slot.id)
      if (changed.has(slot.id)) expect(panel).not.toBe(oldPanel)
      else expect(panel, `Unexpected change in ${slot.id}`).toBe(oldPanel)
    }
    expect(kit.scenes.slice(0, 6)).toEqual(buildIdentityKit({ ...recipe, referenceTemplateId: undefined, referenceTemplateVersion: undefined }).scenes)
    expect(scene.svg).not.toContain("<image")
    expect(identityGraphicSystem(recipe)).toMatchObject({ referenceTemplateLayoutVersion: 3, referenceTemplateCanvasId: scene.id })
    assertLocalReferences(scene.svg)
  })

  it.each([
    ["card-application", "paired-cards", ["Business card stock edges", "Business card reverse", "Business card front"]],
    ["signage-application", "architectural-sign", ["Architectural wall", "Recessed facade", "Sign mounting depth", "Exterior sign face"]],
    ["mobile-application", "app-icon-device", ["Device frame", "Device screen", "Application icon tile", "Device speaker"]],
  ] as const)("keeps each contextual %s material separately addressable and editable in board coordinates", (slotId, context, labels) => {
    const template = required(identityReferenceTemplate("inova")), layout = required(identityReferenceTemplateLayout(template, 3))
    const recipe: IdentityRecipe = { ...defaultIdentityRecipe("Northstar"), referenceTemplateId: template.id, referenceTemplateVersion: 3 }
    const scene = referenceScene(buildIdentityKit(recipe), template, 3), slot = required(layout.slots.find(item => item.id === slotId))
    const panel = groupWith(scene.svg, "data-reference-slot", slotId)
    expect(panel).toContain(`data-reference-context="${context}"`)
    const panelIds = new Set([...panel.matchAll(/data-identity-element="([^"]+)"/g)].map(([, id]) => id))
    for (const element of scene.elements.filter(item => panelIds.has(item.id))) {
      expect(element.x, element.label).toBeGreaterThanOrEqual(slot.x)
      expect(element.y, element.label).toBeGreaterThanOrEqual(slot.y)
      expect(element.x + element.width, element.label).toBeLessThanOrEqual(slot.x + slot.width + .001)
      expect(element.y + element.height, element.label).toBeLessThanOrEqual(slot.y + slot.height + .001)
    }
    const targets = labels.map(label => required(scene.elements.find(element => element.label === label)))
    expect(new Set(targets.map(target => target.id)).size).toBe(labels.length)
    for (const target of targets) {
      expect(panel).toContain(`data-identity-element="${target.id}"`)
      expect([target.x, target.y, target.width, target.height].every(Number.isFinite)).toBe(true)
      expect(target.x).toBeGreaterThanOrEqual(slot.x)
      expect(target.y).toBeGreaterThanOrEqual(slot.y)
      expect(target.width).toBeGreaterThan(0)
      expect(target.height).toBeGreaterThan(0)
      expect(target.x + target.width).toBeLessThanOrEqual(slot.x + slot.width + .001)
      expect(target.y + target.height).toBeLessThanOrEqual(slot.y + slot.height + .001)
      expect(target.fill).toBeDefined()
      const patch = { fill: "#AB3C67", dx: 7, dy: -3, scale: .9, hidden: true }
      const loaded = identityRecipeSchema.parse(JSON.parse(JSON.stringify(patchIdentityCanvasElement(recipe, scene.id, target.id, patch))))
      const editedKit = buildIdentityKit(loaded), edited = referenceScene(editedKit, template, 3)
      const originalGroup = groupWith(scene.svg, "data-identity-element", target.id)
      const editedGroup = groupWith(edited.svg, "data-identity-element", target.id)
      expect(editedGroup).toContain('fill="#AB3C67"')
      expect(editedGroup).toContain(`transform="${identityCanvasElementTransform(target, patch)}"`)
      expect(editedGroup).toContain('display="none"')
      expect(edited.elements.find(element => element.id === target.id)).toMatchObject({ fill: patch.fill, hidden: true })
      expect(edited.svg.replace(editedGroup, originalGroup)).toBe(scene.svg)
      expect(savedEditCheck(editedKit).status).toBe("pass")
      expect(referenceScene(buildIdentityKit(resetIdentityCanvasElement(loaded, scene.id, target.id)), template, 3).svg).toBe(scene.svg)
    }
  })

  it("restores INOVA v1, v2 and v3 edits independently after serialization and revision switching", () => {
    const template = required(identityReferenceTemplate("inova"))
    const base: IdentityRecipe = { ...defaultIdentityRecipe("Northstar"), referenceTemplateId: template.id }
    let recipe = base
    const revisions = [1, 2, 3].map(version => {
      recipe = { ...recipe, referenceTemplateVersion: version }
      const scene = referenceScene(buildIdentityKit(recipe), template, version)
      const target = required(scene.elements.find(element => element.kind === "text"))
      const patch = { text: `Revision ${version}`, fill: `#${version}${version}3366`, dx: version * 5, scale: .9 }
      recipe = patchIdentityCanvasElement(recipe, scene.id, target.id, patch)
      return { version, scene, target, patch }
    })
    const loaded = identityRecipeSchema.parse(JSON.parse(JSON.stringify(recipe)))
    expect(Object.keys(loaded.canvasEdits || {})).toEqual(["reference-inova", "reference-inova-v2", "reference-inova-v3"])
    for (const { version, scene, target, patch } of revisions) {
      const switchedRecipe = { ...loaded, referenceTemplateVersion: version }
      const switchedKit = buildIdentityKit(switchedRecipe), restored = referenceScene(switchedKit, template, version)
      expect(restored.elements.find(element => element.id === target.id)).toMatchObject({ text: patch.text, fill: patch.fill })
      expect(groupWith(restored.svg, "data-identity-element", target.id)).toContain(`transform="${identityCanvasElementTransform(target, patch)}"`)
      expect(savedEditCheck(switchedKit)).toMatchObject({ status: "pass" })
      expect(savedEditCheck(switchedKit).summary).toContain("2 edits are retained for other reference templates")
      expect(switchedKit.recipe.canvasEdits).toEqual(loaded.canvasEdits)
      const reset = resetIdentityCanvasElement(switchedRecipe, scene.id)
      expect(referenceScene(buildIdentityKit(reset), template, version).svg).toBe(scene.svg)
      expect(Object.keys(reset.canvasEdits || {})).toHaveLength(2)
      for (const other of revisions.filter(revision => revision.version !== version)) expect(reset.canvasEdits?.[other.scene.id]).toEqual(loaded.canvasEdits?.[other.scene.id])
    }
    const legacy = referenceScene(buildIdentityKit({ ...loaded, referenceTemplateVersion: undefined }), template)
    expect(legacy.elements.find(element => element.id === revisions[0].target.id)?.text).toBe("Revision 1")
  })

  it("lets supplied INOVA v3 application images replace the contextual concepts without altering their originals", () => {
    const template = required(identityReferenceTemplate("inova")), layout = required(identityReferenceTemplateLayout(template, 3))
    const source = artwork("Exact original.svg", "#EE4000")
    const applications = [artwork("Finished card.svg", "#014E8C"), artwork("Finished sign.svg", "#C49011")]
    const originalBytes = source.bytes?.slice(), applicationBytes = applications.map(application => application.bytes?.slice())
    const recipe: IdentityRecipe = { ...defaultIdentityRecipe("Northstar"), referenceTemplateId: template.id, referenceTemplateVersion: 3 }
    const kit = buildIdentityKit(recipe, source, applications), scene = referenceScene(kit, template, 3)
    for (const [index, slot] of layout.slots.filter(slot => slot.kind === "application").entries()) {
      const panel = groupWith(scene.svg, "data-reference-slot", slot.id)
      expect(panel).toContain(applications[index % applications.length].dataUrl)
      expect([...panel.matchAll(/<image\b/g)]).toHaveLength(1)
    }
    expect(scene.elements.some(element => ["Business card front", "Exterior sign face", "Device frame"].includes(element.label))).toBe(false)
    expect(scene.svg).toContain(source.dataUrl)
    expect(kit.originalLogo?.bytes).toEqual(originalBytes)
    expect(kit.applications?.map(application => application.bytes)).toEqual(applicationBytes)
    expect(source.bytes).toEqual(originalBytes)
    expect(applications.map(application => application.bytes)).toEqual(applicationBytes)
    assertLocalReferences(scene.svg)
  })

  it("exports the contextual INOVA revision with its exact edits, metadata and SVG artwork", async () => {
    const template = required(identityReferenceTemplate("inova")), layout = required(identityReferenceTemplateLayout(template, 3))
    const recipe: IdentityRecipe = { ...defaultIdentityRecipe("Northstar"), referenceTemplateId: template.id, referenceTemplateVersion: 3 }
    const scene = referenceScene(buildIdentityKit(recipe), template, 3)
    const target = required(scene.elements.find(element => element.label === "Business card front"))
    const patch = { fill: "#AB3C67", dx: 6, scale: .9 }
    const kit = buildIdentityKit(patchIdentityCanvasElement(recipe, scene.id, target.id, patch))
    const edited = referenceScene(kit, template, 3)
    const archive = await exportIdentityKit(kit, undefined, { renderPhotographicApplications: false })
    const files = unzipSync(new Uint8Array(await archive.arrayBuffer()))
    const metadata = JSON.parse(strFromU8(required(files["reference-template.json"]))) as { layoutVersion: number; layoutTitle: string; canvasId: string; artwork: string; slots: IdentityReferenceTemplate["slots"] }
    expect(metadata).toMatchObject({ layoutVersion: 3, layoutTitle: "Contextual application story", canvasId: "reference-inova-v3", artwork: "scenes/reference-inova-v3.svg", slots: layout.slots })
    expect(strFromU8(required(files[metadata.artwork]))).toBe(edited.svg)
    const loaded = identityRecipeSchema.parse(JSON.parse(strFromU8(required(files["recipe.json"]))))
    expect(loaded).toEqual(kit.recipe)
    expect(loaded.referenceTemplateVersion).toBe(3)
    expect(loaded.canvasEdits?.[scene.id]?.[target.id]).toEqual(patch)
    expect(referenceScene(buildIdentityKit(loaded), template, 3).svg).toBe(edited.svg)
    const manifest = JSON.parse(strFromU8(required(files["manifest.json"]))) as { graphicSystem: ReturnType<typeof identityGraphicSystem>; scenes: Array<{ id: string; filename: string }> }
    expect(manifest.graphicSystem).toMatchObject({ referenceTemplateLayoutVersion: 3, referenceTemplateCanvasId: scene.id })
    expect(manifest.scenes.find(item => item.id === scene.id)?.filename).toBe("reference-inova-v3.svg")
    const preflight = JSON.parse(strFromU8(required(files["preflight.json"]))) as ReturnType<typeof buildIdentityPreflight>
    expect(preflight.checks.find(check => check.id === "canvas-edit-integrity")?.status).toBe("pass")
  })

  it.each(["inova", "elevate", "retech", "premium-mockup"])("roundtrips %s v1 and v2 edits independently without changing the legacy revision", id => {
    const template = required(identityReferenceTemplate(id))
    const legacyRecipe: IdentityRecipe = { ...defaultIdentityRecipe("Northstar"), referenceTemplateId: template.id }
    const v1 = referenceScene(buildIdentityKit(legacyRecipe), template), originalLegacyIds = v1.elements.map(element => element.id)
    expect(v1.id).toBe(`reference-${id}`)

    const v2Recipe: IdentityRecipe = { ...legacyRecipe, referenceTemplateVersion: 2 }
    const v2 = referenceScene(buildIdentityKit(v2Recipe), template, 2)
    const v1Target = required(v1.elements.find(element => element.kind === "text"))
    const v2Target = required(v2.elements.find(element => element.kind === "text"))
    const editedV1 = patchIdentityCanvasElement(legacyRecipe, v1.id, v1Target.id, { text: "Revision One" })
    const editedV2 = patchIdentityCanvasElement({ ...editedV1, referenceTemplateVersion: 2 }, v2.id, v2Target.id, { text: "Revision Two" })
    const serialized = identityRecipeSchema.parse(JSON.parse(JSON.stringify(editedV2)))
    const activeV2 = referenceScene(buildIdentityKit(serialized), template, 2)
    const switchedV1 = referenceScene(buildIdentityKit({ ...serialized, referenceTemplateVersion: 1 }), template)
    const restoredV2 = referenceScene(buildIdentityKit({ ...serialized, referenceTemplateVersion: 2 }), template, 2)

    expect(activeV2.elements.find(element => element.id === v2Target.id)?.text).toBe("Revision Two")
    expect(switchedV1.elements.find(element => element.id === v1Target.id)?.text).toBe("Revision One")
    expect(restoredV2.svg).toBe(activeV2.svg)
    expect(referenceScene(buildIdentityKit(legacyRecipe), template).elements.map(element => element.id)).toEqual(originalLegacyIds)
    expect(savedEditCheck(buildIdentityKit({ ...serialized, referenceTemplateVersion: 1 }))).toMatchObject({ status: "pass" })
    expect(savedEditCheck(buildIdentityKit({ ...serialized, referenceTemplateVersion: 1 })).summary).toContain("retained for other reference templates")
  })

  it.each(["inova", "elevate", "retech", "premium-mockup"])("exports the chosen %s revision, artwork path and exact recipe version", async id => {
    const template = required(identityReferenceTemplate(id))
    const recipe: IdentityRecipe = { ...defaultIdentityRecipe("Northstar"), referenceTemplateId: template.id, referenceTemplateVersion: 2 }
    const kit = buildIdentityKit(recipe), scene = referenceScene(kit, template, 2)
    const archive = await exportIdentityKit(kit, undefined, { renderPhotographicApplications: false })
    const files = unzipSync(new Uint8Array(await archive.arrayBuffer()))
    const metadata = JSON.parse(strFromU8(required(files["reference-template.json"]))) as { layoutVersion: number; layoutTitle: string; canvasId: string; artwork: string; slots: IdentityReferenceTemplate["slots"] }
    expect(metadata).toMatchObject({ layoutVersion: 2, layoutTitle: template.layouts?.find(layout => layout.version === 2)?.title, canvasId: scene.id, artwork: `scenes/${scene.id}.svg`, slots: template.layouts?.find(layout => layout.version === 2)?.slots })
    expect(strFromU8(required(files[metadata.artwork]))).toBe(scene.svg)
    expect(JSON.parse(strFromU8(required(files["recipe.json"]))).referenceTemplateVersion).toBe(2)
    const manifest = JSON.parse(strFromU8(required(files["manifest.json"]))) as { graphicSystem: ReturnType<typeof identityGraphicSystem> }
    expect(manifest.graphicSystem.referenceTemplateLayoutVersion).toBe(2)
    expect(manifest.graphicSystem.referenceTemplateCanvasId).toBe(scene.id)
  })
})
