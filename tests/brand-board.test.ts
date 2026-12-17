import { afterEach, describe, expect, it, vi } from "vitest"
import { BRAND_BOARD_HEIGHT, BRAND_BOARD_PORTRAIT_HEIGHT, BRAND_BOARD_WIDTH, brandBoardDimensions, BrandBoardMedia, brandBoardMediaEntries, brandBoardMediaKey, brandBoardSchema, brandBoardTokens, brandColorLightness, brandColorRamp, exportBrandBoardPng, newBrandBoard, normalizeBrandHex, type BrandBoardAsset, type BrandBoardSnapshot } from "../src/lib/brand-board"
import { SHADES } from "../src/lib/color-picker"

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })
const asset: BrandBoardAsset = { id: "33333333-3333-4333-8333-333333333333", name: "logo.png", mime: "image/png", bytes: 1, sha256: "0".repeat(64), width: 1, height: 1 }
const snapshot = (): BrandBoardSnapshot => ({ board: newBrandBoard("project-1", "#1177bb"), name: "Atelier — أتيليه" })

describe("perceptual brand ramps", () => {
  it("keeps the selected 500 exact and generates all 11 in-gamut stops", () => {
    const ramp = brandColorRamp("#FA4821")
    expect(ramp[500]).toBe("#fa4821")
    expect(Object.keys(ramp).map(Number)).toEqual([...SHADES])
    for (const color of Object.values(ramp)) expect(color).toMatch(/^#[0-9a-f]{6}$/)
    expect(ramp[50]).not.toBe(ramp[500]); expect(ramp[950]).not.toBe(ramp[500])
  })
  it("progresses from pale to deep across saturated, neutral and edge colors", () => {
    const levels = [0, 1, 64, 128, 192, 254, 255]
    for (const red of levels) for (const green of levels) for (const blue of levels) {
      const hex = "#" + [red, green, blue].map(channel => channel.toString(16).padStart(2, "0")).join("")
      const ramp = brandColorRamp(hex)
      expect(ramp[500]).toBe(hex)
      let previous = 1.001
      for (const shade of SHADES) {
        const value = brandColorLightness(ramp[shade])
        expect(Number.isFinite(value)).toBe(true)
        expect(value).toBeLessThanOrEqual(previous + 0.003)
        previous = value
      }
    }
  })
  it("has physically sensible lightness and rejects nonopaque color syntax", () => {
    expect(brandColorLightness("#000000")).toBe(0)
    expect(brandColorLightness("#ffffff")).toBeCloseTo(1, 6)
    expect(brandColorLightness("#ff0000")).toBeCloseTo(0.627955, 5)
    expect(normalizeBrandHex("#AABBCC")).toBe("#aabbcc")
    for (const value of ["#fff", "#00000000", "red", "oklch(50% .2 120)", " #001122", "#12345g"]) expect(() => brandColorRamp(value)).toThrow()
  })
})

describe("board metadata and scoped exports", () => {
  it("creates a UUID asset namespace without changing project identity", () => {
    const board = newBrandBoard("project-1")
    expect(board.projectId).toBe("project-1")
    expect(board.assetNamespace).toMatch(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/)
    expect(board.assetImports).toBe(0)
    expect(() => newBrandBoard(" project-1")).toThrow()
    expect(() => brandBoardSchema.parse({ ...board, assetNamespace: "brand-project-1" })).toThrow()
  })
  it("bounds import retention, image sizes and role-specific metadata", () => {
    const board = snapshot().board
    expect(() => brandBoardSchema.parse({ ...board, assetImports: 129 })).toThrow()
    expect(() => brandBoardSchema.parse({ ...board, logo: { ...asset, width: 8000, height: 8000 } })).toThrow()
    expect(() => brandBoardSchema.parse({ ...board, screenshot: { ...asset, mime: "font/ttf" } })).toThrow()
    expect(() => brandBoardSchema.parse({ ...board, font: "custom" })).toThrow()
    expect(() => brandBoardSchema.parse({ ...board, customFont: asset })).toThrow()
    expect(() => brandBoardSchema.parse({ ...board, texture: { ...asset, sha256: "missing" } })).toThrow()
    expect(() => brandBoardSchema.parse({ ...board, unknown: "do not silently drop metadata" })).toThrow()
  })
  it("exports exact ramp values and the supporting typeface label without shell tokens", () => {
    const board = { ...snapshot().board, supportingTypeface: "Atkinson Hyperlegible Next" }, tokens = brandBoardTokens(board, "atelier"), json = JSON.parse(tokens.json) as { colors: Record<string, string>; base: string; version: number; font: { supportingTypeface: string; supportingFamily: string } }
    expect(json.version).toBe(1); expect(json.base).toBe(board.baseColor)
    expect(json.font.supportingTypeface).toBe("Atkinson Hyperlegible Next")
    expect(json.font.supportingFamily).toBe("Segoe UI")
    expect(tokens.css).toContain('--font-atelier-supporting: "Segoe UI"')
    for (const shade of SHADES) expect(tokens.css).toContain(`--color-atelier-${shade}: ${json.colors[shade]};`)
    expect(tokens.css).not.toContain("--color-acid:")
    for (const prefix of ["acid", "friday", "a;}", "1brand", "Brand", "bad space", "a".repeat(41)]) expect(() => brandBoardTokens(board, prefix)).toThrow()
  })
  it("escapes custom font filenames as CSS string data", () => {
    const board = { ...snapshot().board, font: "custom" as const, customFont: { ...asset, mime: "font/ttf" as const, name: 'Font ";\n--color-acid: red; \\.ttf' } }
    const result = brandBoardTokens(board)
    expect(result.css).toContain('Font \\";\\a --color-acid: red; \\\\')
    expect((JSON.parse(result.json) as { font: { family: string } }).font.family).toBe('Font ";\n--color-acid: red; \\')
  })
})

describe("managed media integrity", () => {
  it("loads the visible application and fallback roles for each layout", () => {
    const board = { ...snapshot().board, logo: asset, screenshot: asset, texture: asset, applications: Array.from({ length: 6 }, (_, index) => ({ ...asset, id: `33333333-3333-4333-8333-${String(index).padStart(12, "0")}` })) }
    const expected = {
      portrait: ["logo", "screenshot", "texture"], landscape: ["logo", "screenshot", "texture"], personal: ["logo"],
      campaign: ["logo", "application:0", "application:1", "application:2", "application:3"], typography: ["application:0"],
      architecture: ["logo", "application:0", "application:1", "application:2"], guidelines: ["logo", "application:0", "application:1", "application:2"],
    }
    for (const layout of Object.keys(expected) as Array<keyof typeof expected>) {
      expect(brandBoardMediaEntries({ ...board, layout }).map(([role]) => role)).toEqual(expected[layout])
    }
    expect(brandBoardMediaEntries({ ...board, layout: "campaign", applications: [] }).map(([role]) => role)).toEqual(["logo", "texture", "screenshot"])
    expect(brandBoardMediaEntries({ ...board, layout: "typography", applications: [] }).map(([role]) => role)).toEqual(["texture", "screenshot"])
    expect(brandBoardMediaEntries({ ...board, layout: "typography", applications: [], screenshot: undefined }).map(([role]) => role)).toEqual(["texture", "logo"])
    expect(brandBoardMediaEntries({ ...board, layout: "guidelines", applications: [] }).map(([role]) => role)).toEqual(["logo", "screenshot", "texture"])
  })
  it("reuses decoded media for content edits but invalidates changed originals and ownership", () => {
    const board = { ...snapshot().board, logo: asset, layout: "personal" as const }, key = brandBoardMediaKey(board)
    expect(brandBoardMediaKey({ ...board, baseColor: "#000000", industry: "New industry", logoMode: "monochrome", screenshot: asset, assetImports: 4 })).toBe(key)
    for (const change of [{ logo: { ...asset, sha256: "1".repeat(64) } }, { font: "Archivo Black" as const }, { assetNamespace: crypto.randomUUID() }, { layout: "portrait" as const, screenshot: asset }]) expect(brandBoardMediaKey({ ...board, ...change })).not.toBe(key)
  })
  it("loads, renders and releases an imported supporting font without changing the primary font", async () => {
    const blob = new Blob(["supporting-font"], { type: "font/ttf" }), sha256 = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer())), value => value.toString(16).padStart(2, "0")).join("")
    const font: BrandBoardAsset = { id: "44444444-4444-4444-8444-444444444444", name: "Atkinson Hyperlegible Next.ttf", mime: "font/ttf", bytes: blob.size, sha256 }
    const board = { ...snapshot().board, layout: "personal" as const, supportingTypeface: "Atkinson Hyperlegible Next", supportingFont: font }
    const added: FontFace[] = [], deleted: FontFace[] = []
    vi.stubGlobal("FontFace", class { family: string; constructor(family: string) { this.family = family } load() { return Promise.resolve(this) } } as unknown as typeof FontFace)
    vi.stubGlobal("document", { fonts: { load: vi.fn().mockResolvedValue([]), ready: Promise.resolve(), add: (face: FontFace) => added.push(face), delete: (face: FontFace) => { deleted.push(face); return true } } })
    const media = new BrandBoardMedia()
    await media.load({ board, name: "Atelier" }, async () => blob, new AbortController().signal)
    expect(added).toHaveLength(1); expect(added[0].family).toMatch(/^BrandSupporting_4444/)
    media.dispose()
    expect(deleted).toEqual(added)
  })
  it("keeps unused supporting fonts out of composition media cache dependencies", () => {
    const supportingFont = { ...asset, mime: "font/ttf" as const, name: "Supporting.ttf" }
    const board = { ...snapshot().board, supportingFont }, key = brandBoardMediaKey(board)
    expect(brandBoardMediaKey({ ...board, supportingFont: undefined })).toBe(key)
    expect(brandBoardMediaKey({ ...board, supportingFont: { ...supportingFont, sha256: "1".repeat(64) } })).toBe(key)
    for (const layout of ["personal", "typography"] as const) {
      const visible = { ...board, layout }
      expect(brandBoardMediaKey(visible)).not.toBe(key)
      expect(brandBoardMediaKey({ ...visible, supportingFont: undefined })).not.toBe(brandBoardMediaKey(visible))
      expect(brandBoardMediaKey({ ...visible, supportingFont: { ...supportingFont, sha256: "1".repeat(64) } })).not.toBe(brandBoardMediaKey(visible))
    }
  })
  it.each([undefined, "portrait", "landscape", "campaign", "architecture", "guidelines"] as const)("does not let an unavailable supporting font block the %s composition", async layout => {
    const board = { ...snapshot().board, layout, supportingFont: { ...asset, mime: "font/ttf" as const, name: "Unavailable.ttf" } }
    vi.stubGlobal("document", { fonts: { load: vi.fn().mockResolvedValue([]), ready: Promise.resolve(), delete: vi.fn() } })
    const loader = vi.fn(async () => { throw new Error("Saved supporting font is unavailable") })
    const media = new BrandBoardMedia()
    await expect(media.load({ board, name: "Atelier" }, loader, new AbortController().signal)).resolves.toBeUndefined()
    expect(loader).not.toHaveBeenCalled()
    media.dispose()
  })
  it.each(["personal", "typography"] as const)("still rejects an unavailable supporting font in the %s composition", async layout => {
    const board = { ...snapshot().board, layout, supportingFont: { ...asset, mime: "font/ttf" as const, name: "Unavailable.ttf" } }
    vi.stubGlobal("document", { fonts: { load: vi.fn().mockResolvedValue([]), ready: Promise.resolve(), delete: vi.fn() } })
    const loader = vi.fn(async () => { throw new Error("Saved supporting font is unavailable") })
    await expect(new BrandBoardMedia().load({ board, name: "Atelier" }, loader, new AbortController().signal)).rejects.toThrow("Saved supporting font is unavailable")
    expect(loader).toHaveBeenCalledWith(board.assetNamespace, board.supportingFont)
  })
  it.each(["personal", "typography"] as const)("verifies supporting font bytes before decoding the %s composition", async layout => {
    const board = { ...snapshot().board, layout, supportingFont: { ...asset, mime: "font/ttf" as const, name: "Changed.ttf" } }
    vi.stubGlobal("document", { fonts: { load: vi.fn().mockResolvedValue([]), ready: Promise.resolve(), delete: vi.fn() } })
    const decode = vi.fn()
    vi.stubGlobal("FontFace", decode)
    await expect(new BrandBoardMedia().load({ board, name: "Atelier" }, async () => new Blob(["x"]), new AbortController().signal)).rejects.toThrow("Saved asset changed: Changed.ttf")
    expect(decode).not.toHaveBeenCalled()
  })
  it("does not let an unused missing image blank the selected composition", async () => {
    const input = snapshot(); input.board.layout = "personal"; input.board.screenshot = asset
    vi.stubGlobal("document", { fonts: { load: vi.fn().mockResolvedValue([]), ready: Promise.resolve(), delete: vi.fn() } })
    const loader = vi.fn(async () => { throw new Error("The unused screenshot is unavailable") })
    const media = new BrandBoardMedia()
    await expect(media.load(input, loader, new AbortController().signal)).resolves.toBeUndefined()
    expect(loader).not.toHaveBeenCalled()
    media.dispose()
  })
  it("refuses wrong size or SHA before an image is decoded", async () => {
    const input = { ...snapshot(), board: { ...snapshot().board, logo: asset } }
    const media = new BrandBoardMedia(), signal = new AbortController().signal
    await expect(media.load(input, async () => new Blob(["wrong size"]), signal)).rejects.toThrow("size changed")
    const second = new BrandBoardMedia()
    await expect(second.load(input, async () => new Blob(["x"]), signal)).rejects.toThrow("asset changed")
    expect(second.items.size).toBe(0)
  })
})

