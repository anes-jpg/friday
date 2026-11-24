import type { MotionLayer } from "../creative/schema"
import { clipSchema, type TimelineElement } from "./types"
import { TICKS_PER_SECOND } from "./time"

/** Source anchors preserve the exact fade curve when a clip is split or trimmed. */
export function setClipFade(clip: TimelineElement, side: "fadeIn" | "fadeOut", ticks: number): TimelineElement {
  return clipSchema.parse({ ...clip, params: { ...clip.params, [side]: Math.round(ticks), fadeStart: clip.trimStart, fadeEnd: clip.trimStart + clip.duration } })
}

export function clipAudioEnvelope(clip: TimelineElement): NonNullable<MotionLayer["audioEnvelope"]> {
  return {
    start: (clip.startTime + (clip.params.fadeStart ?? 0) - clip.trimStart) / TICKS_PER_SECOND,
    end: (clip.startTime + (clip.params.fadeEnd ?? clip.trimStart + clip.duration + clip.trimEnd) - clip.trimStart) / TICKS_PER_SECOND,
    fadeIn: clip.params.fadeIn / TICKS_PER_SECOND,
    fadeOut: clip.params.fadeOut / TICKS_PER_SECOND,
  }
}

export function envelopeAt(envelope: NonNullable<MotionLayer["audioEnvelope"]>, time: number): number {
  const fadeIn = envelope.fadeIn ? Math.max(0, Math.min(1, (time - envelope.start) / envelope.fadeIn)) : 1
  const fadeOut = envelope.fadeOut ? Math.max(0, Math.min(1, (envelope.end - time) / envelope.fadeOut)) : 1
  return Math.min(fadeIn, fadeOut)
}

export function clipFadeKeyframes(clip: TimelineElement, visible: boolean): MotionLayer["keyframes"] {
  const start = clip.startTime / TICKS_PER_SECOND, end = (clip.startTime + clip.duration) / TICKS_PER_SECOND
  const envelope = clipAudioEnvelope(clip)
  const times = [...new Set([start, end, envelope.start, envelope.start + envelope.fadeIn, envelope.end - envelope.fadeOut, envelope.end])].filter(time => time >= start && time <= end).sort((a, b) => a - b)
  return times.map(time => ({ time, x: clip.params.x, y: clip.params.y, scale: 1, rotation: 0, opacity: visible ? clip.params.opacity * envelopeAt(envelope, time) : 0 }))
}
