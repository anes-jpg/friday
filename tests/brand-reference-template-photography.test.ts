import { describe, expect, it } from "vitest"
import { createHash } from "node:crypto"
import { strFromU8, strToU8, unzipSync } from "fflate"
import { buildIdentityKit, defaultIdentityRecipe, exportIdentityKit, identityRecipeSchema, identitySceneUsesMockupPhotography, type IdentityKit, type IdentityLogoSource, type IdentityRecipe } from "../src/lib/brand-identity-kit"
import { identityCanvasElementTransform, patchIdentityCanvasElement } from "../src/lib/brand-identity-canvas"
import { IDENTITY_REFERENCE_TEMPLATES, identityReferenceTemplate, identityReferenceTemplateCanvasId, identityReferenceTemplateLayout, identityReferenceTemplateLayouts, latestIdentityReferenceTemplateVersion, type IdentityReferenceTemplate } from "../src/lib/brand-reference-templates"
import type { PreparedReferenceApplication } from "../src/lib/brand-reference-mockups"
import { localMockupSceneSchema, type LocalMockupScene } from "../src/lib/brand-mockup-scene-library"

const pngA = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aH10AAAAASUVORK5CYII="
const pngB = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="

function localScene(id: string, category: LocalMockupScene["category"], index = 0): LocalMockupScene {
  return localMockupSceneSchema.parse({
    id, title: `Local ${id}`, category,
    sourceArchive: `wanted result/mockups/${id}.zip`, sourceArchiveSha256: createHash("sha256").update(`archive:${id}:${index}`).digest("hex"),
    sourcePsd: `${id}.psd`, sourcePsdSha256: createHash("sha256").update(`psd:${id}:${index}`).digest("hex"),
    width: 1600, height: 1200, plate: { file: `plates/${id}.png`, sha256: "a".repeat(64) },
    faces: [{ id: "printed-insert-detail", title: "Independent print surface", width: 800, height: 600, quad: [[100, 100], [1500, 100], [1500, 1100], [100, 1100]], blend: "multiply" }],
  })
}

const localScenes = [...new Set(IDENTITY_REFERENCE_TEMPLATES.flatMap(template => identityReferenceTemplateLayouts(template).flatMap(layout => layout.slots.flatMap(slot => slot.mockupId ? [slot.mockupId] : []))))].map((category, index) => localScene(category, category, index))

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Expected supplied reference mockup fixture.")
  return value
}

function recipeFor(template: IdentityReferenceTemplate): IdentityRecipe {
  return { ...defaultIdentityRecipe("Northstar"), referenceTemplateId: template.id, referenceTemplateVersion: latestIdentityReferenceTemplateVersion(template) }
}

function referenceScene(kit: IdentityKit, template: IdentityReferenceTemplate, version = latestIdentityReferenceTemplateVersion(template)) {
  return required(kit.scenes.find(scene => scene.id === identityReferenceTemplateCanvasId(template, version)))
}

function preparedFor(template: IdentityReferenceTemplate, dataUrl = pngA): Record<string, PreparedReferenceApplication> {
  const layout = required(identityReferenceTemplateLayout(template, latestIdentityReferenceTemplateVersion(template)))
  return Object.fromEntries(layout.slots.flatMap(slot => slot.mockupId ? [[slot.id, { mockupId: slot.mockupId, dataUrl, mime: "image/png" as const, name: `${slot.mockupId}.png`, width: 1, height: 1 }]] : []))
}

function buildPrepared(template: IdentityReferenceTemplate, recipe = recipeFor(template), prepared = preparedFor(template)) {
  return buildIdentityKit(recipe, undefined, [], undefined, undefined, prepared, localScenes)
}

