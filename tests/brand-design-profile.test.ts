import { describe, expect, it } from "vitest"
import { brandSchema, emptyBrand } from "../src/lib/brand-kit"
import { assessDesignProfileReadiness, BRAND_DESIGN_PROFILE_LIMITS, buildDesignProfileDocuments, designProfileSchema, emptyDesignProfile, snapshotDesignProfile, type BrandDesignProfile } from "../src/lib/brand-design-profile"

function profile(overrides: Partial<ReturnType<typeof emptyDesignProfile>> = {}) {
  return designProfileSchema.parse({ ...emptyDesignProfile(), ...overrides })
}

function snapshot(draft = false) {
  return { projectId: "project-atelier", brandName: "ATELIER / ورشة", brandRevision: 3, reviewedRevision: draft ? undefined : 3, draft, profile: profile() }
}

function completeProfile(): BrandDesignProfile {
  const blank = emptyDesignProfile()
  return profile({
    strategy: { purpose: "Useful objects", positioning: "Built for everyday life", audience: "Design-conscious households", differentiation: "Repairable local craft" },
    voice: { personality: "Warm and direct", writing: "Short concrete sentences", terminology: "Use plain product names" },
    logo: { usage: "Use complete signature", clearSpace: "One symbol width", minimumSize: "Keep readable at 24 px", restrictions: "Do not stretch" },
    composition: { layout: "Editorial grid", spacing: "Generous margins", shapes: "Soft geometry", motion: "Motion only for feedback" },
    imagery: { direction: "Natural daylight", subjects: "Products in use", restrictions: "No stock lifestyle clichés" },
    website: { structure: "Story then catalog", interaction: "Keyboard accessible", accessibility: "Meet WCAG AA" },
    store: { catalog: "Group by use", productPages: "Show material and care", checkout: "Guest checkout available" },
    production: { print: "Uncoated paper", digital: "sRGB exports", delivery: "Editable source and web files" },
    colors: [{ role: "ink", value: "#14212B", usage: "Primary text and marks" }],
    typography: [{ role: "display", family: "Georgia", weight: "700", usage: "Headlines" }],
    sources: [], unresolved: [],
  })
}

