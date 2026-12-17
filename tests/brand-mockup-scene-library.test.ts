import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { strToU8, zipSync } from "fflate"
import { visiblePrintArea } from "../src/lib/brand-mockup-scene-library"
import { inspectLocalMockupScenePack, localMockupSceneSchema, mockupScenePackManifestSchema, importLocalMockupScenePack, listLocalMockupScenes, MAX_LOCAL_SCENE_PACK_BYTES, type LocalMockupScene, type LocalMockupSceneMesh, type LocalMockupScenePackManifest } from "../src/lib/brand-mockup-scene-library"

const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aU2kAAAAASUVORK5CYII="), character => character.charCodeAt(0))
const imageDecoder = vi.fn(async (_blob: Blob) => ({ width: 1, height: 1, close: vi.fn() }) as ImageBitmap)

beforeEach(() => { imageDecoder.mockClear(); vi.stubGlobal("createImageBitmap", imageDecoder) })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers() })

async function hash(bytes: Uint8Array): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice().buffer)), byte => byte.toString(16).padStart(2, "0")).join("")
}

async function scene(id = "supplied-card"): Promise<LocalMockupScene> {
  return {
    id, title: "Supplied business card", category: "business-cards", sourceArchive: "Cards.zip", sourceArchiveSha256: "a".repeat(64),
    sourcePsd: "Cards/Card.psd", sourcePsdSha256: "b".repeat(64), width: 1, height: 1, plate: { file: "plate.png", sha256: await hash(png) },
    faces: [{ id: "front", title: "Card front", width: 600, height: 400, quad: [[0, 0], [1, 0], [1, 1], [0, 1]], mask: { file: "front-mask.png", sha256: await hash(png) }, blend: "multiply" }],
  }
}

function packManifest(scenes: LocalMockupScene[]): LocalMockupScenePackManifest { return { format: "friday-mockup-scene-pack", version: 1, scenes } }
function pack(manifest: unknown, files: Record<string, Uint8Array> = { "plate.png": png, "front-mask.png": png }): Blob {
  return new Blob([zipSync({ "manifest.json": strToU8(JSON.stringify(manifest)), ...files }).slice().buffer], { type: "application/zip" })
}

function mesh(interpolation: LocalMockupSceneMesh["interpolation"] = "bezier"): LocalMockupSceneMesh {
  return { columns: 4, rows: 4, interpolation, points: Array.from({ length: 16 }, (_, index) => [index % 4 / 3, Math.floor(index / 4) / 3]) }
}

function deferred<T>() {
  let resolve: (value: T | PromiseLike<T>) => void = () => undefined
  const promise = new Promise<T>(accept => { resolve = accept })
  return { promise, resolve }
}

describe("visible artwork placement", () => {
  const mask = (visible: (column: number, row: number) => boolean) => {
    const data = new Uint8ClampedArray(64 * 64 * 4)
    for (let row = 0; row < 64; row++) for (let column = 0; column < 64; column++) {
      data[(row * 64 + column) * 4 + 3] = visible(column, row) ? 255 : 0
    }
    return { width: 64, height: 64, data }
  }

  it("keeps clear layouts, avoids a central sticker and distinguishes a sliver from a clear face", async () => {
    const face = (await scene()).faces[0]
    face.quad = [[0, 0], [64, 0], [64, 64], [0, 64]]
    expect(visiblePrintArea(face, mask(() => true))).toBeUndefined()
    expect(visiblePrintArea(face, mask((column, row) => Math.hypot(column - 32, row - 32) > 16))).toEqual({ left: 0, top: 0, width: 1, height: .25 })
    expect(visiblePrintArea(face, mask((_column, row) => row < 4))).toBeNull()
  })

  it("maps the printable rectangle back into artwork coordinates on a rotated surface", async () => {
    const face = (await scene()).faces[0]
    face.quad = [[64, 0], [64, 64], [0, 64], [0, 0]]
    expect(visiblePrintArea(face, mask(column => column < 32))).toEqual({ left: 0, top: .5, width: 1, height: .5 })
  })
})

