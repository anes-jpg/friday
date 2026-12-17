import { afterEach, describe, expect, it, vi } from "vitest"
import { renderIdentityMockupPng, type IdentityMockup } from "../src/lib/brand-identity-kit"
import { prepareReferenceMockups, referenceMockupBindings, referenceMockupFingerprint, type ReferenceMockupBinding } from "../src/lib/brand-reference-mockups"
import type { IdentityReferenceTemplate, IdentityReferenceTemplateSlot } from "../src/lib/brand-reference-templates"

vi.mock("../src/lib/brand-identity-kit", () => ({ renderIdentityMockupPng: vi.fn() }))

afterEach(() => { vi.mocked(renderIdentityMockupPng).mockReset(); vi.restoreAllMocks() })

function scene(id: IdentityMockup["id"] = "signboard"): IdentityMockup {
  return {
    id, title: id, description: "Supplied photograph", filename: `${id}.png`, width: 1600, height: 1200,
    imagePath: `/brand-identity-scenes/${id}.png`, sourceArchive: `${id}.zip`, sourceArchiveSha256: "archive-original",
    sourceArtworkSha256: "plate-original", sourceLayer: "Artwork", license: "Flattened photographs only", licenseFile: "license.pdf",
    faces: [{ id: "front", canvasId: `${id}-front`, title: "Print face", width: 600, height: 400,
      quad: [[100, 100], [700, 100], [700, 500], [100, 500]], svg: '<svg width="600" height="400"><text>Original name</text></svg>',
      elements: [{ id: "name", label: "Name", kind: "text", x: 0, y: 0, width: 600, height: 40, text: "Original name", fill: "#112233" }],
    }],
  }
}

function slot(id: string, mockupId?: IdentityReferenceTemplateSlot["mockupId"]): IdentityReferenceTemplateSlot {
  return { id, kind: "application", x: 100, y: 200, width: 440, height: 320, ground: "paper", ...(mockupId ? { mockupId } : {}) }
}

function template(slots: IdentityReferenceTemplateSlot[] = [slot("sign-a", "signboard"), slot("sign-b", "signboard"), slot("box", "shipping-box")]): IdentityReferenceTemplate {
  return {
    id: "inova", title: "Reference", sourceFile: "supplied-reference.jpg", description: "Reference structure", width: 1200, height: 1800,
    accent: "#0066FF", paper: "#FFFFFF", ink: "#112233", slots: [slot("legacy-application")],
    layouts: [{ version: 4, title: "Supplied photographs", description: "Live print artwork", slots }],
  }
}

function bindings(mockups = [scene(), scene("shipping-box")]): ReferenceMockupBinding[] {
  return referenceMockupBindings(template(), 4, mockups)
}

function deferred<T>() {
  let resolve: (value: T | PromiseLike<T>) => void = () => undefined
  let reject: (reason?: unknown) => void = () => undefined
  const promise = new Promise<T>((accept, decline) => { resolve = accept; reject = decline })
  return { promise, resolve, reject }
}

function photo(content = "composed photograph"): Blob { return new Blob([content], { type: "image/png" }) }

class ControlledPngBlob extends Blob {
  constructor(private readonly read: () => Promise<ArrayBuffer>) { super(["composed photograph"], { type: "image/png" }) }
  override arrayBuffer(): Promise<ArrayBuffer> { return this.read() }
}

