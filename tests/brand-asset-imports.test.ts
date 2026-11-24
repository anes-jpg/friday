import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { newBrandBoard } from "../src/lib/brand-board"
import { importBrandAsset, withBrandAssetImports } from "../src/lib/brand-board-assets"
import { getAsset, putAsset, removeAsset } from "../src/lib/creative/storage"

vi.mock("../src/lib/creative/storage", () => ({ putAsset: vi.fn(), getAsset: vi.fn(), removeAsset: vi.fn() }))

const stored = new Map<string, Blob>()
const key = (namespace: string, id: string) => `${namespace}:${id}`
const imageFile = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3])], "artwork.png", { type: "image/png" })
function deferred() {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>(finish => { resolve = finish })
  return { promise, resolve }
}

beforeEach(() => {
  stored.clear()
  vi.stubGlobal("Image", class {
    src = ""
    naturalWidth = 32
    naturalHeight = 16
    decode = async () => undefined
  })
  vi.mocked(putAsset).mockReset().mockImplementation(async (namespace, id, blob) => { stored.set(key(namespace, id), blob) })
  vi.mocked(getAsset).mockReset().mockImplementation(async (namespace, id) => {
    const blob = stored.get(key(namespace, id))
    if (!blob) throw new Error("Missing original")
    return blob
  })
  vi.mocked(removeAsset).mockReset().mockImplementation(async (namespace, id) => { stored.delete(key(namespace, id)) })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe("unpublished brand artwork cleanup", () => {
  it("removes a failed verification read without touching an existing original", async () => {
    const board = newBrandBoard("project-a"), originalId = crypto.randomUUID()
    stored.set(key(board.assetNamespace, originalId), new Blob(["saved original"]))
    vi.mocked(getAsset).mockRejectedValueOnce(new Error("Read failed"))
    await expect(importBrandAsset(board, "application", imageFile(), new AbortController().signal)).rejects.toThrow("Read failed")
    expect(stored.size).toBe(1)
    expect(stored.has(key(board.assetNamespace, originalId))).toBe(true)
    expect(removeAsset).toHaveBeenCalledWith(board.assetNamespace, vi.mocked(putAsset).mock.calls[0][1])
  })

  it("removes a newly stored asset when its verification hash differs", async () => {
    const board = newBrandBoard("project-a")
    vi.mocked(getAsset).mockResolvedValueOnce(new Blob([new Uint8Array(imageFile().size)]))
    await expect(importBrandAsset(board, "logo", imageFile(), new AbortController().signal)).rejects.toThrow(/bytes do not match/)
    expect(stored.size).toBe(0)
  })

  it("waits for an aborted late write to settle before removing its exact asset", async () => {
    const board = newBrandBoard("project-a"), controller = new AbortController(), write = deferred()
    vi.mocked(putAsset).mockImplementationOnce(async (namespace, id, blob) => { await write.promise; stored.set(key(namespace, id), blob) })
    const importing = importBrandAsset(board, "application", imageFile(), controller.signal)
    const rejection = expect(importing).rejects.toMatchObject({ name: "AbortError" })
    await vi.waitFor(() => expect(putAsset).toHaveBeenCalledTimes(1))
    controller.abort()
    await Promise.resolve()
    expect(removeAsset).not.toHaveBeenCalled()
    write.resolve()
    await rejection
    expect(removeAsset).toHaveBeenCalledTimes(1)
    expect(stored.size).toBe(0)
    expect(getAsset).not.toHaveBeenCalled()
  })

  it("cleans a write that stored bytes before reporting failure", async () => {
    const board = newBrandBoard("project-a")
    vi.mocked(putAsset).mockImplementationOnce(async (namespace, id, blob) => { stored.set(key(namespace, id), blob); throw new Error("Write acknowledgement failed") })
    await expect(importBrandAsset(board, "application", imageFile(), new AbortController().signal)).rejects.toThrow("Write acknowledgement failed")
    expect(stored.size).toBe(0)
  })

  it("cleans a timed-out native write after its late acknowledgement", async () => {
    vi.useFakeTimers()
    const board = newBrandBoard("project-a"), write = deferred()
    vi.mocked(putAsset).mockImplementationOnce(async (namespace, id, blob) => { await write.promise; stored.set(key(namespace, id), blob) })
    const importing = importBrandAsset(board, "application", imageFile(), new AbortController().signal)
    const rejection = expect(importing).rejects.toThrow(/Import timed out/)
    await vi.waitFor(() => expect(putAsset).toHaveBeenCalledTimes(1))
    await vi.advanceTimersByTimeAsync(15_001)
    expect(removeAsset).not.toHaveBeenCalled()
    write.resolve()
    await rejection
    expect(stored.size).toBe(0)
    expect(removeAsset).toHaveBeenCalledTimes(1)
  })

  it("awaits cleanup and preserves both the original and cleanup failures", async () => {
    const board = newBrandBoard("project-a"), cleanup = deferred()
    vi.mocked(getAsset).mockRejectedValueOnce(new Error("Read failed"))
    vi.mocked(removeAsset).mockImplementationOnce(async () => { await cleanup.promise; throw new Error("Cleanup storage failed") })
    let settled = false
    const importing = importBrandAsset(board, "application", imageFile(), new AbortController().signal)
    const outcome = importing.then(() => { settled = true; return undefined }, failure => { settled = true; return failure as AggregateError })
    await vi.waitFor(() => expect(removeAsset).toHaveBeenCalledTimes(1))
    expect(settled).toBe(false)
    cleanup.resolve()
    const failure = await outcome
    expect(failure).toBeInstanceOf(AggregateError)
    expect(failure?.message).toContain("Read failed")
    expect(failure?.message).toContain("Cleanup storage failed")
    expect(failure?.errors).toHaveLength(2)
  })

  it("rolls back every newly imported batch asset after ownership rejection", async () => {
    const board = newBrandBoard("project-a"), originalId = crypto.randomUUID()
    stored.set(key(board.assetNamespace, originalId), new Blob(["saved original"]))
    await expect(withBrandAssetImports(new AbortController().signal, async importAsset => {
      await importAsset(board, "application", imageFile())
      await importAsset(board, "application", imageFile())
      throw new Error("The brand changed")
    })).rejects.toThrow("The brand changed")
    expect(removeAsset).toHaveBeenCalledTimes(2)
    expect(stored.size).toBe(1)
    expect(stored.has(key(board.assetNamespace, originalId))).toBe(true)
  })

  it("cleans a successful batch prefix when the following image fails verification", async () => {
    const board = newBrandBoard("project-a")
    vi.mocked(getAsset).mockImplementationOnce(async (namespace, id) => stored.get(key(namespace, id))!).mockRejectedValueOnce(new Error("Second read failed"))
    await expect(withBrandAssetImports(new AbortController().signal, async importAsset => {
      await importAsset(board, "application", imageFile())
      await importAsset(board, "application", imageFile())
    })).rejects.toThrow("Second read failed")
    expect(stored.size).toBe(0)
    expect(removeAsset).toHaveBeenCalledTimes(2)
  })

  it("waits for concurrent late imports before rolling back a rejected batch", async () => {
    const board = newBrandBoard("project-a"), write = deferred()
    vi.mocked(putAsset).mockImplementationOnce(async (namespace, id, blob) => { stored.set(key(namespace, id), blob) })
      .mockImplementationOnce(async (namespace, id, blob) => { await write.promise; stored.set(key(namespace, id), blob) })
    vi.mocked(getAsset).mockRejectedValueOnce(new Error("First read failed"))
    const importing = withBrandAssetImports(new AbortController().signal, async importAsset => {
      await Promise.all([importAsset(board, "application", imageFile()), importAsset(board, "application", imageFile())])
    })
    const rejection = expect(importing).rejects.toThrow("First read failed")
    await vi.waitFor(() => expect(removeAsset).toHaveBeenCalledTimes(1))
    write.resolve()
    await rejection
    expect(removeAsset).toHaveBeenCalledTimes(2)
    expect(stored.size).toBe(0)
  })

  it("retains accepted imports and returns the action result", async () => {
    const board = newBrandBoard("project-a")
    const asset = await withBrandAssetImports(new AbortController().signal, async importAsset => importAsset(board, "application", imageFile()))
    expect(stored.has(key(board.assetNamespace, asset.id))).toBe(true)
    expect(removeAsset).not.toHaveBeenCalled()
  })

  it("attempts all batch cleanups and exposes cleanup failure with the ownership error", async () => {
    const board = newBrandBoard("project-a")
    vi.mocked(removeAsset).mockRejectedValueOnce(new Error("Cleanup refused"))
    await expect(withBrandAssetImports(new AbortController().signal, async importAsset => {
      await importAsset(board, "application", imageFile())
      await importAsset(board, "application", imageFile())
      throw new Error("Ownership rejected")
    })).rejects.toThrow(/Ownership rejected.*Cleanup refused/)
    expect(removeAsset).toHaveBeenCalledTimes(2)
    expect(stored.size).toBe(1)
  })

  it("rolls back artwork when the draft explicitly rejects publication", async () => {
    const board = newBrandBoard("project-a")
    await expect(withBrandAssetImports(new AbortController().signal, async (importAsset, publish) => {
      await importAsset(board, "application", imageFile())
      publish(() => false)
    })).rejects.toThrow(/rejected the imported artwork/)
    expect(stored.size).toBe(0)
  })

  it("preserves artwork when publication throws after updating a draft", async () => {
    const board = newBrandBoard("project-a")
    let acceptedId = ""
    await expect(withBrandAssetImports(new AbortController().signal, async (importAsset, publish) => {
      const asset = await importAsset(board, "application", imageFile())
      publish(() => { acceptedId = asset.id; throw new Error("Recovery write failed after draft update") })
    })).rejects.toThrow("Recovery write failed after draft update")
    expect(stored.has(key(board.assetNamespace, acceptedId))).toBe(true)
    expect(removeAsset).not.toHaveBeenCalled()
  })

  it("rejects further imports after publication while retaining the published artwork", async () => {
    const board = newBrandBoard("project-a")
    await expect(withBrandAssetImports(new AbortController().signal, async (importAsset, publish) => {
      await importAsset(board, "application", imageFile())
      publish(() => undefined)
      await importAsset(board, "application", imageFile())
    })).rejects.toThrow(/before publishing/)
    expect(putAsset).toHaveBeenCalledTimes(1)
    expect(stored.size).toBe(1)
    expect(removeAsset).not.toHaveBeenCalled()
  })

  it("rejects early action success and rolls back an unawaited late import", async () => {
    const board = newBrandBoard("project-a"), write = deferred()
    vi.mocked(putAsset).mockImplementationOnce(async (namespace, id, blob) => { await write.promise; stored.set(key(namespace, id), blob) })
    const importing = withBrandAssetImports(new AbortController().signal, async importAsset => {
      void importAsset(board, "application", imageFile())
      return "Returned too early"
    })
    const rejection = expect(importing).rejects.toThrow(/every artwork import/)
    await vi.waitFor(() => expect(putAsset).toHaveBeenCalledTimes(1))
    write.resolve()
    await rejection
    expect(stored.size).toBe(0)
    expect(removeAsset).toHaveBeenCalledTimes(1)
  })

  it("surfaces a handled import failure instead of reporting a successful batch", async () => {
    const board = newBrandBoard("project-a")
    vi.mocked(getAsset).mockRejectedValueOnce(new Error("Read failed"))
    await expect(withBrandAssetImports(new AbortController().signal, async importAsset => {
      await importAsset(board, "application", imageFile()).catch(() => undefined)
      return "Incorrect success"
    })).rejects.toThrow("Read failed")
    expect(stored.size).toBe(0)
  })
})