describe("local scene manifest contract", () => {
  it("accepts source provenance, exact mask references and explicit cubic Bézier mesh controls", async () => {
    const item = await scene()
    item.faces[0].mesh = mesh()
    expect(mockupScenePackManifestSchema.parse(packManifest([item]))).toEqual(packManifest([item]))
  })

  it("distinguishes bilinear vertex grids from cubic Bézier control meshes", async () => {
    const item = await scene()
    item.faces[0].mesh = mesh("bilinear")
    expect(localMockupSceneSchema.parse(item).faces[0].mesh?.interpolation).toBe("bilinear")
    expect(localMockupSceneSchema.safeParse({ ...item, faces: [{ ...item.faces[0], mesh: { ...mesh(), interpolation: undefined } }] }).success).toBe(false)
  })

  it.each([
    (item: LocalMockupScene) => { item.faces[0].quad = [[0, 0], [0, 0], [1, 1], [0, 1]] },
    (item: LocalMockupScene) => { item.faces[0].quad = [[0, 0], [1, 1], [1, 0], [0, 1]] },
    (item: LocalMockupScene) => { item.faces[0].quad = [[0, 0], [0, 1], [1, 1], [1, 0]] },
    (item: LocalMockupScene) => { item.faces[0].quad = [[2, 2], [3, 2], [3, 3], [2, 3]] },
    (item: LocalMockupScene) => { item.faces[0].quad[0][0] = Number.NaN },
    (item: LocalMockupScene) => { item.faces[0].quad[0][0] = Number.POSITIVE_INFINITY },
    (item: LocalMockupScene) => { item.width = 8192; item.height = 8192 },
    (item: LocalMockupScene) => { item.faces[0].width = 8192; item.faces[0].height = 8192 },
  ])("rejects folded, collapsed, nonfinite, off-scene or excessive surfaces (%#)", async change => {
    const item = await scene(); change(item)
    expect(localMockupSceneSchema.safeParse(item).success).toBe(false)
  })

  it("rejects warp corners that disagree with the quad and folded mesh interiors", async () => {
    const item = await scene(); item.faces[0].mesh = mesh()
    item.faces[0].mesh.points[0] = [-1, -1]
    expect(localMockupSceneSchema.safeParse(item).success).toBe(false)
    item.faces[0].mesh = mesh("bilinear")
    item.faces[0].mesh.points[5] = [4, 4]
    expect(localMockupSceneSchema.safeParse(item).success).toBe(false)
    item.faces[0].mesh = mesh("bezier")
    item.faces[0].mesh.points[5] = [20, 20]
    expect(localMockupSceneSchema.safeParse(item).success).toBe(false)
  })

  it("rejects duplicate scene/face ids, extra audit fields and collection bounds", async () => {
    const item = await scene()
    expect(mockupScenePackManifestSchema.safeParse(packManifest([item, item])).success).toBe(false)
    expect(localMockupSceneSchema.safeParse({ ...item, faces: [item.faces[0], item.faces[0]] }).success).toBe(false)
    expect(localMockupSceneSchema.safeParse({ ...item, sourceWidth: 6000 }).success).toBe(false)
    expect(mockupScenePackManifestSchema.safeParse(packManifest(Array.from({ length: 129 }, (_, index) => ({ ...item, id: `scene-${index}` })))).success).toBe(false)
    const faces = Array.from({ length: 257 }, (_, index) => ({ ...item.faces[0], id: `face-${index}` }))
    expect(mockupScenePackManifestSchema.safeParse(packManifest([{ ...item, id: "one", faces }, { ...item, id: "two", faces }])).success).toBe(false)
  })

  it.each(["../plate.png", "/plate.png", "C:/plate.png", "folder\\plate.png", "a/../plate.png", "a//plate.png", "https://example.com/plate.png"])("rejects an unsafe manifest image path: %s", async file => {
    const item = await scene(); item.plate.file = file
    expect(localMockupSceneSchema.safeParse(item).success).toBe(false)
  })
})

