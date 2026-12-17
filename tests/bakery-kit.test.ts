import { describe, expect, it } from "vitest"
import { strFromU8, strToU8, unzipSync } from "fflate"
import { BAKERY_DIRECTION_OPTIONS, buildBakeryKit, buildBakeryPreflight, defaultBakeryKitInput, exportBakeryKit, type BakeryKitInput } from "../src/lib/bakery-kit"
import { emptyDesignProfile, type DesignProfileSnapshot } from "../src/lib/brand-design-profile"
import type { IdentityLogoSource } from "../src/lib/brand-identity-kit"

const recipe: BakeryKitInput = { name: "Hearth & Harbor", tagline: "A slower kind of morning", featuredBread: "Country sourdough", direction: "daily-mill" }

function completeProfileSnapshot(overrides: Partial<DesignProfileSnapshot> = {}): DesignProfileSnapshot {
  const direction = BAKERY_DIRECTION_OPTIONS.find(item => item.id === recipe.direction) || BAKERY_DIRECTION_OPTIONS[0]
  const profile = emptyDesignProfile()
  Object.assign(profile.strategy, { purpose: "Everyday bread", positioning: "Slow fermentation", audience: "Local households", differentiation: "Long fermentation and local grain" })
  Object.assign(profile.voice, { personality: "Warm and direct", writing: "Clear short sentences", terminology: "Use bakery terms plainly" })
  Object.assign(profile.logo, { usage: "Use the full signature", clearSpace: "One symbol width", minimumSize: "Readable at small sizes", restrictions: "Do not stretch the mark" })
  Object.assign(profile.composition, { layout: "Editorial grid", spacing: "Generous margins", shapes: "Soft geometry", motion: "No decorative movement" })
  Object.assign(profile.imagery, { direction: "Natural daylight", subjects: "Bread and hands at work", restrictions: "Avoid staged stock photography" })
  Object.assign(profile.website, { structure: "Story and menu", interaction: "Simple navigation", accessibility: "Keyboard usable" })
  Object.assign(profile.store, { catalog: "Group by bread type", productPages: "Show ingredients and size", checkout: "Guest checkout" })
  Object.assign(profile.production, { print: "Uncoated stock", digital: "sRGB assets", delivery: "Editable sources" })
  profile.colors = [
    { role: "flour", value: direction.paper, usage: "Outer warm ground" },
    { role: "paper", value: direction.panel, usage: "Readable application surface" },
    { role: "ink", value: direction.ink, usage: "Primary typography" },
    { role: "kiln", value: direction.accent, usage: "Bounded highlights" },
    { role: "leaf", value: direction.leaf, usage: "Ingredient accents" },
    { role: "honey", value: direction.honey, usage: "Warm secondary accent" },
  ]
  profile.typography = [
    { role: "display", family: "Georgia", weight: "700", usage: "Headlines" },
    { role: "utility", family: "Manrope", weight: "400", usage: "Reading and labels" },
  ]
  return { projectId: "project-bakery", brandName: recipe.name, brandRevision: 5, reviewedRevision: 5, draft: false, profile, ...overrides }
}

async function filesFor(input: BakeryKitInput = recipe, source?: IdentityLogoSource) {
  const archive = exportBakeryKit(input, source)
  expect(archive.type).toBe("application/zip")
  return Object.fromEntries(Object.entries(unzipSync(new Uint8Array(await archive.arrayBuffer()))).map(([name, bytes]) => [name, strFromU8(bytes)]))
}