describe("reference photograph bindings", () => {
  it("binds only explicit application assignments from the requested layout", () => {
    const mockups = [scene(), scene("shipping-box")]
    const reference = template([slot("assigned", "signboard"), slot("unassigned"), { ...slot("headline", "signboard"), kind: "headline" }])
    expect(referenceMockupBindings(reference, 4, mockups)).toEqual([{
      templateId: "inova", layoutVersion: 4, slotId: "assigned", mockupId: "signboard", placement: { x: 100, y: 200, width: 440, height: 320 }, mockup: mockups[0],
    }])
    expect(referenceMockupBindings(reference, 1, mockups)).toEqual([])
    expect(referenceMockupBindings(reference, 99, mockups)).toEqual([])
  })

  it("gives supplied application images precedence over all prepared photographs", () => {
    expect(referenceMockupBindings(template(), 4, [scene()], 1)).toEqual([])
    expect(referenceMockupBindings(template(), 4, [scene()], 6)).toEqual([])
  })

  it("omits unavailable scenes without replacing them with another photograph", () => {
    expect(referenceMockupBindings(template(), 4, [scene()]).map(binding => binding.slotId)).toEqual(["sign-a", "sign-b"])
    expect(referenceMockupBindings(template(), 4, [])).toEqual([])
  })

  it("prefers explicit local assignments, then matching local categories, then built-in scenes", () => {
    const sign = scene(), preferred = { ...scene("local-sign"), localSceneId: "local-sign", category: "signboard" as const }
    const alternate = { ...scene("local-alternate"), localSceneId: "local-alternate", category: "business-cards" as const }
    const reference = template([slot("assigned", "signboard"), slot("automatic", "signboard"), slot("missing", "shipping-box")])
    const selected = referenceMockupBindings(reference, 4, [sign, preferred, alternate], 0, { assigned: alternate.localSceneId })
    expect(selected.map(binding => [binding.slotId, binding.mockupId])).toEqual([["assigned", "local-alternate"], ["automatic", "local-sign"]])
    expect(referenceMockupBindings(reference, 4, [sign], 0, { assigned: "deleted-local-scene" }).map(binding => binding.slotId)).toEqual(["automatic"])
    expect(referenceMockupBindings(reference, 1, [preferred], 0, { "legacy-application": "local-sign" })).toEqual([])
  })

  it.each([
    (binding: ReferenceMockupBinding) => { binding.mockup.faces[0].svg += "edited" },
    (binding: ReferenceMockupBinding) => { binding.mockup.imagePath = "/changed.png" },
    (binding: ReferenceMockupBinding) => { binding.mockup.width += 1 },
    (binding: ReferenceMockupBinding) => { binding.mockup.faces[0].height += 1 },
    (binding: ReferenceMockupBinding) => { binding.mockup.faces[0].quad = [[101, 100], [700, 100], [700, 500], [100, 500]] },
    (binding: ReferenceMockupBinding) => { binding.mockup.sourceArtworkSha256 = "new-plate" },
    (binding: ReferenceMockupBinding) => { binding.layoutVersion += 1 },
    (binding: ReferenceMockupBinding) => { binding.slotId = "another-panel" },
    (binding: ReferenceMockupBinding) => { binding.placement.width += 1 },
    (binding: ReferenceMockupBinding) => { binding.mockup.localSceneId = "changed-local-scene" },
    (binding: ReferenceMockupBinding) => { binding.mockup.category = "phone" },
    (binding: ReferenceMockupBinding) => { binding.mockup.faces[0].mesh = { columns: 4, rows: 4, interpolation: "bezier", points: Array.from({ length: 16 }, (_, index) => [index % 4, Math.floor(index / 4)]) } },
  ])("invalidates prepared state when render inputs or placement change (%#)", change => {
    const selected = bindings()
    const original = referenceMockupFingerprint(selected)
    expect(referenceMockupFingerprint(bindings())).toBe(original)
    change(selected[0])
    expect(referenceMockupFingerprint(selected)).not.toBe(original)
  })
})

