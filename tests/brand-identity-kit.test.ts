import { describe, expect, it } from "vitest"
import { strFromU8, strToU8, unzipSync } from "fflate"
import {
  IDENTITY_DIRECTIONS,
  IDENTITY_MARK_VARIATIONS,
  buildIdentityKit,
  defaultIdentityRecipe,
  exportIdentityKit,
  identityRecipeSchema,
  identitySvgDataUrl,
  renderIdentityMockupPng,
  renderIdentityScenePng,
  type IdentityLogoSource,
  type IdentityMockup,
} from "../src/lib/brand-identity-kit"
import { emptyDesignProfile, type DesignProfileSnapshot } from "../src/lib/brand-design-profile"

const VECTOR_EXPORT = { renderPhotographicApplications: false }

async function archiveFiles(kit = buildIdentityKit(defaultIdentityRecipe()), options: { renderPhotographicApplications?: boolean; designProfile?: DesignProfileSnapshot } = VECTOR_EXPORT) {
  const archive = await exportIdentityKit(kit, undefined, options)
  expect(archive.type).toBe("application/zip")
  return unzipSync(new Uint8Array(await archive.arrayBuffer()))
}
function liveText(svg: string): string[] {
  return [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map(([, body]) => [...body.matchAll(/<tspan\b[^>]*>([^<]*)<\/tspan>/g)].map(([, value]) => value).join(""))
}
function originalSource(): IdentityLogoSource {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><path fill="#ee4000" d="M0 0h400v100H0z"/></svg>'
  return { name: "../My exact logo.svg", mime: "image/svg+xml", dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, bytes: strToU8(svg) }
}

describe("editable general brand identity kits", () => {
  it.each(IDENTITY_DIRECTIONS)("builds all six studies and transparent signatures for $title", direction => {
    const kit = buildIdentityKit({ ...defaultIdentityRecipe("NARKA"), direction: direction.id, mark: direction.mark, typeface: direction.typeface })
    expect(kit.scenes).toHaveLength(6)
    expect(kit.logos.map(item => item.id)).toEqual(["logo-primary", "logo-symbol", "logo-reverse", "logo-monochrome"])
    expect(new Set(kit.scenes.map(item => item.svg)).size).toBe(6)
    for (const item of [...kit.scenes, ...kit.logos]) {
      expect(item.svg).toContain(`viewBox="0 0 ${item.width} ${item.height}"`)
      expect(item.svg).not.toMatch(/<script\b|https?:\/\/(?!www\.w3\.org\/2000\/svg)/)
    }
    for (const item of kit.logos) expect(item.svg).not.toContain("<rect")
    expect(kit.scenes[0].svg).toContain("<rect")
  })

  it.each(["orbit", "ribbon", "monogram"] as const)("renders four deterministic, distinct %s concepts and preserves legacy recipe defaults", mark => {
    const legacy = { ...defaultIdentityRecipe("Northstar"), mark }
    const { markVariation: _markVariation, ...legacyRecipe } = legacy
    expect(identityRecipeSchema.parse(legacyRecipe).markVariation).toBe(0)

    const signatures = IDENTITY_MARK_VARIATIONS[mark].map(variation => {
      const kit = buildIdentityKit({ ...legacy, markVariation: variation.index })
      const signature = kit.logos.find(logo => logo.id === "logo-symbol")
      expect(signature?.svg).toContain(`data-identity-mark="${mark}"`)
      expect(signature?.svg).toContain(`data-identity-mark-variant="${variation.index}"`)
      expect(kit.scenes[0].svg).toContain(`data-identity-motif="${mark}-${variation.index}"`)
      return signature?.svg
    })
    expect(new Set(signatures).size).toBe(4)
    expect(signatures[2]).toBe(buildIdentityKit({ ...legacy, markVariation: 2 }).logos.find(logo => logo.id === "logo-symbol")?.svg)
  })

  it("uses the actual brand initial as an editable monogram, preserving grapheme clusters", () => {
    for (const name of ["Zora", "Élan", "東京", "👩‍🚀 Orbit"]) {
      const kit = buildIdentityKit({ ...defaultIdentityRecipe(name), mark: "monogram" })
      const expected = Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(name))[0].segment
      expect(liveText(kit.logos[1].svg)).toEqual([expected])
    }
  })

  it("shows one-quarter-symbol-height clear space on all four sides", () => {
    const recipes = IDENTITY_DIRECTIONS.map(direction => ({ ...defaultIdentityRecipe(), direction: direction.id, mark: direction.mark, typeface: direction.typeface }))
    const kits = [...recipes.map(recipe => buildIdentityKit(recipe)), buildIdentityKit(defaultIdentityRecipe(), originalSource())]
    for (const kit of kits) {
      const usage = kit.scenes.find(item => item.id === "06-mark-usage")
      expect(usage).toBeDefined()
      const bounds = usage?.svg.match(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" fill="none"[^>]*stroke-dasharray="5 6"/)
      expect(bounds).not.toBeNull()
      const [x, y, width, height] = (bounds?.slice(1) ?? []).map(Number)
      const symbolSize = 240, clearSpace = symbolSize / 4
      expect(220 - x).toBe(clearSpace)
      expect(320 - y).toBe(clearSpace)
      expect(x + width - (220 + symbolSize)).toBe(clearSpace)
      expect(y + height - (320 + symbolSize)).toBe(clearSpace)
      expect(usage?.svg).toContain("CLEAR SPACE / ¼ SYMBOL HEIGHT")
    }
  })

  it.each(["W".repeat(160), "مستقبل".repeat(26), "東京设计".repeat(40), "👩‍🚀".repeat(22)])("retains maximum-length Unicode text without truncation: %.12s", name => {
    const kit = buildIdentityKit(defaultIdentityRecipe(name))
    const svg = kit.logos[0].svg
    expect(liveText(svg)).toContain(name)
    expect(svg).toContain("data-identity-text-box=")
    const spans = [...svg.matchAll(/<tspan\b[^>]*textLength="([^"]+)"[^>]*>/g)]
    expect(spans.length).toBeGreaterThan(0)
    for (const [, length] of spans) {
      expect(Number(length)).toBeGreaterThan(0)
      expect(Number(length)).toBeLessThanOrEqual(835)
    }
  })

  it("escapes markup, preserves paragraph breaks and repairs invalid Unicode for XML", () => {
    const kit = buildIdentityKit({ ...defaultIdentityRecipe('A & "B" <C>'), tagline: "First line\nSecond line", headline: "A\u0000B\uD800C" })
    expect(kit.scenes[0].svg).toContain("A &amp; &quot;B&quot; &lt;C&gt;")
    expect(kit.scenes[0].svg).toMatch(/>First line<\/tspan><tspan[^>]+>Second line<\/tspan>/)
    expect(kit.scenes[3].svg).toContain("AB�C")
    expect(kit.scenes[3].svg).not.toMatch(/[\u0000\uD800]/)
    expect(() => identitySvgDataUrl("<svg>\uD800</svg>")).not.toThrow()
    expect(identitySvgDataUrl("<svg>\uD800</svg>")).toContain("%EF%BF%BD")
  })

  it("selects RTL from the first letter and anchors it at the right edge", () => {
    const rtl = buildIdentityKit(defaultIdentityRecipe("مرحبا بالعالم")).logos[0].svg
    expect(rtl).toContain('direction="rtl" unicode-bidi="plaintext" text-anchor="start"')
    const origin = Number(rtl.match(/<tspan x="([^"]+)"/)?.[1])
    expect(origin).toBeGreaterThan(1100)
    expect(origin).toBeLessThanOrEqual(1125)
    const mixed = buildIdentityKit(defaultIdentityRecipe("Studio مرحبا")).logos[0].svg
    expect(mixed).not.toContain('direction="rtl"')
  })

  it("exports a complete offline handoff with matching recipe, tokens, contrast and every image", async () => {
    const recipe = { ...defaultIdentityRecipe("Serro"), markVariation: 2, ink: "#000000", paper: "#FFFFFF", accent: "#777777" }
    const kit = buildIdentityKit(recipe), files = await archiveFiles(kit)
    expect(Object.keys(files)).toHaveLength(18 + kit.mockups.reduce((count, item) => count + item.faces.length, 0))
    const textFiles = Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, strFromU8(bytes)]))
    expect(JSON.parse(textFiles["recipe.json"])).toEqual(recipe)
    const tokens = JSON.parse(textFiles["tokens.json"]) as { colors: { ink: string }; colorsRgb: { ink: number[] }; typography: { startingScalePx: { body: number } } }
    expect(tokens.colors.ink).toBe(recipe.ink)
    expect(tokens.colorsRgb.ink).toEqual([0, 0, 0])
    expect(tokens.typography.startingScalePx.body).toBe(18)
    expect(textFiles["tokens.css"]).toContain("--brand-ink: #000000;")
    const manifest = JSON.parse(textFiles["manifest.json"]) as { name: string; scenes: { filename: string }[]; logos: { filename: string }[]; photographicApplications: { id: string; sourceArchive: string; licenseFile: string; renderedFile?: string; faces: { id: string; width: number; height: number; quad: number[][] }[] }[] }
    expect(manifest.name).toBe(recipe.name)
    expect(JSON.parse(textFiles["preflight.json"])).toMatchObject({ version: 1, name: recipe.name, status: "warn" })
    expect(textFiles["preflight.html"]).toContain("BrandKit preflight")
    for (const item of manifest.scenes) expect(files[`scenes/${item.filename}`]).toBeDefined()
    for (const item of manifest.logos) expect(files[`logos/${item.filename}`]).toBeDefined()
    expect(manifest.photographicApplications).toHaveLength(kit.mockups.length)
    for (const [index, item] of manifest.photographicApplications.entries()) {
      expect(item.sourceArchive).toBe(kit.mockups[index].sourceArchive)
      expect(item.licenseFile).toBe(kit.mockups[index].licenseFile)
      expect(item.renderedFile).toBeUndefined()
      expect(kit.mockups[index].sourceArchiveSha256).toMatch(/^[a-f0-9]{64}$/)
      expect(kit.mockups[index].sourceArtworkSha256).toMatch(/^[a-f0-9]{64}$/)
      for (const [faceIndex, face] of item.faces.entries()) {
        expect(face.quad).toEqual(kit.mockups[index].faces[faceIndex].quad)
        expect(strFromU8(files[`mockups/artwork/${item.id}-${face.id}.svg`])).toBe(kit.mockups[index].faces[faceIndex].svg)
      }
    }
    expect(Object.keys(files)).not.toContainEqual(expect.stringMatching(/\.(?:psd|psb|pdf|zip)$/i))
    expect(Object.keys(files).filter(name => /^mockups\//.test(name))).toEqual(kit.mockups.flatMap(item => item.faces.map(face => `mockups/artwork/${item.id}-${face.id}.svg`)))
    const html = textFiles["guidelines.html"]
    const images = [...html.matchAll(/<img\b[^>]*src="([^"]+)"/g)]
    expect(images).toHaveLength(6)
    for (const [, image] of images) expect(files[image], `Unresolved offline image: ${image}`).toBeDefined()
    expect(html).toContain("21.00:1")
    expect(html).toContain("Avoid text on this pair")
    expect(html).toContain("Signature and clear space")
    expect(html).toContain("Starting size")
    expect(html).toContain("Stationery:")
    expect(html).not.toMatch(/(?:src|href)="https?:/)
  })

  it("exports one captured client profile across DESIGN.md, JSON, manifest and guidelines", async () => {
    const profile = emptyDesignProfile()
    profile.strategy.positioning = "Useful objects, made for everyday life."
    profile.logo.usage = "Always use the complete signature on first contact."
    profile.logo.clearSpace = "Use the clear space defined by the client-supplied master."
    profile.logo.minimumSize = "Do not reproduce the lockup below 32 mm wide."
    profile.logo.restrictions = "Never place the signature over photography."
    profile.colors.push({ role: "Client primary", value: "#14212B", usage: "Approved for body copy and signature." })
    const designProfile: DesignProfileSnapshot = { projectId: "project-atelier", brandName: "Atelier / ورشة", brandRevision: 7, reviewedRevision: 7, draft: false, profile }
    const files = await archiveFiles(buildIdentityKit(defaultIdentityRecipe("Atelier")), { ...VECTOR_EXPORT, designProfile })
    const markdown = strFromU8(files["DESIGN.md"]), profileJson = strFromU8(files["design-profile.json"]), profileHtml = strFromU8(files["design-profile.html"]), guidelines = strFromU8(files["guidelines.html"]), preflight = JSON.parse(strFromU8(files["preflight.json"])) as { status: string; checks: Array<{ id: string; status: string; details?: string[] }> }
    const parsedProfile = JSON.parse(profileJson) as { snapshot: DesignProfileSnapshot }
    const manifest = JSON.parse(strFromU8(files["manifest.json"])) as { designProfile?: { file: string; markdown: string; html: string; brandRevision: number; reviewedRevision?: number; draft: boolean } }
    expect(parsedProfile.snapshot).toEqual(designProfile)
    expect(manifest.designProfile).toEqual({ file: "design-profile.json", markdown: "DESIGN.md", html: "design-profile.html", brandRevision: 7, reviewedRevision: 7, draft: false })
    expect(markdown).toContain("Useful objects, made for everyday life\\.")
    expect(markdown).toContain("Client-authored decisions in this profile are authoritative")
    expect(markdown).toContain("Client approval:** Not recorded by this export")
    expect(profileHtml).toContain("Use the clear space defined by the client-supplied master.")
    expect(guidelines).toContain("Always use the complete signature on first contact.")
    expect(guidelines).toContain("Do not reproduce the lockup below 32 mm wide.")
    expect(guidelines).toContain("Never place the signature over photography.")
    expect(guidelines).not.toContain("Reserve at least one quarter of the symbol height on all sides.")
    expect(guidelines).not.toContain("Begin digital trials at 24 px symbol height")
    expect(guidelines).toContain("remains a one-quarter-symbol-height illustration")
    expect(guidelines.indexOf("Recorded profile decisions are the implementation source of truth")).toBeGreaterThan(-1)
    expect(guidelines.indexOf("Recorded profile decisions are the implementation source of truth")).toBeLessThan(guidelines.indexOf("SYSTEM RULES / COLOR"))
    expect(guidelines.match(/Recorded profile decisions are the implementation source of truth/g)).toHaveLength(1)
    expect(Object.keys(files).filter(path => ["DESIGN.md", "design-profile.json", "design-profile.html"].includes(path))).toHaveLength(3)
    expect(preflight.checks.find(check => check.id === "client-design-profile")?.status).toBe("warn")
    expect(preflight.checks.find(check => check.id === "profile-export-reconciliation")?.details).toEqual(expect.arrayContaining([expect.stringContaining("differs from exported brand name")]))
    expect(manifest).toHaveProperty("designProfile.brandRevision", 7)
    const tokens = JSON.parse(strFromU8(files["tokens.json"])) as { clearSpace: string; logoGuidance: { minimumSize: string; artworkReview: string } }
    expect(tokens.clearSpace).toBe("Use the clear space defined by the client-supplied master.")
    expect(tokens.logoGuidance.minimumSize).toBe("Do not reproduce the lockup below 32 mm wide.")
    expect(tokens.logoGuidance.artworkReview).toContain("not profile-adapted")
  })

  it("keeps blank profile logo rules unresolved instead of inheriting generated suggestions", async () => {
    const designProfile: DesignProfileSnapshot = { projectId: "project-atelier", brandName: "Atelier", brandRevision: 8, reviewedRevision: 8, draft: false, profile: emptyDesignProfile() }
    const files = await archiveFiles(buildIdentityKit(defaultIdentityRecipe("Atelier")), { ...VECTOR_EXPORT, designProfile })
    const guidelines = strFromU8(files["guidelines.html"])
    const tokens = JSON.parse(strFromU8(files["tokens.json"])) as { clearSpace: string; logoGuidance: { usage: string; clearSpace: string; minimumSize: string; restrictions: string } }

    expect(guidelines).not.toContain("Reserve at least one quarter of the symbol height on all sides.")
    expect(guidelines).not.toContain("Begin digital trials at 24 px symbol height")
    expect(guidelines).toContain("Unresolved: no client clear-space rule was recorded.")
    expect(guidelines).toContain("Unresolved: no client minimum-size rule was recorded.")
    expect(tokens.clearSpace).toBe("Unresolved; no client clear-space rule is recorded.")
    expect(tokens.logoGuidance.usage).toContain("Unresolved")
    expect(tokens.logoGuidance.minimumSize).toContain("Unresolved")
    expect(tokens.logoGuidance.restrictions).toContain("Unresolved")
  })

  it.each([false, true])("prints each recorded rule once in the signature chapter and preserves client text (original: %s)", async original => {
    const profile = emptyDesignProfile()
    profile.logo.usage = "Use the full lockup for R&D $& stores."
    profile.logo.clearSpace = "Retain 12 mm."
    profile.logo.minimumSize = "At least 32 mm."
    profile.logo.restrictions = "Avoid <outlined> variants."
    profile.strategy.positioning = "Reserve at least one quarter of the symbol height on all sides."
    const designProfile: DesignProfileSnapshot = { projectId: "project-atelier", brandName: "Atelier", brandRevision: 8, draft: true, profile }
    const kit = buildIdentityKit(defaultIdentityRecipe("Atelier"), original ? originalSource() : undefined)
    const files = await archiveFiles(kit, { ...VECTOR_EXPORT, designProfile })
    const html = strFromU8(files["guidelines.html"])
    const chapter = html.split("SYSTEM RULES / TYPE & SIGNATURE")[1].split("</section>")[0]
    for (const rule of ["Use the full lockup for R&amp;D $&amp; stores.", "Retain 12 mm.", "At least 32 mm.", "Avoid &lt;outlined&gt; variants."]) {
      expect(chapter.split(rule)).toHaveLength(2)
    }
    expect(chapter).not.toContain("24 px symbol height")
    expect(chapter).not.toContain("one quarter of the placed logo height")
    expect(html).toContain('<dd dir="auto">' + profile.strategy.positioning + "</dd>")
    expect(html).toContain('<article class="profile">')
    expect(html).toContain('</article><section class="page"><header><p>SYSTEM RULES / COLOR')
  })

  it("snapshots the profile revision before an asynchronous identity archive yields", async () => {
    const kit = buildIdentityKit(defaultIdentityRecipe("Atelier"))
    const profile = emptyDesignProfile()
    profile.strategy.positioning = "Original captured direction"
    const designProfile: DesignProfileSnapshot = { projectId: "project-atelier", brandName: "Atelier", brandRevision: 9, reviewedRevision: 9, draft: false, profile }
    const pending = exportIdentityKit(kit, undefined, { ...VECTOR_EXPORT, designProfile })
    designProfile.brandName = "Later edit"
    designProfile.profile.strategy.positioning = "Changed while exporting"
    const files = unzipSync(new Uint8Array(await (await pending).arrayBuffer()))
    const captured = JSON.parse(strFromU8(files["design-profile.json"])) as { snapshot: DesignProfileSnapshot }
    expect(captured.snapshot.brandName).toBe("Atelier")
    expect(captured.snapshot.profile.strategy.positioning).toBe("Original captured direction")
  })

  it("preserves byte-exact supplied originals and keeps source edits out of an export in progress", async () => {
    const source = originalSource(), originalBytes = source.bytes?.slice()
    const kit = buildIdentityKit(defaultIdentityRecipe("Supplied"), source)
    expect(kit.logos.map(item => item.id)).toEqual(["logo-paper", "logo-ink", "logo-accent"])
    for (const scene of [...kit.scenes, ...kit.logos]) {
      expect(scene.svg).toContain('data-identity-asset="original"')
      expect(scene.svg).not.toContain("data-identity-mark=")
    }
    if (source.bytes) source.bytes[0] = 0
    expect(kit.originalLogo?.bytes).toEqual(originalBytes)
    const originalFace = kit.mockups[0].faces[0].svg, originalQuad = kit.mockups[0].faces[0].quad.map(point => [...point])
    const pending = exportIdentityKit(kit, undefined, VECTOR_EXPORT)
    if (kit.originalLogo?.bytes) kit.originalLogo.bytes[0] = 0
    kit.recipe.name = "Changed after export started"
    kit.mockups[0].faces[0].svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>Later edit</text></svg>'
    Object.defineProperty(kit.mockups[0].faces[0].quad[0], "0", { value: -999 })
    const archive = await pending, files = unzipSync(new Uint8Array(await archive.arrayBuffer()))
    expect(files["originals/original-logo.svg"]).toEqual(originalBytes)
    expect(JSON.parse(strFromU8(files["recipe.json"])).name).toBe("Supplied")
    expect(strFromU8(files["guidelines.html"])).toContain("not recolored signature variants")
    expect(Object.keys(files)).not.toContain("../My exact logo.svg")
    expect(strFromU8(files[`mockups/artwork/${kit.mockups[0].id}-front.svg`])).toBe(originalFace)
    const manifest = JSON.parse(strFromU8(files["manifest.json"])) as { photographicApplications: { faces: { quad: number[][] }[] }[] }
    expect(manifest.photographicApplications[0].faces[0].quad).toEqual(originalQuad)
  })

  it("keeps real recipe copy editable on each photographic artwork face", () => {
    const recipe = { ...defaultIdentityRecipe("Morrow & Grain"), tagline: "Slow mornings, well made.", industry: "Stone-milled bakery", headline: "Bread worth gathering for" }
    const kit = buildIdentityKit(recipe)
    const signboard = kit.mockups.find(item => item.id === "signboard")
    const carton = kit.mockups.find(item => item.id === "shipping-box")
    expect(signboard?.faces).toHaveLength(1)
    expect(carton?.faces.map(face => face.id)).toEqual(["top", "front", "side"])
    const top = carton?.faces.find(face => face.id === "top"), front = carton?.faces.find(face => face.id === "front"), side = carton?.faces.find(face => face.id === "side")
    for (const face of [...(signboard?.faces ?? []), ...(top ? [top] : [])]) {
      expect(liveText(face.svg)).toContain("Morrow &amp; Grain")
      expect(liveText(face.svg)).toContain("Slow mornings, well made.")
      expect(liveText(face.svg)).toContain("Stone-milled bakery")
    }
    expect(liveText(front?.svg ?? "")).toContain("Morrow &amp; Grain")
    expect(liveText(front?.svg ?? "")).toContain("Bread worth gathering for")
    expect(liveText(side?.svg ?? "")).toContain("Slow mornings, well made.")
    expect(carton?.faces.every(face => /<text\b/.test(face.svg))).toBe(true)
  })

  it("embeds supplied logo bytes in face artwork and preserves the source separately", async () => {
    const source = originalSource(), expected = source.bytes?.slice()
    const kit = buildIdentityKit(defaultIdentityRecipe("Face Logo"), source)
    for (const mockup of kit.mockups) for (const face of mockup.faces) {
      expect(face.svg).toContain('id="identity-original"')
      expect(face.svg).toContain('data:image/svg+xml;charset=utf-8,')
      const embedded = face.svg.match(/<image href="data:image\/svg\+xml;charset=utf-8,([^"]+)"/)
      expect(embedded).not.toBeNull()
      expect(strToU8(decodeURIComponent(embedded?.[1] ?? ""))).toEqual(expected)
    }
    const files = await archiveFiles(kit)
    expect(files["originals/original-logo.svg"]).toEqual(expected)
    for (const mockup of kit.mockups) for (const face of mockup.faces) {
      expect(strFromU8(files[`mockups/artwork/${mockup.id}-${face.id}.svg`])).toBe(face.svg)
    }
  })

  it("rejects altered mockup plate paths and invalid photographic dimensions", async () => {
    const kit = buildIdentityKit(defaultIdentityRecipe()), mockup = kit.mockups[0]
    const remotePlate: IdentityMockup = { ...mockup, imagePath: "https://example.com/plate.png" }
    await expect(renderIdentityMockupPng(remotePlate)).rejects.toThrow("unsupported photographic application")
    const corruptDimensions: IdentityMockup = { ...mockup, width: 1599 }
    await expect(renderIdentityMockupPng(corruptDimensions)).rejects.toThrow("unsupported photographic application")
    const corruptFace: IdentityMockup = { ...mockup, faces: mockup.faces.map(face => ({ ...face, height: 0 })) }
    await expect(renderIdentityMockupPng(corruptFace)).rejects.toThrow("invalid or remote content")
    const remoteFace: IdentityMockup = { ...mockup, faces: mockup.faces.map(face => ({ ...face, svg: face.svg.replace("<g font-family", '<image href="https://example.com/x.png"/><g font-family') })) }
    await expect(renderIdentityMockupPng(remoteFace)).rejects.toThrow("invalid or remote content")
    for (const invalid of [remotePlate, corruptDimensions]) {
      await expect(exportIdentityKit({ ...kit, mockups: [invalid] }, undefined, VECTOR_EXPORT)).rejects.toThrow("unsupported photographic application")
    }
    for (const invalid of [corruptFace, remoteFace]) {
      await expect(exportIdentityKit({ ...kit, mockups: [invalid] }, undefined, VECTOR_EXPORT)).rejects.toThrow("invalid or remote content")
    }
  })

  it("checks mockup rendering cancellation before browser-only image work", async () => {
    const mockup = buildIdentityKit(defaultIdentityRecipe()).mockups[0]
    await expect(renderIdentityMockupPng(mockup)).rejects.toThrow("browser image renderer")
    await expect(exportIdentityKit(buildIdentityKit(defaultIdentityRecipe()))).rejects.toThrow("browser image renderer")
    const controller = new AbortController()
    controller.abort()
    await expect(renderIdentityMockupPng(mockup, controller.signal)).rejects.toMatchObject({ name: "AbortError" })
  })

  it("includes supplied application artwork intact in a gallery and preserves its exact originals", async () => {
    const first = { ...originalSource(), name: "Campaign mockup.svg" }, second = { ...originalSource(), name: "../../Stationery original.svg" }
    const expected = first.bytes?.slice()
    const kit = buildIdentityKit(defaultIdentityRecipe("Applications"), undefined, [first, second])
    expect(kit.scenes).toHaveLength(7)
    const gallery = kit.scenes[6]
    expect(gallery.id).toBe("07-application-gallery")
    expect(gallery.svg.match(/data-identity-asset="application"/g)).toHaveLength(2)
    expect(gallery.svg).toContain('preserveAspectRatio="xMidYMid meet"')
    expect(gallery.svg).not.toContain('data-identity-mark=')
    if (first.bytes) first.bytes[0] = 0
    expect(kit.applications?.[0].bytes).toEqual(expected)
    const files = await archiveFiles(kit)
    expect(files["originals/application-01.svg"]).toEqual(expected)
    expect(files["originals/application-02.svg"]).toEqual(expected)
    expect(files["scenes/07-application-gallery.svg"]).toBeDefined()
    const manifest = JSON.parse(strFromU8(files["manifest.json"])) as { applications: { filename: string; originalName: string }[]; imageTreatment: string }
    expect(manifest.applications.map(item => item.filename)).toEqual(["originals/application-01.svg", "originals/application-02.svg"])
    expect(manifest.applications[1].originalName).toBe("../../Stationery original.svg")
    expect(manifest.imageTreatment).toContain("supplied application artwork")
    expect(strFromU8(files["guidelines.html"])).toContain('src="scenes/07-application-gallery.svg"')
    expect(() => buildIdentityKit(defaultIdentityRecipe(), undefined, Array.from({ length: 7 }, () => second))).toThrow("up to six")
    expect(() => buildIdentityKit(defaultIdentityRecipe(), undefined, [{ ...second, bytes: new Uint8Array([0]) }])).toThrow("do not match")
  })
  it("rejects blank names, invalid palettes and inconsistent or remote logo sources", () => {
    expect(() => buildIdentityKit({ ...defaultIdentityRecipe(), name: " \n " })).toThrow("brand name")
    expect(() => buildIdentityKit({ ...defaultIdentityRecipe(), ink: "red" })).toThrow()
    const source = originalSource()
    expect(() => buildIdentityKit(defaultIdentityRecipe(), { ...source, dataUrl: "https://example.com/logo.svg" })).toThrow("embedded")
    expect(() => buildIdentityKit(defaultIdentityRecipe(), { ...source, mime: "image/png" })).toThrow("embedded")
    expect(() => buildIdentityKit(defaultIdentityRecipe(), { ...source, bytes: new Uint8Array([1, 2]) })).toThrow("do not match")
    expect(() => buildIdentityKit(defaultIdentityRecipe(), { ...source, bytes: undefined, dataUrl: "data:image/svg+xml;base64,!!!!" })).toThrow("could not be read")
    expect(() => buildIdentityKit(defaultIdentityRecipe(), { ...source, bytes: undefined, dataUrl: "data:image/svg+xml," })).toThrow("non-empty")
  })

  it("rejects path traversal and supports cancellation before and during export", async () => {
    const invalid = buildIdentityKit(defaultIdentityRecipe())
    invalid.scenes[0].filename = "../outside.svg"
    await expect(exportIdentityKit(invalid, undefined, VECTOR_EXPORT)).rejects.toThrow("invalid scene filename")
    const controller = new AbortController()
    controller.abort()
    await expect(exportIdentityKit(buildIdentityKit(defaultIdentityRecipe()), controller.signal, VECTOR_EXPORT)).rejects.toMatchObject({ name: "AbortError" })
    const active = new AbortController(), pending = exportIdentityKit(buildIdentityKit(defaultIdentityRecipe()), active.signal, VECTOR_EXPORT)
    active.abort()
    await expect(pending).rejects.toMatchObject({ name: "AbortError" })
  })

  it("reports the browser renderer boundary and cancellation for PNG output", async () => {
    const scene = buildIdentityKit(defaultIdentityRecipe()).scenes[0]
    await expect(renderIdentityScenePng(scene)).rejects.toThrow("browser image renderer")
    const controller = new AbortController()
    controller.abort()
    await expect(renderIdentityScenePng(scene, controller.signal)).rejects.toMatchObject({ name: "AbortError" })
  })
})
