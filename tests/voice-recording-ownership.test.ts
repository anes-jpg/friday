import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { VoiceDestination } from "../src/lib/voice-recording"
import type { DshHostAction } from "../src/lib/dsh-host-actions"
import type { DshPromptTurn } from "../src/lib/dsh-harness"
import type { Utterance } from "../src/lib/types"

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), send: vi.fn(), harnessSend: vi.fn(), stop: vi.fn(), cue: vi.fn() }))
vi.mock("../src/lib/ipc", async original => ({ ...await original<typeof import("../src/lib/ipc")>(), isDesktop: true, invokeCommand: mocks.invoke }))
vi.mock("../src/lib/store", async original => ({ ...await original<typeof import("../src/lib/store")>(), sendChatMessage: mocks.send }))
vi.mock("../src/lib/voice", async original => ({ ...await original<typeof import("../src/lib/voice")>(), stopFridayVoice: mocks.stop }))
vi.mock("../src/lib/phrasebank", async original => ({ ...await original<typeof import("../src/lib/phrasebank")>(), playInstantAcousticCue: mocks.cue }))
vi.mock("../src/lib/harness-voice", () => ({ sendHarnessVoiceInstruction: mocks.harnessSend }))

function deferred() {
  let resolve!: () => void
  let reject!: (reason: Error) => void
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

beforeEach(() => {
  // The partial store mock retains its real dependencies. Keep one module graph
  // so these tests reset the same singleton stores used by startVoiceCapture.
  vi.clearAllMocks()
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined, removeItem: () => undefined })
  vi.stubGlobal("window", { dispatchEvent: vi.fn() })
  mocks.invoke.mockResolvedValue(undefined)
  mocks.send.mockResolvedValue(undefined)
  mocks.harnessSend.mockResolvedValue(true)
})
afterEach(() => vi.unstubAllGlobals())

async function setup() {
  // Resolve the partial mock before importing its consumers. Importing both in
  // parallel can let a circular dependency bind voice-events to the real sender.
  const { useFriday } = await import("../src/lib/store")
  const [{ useDailyWork }, { useProjects, projectFromDraft, emptyProjectDraft }, events] = await Promise.all([
    import("../src/lib/daily-work"), import("../src/lib/projects"), import("../src/lib/voice-events"),
  ])
  const project = { ...projectFromDraft({ ...emptyProjectDraft, name: "Original", rootPath: "C:/original", providerId: "provider-a" }), id: "project-a", threadId: "thread-a" }
  const other = { ...projectFromDraft({ ...emptyProjectDraft, name: "Other", rootPath: "C:/other", providerId: "provider-b" }), id: "project-b", threadId: "thread-b" }
  useProjects.setState({ projects: [project, other], items: [], activeId: project.id, ready: true, loadError: null })
  useDailyWork.setState({ captureOpen: false, draft: {}, ready: true, error: null, contextProjectId: project.id, selectedSourceIds: ["source-a"], selectedTaskId: "task-a" })
  useFriday.getState().resetUtterance()
  useFriday.setState({ voiceRecording: null, orb: "idle", mode: "command", micMuted: false, activeThreadId: "thread-a", activeModelId: "provider-a" })
  const { useHarnessWorkspace } = await import("../src/lib/harness-workspace")
  useHarnessWorkspace.setState({ selectedSessionId: null, voiceTarget: null, voiceTurn: null })
  return { useFriday, useDailyWork, useProjects, useHarnessWorkspace, ...events }
}

