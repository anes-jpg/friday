import { Output, WebMOutputFormat, Mp4OutputFormat, StreamTarget, CanvasSource, AudioBufferSource, Quality, canEncodeVideo, canEncodeAudio } from "mediabunny"
import { MotionMedia, drawMotion } from "./motion"
import type { CreativeDocument } from "./schema"
import { ExportAudioMixer } from "./audio-export"
import { VideoExportBuffer } from "./export-buffer"
import { VIDEO_AUDIO_WINDOW_SECONDS, VIDEO_MAX_SECONDS, VIDEO_OUTPUT_BYTES } from "../opencut/limits"

export async function encodeMotion(doc: CreativeDocument, canvas: HTMLCanvasElement, signal: AbortSignal, progress: (value: number) => void, format: "webm" | "mp4" = "webm"): Promise<Blob> {
  const check = () => { if (signal.aborted) throw new Error("Export cancelled"); if (document.hidden) throw new Error("Export stopped because the window became hidden. Keep FRIDAY visible while exporting.") }
  check()
  const duration = doc.motion.duration
  if (!Number.isFinite(duration) || duration < 1 || duration > VIDEO_MAX_SECONDS) throw new Error("Video export must fit within ten minutes")
  // Reserve room for audio/container data instead of allocating an oversized final file.
  const bitrate = Math.min(6_000_000, Math.floor((VIDEO_OUTPUT_BYTES - 8_000_000) * 8 / duration) - 128_000)
  const quality = new Quality({ bitrate }), config = { width: doc.motion.width, height: doc.motion.height, frameRate: doc.motion.fps, quality }
  const codec = format === "mp4" ? await canEncodeVideo("avc", config) ? "avc" : null : await canEncodeVideo("vp9", config) ? "vp9" : await canEncodeVideo("vp8", config) ? "vp8" : null
  if (!codec) throw new Error(format === "mp4" ? "This device cannot encode AVC at this size and frame rate. Try a smaller even-numbered resolution, enable hardware acceleration, or choose WebM." : "WebCodecs cannot encode this sequence. Use a Chromium browser with hardware acceleration, or export the editable project.")
  check()
  const audioCodec = format === "mp4" ? "aac" : "opus", buffer = new VideoExportBuffer()
  const media = new MotionMedia(), mixer = new ExportAudioMixer(doc, check)
  const target = new StreamTarget(new WritableStream({ write: ({ data, position }) => { check(); buffer.write(data, position) } }))
  const output = new Output({ format: format === "mp4" ? new Mp4OutputFormat({ fastStart: "fragmented" }) : new WebMOutputFormat(), target })
  const cancel = () => { if (signal.aborted || document.hidden) void output.cancel().catch(() => undefined) }
  signal.addEventListener("abort", cancel, { once: true }); document.addEventListener("visibilitychange", cancel)
  let complete = false
  try {
    await media.load(doc); check(); await mixer.load(); check()
    if (mixer.hasAudio && !await canEncodeAudio(audioCodec, { sampleRate: 48000, numberOfChannels: 2 })) throw new Error(`This device cannot encode the imported audio as ${audioCodec.toUpperCase()}. ${format === "mp4" ? "Choose WebM to retain audio, or mute audio tracks for a silent MP4." : "Export the editable project instead."}`)
    drawMotion(canvas, doc.motion, 0, media)
    const video = new CanvasSource(canvas, { codec, quality, keyFrameInterval: 1 })
    const audio = mixer.hasAudio ? new AudioBufferSource({ codec: audioCodec, quality: new Quality({ bitrate: 128000 }) }) : null
    output.addVideoTrack(video, { frameRate: doc.motion.fps }); if (audio) output.addAudioTrack(audio)
    await output.start(); check()
    let audioThrough = 0
    const addAudioWindow = async () => {
      const end = Math.min(duration, audioThrough + VIDEO_AUDIO_WINDOW_SECONDS)
      if (audio) { const mixed = await mixer.window(audioThrough, end); check(); await audio.add(mixed); check() }
      audioThrough = end
    }
    const frameCount = Math.ceil(duration * doc.motion.fps)
    for (let frame = 0; frame < frameCount; frame++) {
      check(); const time = frame / doc.motion.fps
      if (audio && audioThrough <= time) await addAudioWindow()
      await media.seek(doc.motion.layers, time); check()
      drawMotion(canvas, doc.motion, time, media)
      await video.add(time, Math.min(1 / doc.motion.fps, duration - time))
      progress((frame + 1) / frameCount)
      // Yield through the task queue so UI cancellation/navigation remain responsive.
      await new Promise<void>(resolve => setTimeout(resolve, 0))
    }
    while (audio && audioThrough < duration) await addAudioWindow()
    check(); await output.finalize(); complete = true
    return buffer.blob(format === "mp4" ? "video/mp4" : "video/webm")
  } finally {
    signal.removeEventListener("abort", cancel); document.removeEventListener("visibilitychange", cancel)
    if (!complete) await output.cancel().catch(() => undefined)
    mixer.dispose(); media.dispose()
  }
}
