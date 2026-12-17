import { describe, expect, it } from "vitest"
import { strFromU8, unzipSync } from "fflate"
import { buildIdentityKit, defaultIdentityRecipe, exportIdentityKit, type IdentityKit } from "../src/lib/brand-identity-kit"
import { identityCanvasReturnPosition, patchIdentityCanvasElement, type IdentityCanvasElement, type IdentityCanvasPatch } from "../src/lib/brand-identity-canvas"
import { buildIdentityPreflight, identityContrastRatio, identityPreflightHtml, type IdentityPreflightReport } from "../src/lib/brand-identity-preflight"
import { emptyDesignProfile, type DesignProfileSnapshot } from "../src/lib/brand-design-profile"

it("links limited print space to the visible wordmark and preserves the warning in the offline report", () => {
  const kit = buildIdentityKit(defaultIdentityRecipe("Northstar"))
  const face = kit.mockups[0].faces[0]
  face.limitedPrintArea = true
  const report = buildIdentityPreflight(kit)
  const warning = required(report.checks.find(check => check.id === "limited-print-area"))
  expect(warning.status).toBe("warn")
  expect(warning.targets).toHaveLength(1)
  expect(warning.targets?.[0].canvasId).toBe(face.canvasId)
  expect(face.elements.find(element => element.id === warning.targets?.[0].elementId)?.kind).toBe("text")
  expect(identityPreflightHtml(report)).toContain(face.title)
  face.elements.forEach(element => { element.hidden = true })
  expect(buildIdentityPreflight(kit).checks.some(check => check.id === warning.id)).toBe(false)
})

function suppliedLogo() {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><path fill="#f00" d="M0 0h40v40H0z"/></svg>'
  return { name: "supplied.svg", mime: "image/svg+xml", dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, bytes: new TextEncoder().encode(svg) }
}

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Expected generated identity content.")
  return value
}

function canvasVisibility(kit: IdentityKit) {
  const check = buildIdentityPreflight(kit).checks.find(item => item.id === "canvas-visibility")
  expect(check, "Expected a separate canvas-visibility preflight check.").toBeDefined()
  return required(check)
}

type PageEdge = "right" | "left" | "bottom" | "top"
function moveToEdge(edge: PageEdge, page: { width: number; height: number }, element: IdentityCanvasElement, overlap = 0): IdentityCanvasPatch {
  if (edge === "right") return { dx: page.width - element.x - overlap }
  if (edge === "left") return { dx: -element.x - element.width + overlap }
  if (edge === "bottom") return { dy: page.height - element.y - overlap }
  return { dy: -element.y - element.height + overlap }
}

function expectVisibilityDetail(detail: string, page: { id: string; title: string }, element: IdentityCanvasElement) {
  expect(detail).toContain(page.id)
  expect(detail).toContain(page.title)
  expect(detail).toContain(element.id)
  expect(detail).toContain(element.label)
}

function reviewedProfile(brandName: string, ink: string, typeface: string): DesignProfileSnapshot {
  const profile = emptyDesignProfile()
  Object.assign(profile.strategy, { purpose: "Everyday essentials", positioning: "Useful and considered", audience: "Design-conscious people", differentiation: "Durable local materials" })
  Object.assign(profile.voice, { personality: "Warm and direct", writing: "Clear short copy", terminology: "Use familiar product names" })
  Object.assign(profile.logo, { usage: "Keep the full signature intact", clearSpace: "One symbol width", minimumSize: "Keep text legible", restrictions: "Do not distort" })
  Object.assign(profile.composition, { layout: "Editorial grid", spacing: "Generous spacing", shapes: "Quiet geometry", motion: "Only purposeful feedback" })
  Object.assign(profile.imagery, { direction: "Natural light", subjects: "Product details", restrictions: "Avoid busy backgrounds" })
  Object.assign(profile.website, { structure: "Story and product index", interaction: "Keyboard accessible", accessibility: "Strong contrast and labels" })
  Object.assign(profile.store, { catalog: "Grouped by use", productPages: "Show materials and care", checkout: "Guest checkout" })
  Object.assign(profile.production, { print: "Uncoated stock", digital: "sRGB assets", delivery: "Editable source files" })
  profile.colors = [{ role: "ink", value: ink, usage: "Primary text and marks" }]
  profile.typography = [{ role: "display", family: typeface, weight: "700", usage: "Headlines" }]
  return { projectId: "identity-profile-test", brandName, brandRevision: 4, reviewedRevision: 4, draft: false, profile }
}

