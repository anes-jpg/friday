import type { UtteranceOwner } from "./store"
import type { DshGoalInputMode } from "./dsh-goal-inputs"

export type VoiceDestination =
  | { readonly kind: "chat" }
  | { readonly kind: "capture"; readonly captureId: string; readonly projectId?: string }
  | {
      readonly kind: "harness"
      readonly sessionId: string
      readonly sdkSessionId: string
      readonly projectId: string | null
      readonly root: string | null
      readonly runtimeId: string
      readonly runtimeGeneration: string
      readonly sessionKey: string
      readonly goalInput?: Readonly<{ runId: string; mode: DshGoalInputMode }>
      readonly providerProfileId: string
      readonly model: string
    }

export interface VoiceRecording {
  readonly id: string
  readonly owner: Readonly<UtteranceOwner>
  readonly destination: VoiceDestination
  readonly phase: "starting" | "ready" | "finishing" | "finished" | "failed"
  readonly commandDispatched?: boolean
}

export interface VoiceTranscriptEvent {
  recordingId: string
  text: string
}

export interface VoiceStateEvent {
  recordingId: string | null
  status: "starting" | "ready" | "disabled" | "failed"
  error: string | null
  rms: number
  metrics: Record<string, unknown> | null
}

export function readVoiceState(payload: unknown): VoiceStateEvent | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null
  const event = payload as Record<string, unknown>
  if ((event.recordingId !== null && (typeof event.recordingId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(event.recordingId)))
    || typeof event.status !== "string" || !["starting", "ready", "disabled", "failed"].includes(event.status)
    || typeof event.rms !== "number" || !Number.isFinite(event.rms) || event.rms < 0
    || (event.error !== null && typeof event.error !== "string")
    || (event.metrics !== null && (typeof event.metrics !== "object" || Array.isArray(event.metrics)))) return null
  return {
    recordingId: event.recordingId as string | null,
    status: event.status as VoiceStateEvent["status"],
    rms: event.rms,
    error: event.error as string | null,
    metrics: event.metrics as Record<string, unknown> | null,
  }
}

/** Unowned legacy strings must never acquire the current recording's authority. */
export function readVoiceTranscript(payload: unknown): VoiceTranscriptEvent | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null
  const event = payload as Record<string, unknown>
  if (typeof event.recordingId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(event.recordingId)
    || typeof event.text !== "string" || event.text.length > 65_536 || !event.text.trim()) return null
  return { recordingId: event.recordingId, text: event.text.trim() }
}

export function isActiveRecording(recording: VoiceRecording | null, recordingId: string): recording is VoiceRecording {
  return recording?.id === recordingId && recording.phase !== "finished" && recording.phase !== "failed"
}
