import { describe, expect, it, vi } from "vitest"
import { strFromU8, unzipSync } from "fflate"
import { buildIdentityKit, defaultIdentityRecipe, exportIdentityKit, type IdentityKit, type IdentityScene } from "../src/lib/brand-identity-kit"
import { patchIdentityCanvasElement, resetIdentityCanvasElement, type IdentityCanvasElement } from "../src/lib/brand-identity-canvas"
import { buildIdentityPreflight, type IdentityPreflightReport } from "../src/lib/brand-identity-preflight"
import type { LocalMockupScene } from "../src/lib/brand-mockup-scene-library"

interface TextFit { fontSize: number; lineCount: number; lineBoxHeight: number; availableHeight: number; fitsHeight: boolean }
type FittedElement = IdentityCanvasElement & { textFit?: TextFit }

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Expected fitted identity text.")
  return value
}
function pages(kit: IdentityKit): IdentityScene[] {
  return [...kit.scenes, ...kit.logos, ...kit.mockups.flatMap(mockup => mockup.faces.map(face => ({ ...face, id: face.canvasId, filename: `${face.canvasId}.svg`, description: face.title })))]
}
function fit(element: IdentityCanvasElement): TextFit {
  expect((element as FittedElement).textFit, `${element.id} fit metadata`).toBeDefined()
  return required((element as FittedElement).textFit)
}
function group(svg: string, elementId: string): string {
  return required(svg.split(`data-identity-element="${elementId}"`)[1]).split("</g>")[0]
}
function spans(svg: string, elementId: string): string[] {
  return [...group(svg, elementId).matchAll(/<tspan\b[^>]*>([^<]*)<\/tspan>/gu)].map(([, value]) => value)
}
function fitting(kit: IdentityKit) {
  const check = buildIdentityPreflight(kit).checks.find(item => item.id === "typography-fitting")
  expect(check, "Expected a separate typography-fitting check.").toBeDefined()
  return required(check)
}
function isolatedText(fontSize = 20, textFit: TextFit | null = { fontSize: 20, lineCount: 1, lineBoxHeight: 26, availableHeight: 26, fitsHeight: true }): IdentityKit {
  const kit = buildIdentityKit(defaultIdentityRecipe("FORMA")), page = kit.scenes[0]
  const source = required(page.elements.find(element => element.kind === "text" && element.text === "01 / Ink"))
  const element: FittedElement = { ...source, fontSize, ...(textFit ? { textFit } : {}) }
  if (!textFit) delete element.textFit
  return { ...kit, scenes: [{ ...page, elements: [element] }], logos: [], mockups: [] }
}