describe("frozen PNG exports", () => {
  function environment(encode: (callback: BlobCallback) => void) {
    const gradient = { addColorStop: vi.fn() }
    const context = new Proxy({ createLinearGradient: () => gradient, measureText: (value: string) => ({ width: value.length * 8 }) }, { get(target, key) { return Reflect.get(target, key) || vi.fn() }, set: () => true }) as unknown as CanvasRenderingContext2D
    const canvas = { width: 0, height: 0, getContext: () => context, toBlob: (callback: BlobCallback) => encode(callback) } as unknown as HTMLCanvasElement
    const create = vi.fn(() => canvas)
    vi.stubGlobal("document", { createElement: create, fonts: { delete: vi.fn() } })
    vi.spyOn(BrandBoardMedia.prototype, "load").mockResolvedValue()
    return { canvas, create }
  }
  it("exports old saved boards in landscape and new portraits at both real resolutions", async () => {
    for (const layout of [undefined, "landscape", "portrait"] as const) for (const scale of [2, 3] as const) {
      let dimensions: number[] = []
      const { canvas } = environment(callback => { dimensions = [canvas.width, canvas.height]; callback(new Blob(["png"], { type: "image/png" })) })
      const input = snapshot(); input.board.layout = layout
      const result = await exportBrandBoardPng(input, async () => new Blob(), scale, new AbortController().signal)
      expect(dimensions).toEqual([BRAND_BOARD_WIDTH * scale, (layout === "portrait" ? BRAND_BOARD_PORTRAIT_HEIGHT : BRAND_BOARD_HEIGHT) * scale])
      expect(result.type).toBe("image/png"); expect(canvas.width).toBe(0); expect(canvas.height).toBe(0)
    }
  })
  it("preserves legacy absence and rejects unknown compositions without changing asset identity", () => {
    const board = snapshot().board
    expect(board.layout).toBe("portrait")
    const legacy = { ...board }; delete legacy.layout
    const parsed = brandBoardSchema.parse(legacy)
    expect(parsed.layout).toBeUndefined()
    expect(brandBoardDimensions(parsed)).toEqual({ width: 1200, height: 900 })
    expect(brandBoardSchema.parse({ ...board, layout: "landscape" }).assetNamespace).toBe(board.assetNamespace)
    expect(() => brandBoardSchema.parse({ ...board, layout: "square" })).toThrow()
  })
  it("retains bounded application originals, rejects duplicate IDs and non-image media", () => {
    const board = snapshot().board
    expect(brandBoardSchema.parse({ ...board, applications: [asset] }).applications?.[0]).toEqual(asset)
    expect(() => brandBoardSchema.parse({ ...board, applications: [asset, asset] })).toThrow()
    expect(() => brandBoardSchema.parse({ ...board, applications: [{ ...asset, mime: "font/ttf" }] })).toThrow()
    expect(() => brandBoardSchema.parse({ ...board, applications: Array.from({ length: 7 }, (_, index) => ({ ...asset, id: `33333333-3333-4333-8333-${String(index).padStart(12, "0")}` })) })).toThrow()
  })
  it("reports encoder failure and disposes resources", async () => {
    const { canvas } = environment(callback => callback(null))
    await expect(exportBrandBoardPng(snapshot(), async () => new Blob(), 2, new AbortController().signal)).rejects.toThrow("could not be encoded")
    expect(canvas.width).toBe(0)
  })
  it("freezes the draft before async load and stops a cancelled encode", async () => {
    const input = snapshot(), controller = new AbortController()
    let loaded: BrandBoardSnapshot | undefined
    let release: (() => void) | undefined
    let encode: BlobCallback | undefined
    const { canvas } = environment(callback => { encode = callback; controller.abort() })
    vi.spyOn(BrandBoardMedia.prototype, "load").mockImplementation(async next => { loaded = next; await new Promise<void>(resolve => { release = resolve }) })
    const pending = exportBrandBoardPng(input, async () => new Blob(), 2, controller.signal)
    input.board.baseColor = "#ff0000"; input.name = "Other project"
    expect(loaded?.board.baseColor).toBe("#1177bb"); expect(loaded?.name).toBe("Atelier — أتيليه")
    release?.()
    await expect(pending).rejects.toThrow("cancelled")
    expect(canvas.width).toBe(0)
    encode?.(new Blob(["late"], { type: "image/png" }))
  })
  it("rejects cancelled exports without allocating a canvas", async () => {
    const { create } = environment(callback => callback(new Blob(["png"])))
    const controller = new AbortController(); controller.abort()
    await expect(exportBrandBoardPng(snapshot(), async () => new Blob(), 2, controller.signal)).rejects.toThrow("cancelled")
    expect(create).not.toHaveBeenCalled()
  })
})