async function setupHarnessReview() {
  const state = await setup()
  const destination: Extract<VoiceDestination, { kind: "harness" }> = { kind: "harness", sessionId: "session-a", sdkSessionId: "sdk-a", projectId: "project-a", root: "C:/original", runtimeId: "runtime-a", runtimeGeneration: "generation-a", sessionKey: "fixture-session-a", providerProfileId: "provider-a", model: "exact-model" }
  await state.useFriday.getState().startVoiceCapture({ destination })
  const originalRecording = state.useFriday.getState().voiceRecording!
  const owner = { ...originalRecording.owner, requestId: "voice-request-a", messageId: "message-a" }
  const action: DshHostAction = { id: "action-a", runtimeId: destination.runtimeId, sessionId: destination.sessionId, sdkSessionId: destination.sdkSessionId,
    callId: "call-a", requestId: "native-request-a", threadId: "native-thread-a", projectId: destination.projectId, root: destination.root!, providerProfileId: destination.providerProfileId,
    providerFingerprint: "fixture-route", tool: "fs.write", args: { path: "C:/original/outline.md", text: "Reviewed outline" }, status: "awaiting_review", runId: "run-a",
    plan: { id: "plan-a", run_id: "run-a", expires_at: Date.now() + 60_000, heard: "Save the outline", steps: [{ description: "Save the reviewed outline", tier: "Red", completed: false }], current_step_index: 0,
      diff: "-Original\n+Reviewed outline", filename: "C:/original/outline.md", tier: "Red", status: "awaiting_confirm", result_summary: null, undoable: true, pending_tools: [] },
    result: null, error: null, createdAt: 1, updatedAt: 2 }
  const turn: DshPromptTurn = { id: "turn-a", runtimeId: destination.runtimeId, sdkSessionId: destination.sdkSessionId, messageId: "message-a", turn: 1, status: "running", reason: null, response: "", callIds: [action.callId] }
  const utterance: Utterance = { heard: "Save the outline", partial: "Old partial", plan: [{ id: action.id, label: "Save the reviewed outline", tier: "red", status: "waiting" }], doing: null,
    awaiting: { tier: "red", preview: "-Original\n+Reviewed outline" }, result: null }
  state.useHarnessWorkspace.setState({ voiceTurn: { requestId: owner.requestId, destination, turn, actions: [action] } })
  state.useFriday.setState({ utteranceOwner: owner, utterance })
  return { ...state, destination, originalRecording, owner, utterance }
}