describe("local scene pack inspection", () => {
  it("preserves exact PNG plate/mask bytes and returns dynamic scene ids", async () => {
    const item = await scene("local-authored-scene")
    const result = await inspectLocalMockupScenePack(pack(packManifest([item])), new AbortController().signal)
    expect(result.manifest).toEqual(packManifest([item]))
    expect(result.scenes[0].scene).toEqual(item)
    expect(result.scenes[0].plate.type).toBe("image/png")
    expect(new Uint8Array(await result.scenes[0].plate.arrayBuffer())).toEqual(png)
    expect(new Uint8Array(await result.scenes[0].masks.front.arrayBuffer())).toEqual(png)
    expect(imageDecoder).toHaveBeenCalledTimes(2)
  })

  it("decodes shared imagery once while retaining each face mask mapping", async () => {
    const first = await scene("first"), second = await scene("second")
    second.faces[0].id = "back"
    const result = await inspectLocalMockupScenePack(pack(packManifest([first, second])), new AbortController().signal)
    expect(result.scenes[1].masks.back).toBe(result.scenes[0].masks.front)
    expect(imageDecoder).toHaveBeenCalledTimes(2)
  })

  it("supports a JPEG source plate and requires PNG masks", async () => {
    const jpeg = new Uint8Array([255, 216, 255, 192, 0, 11, 8, 0, 1, 0, 1, 1, 1, 17, 0, 255, 217])
    const item = await scene(); item.plate = { file: "plate.jpg", sha256: await hash(jpeg) }
    const result = await inspectLocalMockupScenePack(pack(packManifest([item]), { "plate.jpg": jpeg, "front-mask.png": png }), new AbortController().signal)
    expect(result.scenes[0].plate.type).toBe("image/jpeg")
    expect(new Uint8Array(await result.scenes[0].plate.arrayBuffer())).toEqual(jpeg)
    expect(localMockupSceneSchema.safeParse({ ...item, faces: [{ ...item.faces[0], mask: { file: "mask.jpg", sha256: await hash(jpeg) } }] }).success).toBe(false)
  })

  it.each(["../escape.png", "/absolute.png", "C:/drive.png", "a\\escape.png", "a/../../escape.png", "a//escape.png"])("rejects an unsafe ZIP entry: %s", async name => {
    await expect(inspectLocalMockupScenePack(pack(packManifest([await scene()]), { [name]: png }), new AbortController().signal)).rejects.toThrow("unsafe")
  })

  it("rejects duplicate ZIP entries before extracting any imagery", async () => {
    const archive = new Uint8Array(await pack(packManifest([await scene()]), { "plate.png": png, "front-mask.png": png, "spare.png": png }).arrayBuffer())
    const source = strToU8("spare.png"), target = strToU8("plate.png")
    for (let offset = 0; offset <= archive.length - source.length; offset++) if (source.every((byte, index) => archive[offset + index] === byte)) archive.set(target, offset)
    await expect(inspectLocalMockupScenePack(new Blob([archive.buffer]), new AbortController().signal)).rejects.toThrow("duplicate")
    expect(imageDecoder).not.toHaveBeenCalled()
  })

  it("requires every declared mask and rejects undeclared images or source PSD entries", async () => {
    const manifest = packManifest([await scene()]), signal = new AbortController().signal
    await expect(inspectLocalMockupScenePack(pack(manifest, { "plate.png": png }), signal)).rejects.toThrow("required scene plate or mask")
    await expect(inspectLocalMockupScenePack(pack(manifest, { "plate.png": png, "front-mask.png": png, "extra.png": png }), signal)).rejects.toThrow("not declared")
    await expect(inspectLocalMockupScenePack(pack(manifest, { "source.psd": strToU8("source") }), signal)).rejects.toThrow("only manifest.json")
  })

  it("rejects missing manifests, truncated archives and oversized entry declarations", async () => {
    const signal = new AbortController().signal
    await expect(inspectLocalMockupScenePack(new Blob([zipSync({ "plate.png": png }).buffer]), signal)).rejects.toThrow("manifest.json")
    const original = new Uint8Array(await pack(packManifest([await scene()])).arrayBuffer())
    await expect(inspectLocalMockupScenePack(new Blob([original.slice(0, 30).buffer]), signal)).rejects.toThrow()
    const view = new DataView(original.buffer)
    for (let offset = 0; offset <= original.length - 46; offset++) if (view.getUint32(offset, true) === 0x02014b50) { view.setUint32(offset + 24, 513 * 1024 * 1024, true); break }
    await expect(inspectLocalMockupScenePack(new Blob([original.buffer]), signal)).rejects.toThrow("expanded size")
  })

  it("rejects conflicting shared-image metadata, changed hashes and wrong PNG dimensions", async () => {
    const first = await scene(), second = await scene("second"), signal = new AbortController().signal
    second.plate.sha256 = "c".repeat(64)
    await expect(inspectLocalMockupScenePack(pack(packManifest([first, second])), signal)).rejects.toThrow("conflicting")
    first.plate.sha256 = "0".repeat(64)
    await expect(inspectLocalMockupScenePack(pack(packManifest([first])), signal)).rejects.toThrow("SHA-256")
    first.plate.sha256 = await hash(png); first.width = 2
    await expect(inspectLocalMockupScenePack(pack(packManifest([first])), signal)).rejects.toThrow("manifest dimensions")
  })

  it("rejects malformed PNG/JPEG payloads and native decoder failures", async () => {
    const item = await scene(), signal = new AbortController().signal
    const malformed = png.slice(); malformed[0] = 0
    item.plate.sha256 = await hash(malformed)
    await expect(inspectLocalMockupScenePack(pack(packManifest([item]), { "plate.png": malformed, "front-mask.png": png }), signal)).rejects.toThrow("complete PNG")
    item.plate = { file: "plate.jpg", sha256: await hash(png) }
    await expect(inspectLocalMockupScenePack(pack(packManifest([item]), { "plate.jpg": png, "front-mask.png": png }), signal)).rejects.toThrow("complete JPEG")
    item.plate = { file: "plate.png", sha256: await hash(png) }
    imageDecoder.mockRejectedValueOnce(new Error("PNG decode failed"))
    await expect(inspectLocalMockupScenePack(pack(packManifest([item])), signal)).rejects.toThrow("PNG decode failed")
  })

  it("honors cancellation before reads and closes late decoded images after cancellation", async () => {
    const already = new AbortController(); already.abort()
    const read = vi.fn(); const file = pack(packManifest([await scene()]))
    vi.spyOn(file, "arrayBuffer").mockImplementation(read)
    await expect(inspectLocalMockupScenePack(file, already.signal)).rejects.toMatchObject({ name: "AbortError" })
    expect(read).not.toHaveBeenCalled()
    const gate = deferred<ImageBitmap>(), entered = deferred<void>(), close = vi.fn(), controller = new AbortController()
    imageDecoder.mockImplementationOnce(() => { entered.resolve(); return gate.promise })
    const pending = inspectLocalMockupScenePack(pack(packManifest([await scene()])), controller.signal)
    const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" })
    await entered.promise; controller.abort(); await rejected
    gate.resolve({ width: 1, height: 1, close } as unknown as ImageBitmap)
    await gate.promise; await Promise.resolve()
    expect(close).toHaveBeenCalledOnce()
  })

  it("does not open IndexedDB for an invalid pack and reports unavailable local storage clearly", async () => {
    const open = vi.fn(); vi.stubGlobal("indexedDB", { open })
    await expect(importLocalMockupScenePack(pack({}, {}), new AbortController().signal)).rejects.toThrow()
    expect(open).not.toHaveBeenCalled()
    vi.stubGlobal("indexedDB", undefined)
    await expect(listLocalMockupScenes()).rejects.toThrow("unavailable")
  })

  it("enforces the compressed pack byte limit before allocating input bytes", async () => {
    class OversizedBlob extends Blob { override get size(): number { return MAX_LOCAL_SCENE_PACK_BYTES + 1 } }
    const blob = new OversizedBlob(), read = vi.spyOn(blob, "arrayBuffer")
    await expect(inspectLocalMockupScenePack(blob, new AbortController().signal)).rejects.toThrow("256 MiB")
    expect(read).not.toHaveBeenCalled()
  })

  it("closes an IndexedDB connection that opens after cancellation", async () => {
    const close = vi.fn(), controller = new AbortController()
    const request: { result: { close: () => void }; onsuccess?: () => void; onblocked?: () => void; onerror?: () => void } = { result: { close } }
    vi.stubGlobal("indexedDB", { open: () => request })
    const pending = listLocalMockupScenes(controller.signal), rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" })
    controller.abort(); await rejected
    request.onsuccess?.()
    expect(close).toHaveBeenCalledOnce()
  })

  it("bounds a blocked IndexedDB open and closes its late connection", async () => {
    vi.useFakeTimers()
    const close = vi.fn()
    const request: { result: { close: () => void }; onsuccess?: () => void; onblocked?: () => void; onerror?: () => void } = { result: { close } }
    vi.stubGlobal("indexedDB", { open: () => request })
    const pending = listLocalMockupScenes(), rejected = expect(pending).rejects.toThrow("timed out")
    await vi.advanceTimersByTimeAsync(15_000); await rejected
    request.onsuccess?.()
    expect(close).toHaveBeenCalledOnce()
  })
})
