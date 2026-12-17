import { afterEach, describe, expect, it, vi } from "vitest"
import { FONT_LIBRARY_COMMIT, filterFontFamilies, fontCatalogSchema, readLibraryFont, type LibraryFamily } from "../src/lib/font-library"
import { invokeCommand } from "../src/lib/ipc"

vi.mock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: vi.fn() }))
afterEach(() => { vi.resetAllMocks(); vi.useRealTimers() })

async function fixture() {
  const bytes = new Uint8Array([0, 1, 0, 0, 1, 2, 3]), licenseText = "SIL OPEN FONT LICENSE Version 1.1"
  const hash = async (value: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", value))].map(byte => byte.toString(16).padStart(2, "0")).join("")
  const font = { family: "Amiri", fullName: "Amiri Regular", style: "Regular", file: "ofl/amiri/Amiri-Regular.ttf", bytes: bytes.length, sha256: await hash(bytes) }
  const family: LibraryFamily = { id: "amiri", name: "Amiri", category: "SERIF", subsets: ["arabic", "latin"], license: "ofl/amiri/OFL.txt", licenseSha256: await hash(new TextEncoder().encode(licenseText)), fonts: [font] }
  const original = { font, bytes: [...bytes], licenseText, licenseSha256: family.licenseSha256, commit: FONT_LIBRARY_COMMIT, sourceUrl: `https://github.com/google/fonts/tree/${FONT_LIBRARY_COMMIT}/ofl/amiri` }
  return { font, family, original, bytes }
}

describe("local font library originals", () => {
  it("filters real script coverage and all search words", async () => {
    const { family } = await fixture()
    expect(filterFontFamilies([family], "AMIRI serif", "arabic")).toEqual([family])
    expect(filterFontFamilies([family], "Amiri missing", "all")).toEqual([])
    expect(filterFontFamilies([family], "", "greek")).toEqual([])
    expect(filterFontFamilies([family], "", "latin")).toEqual([family])
    expect(filterFontFamilies([family], "Amiri Regular", "arabic")).toEqual([family])
  })
  it("retains exact original bytes, filename and verified license provenance", async () => {
    const { font, family, original, bytes } = await fixture()
    vi.mocked(invokeCommand).mockResolvedValue(original)
    const selected = await readLibraryFont(family, font, new AbortController().signal)
    expect(new Uint8Array(await selected.file.arrayBuffer())).toEqual(bytes)
    expect(selected.file.name).toBe("Amiri-Regular.ttf")
    expect(selected.license).toMatchObject({ spdx: "OFL-1.1", text: original.licenseText, sha256: family.licenseSha256, commit: FONT_LIBRARY_COMMIT })
    expect(selected.typeface).toBe("Amiri")
    expect(invokeCommand).toHaveBeenCalledWith("font_library_original", { familyId: "amiri", file: font.file })
  })
  it("rejects corrupted originals, licenses and substituted source metadata", async () => {
    const { font, family, original } = await fixture()
    for (const changed of [{ ...original, bytes: [0, 1, 0, 0, 1, 2, 4] }, { ...original, licenseText: "SIL OPEN FONT LICENSE altered" }, { ...original, sourceUrl: "https://example.com/unrelated" }]) {
      vi.mocked(invokeCommand).mockResolvedValue(changed)
      await expect(readLibraryFont(family, font, new AbortController().signal)).rejects.toThrow(/changed|match/)
    }
  })
  it("rejects fonts outside the selected family before native reads", async () => {
    const { font, family } = await fixture()
    await expect(readLibraryFont(family, { ...font, file: "../private.ttf" }, new AbortController().signal)).rejects.toThrow("selected family")
    expect(invokeCommand).not.toHaveBeenCalled()
  })
  it("cancels pending native reads promptly and ignores late completion", async () => {
    const { font, family, original } = await fixture(), controller = new AbortController()
    let resolveRead: (value: unknown) => void = () => undefined
    vi.mocked(invokeCommand).mockImplementation(() => new Promise(resolve => { resolveRead = resolve }))
    const pending = readLibraryFont(family, font, controller.signal)
    const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" })
    controller.abort(); await rejected
    resolveRead(original)
    await Promise.resolve()
    expect(invokeCommand).toHaveBeenCalledTimes(1)
  })
  it("bounds stalled native reads", async () => {
    const { font, family } = await fixture()
    vi.useFakeTimers()
    vi.mocked(invokeCommand).mockImplementation(() => new Promise(() => {}))
    const rejected = expect(readLibraryFont(family, font, new AbortController().signal)).rejects.toThrow("too long")
    await vi.advanceTimersByTimeAsync(15001); await rejected
  })
  it("rejects unpinned or oversized catalog metadata", async () => {
    const { family } = await fixture(), catalog = { version: 1, source: "https://github.com/google/fonts", commit: FONT_LIBRARY_COMMIT, families: [family] }
    expect(fontCatalogSchema.parse(catalog).families).toHaveLength(1)
    expect(() => fontCatalogSchema.parse({ ...catalog, commit: "main" })).toThrow()
    expect(() => fontCatalogSchema.parse({ ...catalog, families: [{ ...family, fonts: [{ ...family.fonts[0], bytes: 8_000_001 }] }] })).toThrow()
  })
})
