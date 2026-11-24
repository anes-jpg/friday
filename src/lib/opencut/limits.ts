export const VIDEO_MAX_SECONDS = 600
export const VIDEO_ASSET_BYTES = 32_000_000
export const VIDEO_OUTPUT_BYTES = 128_000_000
export const VIDEO_AUDIO_WINDOW_SECONDS = 10
export const VIDEO_DECODED_AUDIO_BYTES = 64_000_000

/** Containers can retain one final codec packet/frame beyond the authored end. */
export function normalizeVideoMediaDuration(duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0 || duration > VIDEO_MAX_SECONDS + .05) throw new Error("Use finite media up to ten minutes for this local editor")
  return Math.min(VIDEO_MAX_SECONDS, duration)
}