/** Return a complete group, retaining its nested image/artwork nodes. */
function groupWith(svg: string, attribute: string, value: string): string {
  const marker = `${attribute}="${value}"`, index = svg.indexOf(marker)
  if (index < 0) throw new Error(`Missing SVG group: ${marker}`)
  const start = svg.lastIndexOf("<g ", index)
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
  for (const [, href, url] of svg.matchAll(/(?:href|xlink:href)="#([^"]+)"|url\(\s*#([^\s)]+)\s*\)/g)) expect(ids).toContain(href || url)
  expect(svg).not.toMatch(/<script\b|<foreignObject\b|href="https?:|NaN|Infinity|undefined|<!--identity-canvas:/)
}

const photographicTemplates = IDENTITY_REFERENCE_TEMPLATES.filter(template => template.slots.some(slot => slot.kind === "application"))

describe("supplied photographic reference boards", () => {
  it("adds an explicit photographic revision for every reference containing applications", () => {
    expect(IDENTITY_REFERENCE_TEMPLATES).toHaveLength(12)
    expect(photographicTemplates).toHaveLength(10)
    for (const template of photographicTemplates) {
      const layouts = identityReferenceTemplateLayouts(template), latest = required(layouts.at(-1)), previous = required(layouts.at(-2))
      const kit = buildPrepared(template), supported = new Set(kit.mockups.map(mockup => mockup.id))
      const canvasIds = kit.mockups.flatMap(mockup => mockup.faces.map(face => face.canvasId))
      expect(new Set(canvasIds).size).toBe(canvasIds.length)
      expect(latest.version).toBe(previous.version + 1)
      expect(latest.title).toBe("Your supplied mockups")
      expect(latest.slots.map(({ mockupId: _mockupId, ...slot }) => slot)).toEqual(previous.slots)
      expect(previous.slots.every(slot => !slot.mockupId)).toBe(true)
      for (const slot of latest.slots) {
        if (slot.kind === "application") {
          expect(slot.mockupId).toBeDefined()
          expect(supported.has(required(slot.mockupId)), `${template.id}/${slot.id}: ${slot.mockupId} must have a registered scene`).toBe(true)
        } else expect(slot.mockupId).toBeUndefined()
      }
    }
    for (const id of ["everything", "personal-brand"]) {
      const typographic = required(identityReferenceTemplate(id))
      expect(typographic.slots.some(slot => slot.kind === "application")).toBe(false)
      expect(identityReferenceTemplateLayouts(typographic).map(layout => layout.version)).toEqual([1])
      expect(latestIdentityReferenceTemplateVersion(typographic)).toBe(1)
    }
  })

  it.each(photographicTemplates)("marks the $id photo board ready only after every required panel is prepared", template => {
    const recipe = recipeFor(template), empty = buildIdentityKit(recipe, undefined, [], undefined, undefined, {}, localScenes), prepared = preparedFor(template), kit = buildPrepared(template, recipe, prepared)
    const pendingScene = referenceScene(empty, template), result = referenceScene(kit, template)
    const layout = required(identityReferenceTemplateLayout(template, recipe.referenceTemplateVersion)), slots = layout.slots.filter(slot => slot.mockupId)
    expect(empty.referenceMockupsReady).toBe(false)
    expect(kit.referenceMockupsReady).toBe(true)
    expect(result.width).toBe(template.width)
    expect(result.height).toBe(template.height)
    expect(result.svg).not.toContain("Preparing supplied mockup")
    expect([...result.svg.matchAll(/data-reference-mockup="/g)]).toHaveLength(slots.length)
    for (const slot of slots) {
      const pending = groupWith(pendingScene.svg, "data-reference-slot", slot.id), panel = groupWith(result.svg, "data-reference-slot", slot.id)
      expect(pending).toContain("Preparing supplied mockup")
      expect(pending).not.toMatch(/<image\b|data-reference-context=/)
      expect(panel).toContain(`data-reference-mockup="${slot.mockupId}"`)
      expect(panel).toContain(`href="${prepared[slot.id].dataUrl}"`)
      expect(panel).toContain('preserveAspectRatio="xMidYMid slice"')
      expect(panel).toMatch(/clip-path="url\(#[^)]+\)"/)
      expect([...panel.matchAll(/<image\b/g)]).toHaveLength(1)
      const elementId = panel.match(/data-identity-element="(image-[^"]+)"/)?.[1]
      const scaleX = (template.width - 32) / template.width, scaleY = (template.height - 32) / template.height
      const expectedBounds = template.id === "serro" ? { x: 16 + slot.x * scaleX, y: 16 + slot.y * scaleY, width: slot.width * scaleX, height: slot.height * scaleY } : slot
      expect(result.elements.find(element => element.id === elementId)).toMatchObject({ kind: "image", label: `Supplied mockup / ${prepared[slot.id].name}`, x: expectedBounds.x, y: expectedBounds.y, width: expectedBounds.width, height: expectedBounds.height })
    }
    expect(kit.scenes.slice(0, 6)).toEqual(empty.scenes.slice(0, 6))
    expect(kit.recipe).toEqual(recipe)
    assertLocalReferences(result.svg)
  })

  it("fits one photograph inside its frame without changing other crops, placement or original artwork", () => {
    const template = required(identityReferenceTemplate("premium-mockup"))
    const initial = buildPrepared(template), board = referenceScene(initial, template)
    const panel = groupWith(board.svg, "data-reference-slot", "banner-application")
    const imageId = required(panel.match(/data-identity-element="(image-[^"]+)"/)?.[1])
    const placed = patchIdentityCanvasElement(initial.recipe, board.id, imageId, { dx: 15, scale: 1.1 })
    const fitted = identityRecipeSchema.parse(JSON.parse(JSON.stringify(patchIdentityCanvasElement(placed, board.id, imageId, { photoFit: "fit" }))))
    const edited = buildPrepared(template, fitted), result = referenceScene(edited, template)
    const framed = groupWith(result.svg, "data-reference-slot", "banner-application")
    expect(framed).toContain('preserveAspectRatio="xMidYMid meet"')
    expect(framed).toContain(pngA)
    expect(framed).toContain('transform="translate(15 0)')
    expect(result.elements.find(element => element.id === imageId)?.photoFit).toBe("fit")
    expect(groupWith(result.svg, "data-reference-slot", "wide-application")).toBe(groupWith(board.svg, "data-reference-slot", "wide-application"))
    expect(edited.mockups).toEqual(initial.mockups)
    const restored = patchIdentityCanvasElement(fitted, board.id, imageId, { photoFit: "fill" })
    expect(restored).toEqual(placed)
    expect(referenceScene(buildPrepared(template, restored), template)).toEqual(referenceScene(buildPrepared(template, placed), template))
    expect(identityRecipeSchema.safeParse({ ...placed, canvasEdits: { [board.id]: { [imageId]: { photoFit: "stretch" } } } }).success).toBe(false)
  })

  it.each(photographicTemplates)("keeps all prior $id layouts byte-exact when photograph results arrive", template => {
    const prepared = preparedFor(template), latest = latestIdentityReferenceTemplateVersion(template)
    for (const layout of identityReferenceTemplateLayouts(template).filter(item => item.version < latest)) {
      const recipe = { ...recipeFor(template), referenceTemplateVersion: layout.version }
      const before = buildIdentityKit(recipe, undefined, [], undefined, undefined, {}, localScenes), after = buildPrepared(template, recipe, prepared)
      expect(referenceScene(after, template, layout.version).svg).toBe(referenceScene(before, template, layout.version).svg)
      expect(after.scenes).toEqual(before.scenes)
      expect(after.mockups).toEqual(before.mockups)
      expect(after.referenceMockupsReady).toBeUndefined()
    }
  })

  it("retains prepared panel placement edits independently from the old reference canvases", () => {
    const template = required(identityReferenceTemplate("inova")), initial = buildPrepared(template), scene = referenceScene(initial, template)
    const photograph = required(scene.elements.find(element => element.kind === "image" && element.label.startsWith("Supplied mockup /")))
    const legacy = referenceScene(buildIdentityKit({ ...initial.recipe, referenceTemplateVersion: 1 }), template, 1)
    const legacyText = required(legacy.elements.find(element => element.kind === "text"))
    const legacyRecipe = patchIdentityCanvasElement(initial.recipe, legacy.id, legacyText.id, { text: "Legacy saved copy", dx: 5 })
    const patch = { dx: 12, dy: -8, scale: 1.05, fill: "#AA3300" }
    const edited = identityRecipeSchema.parse(JSON.parse(JSON.stringify(patchIdentityCanvasElement(legacyRecipe, scene.id, photograph.id, patch))))
    const kit = buildPrepared(template, edited), result = referenceScene(kit, template), group = groupWith(result.svg, "data-identity-element", photograph.id)
    expect(group).toContain(`transform="${identityCanvasElementTransform(photograph, patch)}"`)
    expect(group).toContain(`href="${pngA}"`)
    expect(group).not.toContain(patch.fill)
    expect(edited.canvasEdits?.[scene.id]?.[photograph.id]).toEqual(patch)
    expect(edited.canvasEdits?.[legacy.id]?.[legacyText.id]).toEqual({ text: "Legacy saved copy", dx: 5 })
    const back = buildPrepared(template, { ...edited, referenceTemplateVersion: 1 })
    expect(referenceScene(back, template, 1).elements.find(element => element.id === legacyText.id)?.text).toBe("Legacy saved copy")
    expect(referenceScene(buildPrepared(template, kit.recipe), template).svg).toBe(result.svg)
    assertLocalReferences(result.svg)
  })

  it("changes only the designated application panel when one newly prepared photograph replaces it", () => {
    const template = required(identityReferenceTemplate("inova")), prepared = preparedFor(template), recipe = recipeFor(template)
    const slotId = required(Object.keys(prepared)[0]), before = referenceScene(buildPrepared(template, recipe, prepared), template)
    const after = referenceScene(buildPrepared(template, recipe, { ...prepared, [slotId]: { ...prepared[slotId], dataUrl: pngB } }), template)
    const originalPanel = groupWith(before.svg, "data-reference-slot", slotId), replacedPanel = groupWith(after.svg, "data-reference-slot", slotId)
    expect(originalPanel).toContain(pngA)
    expect(replacedPanel).toContain(pngB)
    expect(after.svg.replace(replacedPanel, originalPanel)).toBe(before.svg)
    expect(after.elements).toEqual(before.elements)
  })

  it("keeps partial preparations visibly pending and rejects mismatched or external prepared images", () => {
    const template = required(identityReferenceTemplate("inova")), prepared = preparedFor(template), slotId = required(Object.keys(prepared)[0])
    const partial = buildPrepared(template, recipeFor(template), { [slotId]: prepared[slotId] })
    expect(partial.referenceMockupsReady).toBe(false)
    expect(referenceScene(partial, template).svg).toContain("Preparing supplied mockup")
    expect([...referenceScene(partial, template).svg.matchAll(/data-reference-mockup="/g)]).toHaveLength(1)
    const wrongId: PreparedReferenceApplication = { ...prepared[slotId], mockupId: prepared[slotId].mockupId === "phone" ? "shipping-box" : "phone" }
    const wrongMime = { ...prepared[slotId], mime: "image/jpeg" } as unknown as PreparedReferenceApplication
    for (const invalid of [wrongId, wrongMime, { ...prepared[slotId], dataUrl: "https://example.com/scene.png" }, { ...prepared[slotId], dataUrl: "data:image/svg+xml,<svg/>" }]) {
      expect(() => buildPrepared(template, recipeFor(template), { ...prepared, [slotId]: invalid })).toThrow(/prepared photograph/i)
    }
  })

  it("assigns an arbitrary imported scene to any photo panel and preserves the selected source after a recipe roundtrip", () => {
    const template = required(identityReferenceTemplate("inova")), recipe = recipeFor(template), prepared = preparedFor(template)
    const slotId = required(Object.keys(prepared)[0]), imported = localScene("courtyard-envelope-detail-27", "other", 27)
    const assigned = identityRecipeSchema.parse(JSON.parse(JSON.stringify({ ...recipe, mockupAssignments: { [slotId]: imported.id } })))
    const sources = [...localScenes, imported]
    const pending = buildIdentityKit(assigned, undefined, [], undefined, undefined, {}, sources)
    expect(pending.referenceMockupsReady).toBe(false)
    expect(referenceScene(pending, template).svg).toContain("Preparing supplied mockup")
    expect(() => buildIdentityKit(assigned, undefined, [], undefined, undefined, prepared, sources)).toThrow(/prepared photograph/i)
    const chosen = { ...prepared, [slotId]: { ...prepared[slotId], mockupId: imported.id, name: `${imported.id}.png`, dataUrl: pngB } }
    const kit = buildIdentityKit(assigned, undefined, [], undefined, undefined, chosen, sources)
    expect(kit.referenceMockupsReady).toBe(true)
    expect(kit.recipe.mockupAssignments).toEqual({ [slotId]: imported.id })
    const panel = groupWith(referenceScene(kit, template).svg, "data-reference-slot", slotId)
    expect(panel).toContain(`data-reference-mockup="${imported.id}"`)
    expect(panel).toContain(pngB)
    const mockup = required(kit.mockups.find(item => item.id === imported.id))
    expect(mockup).toMatchObject({ localSceneId: imported.id, category: "other", sourceArchive: imported.sourceArchive, sourceArchiveSha256: imported.sourceArchiveSha256, sourceArtworkSha256: imported.sourcePsdSha256, sourceLayer: imported.sourcePsd })
    expect(mockup.faces.map(face => face.id)).toEqual(["printed-insert-detail"])
    expect(mockup.faces[0].quad).toEqual(imported.faces[0].quad)
    expect(referenceScene(buildIdentityKit(identityRecipeSchema.parse(JSON.parse(JSON.stringify(kit.recipe))), undefined, [], undefined, undefined, chosen, sources), template).svg).toBe(referenceScene(kit, template).svg)
    assertLocalReferences(referenceScene(kit, template).svg)
  })

  it("prints apparel artwork on a transparent ground while retaining editable panel grounds for other materials", () => {
    const apparel = localScene("garment-print", "t-shirt"), card = localScene("card-print", "business-cards")
    const kit = buildIdentityKit(defaultIdentityRecipe("Northstar"), undefined, [], undefined, undefined, {}, [apparel, card])
    const shirt = required(kit.mockups.find(item => item.id === apparel.id)).faces[0]
    const stationery = required(kit.mockups.find(item => item.id === card.id)).faces[0]
    expect(shirt.elements.some(element => element.kind === "shape" && element.x === 0 && element.y === 0 && element.width === shirt.width && element.height === shirt.height)).toBe(false)
    expect(stationery.elements.some(element => element.kind === "shape" && element.x === 0 && element.y === 0 && element.width === stationery.width && element.height === stationery.height)).toBe(true)
    expect(shirt.elements.some(element => element.kind === "text" && element.text === "Northstar")).toBe(true)
  })

  it("fits new print layouts inside the visible region and leaves older recipes and artwork editable", () => {
    const source = localScene("stacked-card", "business-cards")
    const visible = { ...source, printAreas: { "printed-insert-detail": { left: 0, top: .65, width: 1, height: .35 } } }
    const recipe = defaultIdentityRecipe("Northstar")
    const faceFor = (input: IdentityRecipe, scene: LocalMockupScene) => buildIdentityKit(input, undefined, [], undefined, undefined, {}, [scene]).mockups[0].faces[0]
    const baseline = faceFor(recipe, source), fitted = faceFor(recipe, visible)
    expect(fitted.canvasId).toBe(baseline.canvasId)
    expect(fitted.elements.map(element => element.kind)).toEqual(baseline.elements.map(element => element.kind))
    expect(fitted.elements[0]).toEqual(baseline.elements[0])
    for (const element of fitted.elements.slice(1)) {
      expect(element.y).toBeGreaterThan(.65 * fitted.height)
      expect(element.y + element.height).toBeLessThan(fitted.height)
    }
    const legacy = identityRecipeSchema.parse({ ...recipe, localPrintLayout: undefined })
    expect(faceFor(legacy, visible)).toEqual(baseline)
    for (const [input, face] of [[legacy, baseline], [recipe, fitted]] as const) {
      const name = required(face.elements.find(element => element.text === recipe.name))
      const edited = patchIdentityCanvasElement(input, face.canvasId, name.id, { text: "Placed by hand", dy: -120 })
      const restored = faceFor(identityRecipeSchema.parse(JSON.parse(JSON.stringify(edited))), visible)
      expect(restored.elements.find(element => element.id === name.id)?.text).toBe("Placed by hand")
      expect(restored.svg).toContain("translate(0 -120)")
    }
  })

  it("keeps every imported face independently editable using its source id", async () => {
    const imported = localScene("multi-face-source-73", "packaging", 73)
    imported.faces.push({ ...imported.faces[0], id: "folded-inner-flap", title: "Folded inner flap", width: 1200, height: 180 })
    const source = localMockupSceneSchema.parse(imported), recipe = defaultIdentityRecipe("Northstar")
    const initial = buildIdentityKit(recipe, undefined, [], undefined, undefined, {}, [source]), mockup = required(initial.mockups.find(item => item.id === source.id))
    expect(mockup.faces.map(face => face.id)).toEqual(["printed-insert-detail", "folded-inner-flap"])
    expect(new Set(mockup.faces.map(face => face.canvasId)).size).toBe(2)
    const face = mockup.faces[1], text = required(face.elements.find(element => element.kind === "text"))
    const edited = identityRecipeSchema.parse(JSON.parse(JSON.stringify(patchIdentityCanvasElement(recipe, face.canvasId, text.id, { text: "Inside the package", dx: 4, fill: "#774433" }))))
    const result = buildIdentityKit(edited, undefined, [], undefined, undefined, {}, [source]), changed = required(result.mockups.find(item => item.id === source.id))
    expect(changed.faces[0].svg).toBe(mockup.faces[0].svg)
    expect(changed.faces[1].elements.find(element => element.id === text.id)?.text).toBe("Inside the package")
    expect(changed.faces[1].svg).toContain('fill="#774433"')
    const files = unzipSync(new Uint8Array(await (await exportIdentityKit(result, undefined, { renderPhotographicApplications: false })).arrayBuffer()))
    for (const item of changed.faces) expect(strFromU8(required(files[`mockups/artwork/${source.id}-${item.id}.svg`]))).toBe(item.svg)
    const metadata = JSON.parse(strFromU8(required(files["manifest.json"]))) as { photographicApplications: Array<{ id: string; localSceneId?: string; faces: Array<{ id: string; canvasId: string }> }> }
    expect(metadata.photographicApplications.find(item => item.id === source.id)?.faces.map(item => [item.id, item.canvasId])).toEqual(changed.faces.map(item => [item.id, item.canvasId]))
    expect(Object.keys(files).some(file => file.startsWith("plates/") || /\.(psd|psb)$/i.test(file))).toBe(false)
  })

  it("keeps long face ids and separately imported copies of one PSD independent across library order", () => {
    const imported = localScene("long-surface-source", "packaging")
    imported.faces = ["front", "back"].map(side => ({ ...imported.faces[0], id: `${"print-surface-".repeat(4)}${side}`, title: side }))
    const source = localMockupSceneSchema.parse(imported)
    const duplicate = localMockupSceneSchema.parse({ ...source, id: "same-psd-independent-scene" })
    const recipe = defaultIdentityRecipe("Northstar"), sources = [source, duplicate]
    const initial = buildIdentityKit(recipe, undefined, [], undefined, undefined, {}, sources)
    const faces = initial.mockups.filter(item => item.localSceneId).flatMap(item => item.faces)
    expect(new Set(faces.map(face => face.canvasId)).size).toBe(4)
    for (const face of faces) expect(face.canvasId).toMatch(/^[a-z0-9][a-z0-9-]{0,95}$/)
    const selected = faces[1], text = required(selected.elements.find(element => element.kind === "text"))
    const edited = identityRecipeSchema.parse(JSON.parse(JSON.stringify(patchIdentityCanvasElement(recipe, selected.canvasId, text.id, { text: "Only the first PSD back", fill: "#aa3300" }))))
    const result = buildIdentityKit(edited, undefined, [], undefined, undefined, {}, [duplicate, source])
    for (const item of initial.mockups.filter(item => item.localSceneId)) {
      const changed = required(result.mockups.find(candidate => candidate.id === item.id))
      expect(changed.faces.map(face => face.canvasId)).toEqual(item.faces.map(face => face.canvasId))
      for (const face of item.faces) {
        const after = required(changed.faces.find(candidate => candidate.id === face.id))
        if (face.canvasId === selected.canvasId) expect(after.elements.find(element => element.id === text.id)?.text).toBe("Only the first PSD back")
        else expect(after.svg).toBe(face.svg)
      }
    }
  })

  it("gives exact user-supplied application images precedence without recoloring or losing originals", () => {
    const template = required(identityReferenceTemplate("inova")), recipe = recipeFor(template)
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path fill="#FA4400" d="M0 0h100v100H0z"/></svg>'
    const application: IdentityLogoSource = { name: "Exact finished application.svg", mime: "image/svg+xml", bytes: strToU8(svg), dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` }
    const kit = buildIdentityKit(recipe, undefined, [application], undefined, undefined, preparedFor(template), localScenes), scene = referenceScene(kit, template)
    const layout = required(identityReferenceTemplateLayout(template, recipe.referenceTemplateVersion))
    expect(kit.referenceMockupsReady).toBe(true)
    for (const slot of layout.slots.filter(item => item.kind === "application")) {
      const panel = groupWith(scene.svg, "data-reference-slot", slot.id)
      expect(panel).toContain(application.dataUrl)
      expect(panel).not.toMatch(/data-reference-mockup=|Preparing supplied mockup/)
      expect(panel).toContain('preserveAspectRatio="xMidYMid meet"')
    }
    expect(kit.applications?.[0].bytes).toEqual(application.bytes)
    expect(kit.applications?.[0].dataUrl).toBe(application.dataUrl)
  })

  it("blocks kit export while any required photograph is missing", async () => {
    const template = required(identityReferenceTemplate("inova")), kit = buildIdentityKit(recipeFor(template)), before = structuredClone(kit.recipe)
    expect(kit.referenceMockupsReady).toBe(false)
    await expect(exportIdentityKit(kit, undefined, { renderPhotographicApplications: false })).rejects.toThrow(/mockup|photograph/i)
    expect(kit.recipe).toEqual(before)
  })

  it("distinguishes photographic boards from preserved vector layouts and exact supplied application artwork", () => {
    const template = required(identityReferenceTemplate("inova")), latest = buildPrepared(template)
    const legacy = buildPrepared(template, { ...recipeFor(template), referenceTemplateVersion: 1 })
    expect(identitySceneUsesMockupPhotography(referenceScene(latest, template))).toBe(true)
    expect(identitySceneUsesMockupPhotography(referenceScene(legacy, template, 1))).toBe(false)
    expect(latest.scenes.filter(scene => scene.id !== identityReferenceTemplateCanvasId(template, latest.recipe.referenceTemplateVersion)).every(scene => !identitySceneUsesMockupPhotography(scene))).toBe(true)
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path fill="#FA4400" d="M0 0h100v100H0z"/></svg>'
    const application: IdentityLogoSource = { name: "Exact finished application.svg", mime: "image/svg+xml", bytes: strToU8(svg), dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` }
    const supplied = buildIdentityKit(recipeFor(template), undefined, [application], undefined, undefined, {}, localScenes)
    expect(identitySceneUsesMockupPhotography(referenceScene(supplied, template))).toBe(false)
  })

  it("retains the photographic board and editable face SVG through recovery while requiring a real browser for kit flattening", async () => {
    const template = required(identityReferenceTemplate("inova")), initial = buildPrepared(template)
    const mockup = required(initial.mockups.find(item => item.id === "signboard")), face = required(mockup.faces[0]), text = required(face.elements.find(element => element.kind === "text"))
    const recipe = patchIdentityCanvasElement(initial.recipe, face.canvasId, text.id, { text: "Northstar face & café", fill: "#AA3300", dx: 9, dy: -4 })
    const kit = buildPrepared(template, recipe), changedFace = required(kit.mockups.find(item => item.id === mockup.id)?.faces.find(item => item.id === face.id))
    expect(kit.referenceMockupsReady).toBe(true)
    const recovered = buildPrepared(template, identityRecipeSchema.parse(JSON.parse(JSON.stringify(kit.recipe))))
    expect(referenceScene(recovered, template).svg).toBe(referenceScene(kit, template).svg)
    expect(required(recovered.mockups.find(item => item.id === mockup.id)?.faces.find(item => item.id === face.id)).svg).toBe(changedFace.svg)
    await expect(exportIdentityKit(kit, undefined, { renderPhotographicApplications: false })).rejects.toThrow(/browser image renderer/i)
    const editedGroup = groupWith(changedFace.svg, "data-identity-element", text.id)
    expect(editedGroup).toContain("&amp;")
    expect(editedGroup).toContain("café")
    expect(changedFace.svg).toContain('fill="#AA3300"')
    expect(changedFace.elements.find(element => element.id === text.id)?.text).toBe("Northstar face & café")
    expect(changedFace.svg).toMatch(/<text\b|<tspan\b/)
    expect(changedFace.svg).not.toMatch(/<image\b|<script\b|<foreignObject\b/)
    expect(recovered.recipe).toEqual(kit.recipe)
  })
})