describe("client design profile contract", () => {
  it("provides editable blank decisions and bounded optional design profiles", () => {
    expect(emptyDesignProfile()).toMatchObject({ version: 1, strategy: { purpose: "" }, colors: [], unresolved: [] })
    expect(brandSchema.parse({ ...emptyBrand(), name: "Legacy client" }).designProfile).toBeUndefined()
    expect(brandSchema.parse({ ...emptyBrand(), name: "New client", designProfile: emptyDesignProfile() }).designProfile).toEqual(emptyDesignProfile())
    expect(BRAND_DESIGN_PROFILE_LIMITS).toMatchObject({ maxBytes: 65_536, maxColors: 16, maxTypographyRoles: 8, maxSources: 24, maxUnresolved: 24 })
  })

  it("rejects unknown keys, oversized collections, invalid colors and excessive UTF-8 payloads", () => {
    expect(() => designProfileSchema.parse({ ...emptyDesignProfile(), surprise: true })).toThrow()
    expect(() => designProfileSchema.parse({ ...emptyDesignProfile(), colors: Array.from({ length: 17 }, () => ({ role: "", value: "", usage: "" })) })).toThrow()
    expect(() => designProfileSchema.parse({ ...emptyDesignProfile(), typography: Array.from({ length: 9 }, () => ({ role: "", family: "", weight: "", usage: "" })) })).toThrow()
    expect(() => designProfileSchema.parse({ ...emptyDesignProfile(), colors: [{ role: "Core", value: "red", usage: "" }] })).toThrow(/#RRGGBB/)
    expect(() => designProfileSchema.parse({ ...emptyDesignProfile(), strategy: { purpose: "界".repeat(5000) } })).toThrow()
    const oversized = JSON.parse(JSON.stringify(emptyDesignProfile())) as Record<string, unknown>
    for (const group of Object.values(oversized)) {
      if (typeof group === "object" && group !== null && !Array.isArray(group)) {
        for (const key of Object.keys(group)) (group as Record<string, unknown>)[key] = "X".repeat(4000)
      }
    }
    expect(() => designProfileSchema.parse(oversized)).toThrow(/byte limit/)
  })

  it("captures an independent validated snapshot and rejects malformed revision metadata", () => {
    const current = snapshot(), captured = snapshotDesignProfile(current)
    current.profile.strategy.purpose = "Later edit"
    expect(captured.profile.strategy.purpose).toBe("")
    expect(() => snapshotDesignProfile({ ...captured, brandRevision: 0 })).toThrow()
    expect(() => snapshotDesignProfile({ ...captured, profile: { ...captured.profile, unknown: "value" } })).toThrow()
  })

  it("keeps incomplete reviewed profiles in review until every decision field is recorded", () => {
    const empty = assessDesignProfileReadiness({ ...snapshot(), profile: emptyDesignProfile() })
    expect(empty.status).toBe("warn")
    expect(empty.details).toContain("29 profile fields remain blank; they are unresolved and must be confirmed or deliberately left open.")
    expect(empty.details).toContain("Website · structure: not recorded.")
    expect(empty.details).toContain("Logo usage · clear space: not recorded.")
    expect(empty.details).toContain("Logo usage · minimum size: not recorded.")
    expect(empty.details).toContain("Store · product pages: not recorded.")

    const complete = assessDesignProfileReadiness({ ...snapshot(), profile: completeProfile() })
    expect(complete.status).toBe("pass")
    expect(complete.summary).toContain("all profile fields recorded")
  })

  it("warns for draft, stale revision, and explicit open questions even when the profile is complete", () => {
    const complete = completeProfile()
    expect(assessDesignProfileReadiness({ ...snapshot(true), profile: complete }).status).toBe("warn")
    expect(assessDesignProfileReadiness({ ...snapshot(), reviewedRevision: 2, profile: complete }).status).toBe("warn")
    const withQuestion = { ...complete, unresolved: [{ topic: "Print minimum", question: "Which reproduction size is approved?" }] }
    const result = assessDesignProfileReadiness({ ...snapshot(), profile: withQuestion })
    expect(result.status).toBe("warn")
    expect(result.details).toContain("Print minimum: Which reproduction size is approved?")
  })

  it("exports consistent revisioned content and keeps blank decisions and client approval explicit", () => {
    const blank = emptyDesignProfile()
    const captured = snapshotDesignProfile({
      ...snapshot(),
      profile: profile({
        strategy: { ...blank.strategy, purpose: "Atelier for everyday objects", positioning: "Useful, durable and locally made." },
        website: { ...blank.website, accessibility: "Keyboard-first; French and Arabic pages." },
        colors: [{ role: "Primary ink", value: "#14212B", usage: "Headlines and core marks." }],
        sources: [{ label: "Client kickoff", reference: "meeting-2026-12-12", note: "Owner supplied." }],
        unresolved: [{ topic: "Minimum logo size", question: "What smallest reproduction remains legible?" }],
      }),
    })
    const output = buildDesignProfileDocuments(captured)
    const parsed = JSON.parse(output.json) as { snapshot: ReturnType<typeof snapshotDesignProfile> }
    expect(parsed.snapshot).toEqual(captured)
    expect(output.markdown).toContain("# Client design profile")
    expect(output.markdown).toContain("Brand revision:** 3")
    expect(output.markdown).toContain("Atelier for everyday objects")
    expect(output.markdown).toContain("#14212B")
    expect(output.markdown).toContain("What smallest reproduction remains legible?")
    expect(output.markdown).toContain("Client approval:** Not recorded by this export")
    expect(output.guidelinesHtml).toContain("Keyboard-first; French and Arabic pages.")
    expect(output.guidelinesHtml).toContain("Internally reviewed")
    expect(output.guidelinesHtml).toContain("Client-authored decisions in this profile are authoritative for implementation.")
    expect(output.guidelinesHtml).not.toContain("approved by the client")
    expect(output.guidelinesSectionsHtml).toContain("Sources and provenance")
    expect(output.guidelinesSectionsHtml).not.toContain("<!doctype html>")
    expect(output.guidelinesSectionsHtml).not.toContain("<style>")
  })

  it("prints human-readable labels without renaming profile keys or changing authored text", () => {
    const current = completeProfile()
    current.logo.usage = "Keep clearSpace and minimumSize as written"
    const output = buildDesignProfileDocuments({ ...snapshot(), profile: current })
    for (const label of ["Clear space", "Minimum size", "Product pages"]) {
      expect(output.guidelinesSectionsHtml).toContain(`<dt>${label}</dt>`)
      expect(output.markdown).toContain(`**${label}:**`)
    }
    expect(output.guidelinesHtml).toContain("<strong>Role:</strong> ink")
    expect(output.markdown).toContain("**Family:** Georgia")
    expect(output.guidelinesHtml).toContain(current.logo.usage)
    expect(output.markdown).toContain(current.logo.usage)
    expect(JSON.parse(output.json).snapshot.profile).toEqual(current)
  })

  it("escapes hostile HTML and markdown text while retaining Arabic, French, and literal URLs", () => {
    const malicious = "<img src=x onerror=alert(1)> \"& ' [not a link](javascript:alert(2))"
    const brandName = "Été & نور <script>alert(1)</script>"
    const captured = { ...snapshot(true), brandName, profile: profile({ strategy: { ...emptyDesignProfile().strategy, purpose: malicious }, sources: [{ label: "Client reference", reference: "javascript:alert(3)", note: "Référence fournie par l’atelier." }] }) }
    const output = buildDesignProfileDocuments(captured)
    expect(output.guidelinesHtml).toContain("Été &amp; نور &lt;script&gt;")
    expect(output.guidelinesHtml).not.toContain("<script>")
    expect(output.guidelinesHtml).not.toContain("<img src=x onerror=")
    expect(output.guidelinesHtml).toContain("javascript:alert(3)")
    expect(output.guidelinesHtml).not.toContain("href=\"javascript:")
    expect(output.markdown).toContain("Été &amp; نور")
    expect(output.markdown).toContain("&lt;script&gt;")
    expect(output.markdown).not.toContain("<script>")
    expect(output.markdown).toContain("javascript:alert(2)")
    expect(output.guidelinesHtml).toContain("Draft — internal review pending")
    expect(output.guidelinesHtml).toContain("&lt;img src=x onerror=alert(1)&gt;")
    expect(output.guidelinesHtml).not.toContain(malicious)
  })

  it("rejects document exports when the captured profile exceeds its byte limit", () => {
    const oversizedProfile = JSON.parse(JSON.stringify(emptyDesignProfile())) as Record<string, unknown>
    for (const group of Object.values(oversizedProfile)) {
      if (typeof group === "object" && group !== null && !Array.isArray(group)) {
        for (const key of Object.keys(group)) (group as Record<string, unknown>)[key] = "界".repeat(4000)
      }
    }
    const oversized = { ...snapshot(), profile: oversizedProfile as BrandDesignProfile }
    expect(() => snapshotDesignProfile(oversized)).toThrow(/byte limit/)
    expect(() => buildDesignProfileDocuments(oversized)).toThrow(/byte limit/)
  })
})