describe("derived identity text fitting", () => {
  it.each(["classic", "directional"] as const)("reports the emitted size and line boxes for every top-level %s text node", layoutVersion => {
    const kit = buildIdentityKit({ ...defaultIdentityRecipe("FORMA"), layoutVersion })
    let measured = 0
    for (const page of pages(kit)) for (const element of page.elements) {
      if (element.kind !== "text" || !element.text?.trim()) continue
      const actual = fit(element), body = group(page.svg, element.id)
      const emittedSize = Number(required(body.match(/font-size="([^"]+)"/u)?.[1]))
      const emittedHeight = Number(required(body.match(/data-identity-text-box="[^"]* ([^ "]+)"/u)?.[1]))
      expect(actual.fontSize).toBe(emittedSize)
      expect(actual.lineCount).toBe(spans(page.svg, element.id).length)
      expect(actual.availableHeight).toBe(emittedHeight)
      expect(Number((actual.lineBoxHeight / actual.lineCount / 1.3).toFixed(2))).toBe(actual.fontSize)
      expect(actual.fitsHeight).toBe(actual.lineBoxHeight <= actual.availableHeight)
      expect(actual.fontSize).toBeGreaterThanOrEqual(0)
      expect(actual.fontSize).toBeLessThanOrEqual(required(element.fontSize) + .005)
      measured += 1
    }
    expect(measured).toBeGreaterThan(40)
  })

  it("exposes the 2000-character label shrink without changing nominal size or losing copy", () => {
    const first = buildIdentityKit(defaultIdentityRecipe("FORMA")), page = first.scenes[0]
    const target = required(page.elements.find(element => element.text === "01 / Ink"))
    const edited = buildIdentityKit(patchIdentityCanvasElement(first.recipe, page.id, target.id, { text: "W".repeat(2000) }))
    const element = required(edited.scenes[0].elements.find(item => item.id === target.id)), actual = fit(element)
    expect(element.fontSize).toBe(13)
    expect(actual).toMatchObject({ fontSize: .61, lineCount: 20, availableHeight: target.height, fitsHeight: true })
    expect(actual.lineBoxHeight).toBeLessThanOrEqual(target.height)
    expect(spans(edited.scenes[0].svg, element.id).join("")).toBe("W".repeat(2000))
    expect(fitting(edited)).toMatchObject({ category: "typography", status: "warn" })
    const detail = required(fitting(edited).details?.find(item => item.includes(target.id)))
    expect(detail).toContain(page.id)
    expect(detail).toContain(page.title)
    expect(detail).toContain(target.label)
    expect(detail).toContain("0.61")
    expect(detail).toContain("13")
  })

  it.each([
    ["Han", "未来設計".repeat(70)],
    ["Arabic", "مرحبا".repeat(60)],
    ["combining marks", "e\u0301".repeat(150)],
    ["emoji ZWJ", "👩‍🚀".repeat(70)],
  ])("reports the actual wrapped %s text without splitting or discarding its source", (_script, value) => {
    const first = buildIdentityKit(defaultIdentityRecipe("FORMA")), page = first.scenes[0]
    const target = required(page.elements.find(element => element.text === "01 / Ink"))
    const edited = buildIdentityKit(patchIdentityCanvasElement(first.recipe, page.id, target.id, { text: value }))
    const element = required(edited.scenes[0].elements.find(item => item.id === target.id))
    expect(element.text).toBe(value)
    const renderedLines = spans(edited.scenes[0].svg, element.id)
    expect(renderedLines.join("")).toBe(value)
    expect(fit(element).lineCount).toBe(renderedLines.length)
    if (_script === "combining marks") expect(renderedLines.every(line => /^(?:e\u0301)*$/u.test(line))).toBe(true)
    if (_script === "emoji ZWJ") expect(renderedLines.every(line => /^(?:👩‍🚀)*$/u.test(line))).toBe(true)
    expect(group(edited.scenes[0].svg, element.id)).toContain(`font-size="${fit(element).fontSize.toFixed(2)}"`)
    if (_script === "Arabic") expect(group(edited.scenes[0].svg, element.id)).toContain('direction="rtl"')
  })

  it("counts internal blank paragraphs and retains the rendered XML repair behavior", () => {
    const first = buildIdentityKit(defaultIdentityRecipe("FORMA")), page = first.scenes[0]
    const target = required(page.elements.find(element => element.text === "01 / Ink"))
    const value = "  A\r\n\r\nB\u0000\uD800 <HQ> &  "
    const edited = buildIdentityKit(patchIdentityCanvasElement(first.recipe, page.id, target.id, { text: value }))
    const element = required(edited.scenes[0].elements.find(item => item.id === target.id))
    expect(spans(edited.scenes[0].svg, element.id)).toEqual(["A", "", "B� &lt;HQ&gt; &amp;"])
    expect(fit(element).lineCount).toBe(3)
    expect(element.text).toBe(value)
  })

  it("measures logo text and shallow mockup-face text under their own canvas addresses", () => {
    const first = buildIdentityKit(defaultIdentityRecipe("FORMA"))
    const logo = first.logos[0], face = required(first.mockups.find(item => item.id === "shipping-box")?.faces.find(item => item.id === "front"))
    const targets = [
      { page: logo, id: logo.id, element: required(logo.elements.find(element => element.kind === "text")) },
      { page: face, id: face.canvasId, element: required(face.elements.find(element => element.kind === "text")) },
    ]
    let recipe = first.recipe
    for (const target of targets) recipe = patchIdentityCanvasElement(recipe, target.id, target.element.id, { text: "W".repeat(2000) })
    const edited = buildIdentityKit(recipe), check = fitting(edited)
    expect(check.status).toBe("warn")
    expect(check.targets).toEqual(targets.map(target => ({ canvasId: target.id, elementId: target.element.id, label: `${target.page.title} · ${target.element.label}`, hint: expect.any(String) })))
    for (const target of targets) {
      const page = required(pages(edited).find(item => item.id === target.id)), element = required(page.elements.find(item => item.id === target.element.id))
      expect(fit(element).fontSize).toBeLessThan(required(element.fontSize) / 2)
      expect(required(check.details?.find(item => item.includes(target.id) && item.includes(element.id)))).toContain(target.page.title)
    }
  })

  it("measures normalized local mockup faces through the same renderer", () => {
    const local: LocalMockupScene = {
      id: "text-fit-local", title: "Supplied card", category: "business-cards", sourceArchive: "Cards.zip", sourceArchiveSha256: "a".repeat(64),
      sourcePsd: "Card.psd", sourcePsdSha256: "b".repeat(64), width: 100, height: 100, plate: { file: "plate.png", sha256: "c".repeat(64) },
      faces: [{ id: "front", title: "Card front", width: 6000, height: 4000, quad: [[0, 0], [100, 0], [100, 100], [0, 100]], mask: { file: "mask.png", sha256: "d".repeat(64) }, blend: "multiply" }],
    }
    const first = buildIdentityKit(defaultIdentityRecipe("FORMA"), undefined, [], undefined, undefined, {}, [local])
    const face = required(first.mockups.find(item => item.localSceneId === local.id)?.faces[0])
    const target = required(face.elements.find(element => element.kind === "text" && element.text === first.recipe.tagline))
    const edited = buildIdentityKit(patchIdentityCanvasElement(first.recipe, face.canvasId, target.id, { text: "W".repeat(2000) }), undefined, [], undefined, undefined, {}, [local])
    const output = required(edited.mockups.find(item => item.localSceneId === local.id)?.faces[0]), element = required(output.elements.find(item => item.id === target.id))
    expect(output.width).toBe(2000)
    expect(fit(element).fontSize).toBe(Number(required(group(output.svg, element.id).match(/font-size="([^"]+)"/u)?.[1])))
    expect(required(fitting(edited).details?.find(item => item.includes(face.canvasId)))).toContain(face.title)
  })

  it.each([.1, .5, 1, 5])("keeps base text fit independent of intentional outer scale %s", scale => {
    const first = buildIdentityKit(defaultIdentityRecipe("FORMA")), page = first.scenes[0]
    const target = required(page.elements.find(element => element.text === "01 / Ink"))
    const copy = patchIdentityCanvasElement(first.recipe, page.id, target.id, { text: "W".repeat(2000) })
    const plain = buildIdentityKit(copy), scaled = buildIdentityKit(patchIdentityCanvasElement(copy, page.id, target.id, { scale, dx: 12 }))
    const before = required(plain.scenes[0].elements.find(element => element.id === target.id)), after = required(scaled.scenes[0].elements.find(element => element.id === target.id))
    expect(fit(after)).toEqual(fit(before))
    expect(fitting(scaled).status).toBe("warn")
  })

  it("restores exact original text SVG and fit when one edited element is reset", () => {
    const first = buildIdentityKit(defaultIdentityRecipe("FORMA")), page = first.scenes[0]
    const target = required(page.elements.find(element => element.text === "01 / Ink"))
    const recipe = patchIdentityCanvasElement(first.recipe, page.id, target.id, { text: "W".repeat(2000), scale: .5 })
    const restored = buildIdentityKit(resetIdentityCanvasElement(recipe, page.id, target.id))
    expect(restored.recipe).toEqual(first.recipe)
    expect(restored.scenes[0].svg).toBe(page.svg)
    expect(fit(required(restored.scenes[0].elements.find(element => element.id === target.id)))).toEqual(fit(target))
  })

  it("keeps nested monogram text atomic and does not invent editable text measurements for artwork", () => {
    const kit = buildIdentityKit({ ...defaultIdentityRecipe("Élan"), mark: "monogram" })
    const symbol = kit.logos[1]
    expect(symbol.svg).toContain("<text")
    expect(symbol.elements).toHaveLength(1)
    expect(symbol.elements[0].kind).toBe("artwork")
    expect((symbol.elements[0] as FittedElement).textFit).toBeUndefined()
    const check = fitting({ ...kit, scenes: [], logos: [symbol], mockups: [] })
    expect(check.evidence).toMatch(/top.level|editable|nested|artwork/iu)
  })
})

describe("nonblocking relative text-fit review", () => {
  it.each([10, 10.01, 20])("passes an emitted size %s at or above half the nominal size", fontSize => {
    expect(fitting(isolatedText(20, { fontSize, lineCount: 1, lineBoxHeight: fontSize * 1.3, availableHeight: 26, fitsHeight: true })).status).toBe("pass")
  })

  it("warns below half size even without a canvas edit and retains the policy's scope", () => {
    const check = fitting(isolatedText(20, { fontSize: 9.99, lineCount: 1, lineBoxHeight: 12.987, availableHeight: 26, fitsHeight: true }))
    expect(check.status).toBe("warn")
    expect(check.evidence).toMatch(/legibility|readability|print|physical|destination/iu)
  })

  it("uses a relative rule instead of an absolute pixel-size floor", () => {
    expect(fitting(isolatedText(1, { fontSize: 1, lineCount: 1, lineBoxHeight: 1.3, availableHeight: 1.3, fitsHeight: true })).status).toBe("pass")
    expect(fitting(isolatedText(100, { fontSize: 40, lineCount: 1, lineBoxHeight: 52, availableHeight: 130, fitsHeight: true })).status).toBe("warn")
  })

  it("warns about residual line-box height overflow even at the nominal size", () => {
    const check = fitting(isolatedText(20, { fontSize: 20, lineCount: 2, lineBoxHeight: 52, availableHeight: 26, fitsHeight: false }))
    expect(check.status).toBe("warn")
    expect(`${check.summary} ${check.details?.join(" ")}`).toMatch(/height|overflow|fit/iu)
  })

  it("does not automatically pass visible nonempty text with missing metadata", () => {
    const check = fitting(isolatedText(20, null))
    expect(check.status).toBe("unmeasured")
    expect(`${check.summary} ${check.evidence}`).toMatch(/unmeasured|unavailable|missing|not measured/iu)
  })

  it.each([
    [20, "unmeasured"],
    [9.99, "warn"],
  ] as const)("keeps incomplete measurements visible when another text node fits at %s", (fontSize, status) => {
    const kit = isolatedText(20, { fontSize, lineCount: 1, lineBoxHeight: fontSize * 1.3, availableHeight: 26, fitsHeight: true })
    const missing = { ...kit.scenes[0].elements[0], id: "unmeasured-text", label: "Unmeasured copy" }
    delete missing.textFit
    kit.scenes[0].elements.push(missing)
    const check = fitting(kit)
    expect(check.status).toBe(status)
    expect(check.details?.some(item => item.includes(missing.id) && /unmeasured/iu.test(item))).toBe(true)
    expect(check.summary).toMatch(/unavailable|no fitted.size measurement/iu)
    if (status === "warn") expect(check.details?.some(item => item.includes(kit.scenes[0].elements[0].id) && item.includes("9.99"))).toBe(true)
  })

  it.each(["hidden", "empty"] as const)("excludes %s text from shrink and missing-metadata warnings", kind => {
    const kit = isolatedText(20, null), element = kit.scenes[0].elements[0]
    if (kind === "hidden") element.hidden = true
    else element.text = " \n\t "
    expect(fitting(kit).status).toBe("pass")
    expect(fitting(kit).details || []).toHaveLength(0)
  })

  it("excludes actual hidden, whitespace-edited and controls-only text while keeping them addressable", () => {
    const first = buildIdentityKit(defaultIdentityRecipe("FORMA")), page = first.scenes[0]
    const target = required(page.elements.find(element => element.text === "01 / Ink"))
    for (const patch of [{ text: "W".repeat(2000), hidden: true }, { text: " \n\t " }, { text: "\u0000\u000B\u007F\uFFFE\uFFFF" }]) {
      const edited = buildIdentityKit(patchIdentityCanvasElement(first.recipe, page.id, target.id, patch))
      const element = required(edited.scenes[0].elements.find(element => element.id === target.id))
      if (!patch.hidden) {
        expect((element as FittedElement).textFit).toBeUndefined()
        expect(group(edited.scenes[0].svg, element.id)).not.toContain("<text")
      }
      expect((fitting(edited).details || []).some(item => item.includes(target.id))).toBe(false)
    }
  })

  it("ignores inactive reference and stale edit addresses while preserving the saved copy", () => {
    const first = buildIdentityKit({ ...defaultIdentityRecipe("FORMA"), referenceTemplateId: "serro" })
    const page = required(first.scenes.find(item => item.id === "reference-serro")), target = required(page.elements.find(item => item.kind === "text"))
    let recipe = patchIdentityCanvasElement(first.recipe, page.id, target.id, { text: "W".repeat(2000) })
    recipe = patchIdentityCanvasElement(recipe, "stale-page", "stale-element", { text: "W".repeat(2000) })
    const inactive = buildIdentityKit({ ...recipe, referenceTemplateId: undefined })
    expect(inactive.recipe.canvasEdits).toEqual(recipe.canvasEdits)
    const details = fitting(inactive).details || []
    expect(details.some(item => item.includes(page.id) || item.includes("stale-page"))).toBe(false)
    expect(buildIdentityPreflight(inactive).checks.find(item => item.id === "canvas-edit-integrity")?.status).toBe("warn")
  })

  it("exports exact SVG and recipe with matching fit metadata, warning JSON and escaped HTML", async () => {
    const first = buildIdentityKit(defaultIdentityRecipe("Canvas & Orbit <HQ>")), page = first.scenes[0]
    const target = required(page.elements.find(element => element.text === "01 / Ink"))
    const recipe = patchIdentityCanvasElement(first.recipe, page.id, target.id, { text: "W".repeat(2000) })
    const edited = buildIdentityKit(recipe), expected = fitting(edited), before = JSON.stringify(edited)
    const archive = await exportIdentityKit(edited, undefined, { renderPhotographicApplications: false })
    const files = unzipSync(new Uint8Array(await archive.arrayBuffer()))
    const manifest = JSON.parse(strFromU8(required(files["manifest.json"]))) as { scenes: Array<{ id: string; elements: FittedElement[] }> }
    const archived = required(manifest.scenes.find(scene => scene.id === page.id)?.elements.find(element => element.id === target.id))
    expect(archived.textFit).toEqual(fit(required(edited.scenes[0].elements.find(element => element.id === target.id))))
    const archivedRecipe: unknown = JSON.parse(strFromU8(required(files["recipe.json"])))
    expect(archivedRecipe).toEqual(recipe)
    expect(strFromU8(required(files[`scenes/${page.filename}`]))).toBe(edited.scenes[0].svg)
    const report = JSON.parse(strFromU8(required(files["preflight.json"]))) as IdentityPreflightReport
    expect(report.checks.find(check => check.id === "typography-fitting")).toEqual(expected)
    const html = strFromU8(required(files["preflight.html"]))
    expect(html).toContain("Canvas &amp; Orbit &lt;HQ&gt;")
    expect(html).not.toContain("<HQ>")
    expect(html).toContain(expected.title)
    expect(html).toContain("0.61")
    expect(JSON.stringify(edited)).toBe(before)
  })

  it("snapshots scene, logo and mockup-face fit metadata before photographic rendering yields", async () => {
    const first = buildIdentityKit(defaultIdentityRecipe("FORMA")), page = first.scenes[0]
    const target = required(page.elements.find(element => element.text === "01 / Ink"))
    const kit = buildIdentityKit(patchIdentityCanvasElement(first.recipe, page.id, target.id, { text: "W".repeat(2000) }))
    const sceneText = required(kit.scenes[0].elements.find(element => element.id === target.id))
    const logo = kit.logos[0], logoText = required(logo.elements.find(element => element.kind === "text"))
    const mockup = kit.mockups[0], face = mockup.faces[0], faceText = required(face.elements.find(element => element.kind === "text"))
    const originals = [sceneText, logoText, faceText].map(element => ({ ...fit(element) }))
    const expectedCheck = fitting(kit), originalLogoSvg = logo.svg, originalFaceSvg = face.svg
    // This controlled photo marker uses the existing image decode await without
    // requiring a real browser, photograph, or network request in a unit test.
    kit.scenes[0].svg = kit.scenes[0].svg.replace("<svg ", '<svg data-reference-mockup="snapshot-test" ')
    let releaseDecode: (() => void) | undefined, decoding = false
    const decode = new Promise<void>(resolve => { releaseDecode = resolve })
    vi.stubGlobal("Image", class { src = ""; decode() { decoding = true; return decode } })
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: () => undefined }), toBlob: (callback: BlobCallback) => callback(new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" })) }) })
    try {
      const pending = exportIdentityKit(kit, undefined, { renderPhotographicApplications: false })
      expect(decoding).toBe(true)
      for (const element of [sceneText, logoText, faceText]) Object.assign(fit(element), { fontSize: 999, lineCount: 999, lineBoxHeight: 999, availableHeight: 1, fitsHeight: false })
      required(releaseDecode)()
      const files = unzipSync(new Uint8Array(await (await pending).arrayBuffer()))
      const manifest = JSON.parse(strFromU8(required(files["manifest.json"]))) as {
        scenes: Array<{ id: string; elements: FittedElement[] }>
        logos: Array<{ id: string; elements: FittedElement[] }>
        photographicApplications: Array<{ id: string; faces: Array<{ canvasId: string; elements: FittedElement[] }> }>
      }
      const captured = [
        required(manifest.scenes.find(item => item.id === page.id)?.elements.find(element => element.id === sceneText.id)),
        required(manifest.logos.find(item => item.id === logo.id)?.elements.find(element => element.id === logoText.id)),
        required(manifest.photographicApplications.find(item => item.id === mockup.id)?.faces.find(item => item.canvasId === face.canvasId)?.elements.find(element => element.id === faceText.id)),
      ]
      expect(captured.map(element => element.textFit)).toEqual(originals)
      expect(strFromU8(required(files[`logos/${logo.filename}`]))).toBe(originalLogoSvg)
      expect(strFromU8(required(files[`mockups/artwork/${mockup.id}-${face.id}.svg`]))).toBe(originalFaceSvg)
      const report = JSON.parse(strFromU8(required(files["preflight.json"]))) as IdentityPreflightReport
      expect(report.checks.find(check => check.id === "typography-fitting")).toEqual(expectedCheck)
      expect(fit(sceneText).fontSize).toBe(999)
    } finally {
      releaseDecode?.()
      vi.unstubAllGlobals()
    }
  })
})
