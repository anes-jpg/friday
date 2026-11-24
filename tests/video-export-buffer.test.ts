import { describe, expect, it } from "vitest"
import { VideoExportBuffer } from "../src/lib/creative/export-buffer"
describe("bounded video container writes", () => {
  it("preserves seeked header patches and sparse container positions", async () => {
    const target = new VideoExportBuffer(16)
    target.write(new Uint8Array([4, 5]), 8)
    target.write(new Uint8Array([1, 2, 3]), 0)
    target.write(new Uint8Array([9]), 1)
    expect([...new Uint8Array(await target.blob("video/mp4").arrayBuffer())]).toEqual([1, 9, 3, 0, 0, 0, 0, 0, 4, 5])
  })
  it("refuses oversized and invalid writes before they allocate output", () => {
    const target = new VideoExportBuffer(16)
    for (const position of [-1, .5, NaN, Infinity, 16, Number.MAX_SAFE_INTEGER]) expect(() => target.write(new Uint8Array([1]), position)).toThrow()
    expect(() => target.write(new Uint8Array(17), 0)).toThrow()
    expect(() => target.blob("video/webm")).toThrow(/empty/)
  })
})
