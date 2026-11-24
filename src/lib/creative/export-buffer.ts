import { VIDEO_OUTPUT_BYTES } from "../opencut/limits"

/** StreamTarget may seek back to patch container headers; bound every write. */
export class VideoExportBuffer {
  private bytes = new Uint8Array(0)
  private length = 0
  constructor(private limit = VIDEO_OUTPUT_BYTES) {}
  write(data: Uint8Array, position: number): void {
    if (!Number.isSafeInteger(position) || position < 0 || data.byteLength > this.limit - position) throw new Error("Video output exceeds 128 MB or has an invalid write position")
    const end = position + data.byteLength
    if (end > this.bytes.length) {
      const next = new Uint8Array(Math.min(this.limit, Math.max(end, this.bytes.length * 2, 1_048_576)))
      next.set(this.bytes); this.bytes = next
    }
    this.bytes.set(data, position); this.length = Math.max(this.length, end)
  }
  blob(type: string): Blob {
    if (!this.length) throw new Error("Video output is empty")
    return new Blob([this.bytes.subarray(0, this.length)], { type })
  }
}