describe("brand identity deterministic preflight", () => {
  it("reports the default kit with stable contrast and signature checks", () => {
    const report = buildIdentityPreflight(buildIdentityKit(defaultIdentityRecipe("FORMA")), "2026-12-09T00:00:00.000Z")
    expect(report).toMatchObject({ version: 1, generatedAt: "2026-12-09T00:00:00.000Z", name: "FORMA", status: "warn" })
    expect(report.counts.fail).toBe(0)
    expect(report.checks.find(check => check.id === "signature-clear-space")).toMatchObject({ status: "pass" })
    expect(report.checks.find(check => check.id === "signature-minimum-size")).toMatchObject({ status: "warn" })
    expect(identityContrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5)
  })

  it("fails missing recipe copy and low contrast palette pairs", () => {
    const kit = buildIdentityKit(defaultIdentityRecipe("FORMA"))
    kit.recipe = { ...kit.recipe, tagline: " ", audience: "" }
    kit.recipe.ink = "#777777"
    kit.recipe.paper = "#888888"
    const report = buildIdentityPreflight(kit)
    expect(report.status).toBe("fail")
    expect(report.checks.find(check => check.id === "recipe-required-fields")).toMatchObject({ status: "fail" })
    expect(report.checks.find(check => check.id === "contrast-ink-paper")).toMatchObject({ status: "fail" })
  })

  it("accepts user edits to backgrounds and supplied mockup faces", () => {
    const kit = buildIdentityKit(defaultIdentityRecipe("FORMA"))
    const scene = kit.scenes[0]
    const background = scene.elements.find(element => element.label === "Canvas background")
    const face = kit.mockups[0]?.faces[0]
    const faceElement = face?.elements[0]
    expect(background).toBeDefined()
    expect(face).toBeDefined()
    expect(faceElement).toBeDefined()
    if (!background || !face || !faceElement) return
    kit.recipe = { ...kit.recipe, canvasEdits: {
      [scene.id]: { [background.id]: { fill: "#ffffff" } },
      [face.canvasId]: { [faceElement.id]: { dx: 12 } },
    } }
    const check = buildIdentityPreflight(kit).checks.find(item => item.id === "canvas-edit-integrity")
    expect(check).toMatchObject({ status: "pass", title: "Saved canvas edits" })
  })

  it("warns when saved canvas edits no longer map to generated elements", () => {
    const kit = buildIdentityKit(defaultIdentityRecipe("FORMA"))
    kit.recipe = { ...kit.recipe, canvasEdits: { "stale-canvas": { "stale-element": { dx: 1 } } } }
    const check = buildIdentityPreflight(kit).checks.find(item => item.id === "canvas-edit-integrity")
    expect(check).toMatchObject({ status: "warn", title: "Saved canvas edits" })
    expect(check?.details).toEqual(["stale-canvas/stale-element"])
    expect(check?.evidence).toContain("currently ignored")
  })

  it("reports the missing clear-space guide instead of claiming it was found", () => {
    const kit = buildIdentityKit(defaultIdentityRecipe("FORMA"))
    const usage = kit.scenes.find(scene => scene.id === "06-mark-usage")
    expect(usage).toBeDefined()
    if (!usage) return
    usage.svg = usage.svg.replace("CLEAR SPACE / ¼ SYMBOL HEIGHT", "GUIDE REMOVED").replace('stroke-dasharray="5 6"', 'stroke-dasharray="0 0"')
    const check = buildIdentityPreflight(kit).checks.find(item => item.id === "signature-clear-space")
    expect(check).toMatchObject({ status: "fail" })
    expect(check?.evidence).toContain("not found")
  })

  it("marks supplied artwork contrast and supplied signature rules for review", () => {
    const report = buildIdentityPreflight(buildIdentityKit(defaultIdentityRecipe("FORMA"), suppliedLogo()))
    expect(report.checks.find(check => check.id === "contrast-supplied-images")).toMatchObject({ status: "unmeasured" })
    expect(report.checks.find(check => check.id === "signature-clear-space")).toMatchObject({ status: "unmeasured" })
    expect(report.checks.find(check => check.id === "signature-minimum-size")).toMatchObject({ status: "unmeasured" })
  })

  it("does not imply that a contrast-failing accent pair is safe for large text", () => {
    const recipe = { ...defaultIdentityRecipe("FORMA"), paper: "#ffffff", accent: "#eeeeee" }
    const report = buildIdentityPreflight(buildIdentityKit(recipe))
    const check = report.checks.find(item => item.id === "contrast-accent-paper")
    expect(check).toMatchObject({ status: "warn" })
    expect(check?.evidence).toContain("unsuitable for text at any size")
  })

  it("escapes report content in the standalone HTML", () => {
    const report = buildIdentityPreflight({ ...buildIdentityKit(defaultIdentityRecipe("A & <tag>")), recipe: { ...defaultIdentityRecipe("A & <tag>"), name: "A & <tag>" } })
    const output = identityPreflightHtml(report)
    expect(output).toContain("A &amp; &lt;tag&gt;")
    expect(output).not.toContain("<tag>")
  })

  it("includes profile completeness and generated-value reconciliation in preflight", () => {
    const kit = buildIdentityKit(defaultIdentityRecipe("FORMA"))
    const matchingProfile = reviewedProfile(kit.recipe.name, kit.recipe.ink, "Arial")
    const matching = buildIdentityPreflight(kit, "2026-12-13T00:00:00.000Z", matchingProfile)
    expect(matching.checks.find(check => check.id === "client-design-profile")).toMatchObject({ status: "pass" })
    expect(matching.checks.find(check => check.id === "profile-export-reconciliation")).toMatchObject({ status: "pass" })

    const conflict = reviewedProfile("Été & نور <script>alert(1)</script>", "#FFFFFF", "Georgia")
    conflict.profile.unresolved.push({ topic: "Minimum size", question: "What is the smallest approved use?" })
    const report = buildIdentityPreflight(kit, "2026-12-13T00:00:00.000Z", conflict)
    const reconciliation = report.checks.find(check => check.id === "profile-export-reconciliation")
    const logoGuidance = report.checks.find(check => check.id === "profile-logo-guidance")
    expect(report.checks.find(check => check.id === "client-design-profile")?.status).toBe("warn")
    expect(reconciliation?.status).toBe("warn")
    expect(reconciliation?.details).toEqual(expect.arrayContaining([expect.stringContaining("differs from exported brand name"), expect.stringContaining("differs from exported ink"), expect.stringContaining("exported display type")]))
    const html = identityPreflightHtml(report)
    expect(html).toContain("Été &amp; نور &lt;script&gt;")
    expect(html).not.toContain("<script>")
    expect(html).toContain("Minimum size: What is the smallest approved use?")
    expect(logoGuidance).toMatchObject({ status: "warn", title: "Profile logo rules need artwork review" })
    expect(logoGuidance?.details).toEqual(expect.arrayContaining([expect.stringContaining("Clear space: One symbol width"), expect.stringContaining("Minimum size: Keep text legible")]))
  })

  it("keeps missing logo decisions unresolved in profile preflight", () => {
    const profile: DesignProfileSnapshot = { projectId: "identity-profile-test", brandName: "FORMA", brandRevision: 5, reviewedRevision: 5, draft: false, profile: emptyDesignProfile() }
    const report = buildIdentityPreflight(buildIdentityKit(defaultIdentityRecipe("FORMA")), "2026-12-13T00:00:00.000Z", profile)
    const guidance = report.checks.find(check => check.id === "profile-logo-guidance")

    expect(guidance).toMatchObject({ status: "unmeasured", title: "Logo rules remain unresolved" })
    expect(guidance?.details).toEqual(expect.arrayContaining([expect.stringContaining("Clear space: not recorded; remains unresolved"), expect.stringContaining("Minimum size: not recorded; remains unresolved")]))
  })
})

