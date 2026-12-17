import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { brandBoardSchema, brandIdentityStudySchema, IDENTITY_MASTER_ROLES, newBrandBoard, type BrandBoard, type BrandBoardAssetLoader } from "../src/lib/brand-board"
import { identityStudyManifestSchema, identityStudySourcesKey, importIdentityStudy, loadIdentityStudySources, prepareIdentityStudyImport, snapshotIdentityStudySources, type IdentityStudyManifest } from "../src/lib/brand-identity-study"
import { sanitizeBrandSvg } from "../src/lib/brand-board-assets"
import { getAsset, putAsset, removeAsset } from "../src/lib/creative/storage"
import { brandDraftSchema, emptyBrand, type BrandKit } from "../src/lib/brand-kit"
import { BrandBoardHistory } from "../src/lib/brand-board-history"
import { readBrandRecovery, writeBrandRecovery } from "../src/lib/brand-recovery"

vi.mock("../src/lib/creative/storage", () => ({ putAsset: vi.fn(), getAsset: vi.fn(), removeAsset: vi.fn() }))
// Native DOMParser/sanitizer behavior is exercised by the real-browser verifier.
// Unit tests isolate the transaction and ensure sanitizer rejection propagates.
vi.mock("../src/lib/brand-board-assets", async importOriginal => {
  const actual = await importOriginal<typeof import("../src/lib/brand-board-assets")>()
  return { ...actual, sanitizeBrandSvg: vi.fn((source: string) => source.replace(/ data-source="[^"]*"/g, "")) }
})

const stored = new Map<string, Blob>()
const key = (namespace: string, id: string) => `${namespace}:${id}`
const assetLoader: BrandBoardAssetLoader = (namespace, asset) => getAsset(namespace, asset.id, asset.mime)
const manifest = (reverse = true): IdentityStudyManifest => ({
  format: "friday-identity-study", version: 1, name: "Northstar", rationale: "The open axis connects the symbol and letter counters.", provenance: { kind: "authored", source: "Independent vector study, reviewed locally" },
  variants: { primary: { background: "#ecede7", symbol: "symbol.svg", wordmark: "wordmark.svg", horizontalLockup: "lockup.svg" }, ...(reverse ? { reverse: { background: "#1d2321", symbol: "symbol-reverse.svg", wordmark: "wordmark-reverse.svg", horizontalLockup: "lockup-reverse.svg" } } : {}) },
})
function files(value = manifest()): File[] {
  const inputs = [new File([JSON.stringify(value)], "identity-study.json", { type: "application/json" })]
  for (const variant of ["primary", "reverse"] as const) {
    const set = value.variants[variant]
    if (set) for (const [index, role] of IDENTITY_MASTER_ROLES.entries()) inputs.push(new File([`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${100 + index * 200} 100" data-source="exact original"><title>${variant} ${role}</title><path fill="${variant === "primary" ? "#1d2321" : "#ecede7"}" d="M8 8h84v84H8z"/></svg>`], set[role], { type: "image/svg+xml" }))
  }
  return inputs
}
async function adopted(input = newBrandBoard("project-a"), reverse = true): Promise<BrandBoard> {
  return importIdentityStudy(input, await prepareIdentityStudyImport(files(manifest(reverse)), "Northstar"), new AbortController().signal, () => true, () => undefined)
}
function deferred() {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>(finish => { resolve = finish })
  return { promise, resolve }
}
beforeEach(() => {
  stored.clear()
  vi.mocked(sanitizeBrandSvg).mockReset().mockImplementation(source => source.replace(/ data-source="[^"]*"/g, ""))
  // importBrandAsset closes over its real sanitizer. Supply only the DOM shape
  // of these known fixtures; real SVG parsing/security stays a browser gate.
  vi.stubGlobal("DOMParser", class {
    parseFromString(source: string) {
      const values = new Map([...source.split(">")[0].matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value]))
      const root = {
        localName: "svg", namespaceURI: "http://www.w3.org/2000/svg", source,
        querySelectorAll: () => [],
        get attributes() { return [...values].map(([name, value]) => ({ name, localName: name, value, prefix: null })) },
        hasAttribute: (name: string) => values.has(name), getAttribute: (name: string) => values.get(name) ?? null,
        setAttribute: (name: string, value: string) => { values.set(name, value) },
        removeAttributeNode: (attribute: { name: string }) => { values.delete(attribute.name) },
      }
      return { documentElement: root, querySelector: () => null }
    }
  })
  vi.stubGlobal("XMLSerializer", class { serializeToString(element: { source: string }) { return element.source } })
  vi.stubGlobal("Image", class { src = ""; naturalWidth = 400; naturalHeight = 100; decode = async () => undefined })
  vi.mocked(putAsset).mockReset().mockImplementation(async (namespace, id, blob) => { stored.set(key(namespace, id), blob) })
  vi.mocked(getAsset).mockReset().mockImplementation(async (namespace, id) => {
    const blob = stored.get(key(namespace, id))
    if (!blob) throw new Error("Missing original")
    return blob
  })
  vi.mocked(removeAsset).mockReset().mockImplementation(async (namespace, id) => { stored.delete(key(namespace, id)) })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe("strict identity master manifest and review", () => {
  it("accepts complete primary/optional reverse roles and keeps old boards unchanged", () => {
    expect(identityStudyManifestSchema.parse(manifest())).toEqual(manifest())
    expect(identityStudyManifestSchema.parse(manifest(false)).variants.reverse).toBeUndefined()
    const old = newBrandBoard("project-a")
    expect(brandBoardSchema.parse(old)).toEqual(old)
    expect(old.identityStudy).toBeUndefined()
  })
  it.each(["../symbol.svg", "folder/symbol.svg", "folder\\symbol.svg", "x:stream.svg", " symbol.svg", "symbol.svg\n", "symbol.png", "x\u0000.svg"])("rejects unsafe or mismatched master filename %s", name => {
    const input = manifest(); input.variants.primary.symbol = name
    expect(identityStudyManifestSchema.safeParse(input).success).toBe(false)
  })
  it("rejects missing/unknown roles, duplicate files and ambiguous ground variants", () => {
    const input = manifest()
    for (const invalid of [
      { ...input, execute: "ignored command" },
      { ...input, variants: { primary: { ...input.variants.primary, stacked: "stacked.svg" } } },
      { ...input, variants: { primary: { ...input.variants.primary, wordmark: undefined } } },
      { ...input, variants: { primary: { ...input.variants.primary, wordmark: "SYMBOL.SVG" } } },
      { ...input, variants: { ...input.variants, reverse: { ...input.variants.reverse, background: "#ECEDE7" } } },
      { ...input, provenance: { ...input.provenance, claimsOwnership: true } },
    ]) expect(identityStudyManifestSchema.safeParse(invalid).success).toBe(false)
  })
  it("captures all three roles separately with sanitized previews while preserving original bytes", async () => {
    const originals = files(manifest(false)), prepared = await prepareIdentityStudyImport(originals, "Northstar")
    expect(prepared.preview.map(({ variant, role }) => [variant, role])).toEqual(IDENTITY_MASTER_ROLES.map(role => ["primary", role]))
    for (const entry of prepared.preview) {
      expect(decodeURIComponent(entry.dataUrl)).not.toContain("data-source")
      expect(await entry.file.text()).toContain('data-source="exact original"')
      expect(originals).toContain(entry.file)
    }
    const leaked = prepared.manifest; leaked.name = "Altered"
    const preview = prepared.preview; preview[0].dataUrl = "data:bad"; preview.pop()
    expect(prepared.manifest.name).toBe("Northstar")
    expect(prepared.preview).toHaveLength(3)
    expect(prepared.preview[0].dataUrl).not.toBe("data:bad")
    expect(putAsset).not.toHaveBeenCalled()
  })
  it("rejects another name, incomplete/extra selections and duplicate selected filenames before writes", async () => {
    await expect(prepareIdentityStudyImport(files(), "Someone else")).rejects.toThrow(/authored for/)
    await expect(prepareIdentityStudyImport(files().slice(0, -1), "Northstar")).rejects.toThrow(/match every role/)
    const wrong = files(manifest(false)); wrong[1] = new File(["shape"], "renamed.svg")
    await expect(prepareIdentityStudyImport(wrong, "Northstar")).rejects.toThrow(/match every role/)
    await expect(prepareIdentityStudyImport([...files(manifest(false)), new File(["shape"], "extra.svg")], "Northstar")).rejects.toThrow(/no extra files/)
    const duplicate = files(); duplicate[1] = new File(["shape"], "WORDMARK.SVG")
    await expect(prepareIdentityStudyImport(duplicate, "Northstar")).rejects.toThrow(/distinct filenames/)
    expect(putAsset).not.toHaveBeenCalled()
  })
  it("bounds manifest/vector bytes and propagates real sanitizer rejection before adoption", async () => {
    const oversized = files(manifest(false)); oversized[0] = new File([" ".repeat(24_001)], "identity-study.json")
    await expect(prepareIdentityStudyImport(oversized, "Northstar")).rejects.toThrow(/24 KB/)
    const hugeSvg = files(manifest(false)); hugeSvg[1] = new File([" ".repeat(1_000_001)], "symbol.svg")
    await expect(prepareIdentityStudyImport(hugeSvg, "Northstar")).rejects.toThrow(/1 MB/)
    const invalidUtf8 = files(manifest(false)); invalidUtf8[1] = new File([new Uint8Array([0xff])], "symbol.svg")
    await expect(prepareIdentityStudyImport(invalidUtf8, "Northstar")).rejects.toThrow(/UTF-8/)
    vi.mocked(sanitizeBrandSvg).mockImplementationOnce(() => { throw new Error("Export a plain-path SVG: text is not supported.") })
    await expect(prepareIdentityStudyImport(files(manifest(false)), "Northstar")).rejects.toThrow(/plain-path SVG/)
    expect(putAsset).not.toHaveBeenCalled()
  })
  it("rejects sanitizer loss of visual attributes instead of revealing hidden construction guides", async () => {
    const selected = files(manifest(false)), source = await selected[1].text()
    selected[1] = new File([source.replace("<svg ", '<svg display="none" ')], "symbol.svg", { type: "image/svg+xml" })
    vi.mocked(sanitizeBrandSvg).mockImplementationOnce(svg => svg.replace(' display="none"', ""))
    await expect(prepareIdentityStudyImport(selected, "Northstar")).rejects.toThrow(/display would be removed/)
    expect(putAsset).not.toHaveBeenCalled()
  })
  it("rejects root viewport proportions that sanitization would change", async () => {
    const selected = files(manifest(false)), source = await selected[1].text()
    selected[1] = new File([source.replace("<svg ", '<svg width="200" height="100" ')], "symbol.svg", { type: "image/svg+xml" })
    vi.mocked(sanitizeBrandSvg).mockImplementationOnce(svg => svg.replace('width="200"', 'width="100"'))
    await expect(prepareIdentityStudyImport(selected, "Northstar")).rejects.toThrow(/viewport proportions/)
    expect(putAsset).not.toHaveBeenCalled()
  })
})

describe("atomic reviewed identity master adoption", () => {
  it("publishes one complete set and preserves the previous original logo", async () => {
    const board = newBrandBoard("project-a"), logo = { id: crypto.randomUUID(), name: "prior.png", mime: "image/png" as const, bytes: 1, sha256: "0".repeat(64) }
    const original = { ...board, logo, assetImports: 15 }, publish = vi.fn(() => true), assertCurrent = vi.fn()
    const next = await importIdentityStudy(original, await prepareIdentityStudyImport(files(), "Northstar"), new AbortController().signal, publish, assertCurrent)
    expect(publish).toHaveBeenCalledExactlyOnceWith(next)
    expect(next.identityStudy?.name).toBe("Northstar")
    expect(next.logo).toEqual(logo)
    expect(next.assetNamespace).toBe(board.assetNamespace)
    expect(next.assetImports).toBe(21)
    expect(new Set([next.identityStudy?.variants.primary.symbol.id, next.identityStudy?.variants.primary.wordmark.id, next.identityStudy?.variants.primary.horizontalLockup.id]).size).toBe(3)
    expect(stored.size).toBe(6)
    expect(removeAsset).not.toHaveBeenCalled()
    expect(assertCurrent.mock.calls.length).toBeGreaterThanOrEqual(14)
  })
  it("preflights complete batch capacity and preserves all prior files", async () => {
    const board = { ...newBrandBoard("project-a"), assetImports: 123 }, prepared = await prepareIdentityStudyImport(files(), "Northstar")
    await expect(importIdentityStudy(board, prepared, new AbortController().signal, () => true, () => undefined)).rejects.toThrow(/insufficient upload capacity/)
    expect(putAsset).not.toHaveBeenCalled()
    const exactFit = await adopted({ ...board, assetImports: 122 })
    expect(exactFit.assetImports).toBe(128)
  })
  it.each([1, 2, 5])("rolls back a stale draft after %i imports, leaving previous artwork intact", async count => {
    const board = newBrandBoard("project-a"), originalId = crypto.randomUUID()
    stored.set(key(board.assetNamespace, originalId), new Blob(["previous artwork"]))
    const publish = vi.fn(() => true), prepared = await prepareIdentityStudyImport(files(), "Northstar")
    await expect(importIdentityStudy(board, prepared, new AbortController().signal, publish, () => {
      if (vi.mocked(putAsset).mock.calls.length >= count) throw new Error("The brand changed during adoption")
    })).rejects.toThrow(/brand changed/)
    expect(stored.size).toBe(1); expect(stored.has(key(board.assetNamespace, originalId))).toBe(true)
    expect(publish).not.toHaveBeenCalled()
  })
  it("rolls back a rejected publication and preserves a callback that already published before throwing", async () => {
    const board = newBrandBoard("project-a"), prepared = await prepareIdentityStudyImport(files(manifest(false)), "Northstar")
    await expect(importIdentityStudy(board, prepared, new AbortController().signal, () => false, () => undefined)).rejects.toThrow(/rejected/)
    expect(stored.size).toBe(0)
    let published: BrandBoard | undefined
    await expect(importIdentityStudy(board, prepared, new AbortController().signal, next => { published = next; throw new Error("Published callback failed") }, () => undefined)).rejects.toThrow(/callback failed/)
    expect(published?.identityStudy).toBeDefined()
    expect(stored.size).toBe(3)
  })
  it("waits for an aborted native write before cleaning the whole unpublished set", async () => {
    const board = newBrandBoard("project-a"), prepared = await prepareIdentityStudyImport(files(manifest(false)), "Northstar"), controller = new AbortController(), late = deferred(), started = deferred()
    vi.mocked(putAsset).mockImplementationOnce(async (namespace, id, blob) => { stored.set(key(namespace, id), blob) }).mockImplementationOnce(async (namespace, id, blob) => { started.resolve(); await late.promise; stored.set(key(namespace, id), blob) })
    const importing = importIdentityStudy(board, prepared, controller.signal, () => true, () => undefined)
    await started.promise
    controller.abort()
    await Promise.resolve()
    expect(stored.size).toBe(1)
    late.resolve()
    await expect(importing).rejects.toThrow(/cancelled/)
    expect(stored.size).toBe(0)
  })
})

describe("verified identity sources and persistence", () => {
  it("loads each role through its captured namespace, verifies bytes and returns isolated source snapshots", async () => {
    const board = await adopted(), loader = vi.fn(assetLoader), sources = await loadIdentityStudySources(board, loader)
    if (!sources) throw new Error("Expected verified masters")
    expect(sources.fingerprint).toBe(identityStudySourcesKey(board))
    const snapshot = snapshotIdentityStudySources(sources, "Northstar")
    expect(snapshot.variants.primary.symbol.bytes).not.toEqual(snapshot.variants.primary.wordmark.bytes)
    expect(new TextDecoder().decode(snapshot.variants.primary.symbol.bytes)).toContain("exact original")
    expect(decodeURIComponent(snapshot.variants.primary.symbol.dataUrl)).not.toContain("data-source")
    snapshot.variants.primary.symbol.bytes.fill(0); snapshot.study.name = "Tampered"; snapshot.variants.primary.wordmark.dataUrl = "data:bad"
    const fresh = snapshotIdentityStudySources(sources, "Northstar")
    expect(fresh.study.name).toBe("Northstar")
    expect(fresh.variants.primary.symbol.bytes[0]).toBe(60)
    expect(fresh.variants.primary.wordmark.dataUrl).not.toBe("data:bad")
    expect(loader.mock.calls.every(([namespace]) => namespace === board.assetNamespace)).toBe(true)
    expect(() => snapshotIdentityStudySources(sources, "A different name")).toThrow(/authored for/)
  })
  it("refuses tampered bytes, missing cross-project originals and cancelled reads", async () => {
    const board = await adopted(), first = board.identityStudy?.variants.primary.symbol
    if (!first) throw new Error("Expected a master asset")
    const blob = stored.get(key(board.assetNamespace, first.id))
    if (!blob) throw new Error("Expected original bytes")
    stored.set(key(board.assetNamespace, first.id), new Blob([new Uint8Array(blob.size)]))
    await expect(loadIdentityStudySources(board, assetLoader)).rejects.toThrow(/hash does not match/)
    stored.set(key(board.assetNamespace, first.id), new Blob(["short"]))
    await expect(loadIdentityStudySources(board, assetLoader)).rejects.toThrow(/bytes do not match/)
    await expect(loadIdentityStudySources({ ...board, assetNamespace: crypto.randomUUID() }, assetLoader)).rejects.toThrow(/Missing original/)
    const controller = new AbortController(); controller.abort()
    await expect(loadIdentityStudySources(board, assetLoader, controller.signal)).rejects.toThrow(/cancelled/)
    expect(await loadIdentityStudySources(newBrandBoard("project-a"), assetLoader)).toBeUndefined()
  })
  it("keys all study metadata and ownership while ignoring unrelated board copy", async () => {
    const board = await adopted(), study = board.identityStudy
    if (!study) throw new Error("Expected a saved study")
    const first = identityStudySourcesKey(board)
    expect(identityStudySourcesKey({ ...board, tagline: "New copy" })).toBe(first)
    for (const changed of [
      { ...board, projectId: "project-b" }, { ...board, assetNamespace: crypto.randomUUID() },
      { ...board, identityStudy: { ...study, rationale: "An updated rationale" } },
      { ...board, identityStudy: { ...study, variants: { ...study.variants, primary: { ...study.variants.primary, background: "#123456" } } } },
    ]) expect(identityStudySourcesKey(changed)).not.toBe(first)
  })
  it("rejects malformed stored role metadata and preserves complete studies through recovery and undo/redo", async () => {
    const board = await adopted(), study = board.identityStudy
    if (!study) throw new Error("Expected a saved study")
    expect(brandIdentityStudySchema.safeParse({ ...study, variants: { primary: { ...study.variants.primary, symbol: { ...study.variants.primary.symbol, mime: "image/png" } } } }).success).toBe(false)
    expect(brandIdentityStudySchema.safeParse({ ...study, variants: { primary: { ...study.variants.primary, wordmark: study.variants.primary.symbol } } }).success).toBe(false)
    const storage = new Map<string, string>()
    vi.stubGlobal("localStorage", { getItem: (id: string) => storage.get(id) ?? null, setItem: (id: string, value: string) => storage.set(id, value), removeItem: (id: string) => storage.delete(id) })
    const draft = brandDraftSchema.parse({ ...emptyBrand(), name: "Northstar", board }) as BrandKit & { board: BrandBoard }
    writeBrandRecovery(board.projectId, draft, undefined, null)
    expect(readBrandRecovery(board.projectId)?.draft.board?.identityStudy).toEqual(study)
    const history = new BrandBoardHistory<typeof draft>()
    let current = draft
    expect(history.commit(current, { ...draft, board: { ...board, identityStudy: undefined } }, next => { current = next })).toBe(true)
    expect(current.board.identityStudy).toBeUndefined()
    expect(history.move("undo", current, next => { current = next })).toBe(true)
    expect(current.board.identityStudy).toEqual(study)
    expect(history.move("redo", current, next => { current = next })).toBe(true)
    expect(current.board.identityStudy).toBeUndefined()
    expect(current.board.assetImports).toBe(6)
  })
})
