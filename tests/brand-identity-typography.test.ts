import { readFileSync } from "node:fs"
import { afterEach, describe, expect, it, vi } from "vitest"
import { strFromU8, unzipSync } from "fflate"
import { newBrandBoard, type BrandBoardAsset } from "../src/lib/brand-board"
import { IdentityTypography } from "../src/lib/brand-identity-typography"
import { buildIdentityKit, defaultIdentityRecipe, exportIdentityKit, identityTypographyIssues } from "../src/lib/brand-identity-kit"
import { FONT_LIBRARY_COMMIT } from "../src/lib/font-library"
import { patchIdentityCanvasElement } from "../src/lib/brand-identity-canvas"

const hash = async (bytes: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice().buffer))].map(value => value.toString(16).padStart(2, "0")).join("")
async function fixture(ready = true) {
  const bytes = new Uint8Array(readFileSync(new URL("../src/assets/fonts/ArchivoBlack-Regular.ttf", import.meta.url)))
  const licenseBytes = new Uint8Array(readFileSync(new URL("../src/assets/fonts/ArchivoBlack-OFL.txt", import.meta.url)))
  const asset: BrandBoardAsset = { id: crypto.randomUUID(), name: "ArchivoBlack-Regular.ttf", mime: "font/ttf", bytes: bytes.length, sha256: await hash(bytes), license: { spdx: "OFL-1.1", text: new TextDecoder().decode(licenseBytes), sha256: await hash(licenseBytes), sourceUrl: `https://github.com/google/fonts/tree/${FONT_LIBRARY_COMMIT}/ofl/archivoblack`, commit: FONT_LIBRARY_COMMIT } }
  const board = { ...newBrandBoard("typography-owner"), font: "custom" as const, customFont: asset, layout: "portrait" as const, supportingFont: { ...asset, id: crypto.randomUUID() } }
  const loader = async () => new Blob([bytes], { type: asset.mime })
  const session = await IdentityTypography.prepare(board, loader, new AbortController().signal)
  // Unit scene assertions use the deterministic no-document measurer. Browser
  // acceptance loads real faces; lifecycle cases below keep the actual getter.
  if (ready) vi.spyOn(session, "ready", "get").mockReturnValue(true)
  return { bytes, licenseBytes, board, loader, session }
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers() })

