import { readdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { IDENTITY_REFERENCE_TEMPLATES, identityReferenceTemplate, identityReferenceTemplateIdSchema, identityReferenceTemplateLayouts, latestIdentityReferenceTemplateVersion } from "../src/lib/brand-reference-templates"

describe("editable reference template catalog", () => {
  it("has exactly one discoverable template for each supplied JPG", () => {
    const references = readdirSync(fileURLToPath(new URL("../wanted result/", import.meta.url))).filter(name => /\.jpe?g$/i.test(name)).sort()
    expect(IDENTITY_REFERENCE_TEMPLATES).toHaveLength(12)
    expect(IDENTITY_REFERENCE_TEMPLATES.map(template => template.sourceFile).sort()).toEqual(references)
    expect(new Set(IDENTITY_REFERENCE_TEMPLATES.map(template => template.id)).size).toBe(12)
    expect(IDENTITY_REFERENCE_TEMPLATES.map(template => template.id).sort()).toEqual([...identityReferenceTemplateIdSchema.options].sort())
    for (const template of IDENTITY_REFERENCE_TEMPLATES) {
      expect(identityReferenceTemplateIdSchema.parse(template.id)).toBe(template.id)
      expect(identityReferenceTemplate(template.id)).toBe(template)
    }
    expect(identityReferenceTemplate()).toBeUndefined()
    expect(identityReferenceTemplate("unavailable-template")).toBeUndefined()
    expect(identityReferenceTemplateIdSchema.safeParse("unavailable-template").success).toBe(false)
  })

  it.each(IDENTITY_REFERENCE_TEMPLATES)("keeps $id panels bounded, addressable and separate", template => {
    expect(template.width).toBeGreaterThan(0)
    expect(template.height).toBeGreaterThan(0)
    for (const color of [template.accent, template.paper, template.ink]) expect(color).toMatch(/^#[0-9A-F]{6}$/)
    const layouts = identityReferenceTemplateLayouts(template)
    expect(new Set(layouts.map(layout => layout.version)).size).toBe(layouts.length)
    for (const layout of layouts) {
      expect(layout.version).toBeGreaterThanOrEqual(1)
      expect(layout.slots.length).toBeGreaterThanOrEqual(6)
      expect(new Set(layout.slots.map(slot => slot.id)).size).toBe(layout.slots.length)
      for (const slot of layout.slots) {
        expect(slot.id).toMatch(/^[a-z][a-z0-9-]*$/)
        expect([slot.x, slot.y, slot.width, slot.height].every(Number.isFinite)).toBe(true)
        expect(slot.x).toBeGreaterThanOrEqual(0)
        expect(slot.y).toBeGreaterThanOrEqual(0)
        expect(slot.width).toBeGreaterThan(0)
        expect(slot.height).toBeGreaterThan(0)
        expect(slot.x + slot.width).toBeLessThanOrEqual(template.width)
        expect(slot.y + slot.height).toBeLessThanOrEqual(template.height)
        if (slot.size !== undefined) expect(slot.size).toBeGreaterThan(0)
      }
      for (let first = 0; first < layout.slots.length; first++) for (let second = first + 1; second < layout.slots.length; second++) {
        const a = layout.slots[first], b = layout.slots[second]
        const overlapWidth = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
        const overlapHeight = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
        expect(overlapWidth <= 0 || overlapHeight <= 0, `${template.id} v${layout.version}: ${a.id} overlaps ${b.id}`).toBe(true)
      }
    }
  })

  it("offers genuinely different panel arrangements and dedicated application, pattern and construction roles", () => {
    const arrangements = new Set(IDENTITY_REFERENCE_TEMPLATES.map(template => JSON.stringify(template.slots.map(({ x, y, width, height }) => [x, y, width, height]))))
    expect(arrangements.size).toBeGreaterThanOrEqual(6)
    expect(identityReferenceTemplate("serro")?.slots.some(slot => slot.kind === "pattern")).toBe(true)
    expect(identityReferenceTemplate("narka")?.slots.some(slot => slot.kind === "construction")).toBe(true)
    expect(identityReferenceTemplate("inova")?.slots.filter(slot => slot.kind === "application").length).toBeGreaterThanOrEqual(5)
    expect(identityReferenceTemplate("premium-mockup")?.slots.filter(slot => slot.kind === "application").length).toBeGreaterThanOrEqual(6)
  })

  it("retains INOVA's contextual revision and adds supplied photography as an independent latest selection", () => {
    const template = identityReferenceTemplate("inova")
    expect(template).toBeDefined()
    if (!template) throw new Error("Expected INOVA reference template.")
    const layouts = identityReferenceTemplateLayouts(template)
    expect(layouts.map(layout => layout.version)).toEqual([1, 2, 3, 4])
    const v2 = layouts.find(layout => layout.version === 2), v3 = layouts.find(layout => layout.version === 3)
    expect(v2?.slots).toHaveLength(15)
    expect(v3?.slots.map(({ applicationContext: _context, ...slot }) => slot)).toEqual(v2?.slots)
    expect(v3?.slots.filter(slot => slot.applicationContext).map(slot => [slot.id, slot.applicationContext])).toEqual([
      ["card-application", "paired-cards"],
      ["signage-application", "architectural-sign"],
      ["mobile-application", "app-icon-device"],
    ])
    const photographic = layouts.find(layout => layout.version === 4)
    expect(photographic?.slots.map(({ mockupId: _mockupId, ...slot }) => slot)).toEqual(v3?.slots)
    expect(photographic?.slots.filter(slot => slot.kind === "application").every(slot => slot.mockupId)).toBe(true)
    expect(latestIdentityReferenceTemplateVersion(template)).toBe(4)
  })

  it("retains the source-declared Serro, INOVA and NARKA palette roles", () => {
    // These values are printed in the supplied reference swatches. In
    // particular, NARKA's mineral beige must not become a green art direction.
    expect(identityReferenceTemplate("serro")).toMatchObject({ accent: "#C6F432", paper: "#FFFFFF", ink: "#0C0C0C" })
    expect(identityReferenceTemplate("inova")).toMatchObject({ accent: "#0066FF", paper: "#F4F6FA", ink: "#0A1F4D" })
    expect(identityReferenceTemplate("narka")).toMatchObject({ accent: "#D6C6B8", paper: "#F5F5F0", ink: "#1C1C1C" })
    expect(identityReferenceTemplate("type-color")).toMatchObject({ accent: "#F35D2B", paper: "#FFEDBD", ink: "#0C0B09" })
  })
})