describe("reference photograph preparation", () => {
  it("renders each unchanged photograph once and maps completed PNGs to its exact slots", async () => {
    const render = vi.mocked(renderIdentityMockupPng).mockResolvedValueOnce(photo("sign photograph")).mockResolvedValueOnce(photo("box photograph"))
    const selected = bindings(), controller = new AbortController()
    const result = await prepareReferenceMockups(selected, controller.signal)
    expect(result.fingerprint).toBe(referenceMockupFingerprint(selected))
    expect(render).toHaveBeenCalledTimes(2)
    expect(render.mock.calls.map(([item, signal]) => [item.id, signal])).toEqual([["signboard", controller.signal], ["shipping-box", controller.signal]])
    expect(Object.keys(result.applications)).toEqual(["sign-a", "sign-b", "box"])
    expect(result.applications["sign-a"]).toEqual({ mockupId: "signboard", dataUrl: `data:image/png;base64,${btoa("sign photograph")}`, mime: "image/png", name: "signboard.png", width: 1600, height: 1200 })
    expect(result.applications["sign-b"]).toEqual(result.applications["sign-a"])
    expect(result.applications["sign-b"]).not.toBe(result.applications["sign-a"])
    expect(result.applications.box.dataUrl).toBe(`data:image/png;base64,${btoa("box photograph")}`)
  })

  it("does not deduplicate distinct face artwork that shares one scene id", async () => {
    const render = vi.mocked(renderIdentityMockupPng).mockResolvedValue(photo())
    const selected = bindings()
    selected[1].mockup = scene()
    selected[1].mockup.faces[0].svg += "changed"
    await prepareReferenceMockups(selected, new AbortController().signal)
    expect(render).toHaveBeenCalledTimes(3)
  })

  it("returns an empty completed batch without invoking the image renderer", async () => {
    await expect(prepareReferenceMockups([], new AbortController().signal)).resolves.toEqual({ fingerprint: "[]", applications: {} })
    expect(renderIdentityMockupPng).not.toHaveBeenCalled()
  })

  it("snapshots all scene inputs and placements before the first await", async () => {
    const first = deferred<Blob>(), selected = bindings(), original = referenceMockupFingerprint(selected)
    const render = vi.mocked(renderIdentityMockupPng).mockImplementationOnce(() => first.promise).mockResolvedValue(photo())
    const pending = prepareReferenceMockups(selected, new AbortController().signal)
    selected[0].placement.width = 1
    selected[0].mockup.faces[0].svg = "mutated first scene"
    selected[0].mockup.faces[0].elements[0].text = "mutated first descriptor"
    const corner = selected[0].mockup.faces[0].quad[0] as [number, number]
    corner[0] = 999
    selected[2].mockup.imagePath = "/mutated-later-scene.png"
    selected[2].mockup.faces[0].svg = "mutated later scene"
    first.resolve(photo())
    const result = await pending
    expect(result.fingerprint).toBe(original)
    expect(render.mock.calls[0][0].faces[0].svg).toContain("Original name")
    expect(render.mock.calls[0][0].faces[0].elements[0].text).toBe("Original name")
    expect(render.mock.calls[0][0].faces[0].quad[0][0]).toBe(100)
    expect(render.mock.calls[1][0].imagePath).toBe("/brand-identity-scenes/shipping-box.png")
    expect(render.mock.calls[1][0].faces[0].svg).toContain("Original name")
  })

  it("snapshots warp control points before pending scene composition", async () => {
    const first = deferred<Blob>(), selected = bindings()
    selected[0].mockup.faces[0].mesh = { columns: 4, rows: 4, interpolation: "bezier", points: Array.from({ length: 16 }, (_, index) => [index % 4, Math.floor(index / 4)]) }
    const original = referenceMockupFingerprint(selected)
    const render = vi.mocked(renderIdentityMockupPng).mockImplementationOnce(() => first.promise).mockResolvedValue(photo())
    const pending = prepareReferenceMockups(selected, new AbortController().signal)
    selected[0].mockup.faces[0].mesh.points[5][0] = 999
    first.resolve(photo())
    expect((await pending).fingerprint).toBe(original)
    expect(render.mock.calls[0][0].faces[0].mesh?.points[5][0]).toBe(1)
  })

  it("rejects an already-cancelled batch before composing or reading any image", async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(prepareReferenceMockups(bindings(), controller.signal)).rejects.toMatchObject({ name: "AbortError" })
    expect(renderIdentityMockupPng).not.toHaveBeenCalled()
  })

  it("settles cancellation promptly while composition is pending and suppresses late images", async () => {
    const first = deferred<Blob>(), controller = new AbortController(), read = vi.fn(async () => new ArrayBuffer(0))
    const render = vi.mocked(renderIdentityMockupPng).mockImplementationOnce(() => first.promise)
    const pending = prepareReferenceMockups(bindings(), controller.signal)
    const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" })
    controller.abort()
    await rejected
    first.resolve(new ControlledPngBlob(read))
    await first.promise
    await Promise.resolve()
    expect(read).not.toHaveBeenCalled()
    expect(render).toHaveBeenCalledTimes(1)
  })

  it("cancels binary conversion and consumes a late read failure without preparing later slots", async () => {
    const entered = deferred<void>(), bytes = deferred<ArrayBuffer>(), controller = new AbortController()
    const render = vi.mocked(renderIdentityMockupPng).mockResolvedValue(new ControlledPngBlob(() => { entered.resolve(); return bytes.promise }))
    const pending = prepareReferenceMockups(bindings(), controller.signal)
    const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" })
    await entered.promise
    controller.abort()
    await rejected
    bytes.reject(new Error("Late binary read failure"))
    await Promise.resolve()
    await Promise.resolve()
    expect(render).toHaveBeenCalledTimes(1)
  })

  it("propagates composition failure without exposing a partially completed mapping", async () => {
    vi.mocked(renderIdentityMockupPng).mockResolvedValueOnce(photo()).mockRejectedValueOnce(new Error("Scene is missing"))
    await expect(prepareReferenceMockups(bindings(), new AbortController().signal)).rejects.toThrow("Scene is missing")
  })

  it.each([new Blob(["not PNG"], { type: "image/jpeg" }), new Blob([], { type: "image/png" })])("rejects a missing or unexpected raster result", async blob => {
    vi.mocked(renderIdentityMockupPng).mockResolvedValue(blob)
    await expect(prepareReferenceMockups(bindings(), new AbortController().signal)).rejects.toThrow("did not produce a PNG")
  })
})