describe("one licensed typography session across the identity handoff", () => {
  it("preserves selected role originals, license hashes, exact embedded bytes and true static weight", async () => {
    const { session, bytes, licenseBytes } = await fixture()
    expect(session.fonts.map(font => font.role)).toEqual(["primary", "supporting"])
    expect(session.fonts.every(font => font.weightRange[0] === 400 && font.weightRange[1] === 400 && font.style === "normal")).toBe(true)
    expect(session.embeddedCss).toContain(Buffer.from(bytes).toString("base64"))
    expect(session.resolve(session.font("primary")!.cssFamily, 700)).toEqual({ weight: 400, style: "normal" })
    const files = session.archiveFiles()
    expect(files["fonts/primary.ttf"]).toEqual(bytes)
    expect(files["licenses/primary-OFL.txt"]).toEqual(licenseBytes)
    files["fonts/primary.ttf"][0] ^= 1
    expect(session.archiveFiles()["fonts/primary.ttf"]).toEqual(bytes)
    expect(Object.isFrozen(session.fonts)).toBe(true)
    expect(Object.isFrozen(session.fonts[0].weightRange)).toBe(true)
  })
  it("uses the selected roles on every scene, signature and photographic artwork face", async () => {
    const { session } = await fixture()
    const recipe = { ...defaultIdentityRecipe("Élan français"), fontSource: "board" as const }
    const kit = buildIdentityKit(recipe, undefined, [], session)
    expect(identityTypographyIssues(kit)).toEqual([])
    for (const scene of [...kit.scenes, ...kit.logos, ...kit.mockups.flatMap(item => item.faces)]) {
      expect(scene.svg).toContain(session.embeddedCss)
      expect(scene.svg).toContain(session.font("primary")!.family)
      const primaryTexts = [...scene.svg.matchAll(/<text\b[^>]*font-family="([^"]+)"[^>]*font-weight="([^"]+)"/g)].filter(([, family]) => family.includes(session.font("primary")!.family))
      expect(primaryTexts.every(([, , weight]) => weight === "400")).toBe(true)
      expect(scene.svg).not.toContain("AVAILABLE / 700")
    }
    const files = unzipSync(new Uint8Array(await (await exportIdentityKit(kit, undefined, { renderPhotographicApplications: false })).arrayBuffer()))
    const manifest = JSON.parse(strFromU8(files["manifest.json"])) as { fonts: { originals: unknown[] } }
    expect(manifest.fonts.originals).toHaveLength(2)
    expect(strFromU8(files["tokens.css"])).toContain(session.font("primary")!.cssFamily)
    expect(strFromU8(files["font-faces.css"])).toContain('url("./fonts/primary.ttf")')
    expect(strFromU8(files["guidelines.html"])).not.toContain("System fallbacks; no font files")
    expect(strFromU8(files["README.md"])).toContain("no synthetic bold/italic")
  })
  it("keeps old system recipes unchanged when prepared board fonts are not selected", async () => {
    const { session } = await fixture(), recipe = defaultIdentityRecipe("Legacy")
    const first = buildIdentityKit(recipe), second = buildIdentityKit(recipe, undefined, [], session)
    expect(first).toEqual(second)
    expect(first.recipe).not.toHaveProperty("fontSource")
    expect(first.typography).toBeUndefined()
    expect(() => buildIdentityKit({ ...recipe, fontSource: "board" })).toThrow("Prepare the selected")
    await expect(exportIdentityKit({ ...first, recipe: { ...recipe, fontSource: "board" } }, undefined, { renderPhotographicApplications: false })).rejects.toThrow("Prepare the selected")
  })
  it("reports exact missing codepoints and refuses an incomplete portable export", async () => {
    const { session } = await fixture(), kit = buildIdentityKit({ ...defaultIdentityRecipe("مرحبا"), fontSource: "board" }, undefined, [], session)
    expect(identityTypographyIssues(kit)[0]).toContain("U+0645")
    expect(identityTypographyIssues(kit)[0]).toContain("selected font is missing")
    await expect(exportIdentityKit(kit, undefined, { renderPhotographicApplications: false })).rejects.toThrow("selected font is missing")
  })
  it("checks guideline-only user copy against its selected supporting face", async () => {
    const { session } = await fixture()
    const kit = buildIdentityKit({ ...defaultIdentityRecipe("Atelier"), audience: "مرحبا", fontSource: "board" }, undefined, [], session)
    expect(identityTypographyIssues(kit).some(issue => issue.includes("Guidelines / Audience") && issue.includes("U+0645"))).toBe(true)
    await expect(exportIdentityKit(kit, undefined, { renderPhotographicApplications: false })).rejects.toThrow("selected font is missing")
  })
  it("refuses selected-font measurement when faces have not been loaded or were disposed", async () => {
    const { session } = await fixture(false), recipe = { ...defaultIdentityRecipe("Atelier"), fontSource: "board" as const }
    expect(() => buildIdentityKit(recipe, undefined, [], session)).toThrow("Load the selected identity fonts")
    session.dispose()
    expect(() => buildIdentityKit(recipe, undefined, [], session)).toThrow("Load the selected identity fonts")
  })
  it("checks live canvas edits and lets a hidden unsupported element leave the handoff", async () => {
    const { session } = await fixture(), recipe = { ...defaultIdentityRecipe("French"), fontSource: "board" as const }
    const initial = buildIdentityKit(recipe, undefined, [], session), target = initial.scenes[0].elements.find(item => item.kind === "text" && item.font?.includes("FridayIdentity_"))!
    const edited = patchIdentityCanvasElement(recipe, initial.scenes[0].id, target.id, { text: "🪐" })
    expect(identityTypographyIssues(buildIdentityKit(edited, undefined, [], session)).length).toBeGreaterThan(0)
    const hidden = patchIdentityCanvasElement(edited, initial.scenes[0].id, target.id, { hidden: true })
    expect(identityTypographyIssues(buildIdentityKit(hidden, undefined, [], session))).toEqual([])
  })
  it("never reads unselected/empty board sources and refuses unlicensed originals", async () => {
    const { board, loader } = await fixture(), empty = newBrandBoard("none"), spy = vi.fn(loader)
    await expect(IdentityTypography.prepare(empty, spy, new AbortController().signal)).rejects.toThrow("Choose a licensed")
    expect(spy).not.toHaveBeenCalled()
    await expect(IdentityTypography.prepare({ ...board, customFont: { ...board.customFont, license: undefined } }, spy, new AbortController().signal)).rejects.toThrow("no recorded redistribution license")
    expect(spy).not.toHaveBeenCalled()
  })
  it("loads only owned faces with the inspected descriptors and disposes exactly those faces", async () => {
    const { session } = await fixture(false), loaded = new Set<FontFace>(), descriptors: FontFaceDescriptors[] = []
    class Face {
      constructor(_family: string, _bytes: ArrayBuffer, descriptor: FontFaceDescriptors) { descriptors.push(descriptor) }
      async load() { return this }
    }
    vi.stubGlobal("FontFace", Face); vi.stubGlobal("document", { fonts: { add: (face: FontFace) => loaded.add(face), delete: (face: FontFace) => loaded.delete(face) } })
    const unrelated = {} as FontFace; loaded.add(unrelated)
    expect(session.ready).toBe(false)
    await session.load(new AbortController().signal)
    expect(session.ready).toBe(true)
    expect(loaded.size).toBe(3)
    expect(descriptors).toEqual([{ weight: "400", style: "normal" }, { weight: "400", style: "normal" }])
    session.dispose(); session.dispose()
    expect(session.ready).toBe(false)
    expect([...loaded]).toEqual([unrelated])
  })
  it("aborts a stalled face load without registering a late face", async () => {
    const { session } = await fixture(false), add = vi.fn(), remove = vi.fn(), abort = new AbortController()
    let finish: (() => void) | undefined
    class Face { load() { return new Promise(resolve => { finish = () => resolve(this) }) } }
    vi.stubGlobal("FontFace", Face); vi.stubGlobal("document", { fonts: { add, delete: remove } })
    const pending = session.load(abort.signal), rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" })
    abort.abort(); await rejected
    finish?.(); await Promise.resolve(); await Promise.resolve()
    expect(add).not.toHaveBeenCalled()
  })
})
