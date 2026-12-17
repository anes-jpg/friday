import { createHash } from "node:crypto"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { strToU8 } from "fflate"
import { newBrandBoard, type BrandBoardAsset, type IdentityMasterRole, type IdentityStudyVariant } from "../src/lib/brand-board"
import { buildIdentityKit, defaultIdentityRecipe } from "../src/lib/brand-identity-kit"
import { loadIdentityStudySources } from "../src/lib/brand-identity-study"
import { IDENTITY_REFERENCE_TEMPLATES } from "../src/lib/brand-reference-templates"

// These known-fixture stubs exercise real source-session loading and template
// role selection. SVG parsing/security and visual fidelity remain browser gates.
vi.mock("../src/lib/brand-board-assets", async importOriginal => {
  const actual = await importOriginal<typeof import("../src/lib/brand-board-assets")>()
  return { ...actual, sanitizeBrandSvg: (source: string) => source.replace(/ data-original="[^"]*"/g, "") }
})

beforeEach(() => {
  vi.stubGlobal("DOMParser", class {
    parseFromString(source: string) {
      const values = [...source.split(">")[0].matchAll(/([\w-]+)="([^"]*)"/g)]
      return { documentElement: {
        querySelectorAll: () => [],
        getAttribute: (name: string) => values.find(([, key]) => key === name)?.[2] ?? null,
        attributes: values.map(([, name, value]) => ({ name, localName: name, value, prefix: null })),
      } }
    }
  })
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Expected a complete authored template fixture.")
  return value
}

async function authoredSources() {
  const board = newBrandBoard("identity-study-templates"), blobs = new Map<string, Blob>()
  const set = (variant: IdentityStudyVariant) => {
    const asset = (role: IdentityMasterRole): BrandBoardAsset => {
      const width = role === "symbol" ? 100 : role === "wordmark" ? 600 : 740
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 100" data-original="${variant}-${role}"><title>${variant} ${role}</title><path fill="${variant === "primary" ? "#1d2321" : "#ecede7"}" d="M8 8h${width - 16}v84H8z"/></svg>`
      const bytes = strToU8(svg), id = crypto.randomUUID()
      blobs.set(id, new Blob([bytes], { type: "image/svg+xml" }))
      return { id, name: `${variant}-${role}.svg`, mime: "image/svg+xml", bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), width, height: 100 }
    }
    return { background: variant === "primary" ? "#ecede7" : "#1d2321", symbol: asset("symbol"), wordmark: asset("wordmark"), horizontalLockup: asset("horizontalLockup") }
  }
  board.identityStudy = { version: 1, id: crypto.randomUUID(), name: "Northstar", rationale: "One authored idea joins the independent master roles.", provenance: { kind: "authored", source: "Local template regression fixture" }, variants: { primary: set("primary"), reverse: set("reverse") } }
  return required(await loadIdentityStudySources(board, async (_namespace, asset) => required(blobs.get(asset.id))))
}

/** Read one complete slot, including its nested editable artwork groups. */
function slotGroup(svg: string, slot: string): string {
  const marker = `data-reference-slot="${slot}"`, markerIndex = svg.indexOf(marker)
  if (markerIndex < 0) throw new Error(`Missing reference slot: ${slot}`)
  const start = svg.lastIndexOf("<g ", markerIndex)
  let depth = 0
  for (const match of svg.slice(start).matchAll(/<\/?g\b[^>]*>/g)) {
    depth += match[0].startsWith("</") ? -1 : 1
    if (depth === 0) return svg.slice(start, start + required(match.index) + match[0].length)
  }
  throw new Error(`Unclosed reference slot: ${slot}`)
}

describe("authored masters in reference-template applications", () => {
  it.each(IDENTITY_REFERENCE_TEMPLATES)("keeps authored identity roles in every unsupplied $id application", async template => {
    const sources = await authoredSources()
    const kit = buildIdentityKit({ ...defaultIdentityRecipe("Northstar"), referenceTemplateId: template.id }, undefined, [], undefined, sources)
    const page = required(kit.scenes.find(scene => scene.id === `reference-${template.id}`))
    expect(page.svg).toContain('data-identity-study="')
    expect(page.svg).not.toMatch(/data-identity-mark="|data-identity-asset="original"/)
    expect(page.elements.filter(element => element.kind === "text").map(element => element.text)).not.toContain("Northstar")
    for (const slot of template.slots) {
      const panel = slotGroup(page.svg, slot.id)
      if (slot.kind === "application") {
        expect(panel, `${template.id}/${slot.id}: authored symbol`).toContain('data-identity-role="symbol"')
        expect(panel, `${template.id}/${slot.id}: authored wordmark`).toContain('data-identity-role="wordmark"')
        expect(panel).not.toMatch(/<tspan\b[^>]*>Northstar<\/tspan>/)
      }
      if (slot.kind === "signature") expect(panel).toContain('data-identity-role="horizontalLockup"')
      for (const [, variant, role] of panel.matchAll(/href="#identity-study-(primary|reverse)-(symbol|wordmark|horizontalLockup)"/g)) {
        expect(page.svg).toContain(`<symbol id="identity-study-${variant}-${role}">`)
      }
    }
    for (const element of page.elements.filter(element => element.label.startsWith("Authored"))) {
      expect(element.kind).toBe("image")
      expect(element.fill).toBeUndefined()
    }
  })
})
