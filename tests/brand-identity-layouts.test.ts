import { describe, expect, it } from "vitest"
import { defaultIdentityRecipe, identityRecipeSchema, type IdentityRecipe } from "../src/lib/brand-identity-kit"
import { patchIdentityCanvasElement, resetIdentityCanvasElement } from "../src/lib/brand-identity-canvas"
import { identityLayoutEditKey, switchIdentityLayout } from "../src/lib/brand-identity-layouts"

const classic = (): IdentityRecipe => ({ ...defaultIdentityRecipe("A retained identity"), layoutVersion: "classic" })

describe("identity composition edit retention", () => {
  it("keeps classic geometry shared and gives each directional composition its own edit key", () => {
    for (const direction of ["signal", "atelier", "monument"] as const) {
      expect(identityLayoutEditKey({ layoutVersion: "classic", direction })).toBe("classic")
      expect(identityLayoutEditKey({ layoutVersion: "directional", direction })).toBe(`directional-${direction}`)
    }
  })

  it("leaves no-op and shared classic changes independent of archived compositions", () => {
    const recipe = patchIdentityCanvasElement(classic(), "page", "headline", { text: "Saved copy", dx: 24 })
    expect(switchIdentityLayout(recipe, {})).toBe(recipe)
    expect(switchIdentityLayout(recipe, { direction: recipe.direction, layoutVersion: recipe.layoutVersion })).toBe(recipe)
    const next = switchIdentityLayout(recipe, { direction: "atelier" })
    expect(next.direction).toBe("atelier")
    expect(next.canvasEdits).toBe(recipe.canvasEdits)
    expect(next.canvasEditArchive).toBeUndefined()
  })

  it("archives the original edits without applying them to new geometry, then restores them exactly", () => {
    const recipe = patchIdentityCanvasElement(classic(), "page", "headline", { text: "", hidden: true, dx: -24, dy: 10, scale: .8, fill: "#112233" })
    const original = JSON.stringify(recipe)
    const next = switchIdentityLayout(recipe, { layoutVersion: "directional" })
    expect(next.canvasEdits).toBeUndefined()
    expect(next.canvasEditArchive).toEqual({ classic: recipe.canvasEdits })
    const restored = switchIdentityLayout(identityRecipeSchema.parse(JSON.parse(JSON.stringify(next))), { layoutVersion: "classic" })
    expect(restored).toEqual(recipe)
    expect(JSON.stringify(recipe)).toBe(original)
  })

  it("restores separate active edits through all three directional compositions and classic", () => {
    let recipe = classic()
    const edits = {
      classic: { page: { headline: { text: "Classic", dx: 24 } } },
      "directional-signal": { page: { headline: { text: "Signal", hidden: true } } },
      "directional-atelier": { page: { headline: { text: "Atelier", fill: "#aabbcc" } } },
      "directional-monument": { page: { headline: { text: "Monument", scale: 1.4 } } },
    }
    recipe = { ...recipe, canvasEdits: edits.classic }
    for (const direction of ["signal", "atelier", "monument"] as const) {
      recipe = switchIdentityLayout(recipe, { layoutVersion: "directional", direction })
      expect(recipe.canvasEdits).toBeUndefined()
      recipe = { ...recipe, canvasEdits: edits[`directional-${direction}`] }
    }
    for (const direction of ["signal", "atelier", "monument"] as const) {
      recipe = switchIdentityLayout(recipe, { direction })
      expect(recipe.canvasEdits).toEqual(edits[`directional-${direction}`])
      expect(recipe.canvasEditArchive?.[identityLayoutEditKey(recipe)]).toBeUndefined()
      expect(Object.keys(recipe.canvasEditArchive || {})).toHaveLength(3)
    }
    recipe = switchIdentityLayout(recipe, { layoutVersion: "classic" })
    expect(recipe.canvasEdits).toEqual(edits.classic)
  })

  it("does not resurrect edits after the restored composition is reset", () => {
    const original = patchIdentityCanvasElement(classic(), "page", "headline", { text: "Will reset" })
    let recipe = switchIdentityLayout(switchIdentityLayout(original, { layoutVersion: "directional" }), { layoutVersion: "classic" })
    recipe = resetIdentityCanvasElement(recipe, "page")
    recipe = switchIdentityLayout(recipe, { layoutVersion: "directional" })
    expect(recipe.canvasEditArchive?.classic).toBeUndefined()
    recipe = switchIdentityLayout(recipe, { layoutVersion: "classic" })
    expect(recipe.canvasEdits).toBeUndefined()
    expect(recipe.canvasEditArchive).toBeUndefined()
  })

  it("preserves explicit empty state and literal zero or false patches through a schema round trip", () => {
    const recipe = { ...classic(), canvasEdits: {}, canvasEditArchive: {
      "directional-signal": { page: { headline: { text: "", hidden: false, dx: 0, dy: 0, scale: 1 } } },
    } }
    const next = switchIdentityLayout(recipe, { layoutVersion: "directional" })
    expect(next.canvasEdits).toEqual(recipe.canvasEditArchive["directional-signal"])
    expect(next.canvasEditArchive).toEqual({ classic: {} })
    const restored = switchIdentityLayout(identityRecipeSchema.parse(JSON.parse(JSON.stringify(next))), { layoutVersion: "classic" })
    expect(restored).toEqual(recipe)
  })

  it("keeps active edits authoritative over stale archived copies", () => {
    const recipe = { ...classic(), canvasEditArchive: { classic: { page: { headline: { text: "Stale archive" } } } } }
    const next = switchIdentityLayout(recipe, { layoutVersion: "directional" })
    expect(next.canvasEdits).toBeUndefined()
    expect(next.canvasEditArchive).toBeUndefined()
    expect(switchIdentityLayout(next, { layoutVersion: "classic" }).canvasEdits).toBeUndefined()
  })

  it("replaces archived values with current edits while keeping the input immutable", () => {
    const recipe = patchIdentityCanvasElement(classic(), "page", "headline", { text: "Current" })
    const archived = { classic: { page: { headline: { text: "Stale" } } }, "directional-atelier": { page: { headline: { text: "Other" } } } }
    const source = { ...recipe, canvasEditArchive: archived }
    Object.freeze(source); Object.freeze(archived)
    const next = switchIdentityLayout(source, { layoutVersion: "directional", direction: "atelier" })
    expect(next.canvasEdits).toEqual(archived["directional-atelier"])
    expect(next.canvasEditArchive).toEqual({ classic: recipe.canvasEdits })
    expect(source.canvasEditArchive).toBe(archived)
    expect(source.canvasEdits).toBe(recipe.canvasEdits)
  })
})
