import { createHash } from "node:crypto"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { strFromU8, strToU8, unzipSync } from "fflate"
import baseline from "./fixtures/brand-identity-classic-layout-baseline.json"
import { buildIdentityKit, defaultIdentityRecipe, exportIdentityKit, identityRecipeSchema, IDENTITY_DIRECTIONS, type IdentityLogoSource, type IdentityRecipe } from "../src/lib/brand-identity-kit"
import { patchIdentityCanvasElement, type IdentityCanvasElement } from "../src/lib/brand-identity-canvas"
import { switchIdentityLayout } from "../src/lib/brand-identity-layouts"
import { BrandBoardHistory } from "../src/lib/brand-board-history"
import { newBrandBoard, type BrandBoard } from "../src/lib/brand-board"
import { brandDraftSchema, emptyBrand, type BrandKit } from "../src/lib/brand-kit"
import { readBrandRecovery, writeBrandRecovery } from "../src/lib/brand-recovery"
import { captureBrandGeneration, assertBrandGenerationCurrent } from "../src/lib/brand-generation"
import { projectFromDraft, emptyProjectDraft, useProjects } from "../src/lib/projects"

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex")
const required = <T,>(value: T | undefined): T => {
  if (value === undefined) throw new Error("Expected the identity layout element.")
  return value
}
const source: IdentityLogoSource = { name: "Exact original.svg", mime: "image/svg+xml", bytes: strToU8(baseline.original), dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(baseline.original)}` }
const geometry = (elements: IdentityCanvasElement[]) => elements.map(({ kind, x, y, width, height }) => ({ kind, x, y, width, height }))
const textLines = (svg: string, id: string) => [...required(svg.split(`data-identity-element="${id}"`)[1]).split("</g>")[0].matchAll(/<tspan\b[^>]*>([^<]*)<\/tspan>/gu)].map(([, line]) => line)

describe("identity layout revisions", () => {
  it("keeps missing layout revisions classic while newly created identities choose directional composition", () => {
    const fresh = defaultIdentityRecipe("Northstar")
    expect(fresh.layoutVersion).toBe("directional")
    const { layoutVersion: _layoutVersion, ...legacy } = fresh
    expect(identityRecipeSchema.parse(legacy).layoutVersion).toBe("classic")
    expect(identityRecipeSchema.safeParse({ ...fresh, layoutVersion: "future" }).success).toBe(false)
    expect(identityRecipeSchema.safeParse({ ...fresh, canvasEditArchive: { arbitrary: {} } }).success).toBe(false)
  })

  it.each(baseline.records)("preserves every classic SVG byte and complete element descriptor for $name", record => {
    const recipe = identityRecipeSchema.parse(record.recipe)
    expect(recipe.layoutVersion).toBe("classic")
    const kit = buildIdentityKit(recipe, "supplied" in record && record.supplied ? source : undefined)
    const canvases = [...kit.scenes, ...kit.logos, ...kit.mockups.flatMap(mockup => mockup.faces.map(face => ({ ...face, id: face.canvasId })))]
    expect(canvases.map(canvas => canvas.id)).toEqual(record.nodeCanvases.map(canvas => canvas.id))
    for (const [index, canvas] of canvases.entries()) {
      expect(sha256(canvas.svg), `${record.name}/${canvas.id} SVG`).toBe(record.nodeCanvases[index].svgSha256)
      // Derived text-fit diagnostics are covered separately; keep every original edit descriptor field locked to its historical hash.
      const legacyElements = canvas.elements.map(({ textFit: _textFit, ...legacy }) => legacy)
      expect(sha256(JSON.stringify(legacyElements)), `${record.name}/${canvas.id} elements`).toBe(record.nodeCanvases[index].elementsSha256)
    }
  })

  it("changes hierarchy and geometry across the three new directions without changing signature masters", () => {
    const recipes = IDENTITY_DIRECTIONS.map(direction => ({ ...defaultIdentityRecipe("Northstar"), direction: direction.id }))
    const kits = recipes.map(recipe => buildIdentityKit(recipe))
    for (const index of [0, 2, 3]) {
      const layouts = kits.map(kit => JSON.stringify(geometry(kit.scenes[index].elements)))
      expect(new Set(layouts).size, `Scene ${index} must change its layout`).toBe(3)
      for (const [direction, kit] of kits.entries()) {
        const classic = buildIdentityKit({ ...recipes[direction], layoutVersion: "classic" })
        expect(geometry(kit.scenes[index].elements)).not.toEqual(geometry(classic.scenes[index].elements))
        expect(kit.logos.map(logo => logo.svg)).toEqual(classic.logos.map(logo => logo.svg))
      }
    }
  })

  it.each(IDENTITY_DIRECTIONS)("keeps directional $title edit targets stable across copy, colors and empty text", direction => {
    const recipe = { ...defaultIdentityRecipe("Northstar"), direction: direction.id }
    const first = buildIdentityKit(recipe)
    const changed = buildIdentityKit({ ...recipe, name: "A longer name", tagline: "", headline: "", accent: "#123456" })
    for (const [index, scene] of first.scenes.entries()) expect(changed.scenes[index].elements.map(element => element.id)).toEqual(scene.elements.map(element => element.id))
    const target = required(first.scenes[0].elements.find(element => element.text === recipe.tagline))
    const edited = buildIdentityKit(patchIdentityCanvasElement(changed.recipe, first.scenes[0].id, target.id, { text: "Restored from the canvas", dx: 16, fill: "#AB2300" }))
    expect(edited.scenes[0].elements.find(element => element.id === target.id)).toMatchObject({ text: "Restored from the canvas", fill: "#AB2300" })
    expect(edited.scenes[1].svg).toBe(changed.scenes[1].svg)
  })

  it.each(IDENTITY_DIRECTIONS)("keeps $title canvas edits attached when its writing system changes", direction => {
    let recipe: IdentityRecipe = { ...defaultIdentityRecipe("Northstar"), direction: direction.id }
    const first = buildIdentityKit(recipe)
    for (const index of [0, 2, 3]) {
      const scene = first.scenes[index], target = required(scene.elements.find(element => element.text === recipe.headline))
      recipe = patchIdentityCanvasElement(recipe, scene.id, target.id, { text: `Canvas copy ${index}`, dx: 12, fill: "#123456" })
    }
    const mirrored = buildIdentityKit({ ...recipe, name: "ورشة الأطلس", tagline: "فكرة واضحة. أثر يبقى.", headline: "مساحة لأفكار تستحق أن ترى." })
    for (const [index, scene] of first.scenes.entries()) {
      expect(mirrored.scenes[index].elements.map(({ id, kind }) => ({ id, kind }))).toEqual(scene.elements.map(({ id, kind }) => ({ id, kind })))
      if ([0, 2, 3].includes(index)) {
        const target = required(scene.elements.find(element => element.text === recipe.headline))
        expect(mirrored.scenes[index].elements.find(element => element.id === target.id)).toMatchObject({ text: `Canvas copy ${index}`, fill: "#123456" })
      }
    }
  })

  it.each(IDENTITY_DIRECTIONS)("preserves long no-space headlines in original and edited $title display text", direction => {
    for (const headline of ["W".repeat(150), "未来設計事務所".repeat(20), "مستقبل".repeat(25)]) {
      const kit = buildIdentityKit({ ...defaultIdentityRecipe("Northstar"), direction: direction.id, headline })
      for (const index of [0, 2, 3]) {
        const scene = kit.scenes[index], target = required(scene.elements.find(element => element.text === headline))
        expect(textLines(scene.svg, target.id).join("")).toBe(headline)
        const edited = buildIdentityKit(patchIdentityCanvasElement(kit.recipe, scene.id, target.id, { text: headline, dx: 1 }))
        expect(textLines(edited.scenes[index].svg, target.id).join("")).toBe(headline)
      }
    }
  })

  it.each(IDENTITY_DIRECTIONS)("keeps whole-token $title wordmarks intact in narrow composition rails", direction => {
    for (const name of ["Northstar", "W".repeat(150), "未来設計事務所".repeat(20), "مستقبل".repeat(25)]) {
      const kit = buildIdentityKit({ ...defaultIdentityRecipe(name), direction: direction.id })
      for (const index of [0, 2, 3]) {
        const scene = kit.scenes[index], wordmarks = scene.elements.filter(element => element.kind === "text" && element.text === name)
        expect(wordmarks.length).toBeGreaterThan(0)
        for (const wordmark of wordmarks) expect(textLines(scene.svg, wordmark.id)).toEqual([name])
      }
    }
  })

  it.each(IDENTITY_DIRECTIONS)("balances the Arabic brief in $title without inventing English navigation", direction => {
    const headline = "مساحة لأفكار تستحق أن ترى."
    const kit = buildIdentityKit({ ...defaultIdentityRecipe("ورشة الأطلس"), direction: direction.id, tagline: "فكرة واضحة. أثر يبقى.", headline, industry: "استوديو تصميم مستقل" })
    for (const index of [0, 2, 3]) {
      const scene = kit.scenes[index], target = required(scene.elements.find(element => element.text === headline))
      const lines = textLines(scene.svg, target.id)
      expect(lines.join(" ")).toBe(headline)
      if (lines.length > 1) expect(required(lines.at(-1)).trim().split(/\s+/u).length).toBeGreaterThanOrEqual(2)
    }
    expect(kit.scenes[2].elements.some(element => /^(Work|About|Contact|Explore|Discover|Get started)$/u.test(element.text ?? ""))).toBe(false)
  })

  it.each(["classic", "directional"] as const)("exports active and archived %s edits without silently converting the layout", async layoutVersion => {
    let recipe: IdentityRecipe = { ...defaultIdentityRecipe("Northstar"), layoutVersion }
    const kit = buildIdentityKit(recipe), target = required(kit.scenes[0].elements.find(element => element.text === recipe.tagline))
    recipe = patchIdentityCanvasElement(recipe, kit.scenes[0].id, target.id, { text: "", hidden: true, dx: 20, scale: .85, fill: "#AA3300" })
    let switched = switchIdentityLayout(recipe, { layoutVersion: layoutVersion === "classic" ? "directional" : "classic" })
    const switchedKit = buildIdentityKit(switched), switchedTarget = required(switchedKit.scenes[0].elements.find(element => element.text === switched.tagline))
    switched = patchIdentityCanvasElement(switched, switchedKit.scenes[0].id, switchedTarget.id, { text: "Other layout copy", dy: 10 })
    const restored = switchIdentityLayout(identityRecipeSchema.parse(JSON.parse(JSON.stringify(switched))), { layoutVersion })
    expect(restored.canvasEdits).toEqual(recipe.canvasEdits)
    expect(Object.values(restored.canvasEditArchive ?? {})).toContainEqual(switched.canvasEdits)
    const edited = buildIdentityKit(restored)
    expect(edited.scenes[0].elements.find(element => element.id === target.id)).toMatchObject({ text: "", hidden: true, fill: "#AA3300" })
    const archive = await exportIdentityKit(buildIdentityKit(switched), undefined, { renderPhotographicApplications: false })
    const files = unzipSync(new Uint8Array(await archive.arrayBuffer()))
    expect(JSON.parse(strFromU8(files["recipe.json"]))).toEqual(switched)
    expect(strFromU8(files["scenes/01-identity-board.svg"])).toBe(buildIdentityKit(switched).scenes[0].svg)
  })
})

describe("layout revisions through durable brand workflows", () => {
  beforeEach(() => {
    const storage = new Map<string, string>()
    vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) })
  })
  afterEach(() => vi.unstubAllGlobals())

  it.each(["classic", "directional"] as const)("preserves active/archived %s edits through recovery, history and reviewed request capture", layoutVersion => {
    const project = projectFromDraft({ ...emptyProjectDraft, name: "Layout preservation" })
    const board = newBrandBoard(project.id)
    let recipe: IdentityRecipe = { ...defaultIdentityRecipe("Northstar"), layoutVersion }
    const kit = buildIdentityKit(recipe), target = required(kit.scenes[0].elements.find(element => element.text === recipe.tagline))
    recipe = patchIdentityCanvasElement(recipe, kit.scenes[0].id, target.id, { text: "Kept with this layout", dx: 14, hidden: true })
    recipe = switchIdentityLayout(recipe, { layoutVersion: layoutVersion === "classic" ? "directional" : "classic" })
    const switchedKit = buildIdentityKit(recipe), switchedTarget = required(switchedKit.scenes[0].elements.find(element => element.text === recipe.tagline))
    recipe = patchIdentityCanvasElement(recipe, switchedKit.scenes[0].id, switchedTarget.id, { text: "Also preserved in the other layout", dy: -12, fill: "#123456" })
    const draft = brandDraftSchema.parse({ ...emptyBrand(), name: "Owner-confirmed business", board, identityRecipe: recipe }) as BrandKit & { board: BrandBoard }
    useProjects.setState({ ready: true, loadError: null, projects: [project], items: [], activeId: project.id })
    const raw = writeBrandRecovery(project.id, draft, undefined, null)
    const recovered = required(readBrandRecovery(project.id))
    expect(recovered.raw).toBe(raw)
    expect(recovered.draft.identityRecipe).toEqual(recipe)
    const history = new BrandBoardHistory<BrandKit & { board: BrandBoard }>()
    let current = draft
    const publish = (next: typeof current) => { current = next }
    const restored = switchIdentityLayout(recipe, { layoutVersion })
    expect(history.commit(current, { ...current, identityRecipe: restored }, publish)).toBe(true)
    expect(history.move("undo", current, publish)).toBe(true)
    expect(current.identityRecipe).toEqual(recipe)
    expect(history.move("redo", current, publish)).toBe(true)
    expect(current.identityRecipe).toEqual(restored)
    const request = captureBrandGeneration(project, current)
    const context = JSON.parse(required(request.text.split("\n\n").at(-1))) as { draft: BrandKit }
    expect(context.draft.identityRecipe).toEqual(restored)
    expect(() => assertBrandGenerationCurrent(request, { ...current, identityRecipe: recipe })).toThrow(/draft changed/)
    expect(context.draft.identityRecipe?.canvasEdits).toEqual(restored.canvasEdits)
  })
})
