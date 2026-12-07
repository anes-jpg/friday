/** Local Piper speech with request-owned cancellation and Web Audio fallback. */

import { invokeCommand, isDesktop } from "./ipc"
import type { PiperVoiceId } from "./types"
import {
  fetchKokoroSpeech,
  playKokoroBuffer,
  stopKokoroAudio,
  shapeHumanProsody,
} from "./kokoro"

export type PiperProsodyStyle = "calm" | "tactical" | "whisper" | "witty"

export interface PiperSpeakResult {
  success: boolean
  cancelled?: boolean
  text: string
  sample_count: number
  sample_rate: number
  duration_ms: number
  style: string
}

export interface PiperEngineStatus {
  ready: boolean
  is_playing: boolean
  model_path?: string
  tokens_path?: string
  data_dir?: string
  active_style: PiperProsodyStyle
  sample_rate: number
  num_speakers: number
}

export interface PiperSpeechSelection {
  voice: PiperVoiceId
  endpoint: string
}

let isPiperSpeaking = false
let rmsIntervalId: number | null = null
let rmsOnLevel: ((level: number) => void) | undefined
let speechGeneration = 0

/** Speaks text using the in-process Piper engine in Tauri, falling back to Web Audio in browser */
export async function ipcPiperSpeak(
  text: string,
  style: PiperProsodyStyle = "calm",
  speed = 1.0,
  onLevel?: (level: number) => void,
  selection?: PiperSpeechSelection
): Promise<PiperSpeakResult> {
  const clean = text.trim()
  if (!clean) {
    return {
      success: true,
      text: "",
      sample_count: 0,
      sample_rate: 22050,
      duration_ms: 0,
      style,
    }
  }

  const generation = ++speechGeneration
  const isCurrent = () => generation === speechGeneration
  const cancelledResult = (): PiperSpeakResult => ({
    success: false, cancelled: true, text: clean, sample_count: 0, sample_rate: 22050, duration_ms: 0, style,
  })
  const finish = () => {
    if (!isCurrent()) return
    isPiperSpeaking = false
    stopSimulatedRms(onLevel)
  }
  stopSimulatedRms()
  stopKokoroAudio()
  isPiperSpeaking = true

  // If running in Tauri Desktop environment, attempt native in-process synthesis first
  const endpoint = selection?.endpoint.trim().replace(/\/+$/, "")
  const useNativeEndpoint = !selection || [
    "http://127.0.0.1:8880/v1",
    "http://localhost:8880/v1",
    "http://[::1]:8880/v1",
  ].includes(endpoint ?? "")
  if (isDesktop && useNativeEndpoint) {
    try {
      const requestId = await invokeCommand<string>("piper_prepare")
      if (!isCurrent()) return cancelledResult()
      // Start simulated speech level pulsation for the 40px Orb while speaking
      startSimulatedRms(onLevel)
      const res = await invokeCommand<PiperSpeakResult>("piper_speak", {
        requestId,
        text: clean,
        style,
        speed,
        ...(selection ? { expectedVoice: selection.voice } : {}),
      })
      if (!isCurrent()) return cancelledResult()
      finish()
      return res
    } catch (err) {
      if (!isCurrent()) return cancelledResult()
      console.warn("[Piper] Native synthesis deferred or unavailable, falling back to Web Audio:", err)
      stopSimulatedRms(onLevel)
    }
  }

  // Fallback: Web Audio / Kokoro DSP pipeline
  try {
    if (!isCurrent()) return cancelledResult()
    const prosody = shapeHumanProsody(clean)
    const buffer = await fetchKokoroSpeech(prosody.processedText, selection?.voice ?? "bf_emma", selection?.endpoint)
    if (!isCurrent()) return cancelledResult()
    if (buffer) {
      await playKokoroBuffer(buffer, {
        onLevel: (level) => { if (isCurrent()) onLevel?.(level) },
        onEnd: finish,
      })
      if (!isCurrent()) return cancelledResult()
      finish()
      return {
        success: true,
        text: prosody.processedText,
        sample_count: buffer.length,
        sample_rate: buffer.sampleRate,
        duration_ms: Math.round(buffer.duration * 1000),
        style,
      }
    }
  } catch (e) {
    if (!isCurrent()) return cancelledResult()
    console.error("[Piper] Fallback audio playback failed:", e)
  }

  finish()
  return {
    success: true,
    text: clean,
    sample_count: 0,
    sample_rate: 22050,
    duration_ms: 0,
    style,
  }
}

/** Invalidate pending synthesis and stop the currently owned playback. */
export async function ipcPiperStop(onLevel?: (level: number) => void): Promise<void> {
  speechGeneration += 1
  isPiperSpeaking = false
  stopSimulatedRms(onLevel)
  stopKokoroAudio()
  if (isDesktop) {
    try {
      await invokeCommand<void>("piper_stop")
    } catch (e) {
      console.warn("[Piper] Error stopping native piper audio:", e)
    }
  }
}

/** Queries native Piper engine readiness and active model paths */
export async function ipcGetPiperStatus(): Promise<PiperEngineStatus> {
  let native: PiperEngineStatus | undefined
  if (isDesktop) {
    try {
      native = await invokeCommand<PiperEngineStatus>("get_piper_engine_status")
      if (native?.ready) return native
    } catch {
      // The bundled local service can be ready even without Sherpa models.
    }
    const service = await invokeCommand<{ ready: boolean }>("get_speech_service_status").catch(() => null)
    if (service?.ready) return { ...native, ready: true, is_playing: isPiperSpeaking, active_style: native?.active_style ?? "calm", sample_rate: 22050, num_speakers: 1 }
  }
  return native ?? {
    ready: false,
    is_playing: isPiperSpeaking,
    active_style: "calm",
    sample_rate: 22050,
    num_speakers: 1,
  }
}

/** Reconfigures model path or active prosody style */
export async function ipcConfigurePiper(config: {
  model_path?: string
  tokens_path?: string
  data_dir?: string
  style?: PiperProsodyStyle
}): Promise<PiperEngineStatus> {
  if (isDesktop) {
    return await invokeCommand<PiperEngineStatus>("configure_piper", config)
  }
  return {
    ready: false,
    is_playing: false,
    active_style: config.style || "calm",
    sample_rate: 22050,
    num_speakers: 1,
  }
}

function startSimulatedRms(onLevel?: (level: number) => void) {
  if (!onLevel) return
  stopSimulatedRms()
  rmsOnLevel = onLevel
  let phase = 0
  rmsIntervalId = window.setInterval(() => {
    phase += 0.25
    // Generates natural human speech envelope fluctuation between 0.15 and 0.85
    const val = 0.35 + 0.3 * Math.sin(phase) + 0.15 * Math.sin(phase * 2.3)
    onLevel(Math.max(0.05, Math.min(1.0, val)))
  }, 40)
}

function stopSimulatedRms(onLevel?: (level: number) => void) {
  if (rmsIntervalId !== null) {
    clearInterval(rmsIntervalId)
    rmsIntervalId = null
  }
  if (rmsOnLevel !== onLevel) rmsOnLevel?.(0)
  rmsOnLevel = undefined
  onLevel?.(0)
}
