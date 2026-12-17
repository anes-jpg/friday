import { afterEach, describe, expect, it, vi } from "vitest"
import { FONT_LIBRARY_COMMIT, readFontCatalog } from "../src/lib/font-library"
import { invokeCommand } from "../src/lib/ipc"

vi.mock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: vi.fn() }))
afterEach(() => { vi.resetAllMocks(); vi.useRealTimers() })
const catalog = { version: 1, source: "https://github.com/google/fonts", commit: FONT_LIBRARY_COMMIT, families: [] }

describe("font catalog recovery", () => {
  it("ends a stalled catalog read with a retryable timeout", async () => {
    vi.useFakeTimers()
    vi.mocked(invokeCommand).mockImplementation(() => new Promise(() => {}))
    let failure: unknown
    void readFontCatalog().catch(error => { failure = error })
    await vi.advanceTimersByTimeAsync(15001)
    expect(failure).toBeInstanceOf(Error)
    expect(failure).toMatchObject({ message: expect.stringContaining("too long") })
  })
  it("does not start a read after the owning panel has closed", async () => {
    const abort = new AbortController(); abort.abort()
    await expect(readFontCatalog(abort.signal)).rejects.toMatchObject({ name: "AbortError" })
    expect(invokeCommand).not.toHaveBeenCalled()
  })
  it("cancels the panel wait promptly and ignores a late reply", async () => {
    vi.useFakeTimers()
    const abort = new AbortController()
    let resolveRead: (value: unknown) => void = () => undefined
    vi.mocked(invokeCommand).mockImplementation(() => new Promise(resolve => { resolveRead = resolve }))
    let failure: unknown
    void readFontCatalog(abort.signal).catch(error => { failure = error })
    abort.abort(); await Promise.resolve(); await Promise.resolve()
    expect(failure).toMatchObject({ name: "AbortError" })
    expect(vi.getTimerCount()).toBe(0)
    resolveRead(catalog); await Promise.resolve()
    expect(failure).toMatchObject({ name: "AbortError" })
  })
  it("cleans up after success or failure", async () => {
    vi.useFakeTimers()
    vi.mocked(invokeCommand).mockResolvedValue(catalog)
    await expect(readFontCatalog()).resolves.toEqual(catalog)
    expect(vi.getTimerCount()).toBe(0)
    vi.mocked(invokeCommand).mockRejectedValue(new Error("Catalog unavailable"))
    await expect(readFontCatalog()).rejects.toThrow("Catalog unavailable")
    expect(vi.getTimerCount()).toBe(0)
  })
  it("keeps a fresh retry when the expired native read replies later", async () => {
    vi.useFakeTimers()
    let resolveOld: (value: unknown) => void = () => undefined
    vi.mocked(invokeCommand).mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve }))
    let firstFailure: unknown
    void readFontCatalog().catch(error => { firstFailure = error })
    await vi.advanceTimersByTimeAsync(15001)
    expect(firstFailure).toBeInstanceOf(Error)
    vi.mocked(invokeCommand).mockResolvedValueOnce(catalog)
    const fresh = await readFontCatalog()
    resolveOld({ ...catalog, commit: "stale" }); await Promise.resolve()
    expect(fresh).toEqual(catalog)
    expect(firstFailure).toMatchObject({ message: expect.stringContaining("too long") })
    expect(vi.getTimerCount()).toBe(0)
  })
})
