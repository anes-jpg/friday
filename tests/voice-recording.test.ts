import { describe, expect, it } from "vitest"
import { isActiveRecording, readVoiceState, readVoiceTranscript, type VoiceRecording } from "../src/lib/voice-recording"

describe("recording-owned speech event boundary", () => {
  it("keeps the native recording identity with normalized final speech", () => {
    expect(readVoiceTranscript({ recordingId: "capture-17_A", text: "  Finish the original outline  " }))
      .toEqual({ recordingId: "capture-17_A", text: "Finish the original outline" })
  })

  it.each([
    "unowned legacy speech", null, [], { text: "No owner" },
    { recordingId: "", text: "No owner" },
    { recordingId: "recording/another", text: "Invalid owner" },
    { recordingId: "a".repeat(129), text: "Overlong owner" },
    { recordingId: "capture-a", text: " " },
    { recordingId: "capture-a", text: 42 },
    { recordingId: "capture-a", text: "a".repeat(65_537) },
  ])("refuses malformed or unowned speech without assigning ambient authority (%#)", payload => {
    expect(readVoiceTranscript(payload)).toBeNull()
  })

  it("keeps a valid lifecycle event and measured latency without inventing a recording", () => {
    const metrics = { endpoint_ms: 141, recognition_tail_ms: 88 }
    expect(readVoiceState({ recordingId: "capture-a", status: "ready", error: null, rms: 0.35, metrics }))
      .toEqual({ recordingId: "capture-a", status: "ready", error: null, rms: 0.35, metrics })
    expect(readVoiceState({ recordingId: null, status: "disabled", error: null, rms: 0, metrics: null }))
      .toEqual({ recordingId: null, status: "disabled", error: null, rms: 0, metrics: null })
  })

  it.each([
    { recordingId: undefined }, { recordingId: "another/recording" },
    { status: "busy" }, { rms: Number.NaN }, { rms: Number.POSITIVE_INFINITY },
    { rms: -0.1 }, { error: {} }, { metrics: [] }, { metrics: "untyped" },
  ])("rejects invalid lifecycle metadata before it can change microphone state (%#)", patch => {
    expect(readVoiceState({ recordingId: "capture-a", status: "ready", error: null, rms: 0, metrics: null, ...patch })).toBeNull()
  })

  it("allows the released recording to deliver its own final words while refusing late or replacement events", () => {
    const recording: VoiceRecording = { id: "capture-a", owner: { threadId: "original-thread" }, destination: { kind: "chat" }, phase: "finishing" }
    expect(isActiveRecording(recording, "capture-a")).toBe(true)
    expect(isActiveRecording(recording, "capture-b")).toBe(false)
    expect(isActiveRecording({ ...recording, phase: "finished" }, "capture-a")).toBe(false)
    expect(isActiveRecording({ ...recording, phase: "failed" }, "capture-a")).toBe(false)
    expect(isActiveRecording(null, "capture-a")).toBe(false)
  })
})
