import { AudioBufferSink, Input, BlobSource, ALL_FORMATS } from "mediabunny"
import { getAsset } from "./storage"
import type { CreativeDocument, MotionLayer } from "./schema"
import { envelopeAt } from "../opencut/transitions"
import { VIDEO_DECODED_AUDIO_BYTES } from "../opencut/limits"

type AudioLayer = { layer: MotionLayer; sink: AudioBufferSink }

/** Decode/mix only the current export window; sources retain their trim offsets. */
export class ExportAudioMixer {
  private inputs = new Map<string, Input>()
  private layers: AudioLayer[] = []
  constructor(private doc: CreativeDocument, private check: () => void) {}
  get hasAudio(): boolean { return this.layers.length > 0 }
  async load(): Promise<void> {
    for (const layer of this.doc.motion.layers.filter(layer => (layer.kind === "audio" || layer.kind === "video") && layer.gain !== 0)) {
      this.check()
      const asset = this.doc.assets.find(asset => asset.id === layer.assetId)
      if (!asset) throw new Error("Audio asset is unavailable")
      let input = this.inputs.get(asset.id)
      if (!input) {
        input = new Input({ source: new BlobSource(await getAsset(this.doc.id, asset.id, asset.mime)), formats: ALL_FORMATS })
        this.inputs.set(asset.id, input)
      }
      const track = await input.getPrimaryAudioTrack()
      this.check()
      if (!track) { if (layer.kind === "audio") throw new Error(`${asset.name} has no audio track`); continue }
      this.layers.push({ layer, sink: new AudioBufferSink(track) })
    }
  }
  async window(start: number, end: number): Promise<AudioBuffer> {
    this.check()
    const context = new OfflineAudioContext(2, Math.round((end - start) * 48000), 48000)
    let decodedBytes = 0
    for (const { layer, sink } of this.layers) {
      const activeStart = Math.max(start, layer.start), activeEnd = Math.min(end, layer.end)
      if (activeEnd <= activeStart) continue
      const offset = layer.sourceOffset ?? 0, sourceStart = offset + activeStart - layer.start, sourceEnd = offset + activeEnd - layer.start
      const gain = context.createGain(), gainAt = (time: number) => (layer.gain ?? 1) * (layer.audioEnvelope ? envelopeAt(layer.audioEnvelope, time) : 1)
      gain.gain.setValueAtTime(gainAt(start), 0); gain.connect(context.destination)
      if (layer.audioEnvelope) {
        const envelope = layer.audioEnvelope
        const times = [...new Set([envelope.start, envelope.start + envelope.fadeIn, envelope.end - envelope.fadeOut, envelope.end, end])].filter(time => time > start && time <= end).sort((a, b) => a - b)
        for (const time of times) gain.gain.linearRampToValueAtTime(gainAt(time), time - start)
      }
      for await (const chunk of sink.buffers(sourceStart, sourceEnd)) {
        this.check()
        decodedBytes += chunk.buffer.length * chunk.buffer.numberOfChannels * 4
        if (decodedBytes > VIDEO_DECODED_AUDIO_BYTES) throw new Error("Decoded audio in one export window exceeds 64 MB; use fewer simultaneous tracks")
        const from = Math.max(sourceStart, chunk.timestamp), to = Math.min(sourceEnd, chunk.timestamp + chunk.duration)
        if (to <= from) continue
        const source = context.createBufferSource(); source.buffer = chunk.buffer; source.connect(gain)
        source.start(Math.max(0,layer.start + from - offset - start), from - chunk.timestamp, to - from)
      }
    }
    this.check(); const result = await context.startRendering(); this.check(); return result
  }
  dispose(): void { this.inputs.forEach(input => input.dispose()); this.inputs.clear(); this.layers = [] }
}
