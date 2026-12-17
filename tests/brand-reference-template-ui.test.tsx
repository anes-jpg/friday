import { describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { BrandIdentityGenerator } from "../src/components/project/BrandIdentityGenerator"
import { newBrandBoard } from "../src/lib/brand-board"
import { defaultIdentityRecipe, type IdentityRecipe } from "../src/lib/brand-identity-kit"
import { IDENTITY_REFERENCE_TEMPLATES, identityReferenceTemplateLayout, latestIdentityReferenceTemplateVersion } from "../src/lib/brand-reference-templates"

function render(recipe: IdentityRecipe, disabled = false) {
  return renderToStaticMarkup(<BrandIdentityGenerator recipe={recipe} board={newBrandBoard("reference-template-ui")} disabled={disabled} onRecipeChange={() => undefined} onApply={() => undefined} onBusyChange={() => undefined} />)
}

function referenceControl(html: string) {
  return html.match(/<label>Reference template(<select[\s\S]*?<\/select>)<\/label>/)?.[1]
}

describe("identity reference template controls", () => {
  it("offers every reference and explains that template selection retains the identity", () => {
    const html = render(defaultIdentityRecipe())
    const control = referenceControl(html)
    expect(control).toBeDefined()
    expect(control).toContain('aria-label="Reference template"')
    expect(control).toContain('<option value="" selected="">None</option>')
    expect(control?.match(/<option /g)).toHaveLength(IDENTITY_REFERENCE_TEMPLATES.length + 1)
    for (const template of IDENTITY_REFERENCE_TEMPLATES) expect(control).toContain(`value="${template.id}"`)
    const descriptionId = control?.match(/aria-describedby="([^"]+)"/)?.[1]
    expect(descriptionId).toBeDefined()
    expect(html).toContain(`<p id="${descriptionId}">Add an editable page inspired by your reference. Your colors, direction and saved canvas edits stay in place.</p>`)
    expect(html).not.toContain("Use template palette")
  })

  it("opens the saved reference page and exposes its source plus a separate palette action", () => {
    const template = IDENTITY_REFERENCE_TEMPLATES[0]
    const html = render({ ...defaultIdentityRecipe(), referenceTemplateId: template.id })
    expect(referenceControl(html)).toContain(`<option value="${template.id}" selected="">`)
    expect(html).toContain(template.description)
    expect(html).toContain(`Reference: <span>${template.sourceFile}</span>`)
    expect(html).toContain("Use template palette")
    expect(html).toContain("Reference-inspired layout with your editable brand content. Original reference logos, photographs and lettering are not included.")
    expect(referenceControl(html)).toMatch(/aria-describedby="[^\"]+-reference-note [^\"]+-reference-details"/)
  })

  it("locks both reference selection and palette replacement while editing is disabled", () => {
    const html = render({ ...defaultIdentityRecipe(), referenceTemplateId: IDENTITY_REFERENCE_TEMPLATES[0].id }, true)
    expect(referenceControl(html)).toContain('disabled=""')
    expect(html.match(/<button\b[^>]*>Use template palette<\/button>/)?.[0]).toContain('disabled=""')
  })

  it("lets INOVA choose a persisted layout revision without changing the identity controls", () => {
    const template = IDENTITY_REFERENCE_TEMPLATES.find(item => item.id === "inova")
    expect(template?.layouts?.map(layout => [layout.version, layout.title])).toEqual([[2, "Five-band application story"], [3, "Contextual application story"], [4, "Your supplied mockups"]])
    const legacy = render({ ...defaultIdentityRecipe(), referenceTemplateId: "inova" })
    expect(legacy).toContain('aria-label="Template layout"')
    expect(legacy).toContain('<option value="1" selected="">Application mosaic</option>')
    expect(legacy).toContain('<option value="2">Five-band application story</option>')
    expect(legacy).toContain('<option value="3">Contextual application story</option>')
    expect(legacy).toContain('<option value="4">Your supplied mockups</option>')
    expect(legacy).toContain('data-canvas-id="reference-inova"')

    const revisionTwo = render({ ...defaultIdentityRecipe(), referenceTemplateId: "inova", referenceTemplateVersion: 2 })
    expect(revisionTwo).toContain('<option value="2" selected="">Five-band application story</option>')
    expect(revisionTwo).toContain('data-canvas-id="reference-inova-v2"')

    const revisionThree = render({ ...defaultIdentityRecipe(), referenceTemplateId: "inova", referenceTemplateVersion: 3 })
    expect(revisionThree).toContain('<option value="3" selected="">Contextual application story</option>')
    expect(revisionThree).toContain('data-canvas-id="reference-inova-v3"')

    const photographic = render({ ...defaultIdentityRecipe(), referenceTemplateId: "inova", referenceTemplateVersion: 4 })
    expect(photographic).toContain('<option value="4" selected="">Your supplied mockups</option>')
    expect(photographic).toContain('data-canvas-id="reference-inova-v4"')
  })

  it.each(IDENTITY_REFERENCE_TEMPLATES.filter(template => template.slots.some(slot => slot.kind === "application")))("exposes $id supplied photography as an explicit selected revision", template => {
    const version = latestIdentityReferenceTemplateVersion(template), layout = identityReferenceTemplateLayout(template, version)
    expect(layout?.slots.some(slot => slot.mockupId)).toBe(true)
    const html = render({ ...defaultIdentityRecipe(), referenceTemplateId: template.id, referenceTemplateVersion: version })
    expect(html).toContain(`<option value="${version}" selected="">Your supplied mockups</option>`)
    expect(html).toContain(`data-canvas-id="reference-${template.id}-v${version}"`)
    expect(html).toContain(layout?.description)
  })

  it.each(["elevate", "retech", "premium-mockup"] as const)("offers the corrected %s print layout without upgrading a legacy recipe", id => {
    const legacy = render({ ...defaultIdentityRecipe(), referenceTemplateId: id })
    expect(legacy).toContain('<option value="1" selected="">')
    expect(legacy).toContain(`data-canvas-id="reference-${id}"`)
    const revised = render({ ...defaultIdentityRecipe(), referenceTemplateId: id, referenceTemplateVersion: 2 })
    expect(revised).toContain('<option value="2" selected="">')
    expect(revised).toContain(`data-canvas-id="reference-${id}-v2"`)
  })
})