describe("edited identity canvas visibility", () => {
  it("passes an untouched kit without treating authored composition as an editing error", () => {
    const kit = buildIdentityKit(defaultIdentityRecipe("FORMA"))
    expect(canvasVisibility(kit)).toMatchObject({ category: "canvas", status: "pass" })
  })

  it.each<PageEdge>(["right", "left", "bottom", "top"])("warns when edited text only touches the %s page edge", edge => {
    const original = buildIdentityKit(defaultIdentityRecipe("FORMA")), page = original.scenes[0]
    const element = required(page.elements.find(item => item.text === original.recipe.name))
    const recipe = patchIdentityCanvasElement(original.recipe, page.id, element.id, moveToEdge(edge, page, element))
    const edited = buildIdentityKit(recipe), check = canvasVisibility(edited)

    expect(check.status).toBe("warn")
    expect(check.details).toHaveLength(1)
    expectVisibilityDetail(required(check.details?.[0]), page, element)
    expect(buildIdentityPreflight(edited).checks.find(item => item.id === "canvas-edit-integrity")?.status).toBe("pass")
    const restore = required(identityCanvasReturnPosition(page, element, required(recipe.canvasEdits?.[page.id]?.[element.id])))
    expect(restore).toEqual(edge === "left" || edge === "right" ? { dx: 0 } : { dy: 0 })
    expect(patchIdentityCanvasElement(recipe, page.id, element.id, restore)).toEqual(original.recipe)
  })

  it.each<PageEdge>(["right", "left", "bottom", "top"])("preserves a deliberate crop with positive overlap at the %s edge", edge => {
    const original = buildIdentityKit(defaultIdentityRecipe("FORMA")), page = original.scenes[0]
    const element = required(page.elements.find(item => item.text === original.recipe.name))
    const recipe = patchIdentityCanvasElement(original.recipe, page.id, element.id, moveToEdge(edge, page, element, .25))
    const check = canvasVisibility(buildIdentityKit(recipe))

    expect(check.status).toBe("pass")
    expect(check.details || []).toHaveLength(0)
    expect(identityCanvasReturnPosition(page, element, moveToEdge(edge, page, element, .25))).toBeUndefined()
  })

  it("returns only the displaced axes of an edited package face, preserving the layer design", () => {
    const kit = buildIdentityKit(defaultIdentityRecipe("FORMA"))
    const face = required(kit.mockups.flatMap(mockup => mockup.faces).find(item => item.canvasId === "mockup-shipping-box-front"))
    const element = required(face.elements.find(item => item.kind === "text"))
    const styling = { text: "Hand packed", scale: 1.25, fill: "#273344", dx: 37 }
    const offPage = { ...styling, dy: -10000 }
    const recipe = patchIdentityCanvasElement(kit.recipe, face.canvasId, element.id, offPage)
    const restored = patchIdentityCanvasElement(recipe, face.canvasId, element.id, required(identityCanvasReturnPosition(face, element, offPage)))
    expect(restored.canvasEdits?.[face.canvasId]?.[element.id]).toEqual(styling)
    expect(canvasVisibility(buildIdentityKit(restored)).status).toBe("pass")
    expect(identityCanvasReturnPosition(face, element, { dx: 10000, dy: 10000 })).toEqual({ dx: 0, dy: 0 })
    expect(recipe.canvasEdits?.[face.canvasId]?.[element.id]).toEqual(offPage)
  })

  it("places an authored off-page center on the page even when a scale edit removes the last overlap", () => {
    const page = { width: 100, height: 80 }
    const element: IdentityCanvasElement = { id: "mark", label: "Mark", kind: "artwork", x: 90, y: 0, width: 40, height: 20 }
    const patch = { scale: .25, dy: 12 }
    const position = required(identityCanvasReturnPosition(page, element, patch))
    expect(position).toEqual({ dx: -60 })
    expect(identityCanvasReturnPosition(page, element, { ...patch, ...position })).toBeUndefined()
  })

  it("excludes control-only copy that the renderer omits", () => {
    const kit = buildIdentityKit(defaultIdentityRecipe("FORMA")), page = kit.scenes[0]
    const element = required(page.elements.find(item => item.kind === "text"))
    const recipe = patchIdentityCanvasElement(kit.recipe, page.id, element.id, { text: "\u0000\u000b", dx: 10000 })
    expect(canvasVisibility(buildIdentityKit(recipe)).status).toBe("pass")
  })

  it.each(["artwork", "image"] as const)("warns for a fully displaced %s while retaining the original artwork", kind => {
    const source = kind === "image" ? suppliedLogo() : undefined
    const original = buildIdentityKit(defaultIdentityRecipe("FORMA"), source), page = original.scenes[0]
    const element = required(page.elements.find(item => item.kind === kind))
    const recipe = patchIdentityCanvasElement(original.recipe, page.id, element.id, { dx: 10000 })
    const edited = buildIdentityKit(recipe, source), check = canvasVisibility(edited)

    expect(check.status).toBe("warn")
    expect(check.details).toHaveLength(1)
    expectVisibilityDetail(required(check.details?.[0]), page, element)
    expect(edited.recipe).toEqual(recipe)
    expect(edited.scenes[0].svg).toContain('transform="translate(10000 0)')
    if (source) expect(edited.originalLogo?.bytes).toEqual(source.bytes)
  })

  it("uses each scene, logo and shallow mockup face's own dimensions with stable page and element evidence", () => {
    const original = buildIdentityKit(defaultIdentityRecipe("FORMA"))
    const scene = original.scenes[0], logo = original.logos[0]
    const face = required(original.mockups.find(item => item.id === "shipping-box")?.faces.find(item => item.id === "front"))
    const targets = [
      { page: scene, id: scene.id, element: required(scene.elements.find(item => item.text === original.recipe.name)) },
      { page: logo, id: logo.id, element: required(logo.elements.find(item => item.kind === "artwork")) },
      { page: face, id: face.canvasId, element: required(face.elements.find(item => item.text === original.recipe.name)) },
    ]
    let recipe = original.recipe
    for (const target of targets) recipe = patchIdentityCanvasElement(recipe, target.id, target.element.id, moveToEdge("bottom", target.page, target.element))
    const edited = buildIdentityKit(recipe), check = canvasVisibility(edited)

    expect(face.height).toBeLessThan(logo.height)
    expect(logo.height).toBeLessThan(scene.height)
    expect(check.status).toBe("warn")
    expect(check.details).toHaveLength(3)
    expect(check.targets).toEqual(targets.map(target => ({ canvasId: target.id, elementId: target.element.id, label: `${target.page.title} · ${target.element.label}`, hint: expect.any(String) })))
    for (const target of targets) {
      const detail = required(check.details?.find(item => item.includes(target.id) && item.includes(target.element.id)))
      expectVisibilityDetail(detail, { id: target.id, title: target.page.title }, target.element)
    }
    expect(canvasVisibility(edited)).toEqual(check)
  })

  it("uses centered shrinking when an edited symbol ends exactly at the page edge", () => {
    const original = buildIdentityKit(defaultIdentityRecipe("FORMA")), page = original.scenes[0]
    const element = required(page.elements.find(item => item.kind === "artwork"))
    const dx = page.width - element.x - element.width / 4
    const recipe = patchIdentityCanvasElement(original.recipe, page.id, element.id, { dx, scale: .5 })

    expect(canvasVisibility(buildIdentityKit(recipe)).status).toBe("warn")
  })

  it("retains positive overlap introduced by centered enlargement", () => {
    const original = buildIdentityKit(defaultIdentityRecipe("FORMA")), page = original.scenes[0]
    const element = required(page.elements.find(item => item.kind === "artwork"))
    const dx = page.width - element.x + element.width / 2 - .25
    const recipe = patchIdentityCanvasElement(original.recipe, page.id, element.id, { dx, scale: 2 })

    expect(canvasVisibility(buildIdentityKit(recipe)).status).toBe("pass")
  })

  it("does not confuse centered scale-only overflow with fully invisible artwork", () => {
    const original = buildIdentityKit(defaultIdentityRecipe("FORMA")), page = original.scenes[0]
    const element = required(page.elements.find(item => item.kind === "artwork"))
    const recipe = patchIdentityCanvasElement(original.recipe, page.id, element.id, { scale: 5 })

    expect(element.x + element.width * 3).toBeGreaterThan(page.width)
    expect(canvasVisibility(buildIdentityKit(recipe)).status).toBe("pass")
  })

  it("does not flag hidden or empty copy, background and shape edits, or harmless scale and color changes", () => {
    const original = buildIdentityKit(defaultIdentityRecipe("FORMA")), page = original.scenes[0]
    const text = page.elements.filter(item => item.kind === "text")
    const hidden = required(text[0]), empty = required(text[1])
    const background = required(page.elements.find(item => item.background))
    const shape = required(page.elements.find(item => item.kind === "shape" && !item.background))
    const symbol = required(page.elements.find(item => item.kind === "artwork"))
    let recipe = patchIdentityCanvasElement(original.recipe, page.id, hidden.id, { dx: 10000, hidden: true })
    recipe = patchIdentityCanvasElement(recipe, page.id, empty.id, { dy: -10000, text: " \n\t " })
    recipe = patchIdentityCanvasElement(recipe, page.id, background.id, { dx: 10000 })
    recipe = patchIdentityCanvasElement(recipe, page.id, shape.id, { dy: 10000 })
    recipe = patchIdentityCanvasElement(recipe, page.id, symbol.id, { scale: .5, fill: "#FF0000" })
    const check = canvasVisibility(buildIdentityKit(recipe))

    expect(check.status).toBe("pass")
    expect(check.details || []).toHaveLength(0)
  })

  it("retains inactive reference edits without misreporting them as invisible current content", () => {
    const original = buildIdentityKit({ ...defaultIdentityRecipe("FORMA"), referenceTemplateId: "serro" })
    const page = required(original.scenes.find(item => item.id === "reference-serro"))
    const element = required(page.elements.find(item => item.kind === "artwork"))
    const recipe = patchIdentityCanvasElement(original.recipe, page.id, element.id, { dx: 10000 })
    const inactive = buildIdentityKit({ ...recipe, referenceTemplateId: undefined })

    expect(canvasVisibility(inactive).status).toBe("pass")
    expect(buildIdentityPreflight(inactive).checks.find(item => item.id === "canvas-edit-integrity")?.status).toBe("pass")
    expect(inactive.recipe.canvasEdits).toEqual(recipe.canvasEdits)
    expect(canvasVisibility(buildIdentityKit(recipe)).status).toBe("warn")
  })

  it("leaves stale edit diagnosis to the separate integrity check", () => {
    const recipe = patchIdentityCanvasElement(defaultIdentityRecipe("FORMA"), "stale-canvas", "stale-element", { dx: 10000 })
    const kit = buildIdentityKit(recipe)

    expect(canvasVisibility(kit).status).toBe("pass")
    expect(buildIdentityPreflight(kit).checks.find(item => item.id === "canvas-edit-integrity")?.status).toBe("warn")
  })

  it("exports the warning in real ZIP JSON and escaped HTML without changing SVG artwork or saved edits", async () => {
    const original = buildIdentityKit(defaultIdentityRecipe("Été & <tag>")), page = original.scenes[0]
    const element = required(page.elements.find(item => item.text === original.recipe.name))
    const recipe = patchIdentityCanvasElement(original.recipe, page.id, element.id, { dx: 10000 })
    const edited = buildIdentityKit(recipe), expected = canvasVisibility(edited)
    const before = JSON.stringify(edited)
    const archive = await exportIdentityKit(edited, undefined, { renderPhotographicApplications: false })
    const files = unzipSync(new Uint8Array(await archive.arrayBuffer()))
    const report = JSON.parse(strFromU8(required(files["preflight.json"]))) as IdentityPreflightReport
    const html = strFromU8(required(files["preflight.html"]))
    const visibilityRow = required(html.split("<tr>").find(row => row.includes("<code>canvas-visibility</code>"))).split("</tr>")[0]

    expect(expected.status).toBe("warn")
    expect(report.checks.find(check => check.id === "canvas-visibility")).toEqual(expected)
    expect(visibilityRow).toContain('class="warn"')
    expect(visibilityRow).toContain(expected.title)
    expect(visibilityRow).toContain(page.id)
    expect(visibilityRow).toContain(element.id)
    expect(visibilityRow).toContain("Été &amp; &lt;tag&gt;")
    expect(html).not.toContain("<tag>")
    expect(JSON.parse(strFromU8(required(files["recipe.json"])))).toEqual(recipe)
    for (const scene of edited.scenes) expect(strFromU8(required(files["scenes/" + scene.filename]))).toBe(scene.svg)
    for (const logo of edited.logos) expect(strFromU8(required(files["logos/" + logo.filename]))).toBe(logo.svg)
    for (const mockup of edited.mockups) for (const face of mockup.faces) expect(strFromU8(required(files["mockups/artwork/" + mockup.id + "-" + face.id + ".svg"]))).toBe(face.svg)
    expect(JSON.stringify(edited)).toBe(before)
  })
})