describe("recording-owned local ASR", () => {
  it("freezes the goal destination and uses its recording UUID as request identity before the microphone await", async () => {
    const state = await setup(), microphone = deferred()
    mocks.invoke.mockImplementationOnce(() => microphone.promise)
    const goalInput = { runId: "original-goal-run", mode: "steer" as const }
    const destination: Extract<VoiceDestination, { kind: "harness" }> = { kind: "harness", sessionId: "session-a", sdkSessionId: "sdk-a", projectId: "project-a", root: "C:/original", runtimeId: "runtime-a", runtimeGeneration: "generation-a", sessionKey: "fixture-session-a", providerProfileId: "provider-a", model: "exact-model", goalInput }
    const starting = state.useFriday.getState().startVoiceCapture({ destination })
    const recording = state.useFriday.getState().voiceRecording!
    expect(recording.owner.requestId).toBe(recording.id)
    expect(recording.owner.runId).toBe("original-goal-run")
    expect(recording.owner.destination).toBe(recording.destination)
    expect(Object.isFrozen(recording.owner)).toBe(true)
    expect(Object.isFrozen(recording.owner.sourceIds)).toBe(true)
    expect(Object.isFrozen(recording.destination.kind === "harness" && recording.destination.goalInput)).toBe(true)
    goalInput.runId = "later-run"
    expect(recording.owner.runId).toBe("original-goal-run")
    expect(recording.destination.kind === "harness" && recording.destination.goalInput?.runId).toBe("original-goal-run")
    microphone.resolve(); await starting
  })
  it("claims a final Harness ASR token synchronously and ignores duplicate final, partial and wake events", async () => {
    const state = await setup()
    const destination: VoiceDestination = { kind: "harness", sessionId: "session-a", sdkSessionId: "sdk-a", projectId: "project-a", root: "C:/original", runtimeId: "runtime-a", runtimeGeneration: "generation-a", sessionKey: "fixture-session-a", providerProfileId: "provider-a", model: "exact-model" }
    await state.useFriday.getState().startVoiceCapture({ destination })
    const recording = state.useFriday.getState().voiceRecording!
    let finish!: (value: boolean) => void
    mocks.harnessSend.mockImplementationOnce(() => new Promise<boolean>(resolve => { finish = resolve }))
    const pending = state.acceptVoiceCommand({ recordingId: recording.id, text: "Original instruction" })
    expect(state.useFriday.getState().voiceRecording?.commandDispatched).toBe(true)
    expect(await state.acceptVoiceCommand({ recordingId: recording.id, text: "Original instruction" })).toBe(false)
    expect(await state.acceptVoiceCommand({ recordingId: recording.id, text: "Hey Friday" })).toBe(false)
    expect(state.acceptVoicePartial({ recordingId: recording.id, text: "Late partial" })).toBe(false)
    expect(mocks.harnessSend).toHaveBeenCalledTimes(1)
    expect(mocks.harnessSend).toHaveBeenCalledWith("Original instruction", recording.destination, recording.owner)
    finish(true); expect(await pending).toBe(true)
  })
  it("sends a unique recording id and captures the original thread, folder, root, provider and sources", async () => {
    const state = await setup()
    await state.useFriday.getState().startVoiceCapture()
    const recording = state.useFriday.getState().voiceRecording!
    expect(mocks.invoke).toHaveBeenLastCalledWith("start_mic_capture", { recordingId: recording.id })
    expect(recording.owner).toMatchObject({ recordingId: recording.id, threadId: "thread-a", projectId: "project-a", expectedProjectRoot: "C:/original", providerProfileId: "provider-a", sourceIds: ["source-a"], taskId: "task-a" })
    expect(recording.destination).toEqual({ kind: "chat" })
    state.useDailyWork.getState().selectedSourceIds.push("later-source")
    expect(recording.owner.sourceIds).toEqual(["source-a"])
    await state.useFriday.getState().startVoiceCapture()
    expect(state.useFriday.getState().voiceRecording!.id).not.toBe(recording.id)
  })

  it.each(["success", "failure"])("ignores an older microphone startup %s after a newer recording starts", async outcome => {
    const state = await setup()
    const old = deferred(), current = deferred()
    mocks.invoke.mockImplementationOnce(() => old.promise).mockImplementationOnce(() => current.promise)
    const oldStart = state.useFriday.getState().startVoiceCapture()
    const oldId = state.useFriday.getState().voiceRecording!.id
    const newStart = state.useFriday.getState().startVoiceCapture()
    const newRecording = state.useFriday.getState().voiceRecording
    if (outcome === "success") old.resolve(); else old.reject(new Error("Old microphone failed"))
    await oldStart
    expect(state.useFriday.getState().voiceRecording).toBe(newRecording)
    expect(state.useFriday.getState().voiceRecording!.id).not.toBe(oldId)
    expect(state.useFriday.getState().orb).toBe("idle")
    expect(state.useFriday.getState().micMuted).toBe(false)
    current.resolve(); await newStart
    expect(state.useFriday.getState().orb).toBe("listening")
    expect(window.dispatchEvent).not.toHaveBeenCalledWith(expect.objectContaining({ type: "friday:voice-error" }))
  })

  it("keeps PTT release owned while microphone startup is still pending", async () => {
    const state = await setup()
    const startup = deferred()
    mocks.invoke.mockImplementation((command: string) => command === "start_mic_capture" ? startup.promise : Promise.resolve())
    const starting = state.useFriday.getState().startVoiceCapture()
    const recordingId = state.useFriday.getState().voiceRecording!.id
    await state.useFriday.getState().stopVoiceCapture()
    expect(mocks.invoke).toHaveBeenLastCalledWith("finish_mic_capture", { recordingId })
    startup.resolve(); await starting
    expect(state.useFriday.getState().voiceRecording?.phase).toBe("finishing")
    expect(state.useFriday.getState().orb).toBe("idle")
  })

  it("does not let an old finish failure alter a replacement recording", async () => {
    const state = await setup()
    await state.useFriday.getState().startVoiceCapture()
    const finish = deferred()
    mocks.invoke.mockImplementationOnce(() => finish.promise)
    const finishing = state.useFriday.getState().stopVoiceCapture()
    await state.useFriday.getState().startVoiceCapture()
    const latest = state.useFriday.getState().voiceRecording
    finish.reject(new Error("Old pipe closed")); await finishing
    expect(state.useFriday.getState().voiceRecording).toBe(latest)
    expect(state.useFriday.getState().orb).toBe("listening")
  })

  it.each(["success", "failure"])("accepts a released recording's final words before startup %s settles", async outcome => {
    const state = await setup()
    const startup = deferred()
    mocks.invoke.mockImplementation((command: string) => command === "start_mic_capture" ? startup.promise : Promise.resolve())
    const starting = state.useFriday.getState().startVoiceCapture()
    const recordingId = state.useFriday.getState().voiceRecording!.id
    await state.useFriday.getState().stopVoiceCapture()
    expect(state.useFriday.getState().orb).toBe("idle")
    expect(state.acceptVoiceState({ recordingId, status: "ready", error: null, rms: 0, metrics: null })).toBe(true)
    expect(state.useFriday.getState().voiceRecording?.phase).toBe("finishing")
    expect(await state.acceptVoiceCommand({ recordingId, text: "Keep my released instruction" })).toBe(true)
    expect(mocks.send).toHaveBeenCalledWith("Keep my released instruction", false, expect.objectContaining({ threadId: "thread-a", projectId: "project-a" }))
    state.acceptVoiceState({ recordingId, status: "disabled", error: null, rms: 0, metrics: null })
    const finished = state.useFriday.getState().voiceRecording
    if (outcome === "success") startup.resolve(); else startup.reject(new Error("Late startup receipt"))
    await starting
    expect(state.useFriday.getState().voiceRecording).toBe(finished)
    expect(state.useFriday.getState().micMuted).toBe(false)
    expect(state.useFriday.getState().orb).toBe("thinking")
  })

  it("sends one owned finish request for repeated PTT release events", async () => {
    const state = await setup()
    await state.useFriday.getState().startVoiceCapture()
    await state.useFriday.getState().stopVoiceCapture()
    await state.useFriday.getState().stopVoiceCapture()
    expect(mocks.invoke.mock.calls.filter(call => call[0] === "finish_mic_capture")).toHaveLength(1)
  })

  it("does not let a late finish failure overwrite a completed recording", async () => {
    const state = await setup()
    await state.useFriday.getState().startVoiceCapture()
    const recordingId = state.useFriday.getState().voiceRecording!.id
    const finish = deferred()
    mocks.invoke.mockImplementationOnce(() => finish.promise)
    const finishing = state.useFriday.getState().stopVoiceCapture()
    state.acceptVoiceState({ recordingId, status: "disabled", error: null, rms: 0, metrics: null })
    state.useFriday.setState({ orb: "thinking" })
    const finished = state.useFriday.getState().voiceRecording
    finish.reject(new Error("Old pipe closed after completion")); await finishing
    expect(state.useFriday.getState().voiceRecording).toBe(finished)
    expect(state.useFriday.getState().orb).toBe("thinking")
  })

  it("rejects old, malformed and unowned partial/final payloads without ambient fallback", async () => {
    const state = await setup()
    await state.useFriday.getState().startVoiceCapture()
    const recordingId = state.useFriday.getState().voiceRecording!.id
    for (const payload of ["legacy transcript", null, { text: "Missing identity" }, { recordingId: "older", text: "Old words" }, { recordingId, text: " " }, { recordingId, text: 7 }]) {
      expect(state.acceptVoicePartial(payload)).toBe(false)
      expect(await state.acceptVoiceCommand(payload)).toBe(false)
    }
    expect(mocks.send).not.toHaveBeenCalled()
    expect(state.useFriday.getState().utterance.partial).toBe("")
    expect(state.acceptVoicePartial({ recordingId, text: "  Local words  " })).toBe(true)
    expect(state.useFriday.getState().utterance.partial).toBe("Local words")
  })

  it("does not let an older status or failure reset the new recording", async () => {
    const state = await setup()
    await state.useFriday.getState().startVoiceCapture()
    const older = state.useFriday.getState().voiceRecording!.id
    await state.useFriday.getState().startVoiceCapture()
    const latest = state.useFriday.getState().voiceRecording
    expect(state.acceptVoiceState({ recordingId: older, status: "failed", error: "Old failure", rms: 1, metrics: null })).toBe(false)
    expect(state.useFriday.getState().voiceRecording).toBe(latest)
    expect(state.useFriday.getState().micMuted).toBe(false)
    expect(state.useFriday.getState().orb).toBe("listening")
  })

  it("keeps chat speech out of a Quick Capture opened after recording began", async () => {
    const state = await setup()
    await state.useFriday.getState().startVoiceCapture()
    const recordingId = state.useFriday.getState().voiceRecording!.id
    state.useFriday.setState({ activeThreadId: "thread-b", activeModelId: "provider-b" })
    state.useDailyWork.setState({ contextProjectId: "project-b", selectedSourceIds: ["source-b"], selectedTaskId: "task-b" })
    state.useDailyWork.getState().openCapture({ id: "new-capture", projectId: "project-b", text: "Keep this draft" })
    expect(await state.acceptVoiceCommand({ recordingId, text: "Finish the original outline" })).toBe(true)
    expect(mocks.send).toHaveBeenCalledWith("Finish the original outline", false, expect.objectContaining({ threadId: "thread-a", projectId: "project-a", providerProfileId: "provider-a", expectedProjectRoot: "C:/original", sourceIds: ["source-a"], taskId: "task-a" }))
    expect(state.useDailyWork.getState().draft.text).toBe("Keep this draft")
  })

  it("assigns unsaved capture identity before opening the mic and preserves same-draft edits", async () => {
    const state = await setup()
    state.useDailyWork.getState().openCapture({ projectId: "project-a", text: "Original" })
    await state.useFriday.getState().startVoiceCapture()
    const recording = state.useFriday.getState().voiceRecording!
    const draft = state.useDailyWork.getState().draft
    expect(draft.id).toBeTruthy()
    expect(recording.destination).toEqual({ kind: "capture", captureId: draft.id, projectId: "project-a" })
    state.useDailyWork.setState({ draft: { ...draft, text: "Manual edit" } })
    expect(await state.acceptVoiceCommand({ recordingId: recording.id, text: "Spoken addition" })).toBe(true)
    expect(state.useDailyWork.getState().draft.text).toBe("Manual edit\nSpoken addition")
    expect(state.useFriday.getState().utterance.heard).toBe("Spoken addition")
    expect(state.useFriday.getState().utterance.result).toMatchObject({ say: "Added to your capture.", show: expect.any(String) })
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it.each(["closed", "replaced", "reassigned"])("preserves an original capture that is %s before ASR completes", async change => {
    const state = await setup()
    state.useDailyWork.getState().openCapture({ id: "original-capture", projectId: "project-a", text: "Original" })
    await state.useFriday.getState().startVoiceCapture()
    const recordingId = state.useFriday.getState().voiceRecording!.id
    if (change === "closed") state.useDailyWork.setState({ captureOpen: false })
    else state.useDailyWork.getState().openCapture({ id: change === "replaced" ? "new-capture" : "original-capture", projectId: "project-b", text: "Keep newer work" })
    const draft = state.useDailyWork.getState().draft
    expect(await state.acceptVoiceCommand({ recordingId, text: "Late speech" })).toBe(false)
    expect(state.useDailyWork.getState().draft).toBe(draft)
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it("keeps multiple conversation-mode VAD segments in the recording's original destination", async () => {
    const state = await setup()
    state.useFriday.setState({ mode: "conversation" })
    await state.useFriday.getState().startVoiceCapture()
    const recordingId = state.useFriday.getState().voiceRecording!.id
    await state.acceptVoiceCommand({ recordingId, text: "First original instruction" })
    state.useFriday.setState({ activeThreadId: "thread-b", utteranceOwner: { threadId: "thread-b", requestId: "new-visible-turn" }, orb: "speaking" })
    state.useDailyWork.getState().openCapture({ id: "other-draft", text: "Do not change" })
    await state.acceptVoiceCommand({ recordingId, text: "Second original instruction" })
    expect(mocks.send).toHaveBeenCalledTimes(2)
    for (const call of mocks.send.mock.calls) expect(call[2]).toMatchObject({ threadId: "thread-a", projectId: "project-a" })
    expect(state.useDailyWork.getState().draft.text).toBe("Do not change")
  })

  it("does not revive completed recording state or accept its late words", async () => {
    const state = await setup()
    await state.useFriday.getState().startVoiceCapture()
    const recordingId = state.useFriday.getState().voiceRecording!.id
    state.acceptVoiceState({ recordingId, status: "disabled", error: null, rms: 0, metrics: null })
    expect(state.acceptVoicePartial({ recordingId, text: "Late partial" })).toBe(false)
    expect(await state.acceptVoiceCommand({ recordingId, text: "Late command" })).toBe(false)
    const finished = state.useFriday.getState().voiceRecording
    expect(state.acceptVoiceState({ recordingId, status: "ready", error: null, rms: 0.8, metrics: null })).toBe(false)
    expect(state.acceptVoiceState({ recordingId, status: "failed", error: "Late failure", rms: 0, metrics: null })).toBe(false)
    expect(state.useFriday.getState().voiceRecording).toBe(finished)
    expect(state.useFriday.getState().resources.asr_warm).toBe(false)
    expect(state.useFriday.getState().level).toBe(0)
    expect(state.useFriday.getState().micMuted).toBe(false)
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it("rejects malformed ASR state without muting or changing an owned recording", async () => {
    const state = await setup()
    await state.useFriday.getState().startVoiceCapture()
    const recording = state.useFriday.getState().voiceRecording!
    const valid = { recordingId: recording.id, status: "ready", error: null, rms: 0, metrics: null }
    for (const payload of [null, "ready", [], { ...valid, recordingId: undefined }, { ...valid, status: "unknown" },
      { ...valid, rms: Number.NaN }, { ...valid, rms: -1 }, { ...valid, error: {} }, { ...valid, metrics: [] }]) {
      expect(state.acceptVoiceState(payload)).toBe(false)
    }
    expect(state.useFriday.getState().voiceRecording).toBe(recording)
    expect(state.useFriday.getState().orb).toBe("listening")
    expect(state.useFriday.getState().micMuted).toBe(false)
  })

  it("preserves a captured Harness destination and never falls back to chat", async () => {
    const state = await setup()
    const destination: VoiceDestination = { kind: "harness", sessionId: "session-a", sdkSessionId: "sdk-a", projectId: "project-a", root: "C:/original", runtimeId: "runtime-a", runtimeGeneration: "generation-a", sessionKey: "fixture-session-a", providerProfileId: "provider-a", model: "exact-model" }
    await state.useFriday.getState().startVoiceCapture({ destination })
    const recording = state.useFriday.getState().voiceRecording!
    expect(recording.destination).toEqual(destination)
    expect(recording.destination).not.toBe(destination)
    state.useFriday.setState({ activeThreadId: "thread-b" })
    expect(await state.acceptVoiceCommand({ recordingId: recording.id, text: "Harness work" })).toBe(true)
    expect(mocks.harnessSend).toHaveBeenCalledWith("Harness work", destination, recording.owner)
    expect(mocks.send).not.toHaveBeenCalled()
    expect(state.useFriday.getState().voiceRecording?.destination).toEqual(destination)
  })

  it("keeps the exact pending Harness contract while giving approval speech its own recording token", async () => {
    const state = await setupHarnessReview()
    await state.useFriday.getState().startVoiceCapture({ destination: state.destination })
    const recording = state.useFriday.getState().voiceRecording!
    expect(recording.id).not.toBe(state.originalRecording.id)
    expect(recording.owner).toMatchObject({ recordingId: recording.id, destination: state.destination })
    expect(recording.owner.requestId).toBe(recording.id)
    expect(state.useFriday.getState().utteranceOwner).toBe(state.owner)
    expect(state.useFriday.getState().utterance).toEqual({ ...state.utterance, partial: "" })
    expect(state.useFriday.getState().utterance.plan).toBe(state.utterance.plan)
    expect(state.useFriday.getState().utterance.awaiting).toBe(state.utterance.awaiting)
    expect(await state.acceptVoiceCommand({ recordingId: recording.id, text: "Confirm" })).toBe(true)
    expect(mocks.harnessSend).toHaveBeenCalledWith("Confirm", state.destination, recording.owner)
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it.each(["sessionId", "sdkSessionId", "runtimeId", "runtimeGeneration", "sessionKey", "projectId", "root", "providerProfileId", "model"] as const)("clears an old Harness preview when the next recording changes %s", async field => {
    const state = await setupHarnessReview()
    const destination = { ...state.destination, [field]: "another-destination" }
    await state.useFriday.getState().startVoiceCapture({ destination })
    expect(state.useFriday.getState().utteranceOwner).toBe(state.useFriday.getState().voiceRecording!.owner)
    expect(state.useFriday.getState().utteranceOwner).not.toBe(state.owner)
    expect(state.useFriday.getState().utterance).toMatchObject({ heard: "", plan: [], awaiting: null, result: null })
  })

  it.each(["request", "call", "status"] as const)("does not retain a Harness preview whose %s no longer owns a pending action", async change => {
    const state = await setupHarnessReview()
    const voiceTurn = state.useHarnessWorkspace.getState().voiceTurn!
    if (change === "request") state.useFriday.setState({ utteranceOwner: { ...state.owner, requestId: "unrelated-request" } })
    else state.useHarnessWorkspace.setState({ voiceTurn: { ...voiceTurn,
      turn: change === "call" ? { ...voiceTurn.turn!, callIds: ["unrelated-call"] } : voiceTurn.turn,
      actions: change === "status" ? voiceTurn.actions.map(action => ({ ...action, status: "completed" })) : voiceTurn.actions } })
    await state.useFriday.getState().startVoiceCapture({ destination: state.destination })
    expect(state.useFriday.getState().utteranceOwner).toBe(state.useFriday.getState().voiceRecording!.owner)
    expect(state.useFriday.getState().utterance.awaiting).toBeNull()
    expect(state.useFriday.getState().utterance.heard).toBe("")
  })

  it("keeps the explicitly selected Harness voice target when its panel is closed", async () => {
    const state = await setup()
    const destination: Extract<VoiceDestination, { kind: "harness" }> = { kind: "harness", sessionId: "session-a", sdkSessionId: "sdk-a", projectId: "project-a", root: "C:/original", runtimeId: "runtime-a", runtimeGeneration: "generation-a", sessionKey: "fixture-session-a", providerProfileId: "provider-a", model: "exact-model" }
    state.useHarnessWorkspace.setState({ selectedSessionId: "other-session", voiceTarget: { destination, name: "Original work" } })
    state.useFriday.setState({ tab: "home", activeThreadId: "thread-b", activeModelId: "provider-b" })
    await state.useFriday.getState().startVoiceCapture()
    const recording = state.useFriday.getState().voiceRecording!
    expect(recording.destination).toEqual(destination)
    expect(recording.owner).toMatchObject({ threadId: null, projectId: "project-a", providerProfileId: "provider-a", expectedProjectRoot: "C:/original", sourceIds: [] })
    state.useHarnessWorkspace.getState().clearVoiceTarget()
    await state.acceptVoiceCommand({ recordingId: recording.id, text: "Keep working in the original session" })
    expect(mocks.harnessSend).toHaveBeenCalledWith("Keep working in the original session", destination, recording.owner)
    await state.useFriday.getState().startVoiceCapture()
    expect(state.useFriday.getState().voiceRecording?.destination).toEqual({ kind: "chat" })
  })

  it("gives an open Quick Capture priority over a remembered Harness target", async () => {
    const state = await setup()
    state.useHarnessWorkspace.setState({ voiceTarget: { name: "Original work", destination: { kind: "harness", sessionId: "session-a", sdkSessionId: "sdk-a", projectId: null, root: null, runtimeId: "runtime-a", runtimeGeneration: "generation-a", sessionKey: "fixture-session-a", providerProfileId: "provider-a", model: "exact-model" } } })
    state.useDailyWork.getState().openCapture({ text: "My note" })
    await state.useFriday.getState().startVoiceCapture()
    const recording = state.useFriday.getState().voiceRecording!
    expect(recording.destination.kind).toBe("capture")
    await state.acceptVoiceCommand({ recordingId: recording.id, text: "Dictated addition" })
    expect(state.useDailyWork.getState().draft.text).toBe("My note\nDictated addition")
    expect(mocks.harnessSend).not.toHaveBeenCalled()
  })

  it("keeps accepted final Harness speech even when the microphone reports finished during dispatch", async () => {
    const state = await setup()
    const destination: VoiceDestination = { kind: "harness", sessionId: "session-a", sdkSessionId: "sdk-a", projectId: null, root: null, runtimeId: "runtime-a", runtimeGeneration: "generation-a", sessionKey: "fixture-session-a", providerProfileId: "provider-a", model: "exact-model" }
    await state.useFriday.getState().startVoiceCapture({ destination })
    const recordingId = state.useFriday.getState().voiceRecording!.id
    let release!: (value: boolean) => void
    mocks.harnessSend.mockImplementationOnce(() => new Promise<boolean>(resolve => { release = resolve }))
    const dispatched = state.acceptVoiceCommand({ recordingId, text: "Finish this work" })
    expect(mocks.harnessSend).toHaveBeenCalledWith("Finish this work", destination, expect.objectContaining({ requestId: recordingId, destination }))
    state.acceptVoiceState({ recordingId, status: "disabled", error: null, rms: 0, metrics: null })
    release(true)
    expect(await dispatched).toBe(true)
    expect(mocks.send).not.toHaveBeenCalled()
  })
})