describe("editable bakery identity exports", () => {
  it("includes complete application, identity and offline-guide files with resolvable images", async () => {
    const files = await filesFor()
    expect(Object.keys(files)).toHaveLength(20)
    expect(Object.keys(files).filter(name => name.startsWith("applications/"))).toHaveLength(6)
    expect(Object.keys(files).filter(name => name.startsWith("identity/") && name.endsWith(".svg"))).toHaveLength(7)
    for (const page of ["brand-guidelines.html", "identity/logo-studies.html"]) {
      const base = page.slice(0, page.lastIndexOf("/") + 1)
      const images = [...files[page].matchAll(/<img\b[^>]*src="([^"]+)"/g)]
      expect(images.length).toBeGreaterThan(0)
      for (const [, image] of images) expect(files[base + image], `${page} references ${image}`).toBeDefined()
    }
    const manifest = JSON.parse(files["brand-kit.json"]) as { brand: BakeryKitInput }
    expect(manifest.brand).toEqual(recipe)
    expect(files["brand-colors.css"]).toContain("--bakery-kiln: #A84F38;")
    expect(files["brand-colors.css"]).not.toContain("concept values")
    expect(files["README.md"]).toContain("preflight.html and preflight.json")
  })

  it("keeps customer punctuation as literal SVG text after uppercasing the tagline", async () => {
    const files = await filesFor({ ...recipe, name: 'Tom\'s & "Oven" <daily>', tagline: 'Tom\'s & "Oven" <daily>' })
    for (const variant of ["primary", "reverse", "monochrome"]) {
      const svg = files[`identity/logo-${variant}.svg`]
      expect(svg).toContain('>Tom&apos;s &amp; &quot;Oven&quot; &lt;daily&gt;</text>')
      expect(svg).toContain('>TOM&apos;S &amp; &quot;OVEN&quot; &lt;DAILY&gt;</text>')
      expect(svg).not.toMatch(/&(AMP|APOS|QUOT|LT|GT);/)
      expect(svg).not.toContain("<daily>")
    }
  })

  it.each(BAKERY_DIRECTION_OPTIONS)("keeps every $name reverse-symbol stroke visible on its dark background", async direction => {
    const files = await filesFor({ ...recipe, direction: direction.id })
    const svg = files["identity/logo-reverse.svg"]
    expect(svg).toContain(`<rect width="100%" height="100%" fill="${direction.ink}"/>`)
    const strokes = [...svg.matchAll(/stroke="([^"]+)"/g)].map(([, color]) => color)
    expect(strokes.length).toBeGreaterThan(1)
    expect(new Set(strokes)).toEqual(new Set([direction.panel]))
  })

  it("fits maximum-length names and taglines inside each editable wordmark viewport", async () => {
    const name = "W".repeat(48), tagline = "W".repeat(80)
    const files = await filesFor({ ...recipe, name, tagline })
    for (const variant of ["primary", "reverse", "monochrome"]) {
      const svg = files[`identity/logo-${variant}.svg`]
      const text = [...svg.matchAll(/<text\b([^>]+)>([^<]*)<\/text>/g)]
      expect(text.map(([, , value]) => value)).toEqual([name, tagline])
      for (const [, attributes] of text) {
        const x = Number(attributes.match(/\bx="([^"]+)"/)?.[1])
        const width = Number(attributes.match(/\btextLength="([^"]+)"/)?.[1])
        expect(width).toBeGreaterThan(0)
        expect(x + width).toBeLessThanOrEqual(865)
        expect(attributes).toContain('lengthAdjust="spacingAndGlyphs"')
      }
    }
  })
})

const originalSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="90"><path fill="#173F6B" d="M0 0H360V90H0Z"/><text x="20" y="56" fill="white">Maison &amp; café</text></svg>'
const originalSource = (): IdentityLogoSource => ({ name: "../../Maison & café.svg", mime: "image/svg+xml", dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(originalSvg)}`, bytes: strToU8(originalSvg) })

describe("bakery original-logo preservation", () => {
  it("places the entire original in every application without substituting generated marks", () => {
    const source = originalSource()
    const kit = buildBakeryKit(recipe, source)
    expect(kit.applications).toHaveLength(6)
    for (const application of kit.applications) {
      expect(application.svg).toContain('data-identity-asset="original"')
      expect(application.svg.match(/<symbol id="identity-original"/g)).toHaveLength(1)
      expect(application.svg.match(/<image /g)).toHaveLength(1)
      expect(application.svg).toContain(`href="${source.dataUrl.replace(/&/g, "&amp;")}"`)
      expect(application.svg).toContain('preserveAspectRatio="xMidYMid meet"')
      expect(application.svg).not.toContain('stroke-width="3.2"')
    }
    expect(kit.applications.find(application => application.id === "loaf-wrap")?.svg.match(/data-identity-asset="original"/g)).toHaveLength(2)
  })

  it("exports unchanged original bytes under a fixed path with truthful placement guides", async () => {
    const source = originalSource()
    const archive = unzipSync(new Uint8Array(await exportBakeryKit(recipe, source).arrayBuffer()))
    expect(Object.keys(archive)).toHaveLength(21)
    expect(archive["originals/original-logo.svg"]).toEqual(strToU8(originalSvg))
    expect(Object.keys(archive).some(name => name.includes(".."))).toBe(false)
    const files = Object.fromEntries(Object.entries(archive).map(([name, bytes]) => [name, strFromU8(bytes)]))
    const identityNames = Object.keys(files).filter(name => name.startsWith("identity/") && name.endsWith(".svg"))
    expect(identityNames).toHaveLength(7)
    expect(identityNames).toContain("identity/logo-compact.svg")
    expect(identityNames).toContain("identity/logo-dark-background.svg")
    expect(identityNames).toContain("identity/logo-neutral-background.svg")
    for (const name of identityNames) {
      expect(files[name]).toContain('data-identity-asset="original"')
      expect(files[name]).toContain('preserveAspectRatio="xMidYMid meet"')
      expect(files[name]).not.toContain('stroke-width="3.2"')
    }
    for (const page of ["brand-guidelines.html", "identity/logo-studies.html"]) {
      const base = page.slice(0, page.lastIndexOf("/") + 1)
      for (const [, image] of files[page].matchAll(/<img\b[^>]*src="([^"]+)"/g)) expect(files[base + image], `${page} references ${image}`).toBeDefined()
    }
    expect(files["identity/logo-studies.html"]).toContain("ORIGINAL LOGO · PLACEMENT STUDIES")
    expect(files["identity/logo-studies.html"]).not.toContain("Three visual territories")
    expect(files["brand-guidelines.html"]).toContain("raster logo pixels are not converted into vector paths")
    expect(files["README.md"]).toContain("not new logo designs")
    const manifest = JSON.parse(files["brand-kit.json"]) as { originalLogo: { filename: string; originalName: string; mime: string; bytes: number } }
    expect(manifest.originalLogo).toMatchObject({ filename: "originals/original-logo.svg", originalName: source.name, mime: source.mime, bytes: source.bytes?.byteLength })
  })

  it("snapshots the source before caller byte and metadata changes", async () => {
    const source = originalSource()
    const kit = buildBakeryKit(recipe, source)
    source.bytes?.fill(0)
    source.name = "Changed"
    source.dataUrl = "data:image/svg+xml,changed"
    expect(kit.originalLogo?.bytes).toEqual(strToU8(originalSvg))
    expect(kit.originalLogo?.name).toBe("../../Maison & café.svg")
    const files = await filesFor(kit.input, kit.originalLogo)
    expect(files["originals/original-logo.svg"]).toBe(originalSvg)
  })

  it("accepts embedded base64 raster originals without recoloring or vector claims", async () => {
    const encoded = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8f8AAAAASUVORK5CYII="
    const source: IdentityLogoSource = { name: "Original.png", mime: "image/png", dataUrl: `data:image/png;base64,${encoded}` }
    const files = await filesFor(recipe, source)
    expect(files["identity/logo-neutral-background.svg"]).toContain(source.dataUrl)
    expect(files["identity/logo-neutral-background.svg"]).toContain("has not been redrawn, separated or recolored")
    const bytes = unzipSync(new Uint8Array(await exportBakeryKit(recipe, source).arrayBuffer()))["originals/original-logo.png"]
    expect(bytes).toEqual(Uint8Array.from(atob(encoded), character => character.charCodeAt(0)))
  })

  it.each([
    { name: "remote", mime: "image/png", dataUrl: "https://example.com/logo.png" },
    { name: "wrong MIME", mime: "image/png", dataUrl: "data:image/jpeg;base64,aGVsbG8=" },
    { name: "unsupported", mime: "image/gif", dataUrl: "data:image/gif;base64,aGVsbG8=" },
    { name: "bad base64", mime: "image/png", dataUrl: "data:image/png;base64,***" },
    { name: "bad URI", mime: "image/svg+xml", dataUrl: "data:image/svg+xml,%ZZ" },
    { name: "empty", mime: "image/png", dataUrl: "data:image/png;base64," },
    { name: "inconsistent bytes", mime: "image/svg+xml", dataUrl: "data:image/svg+xml,logo", bytes: new Uint8Array([1, 2]) },
  ])("rejects $name sources before generating applications", source => {
    expect(() => buildBakeryKit(recipe, source)).toThrow()
    expect(() => exportBakeryKit(recipe, source)).toThrow()
  })

  it("rejects originals larger than the shared 12 MB limit", () => {
    expect(() => buildBakeryKit(recipe, { name: "large.svg", mime: "image/svg+xml", dataUrl: `data:image/svg+xml,${"x".repeat(12_000_001)}` })).toThrow("below 12 MB")
    expect(() => buildBakeryKit(recipe, { name: "large.png", mime: "image/png", dataUrl: `data:image/png;base64,${"x".repeat(18_000_001)}` })).toThrow("below 12 MB")
  })
})

describe("optional bakery copy", () => {
  it.each(["", " \n\t "])("keeps deliberately cleared text empty after normalization and export", async blank => {
    const input = { ...recipe, tagline: blank, featuredBread: blank }
    const kit = buildBakeryKit(input)
    expect(kit.input.tagline).toBe("")
    expect(kit.input.featuredBread).toBe("")
    const files = await filesFor(input)
    const manifest = JSON.parse(files["brand-kit.json"]) as { brand: BakeryKitInput }
    expect(manifest.brand.tagline).toBe("")
    expect(manifest.brand.featuredBread).toBe("")
    for (const svg of kit.applications.map(application => application.svg)) {
      expect(svg).not.toContain("A slower kind of morning")
      expect(svg).not.toContain("Country sourdough")
    }
    expect(files["identity/logo-primary.svg"]).not.toContain("A SLOWER KIND OF MORNING")
    expect(files["README.md"]).not.toContain("Country sourdough")
  })

  it("still offers starting copy when a new bakery recipe is created", () => {
    expect(defaultBakeryKitInput(recipe.name)).toEqual(recipe)
  })
})

describe("bakery profile-aware exports", () => {
  it("captures one reviewed profile in the archive, guidelines, manifest and preflight", async () => {
    const designProfile = completeProfileSnapshot()
    designProfile.profile.strategy.positioning = "Pains levains et farine locale — خبز يومي"
    const archive = unzipSync(new Uint8Array(await exportBakeryKit(recipe, undefined, designProfile).arrayBuffer()))
    const files = Object.fromEntries(Object.entries(archive).map(([name, bytes]) => [name, strFromU8(bytes)]))
    expect(Object.keys(files)).toHaveLength(23)
    const exported = JSON.parse(files["design-profile.json"]) as { snapshot: DesignProfileSnapshot }
    const manifest = JSON.parse(files["brand-kit.json"]) as { designProfile: { file: string; markdown: string; html: string; brandRevision: number; reviewedRevision: number; draft: boolean }; preflight: { status: string; json: string; html: string } }
    const preflight = JSON.parse(files["preflight.json"]) as { status: string; checks: Array<{ id: string; status: string }> }
    expect(exported.snapshot).toEqual(designProfile)
    expect(manifest.designProfile).toEqual({ file: "design-profile.json", markdown: "DESIGN.md", html: "design-profile.html", brandRevision: 5, reviewedRevision: 5, draft: false })
    expect(manifest.preflight).toMatchObject({ json: "preflight.json", html: "preflight.html", status: "warn" })
    expect(preflight.checks).toEqual(expect.arrayContaining([expect.objectContaining({ id: "client-design-profile", status: "pass" }), expect.objectContaining({ id: "profile-logo-guidance", status: "warn" }), expect.objectContaining({ id: "profile-export-reconciliation", status: "pass" })]))
    expect(files["DESIGN.md"]).toContain("Pains levains et farine locale — خبز يومي")
    expect(files["design-profile.html"]).toContain("Pains levains et farine locale — خبز يومي")
    expect(files["brand-guidelines.html"].indexOf("Pains levains et farine locale")).toBeLessThan(files["brand-guidelines.html"].indexOf("02 / CONCEPT PALETTE"))
    expect(files["brand-guidelines.html"]).toContain("Client logo rules")
    expect(files["brand-guidelines.html"]).toContain("Usage:</strong> Use the full signature")
    expect(files["brand-guidelines.html"]).toContain("Clear space:</strong> One symbol width")
    expect(files["brand-guidelines.html"]).toContain("Minimum size:</strong> Readable at small sizes")
    expect(files["brand-guidelines.html"]).toContain("Restrictions:</strong> Do not stretch the mark")
    expect(files["brand-guidelines.html"]).toContain("not automatically enforced or verified")
    expect(files["brand-colors.css"]).toContain("Generated bakery direction colors are concept values")
    const logoGuidance = preflight.checks.find(check => check.id === "profile-logo-guidance")
    expect(logoGuidance?.details).toEqual(["Usage: Use the full signature", "Clear space: One symbol width", "Minimum size: Readable at small sizes", "Restrictions: Do not stretch the mark"])
    expect(files["README.md"]).toContain("design-profile.html")
    expect(files["README.md"]).toContain("preflight.html")
  })

  it("keeps blank, draft, stale and unresolved profile states at warning in the preflight", async () => {
    const empty = { ...completeProfileSnapshot(), profile: emptyDesignProfile() }
    const draft = completeProfileSnapshot({ draft: true, reviewedRevision: undefined })
    const stale = completeProfileSnapshot({ reviewedRevision: 4 })
    const unresolved = completeProfileSnapshot()
    unresolved.profile.unresolved.push({ topic: "Print quantity", question: "What is the first run size?" })
    for (const designProfile of [empty, draft, stale, unresolved]) {
      const report = buildBakeryPreflight(buildBakeryKit(recipe), "2026-12-13T00:00:00.000Z", designProfile)
      expect(report.checks.find(check => check.id === "client-design-profile")?.status).toBe("warn")
    }
    const emptyCheck = buildBakeryPreflight(buildBakeryKit(recipe), undefined, empty).checks.find(check => check.id === "client-design-profile")
    expect(emptyCheck?.details).toEqual(expect.arrayContaining([expect.stringContaining("profile fields remain blank")]))
    const emptyLogoCheck = buildBakeryPreflight(buildBakeryKit(recipe), undefined, empty).checks.find(check => check.id === "profile-logo-guidance")
    expect(emptyLogoCheck).toMatchObject({ status: "warn", title: "Logo rules remain unresolved" })
    expect(emptyLogoCheck?.details).toEqual([
      "Usage: No client logo usage rule is recorded.",
      "Clear space: No client clear-space rule is recorded.",
      "Minimum size: No client minimum-size rule is recorded.",
      "Restrictions: No client logo restrictions are recorded.",
    ])
    const emptyArchive = unzipSync(new Uint8Array(await exportBakeryKit(recipe, undefined, empty).arrayBuffer()))
    const emptyFiles = Object.fromEntries(Object.entries(emptyArchive).map(([name, bytes]) => [name, strFromU8(bytes)]))
    expect(emptyFiles["brand-guidelines.html"]).toContain("Usage:</strong> No client logo usage rule is recorded.")
    expect(emptyFiles["brand-guidelines.html"]).toContain("Clear space:</strong> No client clear-space rule is recorded.")
    expect(emptyFiles["brand-guidelines.html"]).toContain("Minimum size:</strong> No client minimum-size rule is recorded.")
    expect(emptyFiles["brand-guidelines.html"]).toContain("Restrictions:</strong> No client logo restrictions are recorded.")
    const questionCheck = buildBakeryPreflight(buildBakeryKit(recipe), undefined, unresolved).checks.find(check => check.id === "client-design-profile")
    expect(questionCheck?.details).toContain("Print quantity: What is the first run size?")
  })

  it("warns when the profile disagrees with exported identity values and escapes hostile mixed-language text", async () => {
    const designProfile = completeProfileSnapshot({ brandName: "Été & نور <script>alert(1)</script>" })
    designProfile.profile.strategy.positioning = "L’atelier <script>alert(2)</script> — خبز يومي"
    designProfile.profile.logo.usage = "Keep <script>alert(3)</script> with the full signature"
    designProfile.profile.logo.restrictions = "Never use <script>alert(4)</script> as a pattern"
    designProfile.profile.colors = [{ role: "ink", value: "#FFFFFF", usage: "Primary words" }]
    designProfile.profile.typography = [{ role: "display", family: "Arial", weight: "700", usage: "Headlines" }]
    const archive = unzipSync(new Uint8Array(await exportBakeryKit(recipe, undefined, designProfile).arrayBuffer()))
    const files = Object.fromEntries(Object.entries(archive).map(([name, bytes]) => [name, strFromU8(bytes)]))
    const preflight = JSON.parse(files["preflight.json"]) as { status: string; checks: Array<{ id: string; status: string; details?: string[] }> }
    const reconciliation = preflight.checks.find(check => check.id === "profile-export-reconciliation")
    expect(preflight.status).toBe("warn")
    expect(reconciliation?.status).toBe("warn")
    expect(reconciliation?.details).toEqual(expect.arrayContaining([expect.stringContaining("differs from exported brand name"), expect.stringContaining("differs from exported ink"), expect.stringContaining("exported display type")]));
    expect(files["design-profile.html"]).toContain("Été &amp; نور &lt;script&gt;")
    expect(files["design-profile.html"]).toContain("L’atelier &lt;script&gt;")
    expect(files["brand-guidelines.html"]).toContain("خبز يومي")
    expect(files["brand-guidelines.html"]).toContain("Keep &lt;script&gt;alert(3)&lt;/script&gt; with the full signature")
    expect(files["brand-guidelines.html"]).toContain("Never use &lt;script&gt;alert(4)&lt;/script&gt; as a pattern")
    expect(files["preflight.html"]).toContain("Été &amp; نور &lt;script&gt;")
    expect(files["preflight.html"]).toContain("Usage: Keep &lt;script&gt;alert(3)&lt;/script&gt; with the full signature")
    expect(files["preflight.html"]).toContain("Restrictions: Never use &lt;script&gt;alert(4)&lt;/script&gt; as a pattern")
    for (const page of [files["design-profile.html"], files["brand-guidelines.html"], files["preflight.html"]]) expect(page).not.toContain("<script>")
  })

  it("snapshots profile content before creating the archive", async () => {
    const designProfile = completeProfileSnapshot()
    const blob = exportBakeryKit(recipe, undefined, designProfile)
    designProfile.profile.strategy.positioning = "Changed after export"
    designProfile.brandName = "Changed after export"
    const files = Object.fromEntries(Object.entries(unzipSync(new Uint8Array(await blob.arrayBuffer()))).map(([name, bytes]) => [name, strFromU8(bytes)]))
    const exported = JSON.parse(files["design-profile.json"]) as { snapshot: DesignProfileSnapshot }
    expect(exported.snapshot.brandName).toBe(recipe.name)
    expect(exported.snapshot.profile.strategy.positioning).toBe("Slow fermentation")
  })
})
