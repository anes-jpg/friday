// Source-only regression candidate. All checks are UNRUN in this authoring packet.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { DshGoalInputSubmit, DshGoalInputTicket } from "../src/lib/dsh-goal-inputs"
import type { DshGoalRequest } from "../src/lib/dsh-goals"
import type { DshGoalInputStopCapture, DshGoalInputStopReceipt } from "../src/lib/dsh-goal-input-stop"
import type { HarnessVoiceDestination } from "../src/lib/harness-workspace"
import type { UtteranceOwner } from "../src/lib/store"
import { anotherInputId, inputContext, inputId, inputOwner, inputProgress, inputRuntime, inputSession, inputText, inputTicket } from "./fixtures/goal-human-input"

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), speak: vi.fn(), context: vi.fn(), acceptance: { available: true, reason: "Captured-goal Stop acceptance is incomplete." } }))
vi.mock("../src/lib/ipc", async original => ({ ...await original<typeof import("../src/lib/ipc")>(), isDesktop: true, invokeCommand: mocks.invoke }))
vi.mock("../src/lib/store", async original => ({ ...await original<typeof import("../src/lib/store")>(), speakWithNativeVoice: mocks.speak }))
vi.mock("../src/lib/dsh-goal-inputs", async original => ({ ...await original<typeof import("../src/lib/dsh-goal-inputs")>(), loadDshGoalInputContext: mocks.context }))
vi.mock("../src/lib/dsh-goal-input-stop-capability", () => ({ dshGoalInputStopAcceptance: mocks.acceptance }))
let originalRequest: DshGoalInputSubmit | null, capturedStop: DshGoalInputStopCapture | null, savedProof: DshGoalRequest | null
let stopOverrides: Partial<DshGoalInputStopReceipt>, stopStatus: DshGoalRequest["status"]
function destination(): HarnessVoiceDestination {
  return Object.freeze({ kind: "harness", sessionId: inputSession.id, sdkSessionId: inputSession.sdkSessionId, projectId: inputSession.projectId,
    root: inputSession.root, runtimeId: inputOwner.runtimeId, runtimeGeneration: inputOwner.runtimeGeneration, sessionKey: inputContext().sessionKey,
    providerProfileId: inputSession.provider, model: inputSession.model, goalInput: Object.freeze({ runId: inputOwner.runId, mode: "followup" }) })
}
function ownerFor(target: HarnessVoiceDestination): UtteranceOwner {
  return Object.freeze({ threadId: null, recordingId: inputId, requestId: inputId, runId: inputOwner.runId,
    projectId: inputSession.projectId ?? undefined, expectedProjectRoot: inputSession.root ?? undefined, providerProfileId: inputSession.provider, destination: target })
}
function stopRequest(capture: DshGoalInputStopCapture): DshGoalRequest {
  return { requestId: capture.requestId, sessionId: capture.sessionId, sdkSessionId: capture.sdkSessionId, runtimeId: capture.runtimeId, runtimeGeneration: capture.runtimeGeneration,
    runId: capture.runId, operation: { kind: "stop", goalId: "native-goal-a", revision: 4 }, status: stopStatus, createdAt: 1, updatedAt: stopStatus === "succeeded" ? 4 : 2, error: null }
}
function stopReceipt(capture: DshGoalInputStopCapture): DshGoalInputStopReceipt {
  return { ...capture, request: stopRequest(capture), senderClosed: false, workJoined: false, unconfirmedReason: null, ...stopOverrides }
}
async function originalTicket(): Promise<DshGoalInputTicket> {
  if (!originalRequest) throw new Error("No original native input fixture")
  return inputTicket({ ...inputOwner, ticketId: originalRequest.requestId, requestedMode: originalRequest.mode, origin: { kind: "voice", utteranceId: originalRequest.requestId },
    state: "used", messageId: "message-a", actualFrame: { turn: 7, step: 3 }, delivered: true, inserted: true, accepted: true, progress: inputProgress({ segmentClosed: true }) }, originalRequest.text)
}
async function native(command: string, args?: Record<string, unknown>): Promise<unknown> {
  if (command === "dsh_session_get") return structuredClone(inputSession)
  if (command === "dsh_status") return structuredClone(inputRuntime)
  if (command === "dsh_goal_voice_input_submit") { originalRequest = args?.input as DshGoalInputSubmit; return originalTicket() }
  if (command === "dsh_goal_input_get") {
    if (JSON.stringify(args?.input) !== JSON.stringify({ ...inputOwner, ticketId: inputId, includeText: false })) throw new Error("Retargeted original input read")
    return originalTicket()
  }
  if (command === "dsh_goal_input_stop") { capturedStop = args?.input as DshGoalInputStopCapture; savedProof = stopRequest(capturedStop); return stopReceipt(capturedStop) }
  if (command === "dsh_goal_request") return savedProof
  throw new Error(`Unexpected exact-goal Stop command: ${command}`)
}
async function setup(send = true) {
  const { useFriday } = await import("../src/lib/store"), { useHarnessWorkspace } = await import("../src/lib/harness-workspace")
  const voice = await import("../src/lib/harness-voice"), stop = await import("../src/lib/dsh-goal-input-stop")
  useFriday.setState({ utteranceOwner: null, voiceRecording: null, orb: "idle", activeThreadId: "unrelated-chat", utterance: { heard: "", partial: "", plan: [], doing: null, awaiting: null, result: null } })
  useHarnessWorkspace.setState({ selectedSessionId: "unrelated-session", voiceTarget: null, voiceTurn: null })
  const target = destination(), owner = ownerFor(target)
  useFriday.setState({ utteranceOwner: owner })
  if (send) await voice.sendHarnessVoiceInstruction(inputText, target, owner)
  mocks.speak.mockClear()
  return { useFriday, useHarnessWorkspace, ...voice, ...stop, target, owner }
}
beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks()
  const values = new Map<string, string>(), storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) }, removeItem: (key: string) => { values.delete(key) } }
  vi.stubGlobal("localStorage", storage); vi.stubGlobal("sessionStorage", storage); vi.stubGlobal("window", { dispatchEvent: vi.fn() })
  originalRequest = null; capturedStop = null; savedProof = null; stopOverrides = {}; stopStatus = "queued"; mocks.acceptance.available = true
  mocks.context.mockImplementation(async () => inputContext()); mocks.invoke.mockImplementation(native)
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe("explicit original voice-goal Stop", () => {
  it("rejects the feature before native work or a UUID when acceptance is disabled", async () => {
    const state = await setup(false), random = vi.spyOn(crypto, "randomUUID")
    mocks.acceptance.available = false
    await expect(state.requestHarnessGoalVoiceStop(state.owner)).rejects.toThrow("acceptance")
    await expect(state.inspectHarnessGoalVoiceStop(state.owner)).rejects.toThrow("acceptance")
    expect(random).not.toHaveBeenCalled(); expect(mocks.invoke).not.toHaveBeenCalled()
  })
  it("uses the original full owner/ticket despite other sidebar and chat selections", async () => {
    const state = await setup(), random = vi.spyOn(crypto, "randomUUID")
    const result = await state.requestHarnessGoalVoiceStop(state.owner)
    expect(result.capture).toMatchObject({ ...inputOwner, ticketId: inputId })
    expect(result.capture.requestId).not.toBe(inputId); expect(random).toHaveBeenCalledTimes(1)
    expect(state.useFriday.getState().activeThreadId).toBe("unrelated-chat")
    expect(state.useHarnessWorkspace.getState().selectedSessionId).toBe("unrelated-session")
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_goal_input_stop", { input: result.capture })
    expect(mocks.invoke.mock.calls.some(call => ["dsh_stop", "dsh_goal_submit", "dsh_session_prompt"].includes(String(call[0])))).toBe(false)
  })
  it("turns repeated explicit requests into inspection of the same retained Stop UUID", async () => {
    const state = await setup(), random = vi.spyOn(crypto, "randomUUID")
    const first = await state.requestHarnessGoalVoiceStop(state.owner), second = await state.requestHarnessGoalVoiceStop(state.owner)
    expect(second.capture).toEqual(first.capture); expect(random).toHaveBeenCalledTimes(1)
    expect(mocks.invoke.mock.calls.filter(call => call[0] === "dsh_goal_input_stop").map(call => call[1])).toEqual([{ input: first.capture }, { input: first.capture }])
    expect(mocks.invoke.mock.calls.some(call => call[0] === "dsh_goal_request")).toBe(false)
  })
  it("leaves Stop pending until request success, sender closure and native join are all witnessed", async () => {
    const state = await setup()
    await state.requestHarnessGoalVoiceStop(state.owner)
    expect(state.useFriday.getState().utterance.result).toBeNull()
    expect(state.useFriday.getState().utterance.plan.some(step => step.id === "goal-stop-confirmed")).toBe(false)
    expect(mocks.speak).not.toHaveBeenCalled()
    stopStatus = "succeeded"; stopOverrides = { senderClosed: true, workJoined: false }
    await state.inspectHarnessGoalVoiceStop(state.owner)
    expect(state.useFriday.getState().utterance.result).toBeNull(); expect(mocks.speak).not.toHaveBeenCalled()
    stopOverrides = { senderClosed: true, workJoined: true }
    await state.inspectHarnessGoalVoiceStop(state.owner)
    expect(state.useFriday.getState().utterance.result?.say).toBe("The captured goal work stopped. Saved changes were not undone.")
    expect(state.useFriday.getState().utterance.plan.some(step => step.id === "goal-stop-confirmed")).toBe(true)
    await state.inspectHarnessGoalVoiceStop(state.owner)
    expect(mocks.speak).toHaveBeenCalledTimes(1)
    expect(state.useFriday.getState().utterance.result?.show).toContain("Stopping is not task success")
  })
  it("preserves native uncertainty and never publishes a stopped result after later joined flags", async () => {
    const state = await setup()
    stopOverrides = { unconfirmedReason: { code: "join_unknown", message: "Native action cleanup has not been proven" } }
    await state.requestHarnessGoalVoiceStop(state.owner)
    stopStatus = "succeeded"; stopOverrides = { senderClosed: true, workJoined: true }
    await state.inspectHarnessGoalVoiceStop(state.owner)
    expect(state.useFriday.getState().utterance.result).toBeNull()
    expect(state.useFriday.getState().utterance.plan.some(step => step.id === "goal-stop-unconfirmed")).toBe(true)
    expect(mocks.speak).not.toHaveBeenCalled()
  })
  it("does not silently turn generic voice cancellation into native goal Stop", async () => {
    const state = await setup()
    await expect(state.cancelHarnessVoiceInstruction(state.owner)).rejects.toThrow("Only this local voice observer stopped")
    expect(mocks.invoke.mock.calls.some(call => ["dsh_goal_input_stop", "dsh_stop", "dsh_goal_submit"].includes(String(call[0])))).toBe(false)
    await state.requestHarnessGoalVoiceStop(state.owner)
    expect(mocks.invoke.mock.calls.filter(call => call[0] === "dsh_goal_input_stop")).toHaveLength(1)
  })
  it("rejects an equal-looking replacement owner before Stop preparation", async () => {
    const state = await setup(), random = vi.spyOn(crypto, "randomUUID")
    state.useFriday.setState({ utteranceOwner: Object.freeze({ ...state.owner }) })
    await expect(state.requestHarnessGoalVoiceStop(state.owner)).rejects.toThrow("exact original")
    expect(random).not.toHaveBeenCalled()
    expect(mocks.invoke.mock.calls.some(call => call[0] === "dsh_goal_input_stop")).toBe(false)
  })
  it("rejects a displayed voice turn missing its original input before Stop preparation", async () => {
    const state = await setup(), random = vi.spyOn(crypto, "randomUUID")
    const original = state.useHarnessWorkspace.getState().voiceTurn
    if (!original) throw new Error("Expected the original displayed voice input")
    const { input: removedInput, ...withoutInput } = original
    expect(removedInput).toBeDefined()
    state.useHarnessWorkspace.setState({ voiceTurn: withoutInput })
    await expect(state.requestHarnessGoalVoiceStop(state.owner)).rejects.toThrow("exact original")
    expect(random).not.toHaveBeenCalled()
    expect(mocks.invoke.mock.calls.some(call => call[0] === "dsh_goal_input_stop")).toBe(false)
    expect(state.useHarnessWorkspace.getState().voiceTurn).toBe(withoutInput)
  })
  it("retains a late Stop receipt without replacing or speaking into a newer owner", async () => {
    const state = await setup()
    let release!: (value: unknown) => void, capture: DshGoalInputStopCapture | null = null
    mocks.invoke.mockImplementation((command: string, args?: Record<string, unknown>) => {
      if (command !== "dsh_goal_input_stop") return native(command, args)
      capture = args?.input as DshGoalInputStopCapture
      return new Promise(resolve => { release = resolve })
    })
    const pending = state.requestHarnessGoalVoiceStop(state.owner)
    await vi.waitFor(() => expect(release).toBeTypeOf("function"))
    const newer = Object.freeze({ ...state.owner, requestId: anotherInputId, recordingId: anotherInputId })
    state.useFriday.setState({ utteranceOwner: newer, utterance: { heard: "Newer instruction", partial: "", plan: [], doing: null, awaiting: null, result: null }, orb: "listening" })
    state.useHarnessWorkspace.setState({ voiceTurn: null })
    stopStatus = "succeeded"; stopOverrides = { senderClosed: true, workJoined: true }
    release(stopReceipt(capture!))
    const result = await pending
    expect(state.dshGoalInputStopConfirmed(result)).toBe(true)
    expect(state.getDshGoalInputStopJournal().entryFor(result.capture.requestId)?.receipt?.workJoined).toBe(true)
    expect(state.useFriday.getState().utteranceOwner).toBe(newer)
    expect(state.useFriday.getState().utterance.heard).toBe("Newer instruction")
    expect(state.useFriday.getState().orb).toBe("listening"); expect(mocks.speak).not.toHaveBeenCalled()
  })
  it("invalidates the old observer before an awaited original-ticket lookup and blocks a changed owner", async () => {
    const state = await setup(false), held: Array<(value: unknown) => void> = []
    mocks.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      if (command === "dsh_goal_voice_input_submit") { originalRequest = args?.input as DshGoalInputSubmit; throw new Error("Original reply lost") }
      if (command === "dsh_goal_input_get") return new Promise(resolve => { held.push(resolve) })
      return native(command, args)
    })
    const observation = state.sendHarnessVoiceInstruction(inputText, state.target, state.owner)
    await vi.waitFor(() => expect(held).toHaveLength(1))
    const stopping = state.requestHarnessGoalVoiceStop(state.owner)
    await vi.waitFor(() => expect(held).toHaveLength(2))
    const newer = Object.freeze({ ...state.owner, requestId: anotherInputId, recordingId: anotherInputId })
    state.useFriday.setState({ utteranceOwner: newer, utterance: { heard: "Keep the newer instruction", partial: "", plan: [], doing: null, awaiting: null, result: null } })
    held[1](await originalTicket())
    await expect(stopping).rejects.toThrow("exact original")
    held[0](await originalTicket()); await observation
    expect(state.useFriday.getState().utterance.heard).toBe("Keep the newer instruction")
    expect(mocks.invoke.mock.calls.some(call => call[0] === "dsh_goal_input_stop")).toBe(false)
    expect(mocks.speak).not.toHaveBeenCalled()
  })
  it("does not create a new Stop when only inspection was requested", async () => {
    const state = await setup(), random = vi.spyOn(crypto, "randomUUID")
    await expect(state.inspectHarnessGoalVoiceStop(state.owner)).rejects.toThrow("no retained original Stop")
    expect(random).not.toHaveBeenCalled()
    expect(mocks.invoke.mock.calls.some(call => call[0] === "dsh_goal_input_stop")).toBe(false)
    expect(state.useFriday.getState().utterance.result).toBeNull()
    expect(state.useFriday.getState().orb).toBe("idle")
  })
})
