import { describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { BrandIdentityGenerator } from "../src/components/project/BrandIdentityGenerator"
import { newBrandBoard } from "../src/lib/brand-board"
import { defaultIdentityRecipe, type IdentityRecipe } from "../src/lib/brand-identity-kit"

function render(recipe: IdentityRecipe, disabled = false) {
  return renderToStaticMarkup(<BrandIdentityGenerator recipe={recipe} board={newBrandBoard("composition-test")} disabled={disabled} onRecipeChange={() => undefined} onApply={() => undefined} onBusyChange={() => undefined} />)
}

describe("identity composition choice", () => {
  it.each(["classic", "directional"] as const)("exposes the saved %s choice and describes how edits are retained", layoutVersion => {
    const html = render({ ...defaultIdentityRecipe(), layoutVersion })
    const control = html.match(/<label>Composition(<select[\s\S]*?<\/select>)<\/label>/)?.[1]
    expect(control).toBeDefined()
    expect(control).toContain('aria-label="Composition"')
    expect(control).toContain(`<option value="${layoutVersion}" selected="">`)
    const descriptionId = control?.match(/aria-describedby="([^"]+)"/)?.[1]
    expect(descriptionId).toBeDefined()
    expect(html).toContain(`<p id="${descriptionId}">Canvas edits are saved separately for each composition. Switch back to restore them.</p>`)
  })

  it("reports retained edits only when another composition contains an actual patch", () => {
    const recipe = { ...defaultIdentityRecipe(), layoutVersion: "directional" as const }
    expect(render({ ...recipe, canvasEditArchive: { classic: {} } })).not.toContain("Other compositions have saved edits.")
    expect(render({ ...recipe, canvasEditArchive: { classic: { page: { headline: { text: "", hidden: true } } } } })).toContain("Other compositions have saved edits.")
  })

  it("disables composition switching when editing is locked", () => {
    const html = render(defaultIdentityRecipe(), true)
    expect(html.match(/<label>Composition(<select[\s\S]*?<\/select>)<\/label>/)?.[1]).toContain("disabled=\"\"")
  })
})
