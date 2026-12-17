import { useDailyWork } from "./daily-work"
import { recordVoiceMetrics, sendChatMessage, useFriday } from "./store"
import { isActiveRecording, readVoiceState, readVoiceTranscript } from "./voice-recording"
import { sendHarnessVoiceInstruction } from "./harness-voice"

function voiceError(message: string) {
  window.dispatchEvent(new CustomEvent("friday:voice-error", { detail: message }))
}

export function acceptVoiceState(payload: unknown): boolean {
  const event = readVoiceState(payload)
  const state = useFriday.getState()
  const recording = state.voiceRecording
  if (!event || !recording || event.recordingId !== recording.id || !isActiveRecording(recording, event.recordingId)) return false
  state.updateAudioRms(event.rms)
  useFriday.setState(current => ({ resources: { ...current.resources, asr_warm: event.status === "ready" } }))
  if (event.metrics) recordVoiceMetrics(event.metrics)
  if (event.status === "ready" && recording.phase === "starting" && !state.micMuted) {
    useFriday.setState({ voiceRecording: { ...recording, phase: "ready" }, orb: "listening" })
  } else if (["failed", "disabled"].includes(event.status)) {
    useFriday.setState({ voiceRecording: { ...recording, phase: event.status === "failed" ? "failed" : "finished" },
      ...(state.orb === "listening" ? { orb: "idle" as const } : {}),
      ...(event.status === "failed" ? { micMuted: true } : {}) })
  }
  if (event.error) voiceError(event.error)
  return true
}

export function acceptVoicePartial(payload: unknown): boolean {
  const event = readVoiceTranscript(payload)
  const state = useFriday.getState()
  const recording = state.voiceRecording
  if (!event || state.micMuted || !isActiveRecording(recording, event.recordingId)
    || recording.destination.kind === "harness" && recording.commandDispatched
    || (state.orb !== "listening" && state.mode !== "conversation" && recording.phase !== "finishing")) return false
  if (state.orb !== "speaking" && recording.phase !== "finishing") state.setOrb("listening")
  state.setPartial(event.text)
  return true
}

/** Dispatch to the destination captured before opening the microphone. */
export async function acceptVoiceCommand(payload: unknown): Promise<boolean> {
  const event = readVoiceTranscript(payload)
  const state = useFriday.getState()
  const recording = state.voiceRecording
  if (!event || state.micMuted || !isActiveRecording(recording, event.recordingId)) return false
  if (recording.destination.kind === "harness" && recording.commandDispatched) return false

  if (recording.destination.kind === "capture") {
    const target = recording.destination
    const daily = useDailyWork.getState()
    if (!daily.captureOpen || daily.draft.id !== target.captureId || daily.draft.projectId !== target.projectId) {
      voiceError("The original capture was closed or changed. Your newer draft was kept; start recording again in the intended capture.")
      if (useFriday.getState().voiceRecording?.id === recording.id) { state.setPartial(""); state.setOrb("idle") }
      return false
    }
    useDailyWork.setState({ draft: { ...daily.draft, text: [daily.draft.text, event.text].filter(Boolean).join("\n"), sourceKind: "idea" } })
    state.setHeard(event.text)
    state.setPlan([{ id: `capture-${recording.id}`, label: "Add dictated text to the original capture", tier: "green", status: "done" }])
    state.setDoing(null)
    state.setResult({ say: "Added to your capture.", show: "The dictated text was added to the capture where recording started.", delivery: { emotion: "focused", pace: 1, energy: 0.4, pause_before_ms: 0, emphasis: [] } })
    state.setOrb("idle")
    return true
  }

  const lower = event.text.toLowerCase().replace(/[.,!?;:]/g, "").trim()
  if (["hey friday", "friday", "hey computer", "computer", "operator"].includes(lower)) {
    state.setOrb("listening")
    state.setPartial("Listening for your command...")
    return true
  }
  if (state.orb !== "listening" && state.mode !== "conversation" && recording.phase !== "finishing") return false

  if (recording.destination.kind === "harness") {
    // Claim this final ASR token before any asynchronous submission can yield.
    useFriday.setState({ voiceRecording: { ...recording, commandDispatched: true } })
    try { return await sendHarnessVoiceInstruction(event.text, recording.destination, recording.owner) }
    catch (failure) {
      if (useFriday.getState().voiceRecording?.id === recording.id) {
        useFriday.getState().setPartial("")
        useFriday.getState().setOrb("idle")
        voiceError(String(failure))
      }
      return false
    }
  }

  state.setOrb("thinking")
  state.setPartial("")
  const owner = recording.owner
  const operation = sendChatMessage(event.text, false, { ...owner, sourceIds: [...(owner.sourceIds ?? [])], threadId: owner.threadId || undefined })
  const operationOwner = useFriday.getState().utteranceOwner
  try {
    await operation
    return true
  } catch (failure) {
    if (useFriday.getState().voiceRecording?.id === recording.id && useFriday.getState().utteranceOwner === operationOwner) {
      useFriday.getState().setOrb("idle")
      voiceError(String(failure))
    }
    return false
  }
}
