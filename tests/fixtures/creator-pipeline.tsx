import React, { useState } from "react"
import { createRoot } from "react-dom/client"
import { CreatorPipeline } from "../../src/components/project/CreatorPipeline"
import { VideoStudio } from "../../src/components/creative/VideoStudio"
import { Button } from "../../src/components/ui/button"
import { useProjects, projectFromDraft, emptyProjectDraft } from "../../src/lib/projects"
import { newCreative } from "../../src/lib/creative/schema"
import { useCreative } from "../../src/lib/creative/store"
import { putAsset } from "../../src/lib/creative/storage"
import { applySrtCaptions } from "../../src/lib/creative/captions"
import { newClip } from "../../src/lib/opencut/timeline"
import { mediaTime, TICKS_PER_SECOND } from "../../src/lib/opencut/time"
import { Input, BlobSource, ALL_FORMATS, VideoSampleSink, AudioBufferSink, canEncodeAudio, canEncodeVideo, Quality } from "mediabunny"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/creative.css"

const project = projectFromDraft({ ...emptyProjectDraft, name: "Lagos creator workspace" })
useProjects.getState().saveProject(project)
function tone() {
  const rate = 48_000, count = rate * 2, bytes = new ArrayBuffer(44 + count * 2), data = new DataView(bytes)
  const write = (offset: number, text: string) => [...text].forEach((letter, index) => data.setUint8(offset + index, letter.charCodeAt(0)))
  write(0, "RIFF"); data.setUint32(4, 36 + count * 2, true); write(8, "WAVEfmt "); data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, 1, true); data.setUint32(24, rate, true); data.setUint32(28, rate * 2, true); data.setUint16(32, 2, true); data.setUint16(34, 16, true); write(36, "data"); data.setUint32(40, count * 2, true)
  for (let index = 0; index < count; index++) data.setInt16(44 + index * 2, Math.round(Math.sin(index * 2 * Math.PI * 440 / rate) * 3200), true)
  return new Blob([bytes], { type: "audio/wav" })
}
const audio = tone(), assetId = crypto.randomUUID(), base = newCreative("Creator verification clip", project.id)
base.video.width = 640; base.video.height = 360; base.video.fps = 24; base.video.background = "#101010"
base.assets = [{ id: assetId, name: "Fixture tone.wav", mime: audio.type, bytes: audio.size, duration: 2 }]
base.video.tracks.audio.push({ id: crypto.randomUUID(), name: "Fixture audio", type: "audio", muted: false, hidden: false, elements: [newClip("audio", "Fixture tone", 2, mediaTime({ ticks: 0 }), assetId)] })
const video = applySrtCaptions(base, "1\n00:00:00,500 --> 00:00:01,500\nCaption verification")
await putAsset(video.id, assetId, audio)
function seedVideo() { useCreative.setState({ document: video, documents: [video], ready: true, dirty: false, busy: false, importing: false, reloading: false, workflowLocked: false, activation: useCreative.getState().activation + 1, past: [], future: [], error: null }) }
seedVideo()

async function decode(base64: string, mime: string) {
  const bytes = Uint8Array.from(atob(base64), letter => letter.charCodeAt(0))
  const input = new Input({ source: new BlobSource(new Blob([bytes], { type: mime })), formats: ALL_FORMATS })
  try {
    const videoTrack = await input.getPrimaryVideoTrack(), audioTrack = await input.getPrimaryAudioTrack()
    if (!videoTrack) throw new Error("No video track")
    const sink = new VideoSampleSink(videoTrack), frames = []
    for (const time of [.25, .75, 1.75]) {
      const sample = await sink.getSample(time)
      if (!sample) throw new Error("No decoded video frame")
      try {
        const canvas = document.createElement("canvas"); canvas.width = sample.displayWidth; canvas.height = sample.displayHeight
        const context = canvas.getContext("2d"); if (!context) throw new Error("No canvas")
        sample.draw(context, 0, 0)
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
        let bright = 0
        for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 180 && pixels[i + 1] > 180 && pixels[i + 2] > 180) bright++
        frames.push({ time, bright, width: canvas.width, height: canvas.height })
      } finally { sample.close() }
    }
    let sum = 0, count = 0
    if (audioTrack) for await (const chunk of new AudioBufferSink(audioTrack).buffers()) {
      for (const value of chunk.buffer.getChannelData(0)) { sum += value * value; count++ }
    }
    return { duration: await input.computeDuration(), videoCodec: await videoTrack.getCodec(), audioCodec: audioTrack ? await audioTrack.getCodec() : null, frames, audioSamples: count, audioRms: count ? Math.sqrt(sum / count) : 0 }
  } finally { input.dispose() }
}
const api = {
  projectId: project.id, ticks: TICKS_PER_SECOND, seedVideo, decode,
  codecs: async () => ({ avc: await canEncodeVideo("avc", { width: 640, height: 360, frameRate: 24, quality: new Quality({ bitrate: 6_000_000 }) }), aac: await canEncodeAudio("aac", { sampleRate: 48_000, numberOfChannels: 2 }) }),
}
declare global { interface Window { creatorFixture: typeof api } }
window.creatorFixture = api
function Fixture() {
  const [view, setView] = useState("creator"), [mounted, setMounted] = useState(true)
  return <div className="friday-workspace h-screen flex-col overflow-auto p-6"><div className="flex flex-wrap gap-2 pb-4"><Button onClick={() => setView("creator")}>Creator panel</Button><Button onClick={() => { seedVideo(); setView("video") }}>Video editor</Button><Button onClick={() => setMounted(value => !value)}>Toggle panel mount</Button></div>{view === "creator" ? <div className="project-main p-0">{mounted && <CreatorPipeline project={project} onPrepare={() => undefined} onOpenStudio={() => setView("video")} />}</div> : <VideoStudio />}</div>
}
createRoot(document.getElementById("root")!).render(<Fixture />)
