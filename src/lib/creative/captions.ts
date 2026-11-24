import { parseCreative, type CreativeDocument } from "./schema"
import { newClip } from "../opencut/timeline"
import { flattenTracks, type TimelineTrack } from "../opencut/types"
import { mediaTime, roundFrameTicks, TICKS_PER_SECOND } from "../opencut/time"
import { MotionMedia, drawMotion } from "./motion"
import { videoRenderDocument } from "../opencut/render"
import { VIDEO_MAX_SECONDS } from "../opencut/limits"

export interface CaptionCue { start: number; end: number; text: string }
function seconds(time: string): number {
  const match = /^(\d{2}):(\d{2}):(\d{2})[,.](\d{3})$/.exec(time)
  if (!match || Number(match[2]) > 59 || Number(match[3]) > 59) throw new Error("Use SRT timestamps such as 00:00:01,500")
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 1000
}

export function parseSrt(source: string): CaptionCue[] {
  if (new TextEncoder().encode(source).length > 64_000) throw new Error("Caption files must be under 64 KB")
  const blocks = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim().split(/\n[ \t]*\n/)
  if (!source.trim() || blocks.length > 64) throw new Error("Import between 1 and 64 captions")
  const cues = blocks.map((block, index) => {
    const lines = block.split("\n")
    if (/^\d+$/.test(lines[0].trim())) lines.shift()
    const match = /^(\d{2}:\d{2}:\d{2}[,.]\d{3})\s+-->\s+(\d{2}:\d{2}:\d{2}[,.]\d{3})$/.exec((lines.shift() || "").trim())
    if (!match) throw new Error(`Caption ${index + 1} has an invalid timing line`)
    const start = seconds(match[1]), end = seconds(match[2])
    const text = lines.join("\n").replace(/<\/?(?:b|i|u)>/gi, "").trim()
    if (!text || text.length > 500 || text.includes("\0") || end <= start || end > VIDEO_MAX_SECONDS) throw new Error(`Caption ${index + 1} needs text and a positive duration within ten minutes`)
    return { start, end, text }
  }).sort((a, b) => a.start - b.start)
  if (cues.some((cue, index) => index > 0 && cues[index - 1].end > cue.start)) throw new Error("Caption times overlap. Adjust the SRT before importing.")
  return cues
}

function wrapCaption(text: string, columns: number): string {
  const lines: string[] = []
  for (const paragraph of text.split("\n")) {
    let line = ""
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if (line && [...`${line} ${word}`].length > columns) { lines.push(line); line = "" }
      line = line ? `${line} ${word}` : word
    }
    if (line) lines.push(line)
  }
  if (lines.length > 3) throw new Error("A caption needs more than three lines. Shorten it or split it into separate cues.")
  return lines.join("\n")
}

/** Captions are ordinary editable OpenCut text clips, retained by existing undo/save/export. */
export function applySrtCaptions(document: CreativeDocument, source: string): CreativeDocument {
  const cues = parseSrt(source)
  const tracks = document.video.tracks
  const overlay = tracks.overlay.filter(track => !track.elements.length || !track.elements.every(clip => clip.params.caption)).map(track => ({ ...track, elements: track.elements.filter(clip => !clip.params.caption) }))
  const remaining = flattenTracks({ ...tracks, overlay }).flatMap(track => track.elements).length
  if (remaining + cues.length > 64) throw new Error(`The timeline has room for ${64 - remaining} captions. Shorten the SRT or remove unused clips.`)
  if (overlay.length >= 16) throw new Error("Remove an unused overlay track before adding captions")
  const fontSize = Math.max(16, Math.round(document.video.height * 0.048))
  const width = Math.round(document.video.width * 0.84)
  const columns = Math.max(16, Math.floor(width / (fontSize * 0.6)))
  const captionTrack: TimelineTrack = { id: crypto.randomUUID(), name: "Captions", type: "text", muted: false, hidden: false, elements: cues.map((cue, index) => {
    const start = roundFrameTicks({ ticks: cue.start * TICKS_PER_SECOND, fps: { numerator: document.video.fps, denominator: 1 } })
    const end = roundFrameTicks({ ticks: cue.end * TICKS_PER_SECOND, fps: { numerator: document.video.fps, denominator: 1 } })
    if (end <= start) throw new Error(`Caption ${index + 1} is shorter than one frame`)
    const clip = newClip("text", `Caption ${index + 1}`, (end - start) / TICKS_PER_SECOND, mediaTime({ ticks: start }))
    const text = wrapCaption(cue.text, columns), height = Math.ceil(text.split("\n").length * fontSize * 1.2)
    return { ...clip, params: { ...clip.params, caption: true, text, x: Math.round(document.video.width * 0.08), y: document.video.height - height - Math.round(document.video.height * 0.09), width, height, fontSize, color: "#ffffff" } }
  }) }
  return parseCreative({ ...document, video: { ...document.video, tracks: { ...tracks, overlay: [captionTrack, ...overlay] } } })
}

export async function videoThumbnail(document: CreativeDocument, seconds: number, signal: AbortSignal): Promise<Blob> {
  const render = videoRenderDocument(document), media = new MotionMedia(), canvas = window.document.createElement("canvas")
  const check = () => { if (signal.aborted) throw new Error("Thumbnail cancelled") }
  try {
    check(); await media.load(render); check()
    const time = Math.min(Math.max(0, seconds), Math.max(0, render.motion.duration - 1 / render.motion.fps))
    await media.seek(render.motion.layers, time); check()
    drawMotion(canvas, render.motion, time, media)
    const result = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("The thumbnail could not be encoded")), "image/png"))
    check(); return result
  } finally { media.dispose() }
}
