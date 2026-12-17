import { createHash } from "node:crypto"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { strFromU8, strToU8, unzipSync } from "fflate"
import { IDENTITY_MASTER_ROLES, IDENTITY_STUDY_VARIANTS, newBrandBoard, type BrandBoardAsset, type IdentityMasterRole, type IdentityStudyVariant } from "../src/lib/brand-board"
import { identityStudyManifestSchema, loadIdentityStudySources, snapshotIdentityStudySources, type IdentityStudySources } from "../src/lib/brand-identity-study"
import { buildIdentityKit, defaultIdentityRecipe, exportIdentityKit, IDENTITY_DIRECTIONS, identityGraphicSystem, type IdentityLogoSource } from "../src/lib/brand-identity-kit"
import { patchIdentityCanvasElement } from "../src/lib/brand-identity-canvas"
import { buildIdentityPreflight } from "../src/lib/brand-identity-preflight"

// The loader's real-browser sanitizer is a separate gate. These renderer tests
// deliberately make sanitized documents differ from their byte-exact originals.
vi.mock("../src/lib/brand-board-assets", async importOriginal => {
  const actual = await importOriginal<typeof import("../src/lib/brand-board-assets")>()
  return { ...actual, sanitizeBrandSvg: (source: string) => source.replace(/ data-original="[^"]*"/g, "") }
})

const required = <T,>(value: T | undefined): T => {
  if (value === undefined) throw new Error("Expected an authored identity fixture.")
  return value
}
async function authored(name = "Northstar", reverse = true) {
  const board = newBrandBoard("identity-renderer"), blobs = new Map<string, Blob>()
  const set = (variant: IdentityStudyVariant) => {
    const asset = (role: IdentityMasterRole): BrandBoardAsset => {
      const width = role === "symbol" ? 100 : role === "wordmark" ? 600 : 740
      const source = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 100" data-original="${variant}-${role}"><title>${variant} ${role}</title><path fill="${variant === "primary" ? "#1d2321" : "#ecede7"}" d="M8 8h${width - 16}v84H8z"/></svg>`
      const bytes = strToU8(source), id = crypto.randomUUID()
      blobs.set(id, new Blob([bytes], { type: "image/svg+xml" }))
      return { id, name: `${variant}-${role}.svg`, mime: "image/svg+xml", bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), width, height: 100 }
    }
    return { background: variant === "primary" ? "#ecede7" : "#1d2321", symbol: asset("symbol"), wordmark: asset("wordmark"), horizontalLockup: asset("horizontalLockup") }
  }
  board.identityStudy = { version: 1, id: crypto.randomUUID(), name, rationale: "One contour idea joins the independent master roles.", provenance: { kind: "authored", source: "Local renderer fixture" }, variants: { primary: set("primary"), ...(reverse ? { reverse: set("reverse") } : {}) } }
  const sources = required(await loadIdentityStudySources(board, async (_namespace, asset) => required(blobs.get(asset.id))))
  return { board, sources, blobs }
}
const canvases = (kit: ReturnType<typeof buildIdentityKit>) => [...kit.scenes, ...kit.logos, ...kit.mockups.flatMap(mockup => mockup.faces)]
function graphicGroups(svg: string): string[] {
  return [...svg.matchAll(/<g\b[^>]*data-identity-graphic="authored"[^>]*>/g)].map(start => {
    let depth = 0
    for (const tag of svg.slice(start.index).matchAll(/<\/?g\b[^>]*>/g)) {
      depth += tag[0].startsWith("</") ? -1 : 1
      if (depth === 0) return svg.slice(start.index, start.index + tag.index + tag[0].length)
    }
    throw new Error("Unclosed authored graphic field")
  })
}
// This known-fixture parser isolates renderer/transaction plumbing. SVG security
// and preservation of nested visual attributes are verified in the real browser.
beforeEach(() => {
  vi.stubGlobal("DOMParser", class {
    parseFromString(source: string) {
      const values = [...source.split(">")[0].matchAll(/([\w-]+)="([^"]*)"/g)]
      const root = {
        querySelectorAll: () => [],
        getAttribute: (name: string) => values.find(([, key]) => key === name)?.[2] ?? null,
        attributes: values.map(([, name, value]) => ({ name, localName: name, value, prefix: null })),
      }
      return { documentElement: root }
    }
  })
})

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe("authored identity master rendering", () => {
  it.each(IDENTITY_DIRECTIONS.flatMap(direction => (["classic", "directional"] as const).flatMap(layoutVersion => [true, false].map(reverse => ({ ...direction, layoutVersion, reverse })))))("keeps every authored symbol whole and separated in $id / $layoutVersion (reverse: $reverse)", async direction => {
    const { sources } = await authored("Northstar", direction.reverse)
    const recipe = { ...defaultIdentityRecipe("Northstar"), direction: direction.id, layoutVersion: direction.layoutVersion }
    const kit = buildIdentityKit(recipe, undefined, [], undefined, sources)
    for (const page of canvases(kit)) for (const group of graphicGroups(page.svg)) {
      expect(group).not.toMatch(/<clipPath\b|clip-path=|<mask\b|mask=/)
      const bounds = required(group.match(/data-identity-graphic-bounds="([^"]+)"/)?.[1]).split(" ").map(Number)
      const [, , width, height] = bounds
      const symbols = [...group.matchAll(/<use\b[^>]*>/g)].map(([use]) => {
        expect(use).toContain('data-identity-role="symbol"')
        const get = (name: string) => Number(required(use.match(new RegExp(` ${name}="([^"]+)"`))?.[1]))
        return { x: get("x"), y: get("y"), width: get("width"), height: get("height") }
      })
      expect(symbols.length).toBeGreaterThan(0)
      for (const symbol of symbols) {
        expect(symbol.x).toBeGreaterThan(0)
        expect(symbol.y).toBeGreaterThan(0)
        expect(symbol.x + symbol.width).toBeLessThan(width)
        expect(symbol.y + symbol.height).toBeLessThan(height)
      }
      for (const [index, symbol] of symbols.entries()) for (const other of symbols.slice(index + 1)) {
        expect(symbol.x + symbol.width < other.x || other.x + other.width < symbol.x || symbol.y + symbol.height < other.y || other.y + other.height < symbol.y).toBe(true)
      }
      const plates = [...group.matchAll(/<rect\b[^>]*data-identity-study-plate="([^"]+)"[^>]*>/g)]
      expect(plates.length).toBeLessThanOrEqual(1)
      for (const [plate, requestedGround] of plates) {
        expect(requestedGround.toLowerCase()).not.toBe("#ecede7")
        if (direction.reverse) expect(requestedGround.toLowerCase()).not.toBe("#1d2321")
        expect(plate).toContain('fill="#ecede7"')
        expect(group).not.toContain('data-identity-variant="reverse"')
      }
    }
    const graphic = required(kit.scenes[0].elements.find(element => element.label === "Authored symbol expression"))
    const edited = buildIdentityKit(patchIdentityCanvasElement(recipe, kit.scenes[0].id, graphic.id, { dx: 16, scale: .8 }), undefined, [], undefined, sources)
    expect(edited.scenes[0].elements).toEqual(kit.scenes[0].elements)
    expect(edited.logos).toEqual(kit.logos)
    expect(edited.scenes[0].svg).toContain('translate(16 0)')
  })

  it.each(IDENTITY_DIRECTIONS.flatMap(direction => (["classic", "directional"] as const).map(layoutVersion => ({ ...direction, layoutVersion }))))("uses actual masters throughout $id / $layoutVersion", async direction => {
    const { sources } = await authored()
    const kit = buildIdentityKit({ ...defaultIdentityRecipe("Northstar"), direction: direction.id, layoutVersion: direction.layoutVersion }, undefined, [], undefined, sources)
    expect(kit.scenes).toHaveLength(6)
    expect(kit.logos).toHaveLength(6)
    for (const page of canvases(kit)) {
      expect(page.svg).toContain('data-identity-study="')
      expect(page.svg).not.toContain('data-identity-mark="')
      expect(page.svg).not.toContain('data-identity-asset="original"')
      expect(page.svg).not.toMatch(/<use\b[^>]+href="#identity-original"/)
      for (const image of page.elements.filter(element => element.label.startsWith("Authored"))) {
        expect(image.kind).toBe("image")
        expect(image.fill).toBeUndefined()
      }
    }
    const graphic = kit.scenes.find(page => page.id === "04-campaign")?.svg || ""
    expect(graphic).toContain('data-identity-graphic="authored"')
    expect(graphic).toContain('data-identity-role="symbol"')
  })

  it("keeps the complete horizontal lockup distinct from symbol and wordmark masters", async () => {
    const { sources } = await authored()
    const kit = buildIdentityKit(defaultIdentityRecipe("Northstar"), undefined, [], undefined, sources)
    for (const variant of IDENTITY_STUDY_VARIANTS) for (const role of IDENTITY_MASTER_ROLES) {
      const page = required(kit.logos.find(page => page.id === `study-${variant}-${role === "horizontalLockup" ? "lockup" : role}`))
      expect([...page.svg.matchAll(/data-identity-role="([^"]+)"/g)].map(([, value]) => value)).toEqual([role])
      const master = required(snapshotIdentityStudySources(sources).variants[variant])[role]
      expect(page.svg).toContain(master.dataUrl)
      expect(page.svg).toContain('preserveAspectRatio="xMidYMid meet"')
      expect(decodeURIComponent(master.dataUrl)).not.toContain("data-original")
      expect(strFromU8(master.bytes)).toContain("data-original")
    }
    expect(kit.logos.map(page => page.id)).not.toContain("logo-monochrome")
    expect(kit.scenes.find(page => page.id === "02-stationery")?.elements.some(element => element.label === "Authored wordmark" && element.y === 600)).toBe(true)
  })

  it("selects declared grounds case-insensitively and uses one primary plate per unmatched motif field", async () => {
    const { sources } = await authored("Northstar", false)
    const recipe = { ...defaultIdentityRecipe("Northstar"), layoutVersion: "classic" as const, paper: "#ECEDE7", ink: "#1D2321" }
    const kit = buildIdentityKit(recipe, undefined, [], undefined, sources)
    const board = kit.scenes[0]
    const motif = required(board.elements.find(element => element.label === "Authored symbol motif"))
    const body = required(board.svg.split(`data-identity-element="${motif.id}"`)[1]).split('data-identity-element="')[0]
    expect([...body.matchAll(/data-identity-study-plate=/g)]).toHaveLength(1)
    expect([...body.matchAll(/data-identity-role="symbol"/g)].length).toBeGreaterThan(1)
    const usage = required(kit.scenes.find(page => page.id === "06-mark-usage"))
    expect(usage.svg).not.toContain("data-identity-study-plate=")
    expect(usage.svg).not.toContain('stroke-dasharray="5 6"')
    expect(usage.svg).toContain("Clear space: unmeasured")
    const report = buildIdentityPreflight(kit)
    expect(report.checks.find(check => check.id === "identity-study-backgrounds")?.status).toBe("warn")
    expect(report.checks.find(check => check.id === "signature-clear-space")?.status).toBe("unmeasured")
    expect(report.checks.find(check => check.id === "signature-minimum-size")?.status).toBe("unmeasured")
  })

  it("preserves authored color channels through canvas edits and mirrors only placement for Arabic names", async () => {
    const { sources } = await authored("مدار")
    const recipe = { ...defaultIdentityRecipe("مدار"), mark: "monogram" as const }
    const original = buildIdentityKit(recipe, undefined, [], undefined, sources)
    const page = original.scenes[0], element = required(page.elements.find(element => element.label === "Authored wordmark"))
    const kit = buildIdentityKit({ ...recipe, canvasEdits: { [page.id]: { [element.id]: { dx: 16, scale: 1.1, fill: "#ff0000" } } } }, undefined, [], undefined, sources)
    expect(kit.scenes[0].svg).not.toContain("#ff0000")
    expect(kit.scenes[0].svg).toContain('translate(16 0)')
    expect(kit.scenes[0].svg).not.toContain('scale(-1')
    expect(element.x).toBe(1200 - 56 - 928)
    expect(kit.scenes[0].svg).toContain(required(snapshotIdentityStudySources(sources).variants.reverse).wordmark.dataUrl)
    expect(buildIdentityPreflight(kit).checks.find(check => check.id === "identity-study-backgrounds")?.status).toBe("warn")
  })

  it("rejects forged source sessions and a renamed identity instead of substituting another source", async () => {
    const { sources } = await authored()
    expect(() => buildIdentityKit(defaultIdentityRecipe("Different"), undefined, [], undefined, sources)).toThrow(/authored for/)
    expect(() => buildIdentityKit(defaultIdentityRecipe("Northstar"), undefined, [], undefined, {} as IdentityStudySources)).toThrow(/verified identity master/)
  })

  it("exports exact masters and a reusable manifest while preserving a previous uploaded original", async () => {
    const { sources } = await authored()
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M0 0h100v100H0z" fill="#aa33cc"/></svg>'
    const original: IdentityLogoSource = { name: "Previous logo.svg", mime: "image/svg+xml", dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, bytes: strToU8(svg) }
    const kit = buildIdentityKit(defaultIdentityRecipe("Northstar"), original, [], undefined, sources)
    const pending = exportIdentityKit(kit, undefined, { renderPhotographicApplications: false })
    const leaked = snapshotIdentityStudySources(sources); leaked.variants.primary.symbol.bytes[0] = 0
    kit.identityStudy = undefined; kit.recipe.name = "A later edit"
    const files = unzipSync(new Uint8Array(await (await pending).arrayBuffer()))
    const manifest = identityStudyManifestSchema.parse(JSON.parse(strFromU8(files["identity-study/identity-study.json"])))
    expect(manifest.name).toBe("Northstar")
    expect(manifest.rationale).toBe(snapshotIdentityStudySources(sources).study.rationale)
    expect(manifest.provenance).toEqual(snapshotIdentityStudySources(sources).study.provenance)
    const tokens = JSON.parse(strFromU8(files["tokens.json"])) as { clearSpace: string }
    expect(tokens.clearSpace).toBe("Unmeasured; approve authored-master clear space separately.")
    expect(tokens.clearSpace).not.toContain("quarter")
    for (const variant of IDENTITY_STUDY_VARIANTS) for (const role of IDENTITY_MASTER_ROLES) {
      const set = required(manifest.variants[variant]), master = required(snapshotIdentityStudySources(sources).variants[variant])[role]
      expect(files[`identity-study/${set[role]}`]).toEqual(master.bytes)
    }
    expect(files["originals/original-logo.svg"]).toEqual(original.bytes)
    const general = JSON.parse(strFromU8(files["manifest.json"])) as { identityStudy: { originals: Array<{ filename: string; sha256: string }> }; graphicSystem: { source: string } }
    expect(general.graphicSystem.source).toBe("authored-study")
    expect(general.identityStudy.originals).toHaveLength(6)
    for (const item of general.identityStudy.originals) expect(createHash("sha256").update(files[item.filename]).digest("hex")).toBe(item.sha256)
    const guide = strFromU8(files["guidelines.html"])
    expect(guide).toContain("No live type or procedural symbol substitutes")
    expect(guide).toContain("Their presence does not establish client approval")
    expect(guide).not.toContain("Wordmarks remain live text")
    expect(strFromU8(files["README.md"])).not.toContain("Wordmarks remain live text")
    expect(identityGraphicSystem(defaultIdentityRecipe("Northstar"), true, snapshotIdentityStudySources(sources).study).source).toBe("authored-study")
  })
})
