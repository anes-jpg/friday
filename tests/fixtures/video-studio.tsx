import React from "react"
import { createRoot } from "react-dom/client"
import { CreativeTab } from "../../src/surfaces/console/CreativeTab"
import { newCreative, parseCreative } from "../../src/lib/creative/schema"
import { useCreative } from "../../src/lib/creative/store"
import { useSettings } from "../../src/lib/settings"
import { putAsset, saveCreative, listCreative } from "../../src/lib/creative/storage"
import { applySrtCaptions } from "../../src/lib/creative/captions"
import { newClip, splitClip } from "../../src/lib/opencut/timeline"
import { setClipFade } from "../../src/lib/opencut/transitions"
import { mediaTime, TICKS_PER_SECOND } from "../../src/lib/opencut/time"
import { inspectVideoMedia } from "../../src/lib/opencut/render"
import { Input, BlobSource, ALL_FORMATS, VideoSampleSink, AudioBufferSink } from "mediabunny"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/creative.css"
import "../../src/styles/motion-system.css"

function tone(duration: number): Blob {
  const rate = 8000, count = Math.round(rate * duration), bytes = new ArrayBuffer(44 + count * 2), data = new DataView(bytes)
  const write = (offset: number, text: string) => [...text].forEach((letter, index) => data.setUint8(offset + index, letter.charCodeAt(0)))
  write(0, "RIFF"); data.setUint32(4, 36 + count * 2, true); write(8, "WAVEfmt "); data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, 1, true); data.setUint32(24, rate, true); data.setUint32(28, rate * 2, true); data.setUint16(32, 2, true); data.setUint16(34, 16, true); write(36, "data"); data.setUint32(40, count * 2, true)
  for (let index = 0; index < count; index++) data.setInt16(44 + index * 2, Math.round(Math.sin(index * 2 * Math.PI * 440 / rate) * 6400), true)
  return new Blob([bytes], { type: "audio/wav" })
}

async function seed(duration = 12): Promise<void> {
  const audio = tone(duration), audioId = crypto.randomUUID(), imageId = crypto.randomUUID(), base = newCreative("Video source verification")
  const canvas = document.createElement("canvas"); canvas.width = 32; canvas.height = 32
  const context = canvas.getContext("2d"); if (!context) throw new Error("No canvas")
  context.fillStyle = "#f04020"; context.fillRect(0, 0, 32, 32)
  const image = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("No image"))))
  base.video.width = 320; base.video.height = 240; base.video.fps = 24; base.video.background = "#000000"
  const metadata = await inspectVideoMedia(new File([audio], "Local tone.wav", { type: audio.type }))
  base.assets = [{ id: audioId, name: "Local tone.wav", mime: audio.type, bytes: audio.size, ...metadata }, { id: imageId, name: "Local card.png", mime: image.type, bytes: image.size }]
  let picture = newClip("image", "Local card", duration, mediaTime({ ticks: 0 }), imageId)
  picture.params.width = 320; picture.params.height = 240; picture.params.x = 0; picture.params.y = 0
  picture = setClipFade(setClipFade(picture, "fadeIn", 2 * TICKS_PER_SECOND), "fadeOut", 5 * TICKS_PER_SECOND)
  base.video.tracks.main.elements = [picture]
  let sound = newClip("audio", "Local tone", duration, mediaTime({ ticks: 0 }), audioId)
  sound = setClipFade(setClipFade(sound, "fadeIn", 2 * TICKS_PER_SECOND), "fadeOut", 5 * TICKS_PER_SECOND)
  base.video.tracks.audio = [{ id: crypto.randomUUID(), name: "Local audio", type: "audio", muted: false, hidden: false, elements: [sound] }]
  base.video.tracks = splitClip(base.video.tracks, sound.id, TICKS_PER_SECOND, 24)
  const captionStart = Math.max(2, duration - 2), stamp = (time: number) => `00:${String(Math.floor(time / 60)).padStart(2, "0")}:${String(time % 60).padStart(2, "0")},000`
  const next = applySrtCaptions(base, `${stamp(captionStart)} --> ${stamp(duration)}\nFin · نهاية`)
  await putAsset(next.id, audioId, audio); await putAsset(next.id, imageId, image)
  const saved = await saveCreative(next, null)
  useCreative.setState({ documents: [saved], document: saved, ready: true, view: "video", dirty: false, busy: false, past: [], future: [], workflowLocked: false, activation: useCreative.getState().activation + 1 })
}

async function decode(base64: string, mime: string, times: number[]) {
  const input = new Input({ source: new BlobSource(new Blob([Uint8Array.from(atob(base64), letter => letter.charCodeAt(0))], { type: mime })), formats: ALL_FORMATS })
  try {
    const video = await input.getPrimaryVideoTrack(), audio = await input.getPrimaryAudioTrack()
    if (!video) throw new Error("No video track")
    const frames = [], sound = [], sink = new VideoSampleSink(video)
    for (const time of times) {
      const sample = await sink.getSample(time); if (!sample) throw new Error(`Missing frame at ${time}`)
      try {
        const canvas = document.createElement("canvas"); canvas.width = sample.displayWidth; canvas.height = sample.displayHeight
        const context = canvas.getContext("2d"); if (!context) throw new Error("No canvas")
        sample.draw(context, 0, 0)
        frames.push({ time, rgb: [...context.getImageData(16, 16, 1, 1).data].slice(0, 3), width: canvas.width, height: canvas.height })
      } finally { sample.close() }
      if (audio) {
        let sum = 0, count = 0, first = 0, last = 0
        for await (const chunk of new AudioBufferSink(audio).buffers(time, time + .1)) {
          const channel = chunk.buffer.getChannelData(0), from = Math.max(0, Math.ceil((time - chunk.timestamp) * chunk.buffer.sampleRate)), to = Math.min(channel.length, Math.floor((time + .1 - chunk.timestamp) * chunk.buffer.sampleRate))
          for (let i = from; i < to; i++) { const value = channel[i]; if (!count) first = value; last = value; sum += value * value; count++ }
        }
        sound.push({ time, rms: count ? Math.sqrt(sum / count) : 0, samples: count, first, last })
      }
    }
    return { duration: await input.computeDuration(), videoCodec: await video.getCodec(), audioCodec: audio ? await audio.getCodec() : null, frames, sound }
  } finally { input.dispose() }
}
const api = {
  seed, decode, ticks: TICKS_PER_SECOND,
  theme: (light: boolean) => { const state=useSettings.getState();useSettings.setState({saved:{...state.saved,appearance:{...state.saved.appearance,theme:light ? "bright":"dark"}}});document.documentElement.classList.toggle("light",light) },
  silent: () => useCreative.getState().edit(doc=>({...doc,video:{...doc.video,tracks:{...doc.video.tracks,audio:doc.video.tracks.audio.map(track=>({...track,muted:true}))}}})),
  state: () => { const state = useCreative.getState(); return { document: state.document, dirty: state.dirty, error: state.error, past: state.past.length } },
  reload: async () => { const documents = await listCreative(); const current = useCreative.getState().document; const saved = documents.find(doc => doc.id === current?.id); if (!saved) throw new Error("Missing saved project"); useCreative.setState({ documents, document: parseCreative(saved), dirty: false, past: [], future: [] }) },
}
declare global { interface Window { videoFixture: typeof api } }
window.videoFixture = api
await seed()
createRoot(document.getElementById("root")!).render(<div className="friday-workspace h-screen flex-col"><CreativeTab /></div>)
