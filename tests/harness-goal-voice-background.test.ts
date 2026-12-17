import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { DshGoalInputProgress, DshGoalInputSubmit, DshGoalInputTicket } from "../src/lib/dsh-goal-inputs"
import type { DshHostAction } from "../src/lib/dsh-host-actions"
import type { HarnessVoiceDestination } from "../src/lib/harness-workspace"
import type { UtteranceOwner } from "../src/lib/store"
import { inputContext, inputId, inputOwner, inputProgress, inputRuntime, inputSession, inputText, inputTicket } from "./fixtures/goal-human-input"

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), speak: vi.fn(), context: vi.fn() }))
// Scheduling tests own a visibility-only document; toast rendering needs a real DOM.
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))
vi.mock("../src/lib/ipc", async original => ({ ...await original<typeof import("../src/lib/ipc")>(), isDesktop: true, invokeCommand: mocks.invoke }))
vi.mock("../src/lib/store", async original => ({ ...await original<typeof import("../src/lib/store")>(), speakWithNativeVoice: mocks.speak }))
vi.mock("../src/lib/dsh-goal-inputs", async original => ({ ...await original<typeof import("../src/lib/dsh-goal-inputs")>(), loadDshGoalInputContext: mocks.context }))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(accept => { resolve = accept })
  return { promise, resolve }
}

function destination(): HarnessVoiceDestination {
  return Object.freeze({ kind: "harness", sessionId: inputSession.id, sdkSessionId: inputSession.sdkSessionId, projectId: inputSession.projectId,
    root: inputSession.root, runtimeId: inputOwner.runtimeId, runtimeGeneration: inputOwner.runtimeGeneration, sessionKey: inputContext().sessionKey,
    providerProfileId: inputSession.provider, model: inputSession.model, goalInput: Object.freeze({ runId: inputOwner.runId, mode: "followup" }) })
}

function ownerFor(target: HarnessVoiceDestination): UtteranceOwner {
  return Object.freeze({ threadId: null, recordingId: inputId, requestId: inputId, runId: inputOwner.runId,
    projectId: inputSession.projectId ?? undefined, expectedProjectRoot: inputSession.root ?? undefined, providerProfileId: inputSession.provider, destination: target })
}

function reviewAction(): DshHostAction {
  return { id: "review-action", runtimeId: inputOwner.runtimeId, sessionId: inputSession.id, sdkSessionId: inputSession.sdkSessionId, memberBindingId: null, rootSdkSessionId: null,
    callId: "original-call", requestId: "original-action-request", threadId: "native-thread", projectId: inputSession.projectId, root: inputSession.root!, providerProfileId: inputSession.provider, providerFingerprint: inputSession.providerFingerprint!,
    tool: "fs.write", args: { path: "C:/original/outline.md", text: "Reviewed outline" }, status: "awaiting_review", runId: "action-execution-run",
    plan: { id: "original-plan", run_id: "action-execution-run", expires_at: Date.now() + 60_000, heard: inputText,
      steps: [{ description: "Save the reviewed outline", tier: "Red", completed: false }], current_step_index: 0,
      diff: "-Original\n+Reviewed outline", filename: "C:/original/outline.md", tier: "Red", status: "awaiting_confirm", result_summary: null, undoable: true, pending_tools: [] },
    result: null, error: null, createdAt: 1, updatedAt: 2 }
}

let request: DshGoalInputSubmit | null
let progress: Partial<DshGoalInputProgress>
let visibility: "visible" | "hidden"
let visibilityTarget: EventTarget
let visibilityListeners: Set<EventListenerOrEventListenerObject>
let getGate: ReturnType<typeof deferred<DshGoalInputTicket>> | null
let actionsGate: ReturnType<typeof deferred<DshHostAction[]>> | null
let sessionGate: ReturnType<typeof deferred<typeof inputSession>> | null
let records: DshHostAction[]
let randomUUID: ReturnType<typeof vi.fn>

async function originalTicket(): Promise<DshGoalInputTicket> {
  if (!request) throw new Error("The original voice input has not been submitted")
  return inputTicket({ ...inputOwner, ticketId: request.requestId, requestedMode: request.mode, origin: { kind: "voice", utteranceId: request.requestId },
    state: "used", messageId: "message-a", actualFrame: { turn: 7, step: 3 }, delivered: true, inserted: true, accepted: true,
    progress: inputProgress(progress) }, request.text)
}

async function native(command: string, args?: Record<string, unknown>): Promise<unknown> {
  if (command === "dsh_session_get") return sessionGate ? sessionGate.promise : structuredClone(inputSession)
  if (command === "dsh_status") return structuredClone(inputRuntime)
  if (command === "dsh_goal_voice_input_submit") {
    request = args?.input as DshGoalInputSubmit
    return originalTicket()
  }
  if (command === "dsh_goal_input_get") {
    expect(args).toEqual({ input: { ...inputOwner, ticketId: inputId, includeText: false } })
    return getGate ? getGate.promise : originalTicket()
  }
  if (command === "dsh_host_actions_list") return actionsGate ? actionsGate.promise : structuredClone(records)
  throw new Error(`Unexpected background-observation command: ${command}`)
}

function nativeReads() { return mocks.invoke.mock.calls.filter(call => call[0] === "dsh_goal_input_get") }
function submissions() { return mocks.invoke.mock.calls.filter(call => call[0] === "dsh_goal_voice_input_submit") }
function changeVisibility(next: "visible" | "hidden") { visibility = next; visibilityTarget.dispatchEvent(new Event("visibilitychange")) }

// Only microtasks run here. Fake time and visibility are advanced explicitly by each test.
async function drainMicrotasks() { for (let index = 0; index < 80; index += 1) await Promise.resolve() }

async function setup() {
  const { useFriday } = await import("../src/lib/store")
  const { useHarnessWorkspace } = await import("../src/lib/harness-workspace")
  const voice = await import("../src/lib/harness-voice")
  const { stopBackgroundExecutions } = await import("../src/lib/execution-stop")
  const journal = (await import("../src/lib/dsh-goal-input-journal")).getDshGoalInputJournal(inputContext().sessionKey)
  useFriday.setState({ utteranceOwner: null, voiceRecording: null, orb: "idle", activeThreadId: "unrelated-chat", utterance: { heard: "", partial: "", plan: [], doing: null, awaiting: null, result: null } })
  useHarnessWorkspace.setState({ selectedSessionId: "unrelated-session", voiceTarget: null, voiceTurn: null })
  const target = destination(), owner = ownerFor(target)
  useFriday.setState({ utteranceOwner: owner })
  return { useFriday, useHarnessWorkspace, journal, target, owner, stopBackgroundExecutions, ...voice }
}

beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks(); vi.useFakeTimers()
  request = null; progress = {}; visibility = "visible"; records = []; getGate = null; actionsGate = null; sessionGate = null
  visibilityTarget = new EventTarget(); visibilityListeners = new Set()
  const values = new Map<string, string>()
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) }, removeItem: (key: string) => { values.delete(key) } }
  vi.stubGlobal("localStorage", storage); vi.stubGlobal("sessionStorage", storage); vi.stubGlobal("window", { dispatchEvent: vi.fn() })
  vi.stubGlobal("document", {
    get visibilityState() { return visibility },
    addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => { if (type === "visibilitychange") visibilityListeners.add(listener); visibilityTarget.addEventListener(type, listener) },
    removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => { if (type === "visibilitychange") visibilityListeners.delete(listener); visibilityTarget.removeEventListener(type, listener) },
  })
  // This suite checks scheduling/ownership, not cryptographic integrity. Keep hashing deterministic and entirely in microtasks.
  randomUUID = vi.fn(() => inputId)
  vi.stubGlobal("crypto", { randomUUID, subtle: { digest: vi.fn(async () => new Uint8Array(32).buffer) } })
  mocks.context.mockImplementation(async () => inputContext())
  mocks.invoke.mockImplementation(native)
})

afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe("captured goal voice background observation", () => {
  it("keeps one low-rate hidden reader and wakes once immediately on rapid visibility changes", async () => {
    visibility = "hidden"
    const state = await setup()
    const pending = state.sendHarnessVoiceInstruction(inputText, state.target, state.owner)
    await drainMicrotasks()
    expect(nativeReads()).toHaveLength(1)
    expect(visibilityListeners.size).toBe(1)
    await vi.advanceTimersByTimeAsync(1799)
    expect(nativeReads()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(nativeReads()).toHaveLength(2)
    expect(visibilityListeners.size).toBe(1)
    progress = { segmentClosed: true }
    changeVisibility("visible"); changeVisibility("hidden"); changeVisibility("visible")
    await drainMicrotasks()
    expect(await pending).toBe(true)
    expect(nativeReads()).toHaveLength(3)
    expect(submissions()).toHaveLength(1)
    expect(randomUUID).not.toHaveBeenCalled()
    expect(visibilityListeners.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it("keeps the original ticket through workspace navigation without moving the selected session or chat", async () => {
    const state = await setup()
    const pending = state.sendHarnessVoiceInstruction(inputText, state.target, state.owner)
    await drainMicrotasks()
    state.useHarnessWorkspace.setState({ selectedSessionId: "newly-selected-session" })
    state.useFriday.setState({ activeThreadId: "newly-selected-chat" })
    progress = { segmentClosed: true }
    await vi.advanceTimersByTimeAsync(400)
    expect(await pending).toBe(true)
    expect(state.useHarnessWorkspace.getState().selectedSessionId).toBe("newly-selected-session")
    expect(state.useFriday.getState().activeThreadId).toBe("newly-selected-chat")
    expect(state.useFriday.getState().utteranceOwner).toBe(state.owner)
    expect(state.useFriday.getState().utterance.result?.show).toContain("The exact input response.")
    expect(nativeReads().every(call => JSON.stringify(call[1]) === JSON.stringify({ input: { ...inputOwner, ticketId: inputId, includeText: false } }))).toBe(true)
    expect(submissions()).toHaveLength(1)
  })

  it("retains late original evidence without publishing or speaking over a replacement voice owner", async () => {
    const state = await setup()
    getGate = deferred<DshGoalInputTicket>()
    const pending = state.sendHarnessVoiceInstruction(inputText, state.target, state.owner)
    await drainMicrotasks()
    expect(nativeReads()).toHaveLength(1)
    const newOwner = Object.freeze({ ...state.owner })
    const newUtterance = { ...state.useFriday.getState().utterance, heard: "The newer instruction", plan: [], doing: null, awaiting: null, result: null }
    state.useFriday.setState({ utteranceOwner: newOwner, utterance: newUtterance, orb: "listening" })
    const priorVoiceTurn = state.useHarnessWorkspace.getState().voiceTurn
    progress = { segmentClosed: true }
    getGate.resolve(await originalTicket())
    await drainMicrotasks()
    expect(await pending).toBe(true)
    expect(state.journal.entryFor(inputId)?.ticket?.progress?.segmentClosed).toBe(true)
    expect(state.useFriday.getState().utteranceOwner).toBe(newOwner)
    expect(state.useFriday.getState().utterance).toBe(newUtterance)
    expect(state.useFriday.getState().orb).toBe("listening")
    expect(state.useHarnessWorkspace.getState().voiceTurn).toBe(priorVoiceTurn)
    expect(mocks.speak).not.toHaveBeenCalled()
  })

  it("discards a held get reply after local observer cancellation without resurrecting a result", async () => {
    const state = await setup()
    getGate = deferred<DshGoalInputTicket>()
    const pending = state.sendHarnessVoiceInstruction(inputText, state.target, state.owner)
    await drainMicrotasks()
    expect(nativeReads()).toHaveLength(1)
    await expect(state.cancelHarnessVoiceInstruction(state.owner)).rejects.toThrow("Only this local voice observer stopped")
    const stopped = state.useHarnessWorkspace.getState().voiceTurn
    expect(stopped?.input?.observation?.state).toBe("stopped")
    progress = { segmentClosed: true }
    getGate.resolve(await originalTicket())
    await drainMicrotasks()
    expect(await pending).toBe(false)
    expect(state.useHarnessWorkspace.getState().voiceTurn).toBe(stopped)
    expect(state.useFriday.getState().utterance.result).toBeNull()
    expect(state.useFriday.getState().utterance.awaiting).toBeNull()
    expect(mocks.speak).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(5000)
    changeVisibility("visible")
    expect(nativeReads()).toHaveLength(1)
    expect(visibilityListeners.size).toBe(0)
  })

  it("does not republish a held exact-action review after local observer cancellation", async () => {
    const state = await setup(), action = reviewAction()
    progress = { actionIds: [action.id], calls: [{ sdkSessionId: action.sdkSessionId, callId: action.callId, turn: 7, step: 4 }] }
    actionsGate = deferred<DshHostAction[]>()
    const pending = state.sendHarnessVoiceInstruction(inputText, state.target, state.owner)
    await drainMicrotasks()
    expect(mocks.invoke.mock.calls.filter(call => call[0] === "dsh_host_actions_list")).toHaveLength(1)
    await expect(state.cancelHarnessVoiceInstruction(state.owner)).rejects.toThrow("Voice Stop")
    const stopped = state.useHarnessWorkspace.getState().voiceTurn
    actionsGate.resolve([action])
    await drainMicrotasks()
    expect(await pending).toBe(false)
    expect(state.useHarnessWorkspace.getState().voiceTurn).toBe(stopped)
    expect(state.useHarnessWorkspace.getState().voiceTurn?.actions).toEqual([])
    expect(state.useFriday.getState().utterance.awaiting).toBeNull()
    expect(mocks.invoke.mock.calls.some(call => ["dsh_host_action_confirm", "dsh_stop", "dsh_goal_input_stop"].includes(String(call[0])))).toBe(false)
  })

  it.each(["local", "global"] as const)("cleans its only timer and visibility listener immediately on %s cancellation", async mode => {
    visibility = "hidden"
    const state = await setup()
    const pending = state.sendHarnessVoiceInstruction(inputText, state.target, state.owner)
    await drainMicrotasks()
    expect(nativeReads()).toHaveLength(1)
    expect(visibilityListeners.size).toBe(1)
    if (mode === "local") await expect(state.cancelHarnessVoiceInstruction(state.owner)).rejects.toThrow("Voice Stop")
    else expect(await state.stopBackgroundExecutions()).toEqual([])
    await drainMicrotasks()
    expect(await pending).toBe(false)
    expect(visibilityListeners.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    changeVisibility("visible")
    await vi.advanceTimersByTimeAsync(20_000)
    expect(nativeReads()).toHaveLength(1)
    expect(mocks.speak).not.toHaveBeenCalled()
  })

  it("exposes the 120-read limit as paused checks and resumes the same original ticket without submission or authority recapture", async () => {
    const state = await setup()
    const pending = state.sendHarnessVoiceInstruction(inputText, state.target, state.owner)
    await drainMicrotasks()
    await vi.advanceTimersByTimeAsync(119 * 400)
    expect(await pending).toBe(false)
    expect(nativeReads()).toHaveLength(120)
    expect(visibilityListeners.size).toBe(0)
    expect(state.useFriday.getState().orb).toBe("idle")
    expect(state.useFriday.getState().utterance.result).toBeNull()
    expect(state.useFriday.getState().utterance.plan).toContainEqual(expect.objectContaining({ id: "goal-input-observer", status: "waiting" }))
    expect(state.useHarnessWorkspace.getState().voiceTurn?.input?.observation).toMatchObject({ state: "limited", reads: 120, limit: 120, notice: expect.stringContaining("may still be running") })
    expect(mocks.speak).not.toHaveBeenCalled()
    const contextReads = mocks.context.mock.calls.length
    const runtimeReads = mocks.invoke.mock.calls.filter(call => call[0] === "dsh_status").length
    progress = { segmentClosed: true }
    expect(await state.resumeHarnessGoalVoiceObservation(state.owner)).toBe(true)
    expect(nativeReads()).toHaveLength(121)
    expect(submissions()).toHaveLength(1)
    expect(randomUUID).not.toHaveBeenCalled()
    expect(mocks.context).toHaveBeenCalledTimes(contextReads)
    expect(mocks.invoke.mock.calls.filter(call => call[0] === "dsh_status")).toHaveLength(runtimeReads)
    expect(state.useHarnessWorkspace.getState().voiceTurn?.input?.observation).toMatchObject({ state: "settled", reads: 1 })
    expect(state.useFriday.getState().utterance.result?.say).toContain("goal may still")
    expect(mocks.speak).toHaveBeenCalledTimes(1)
  })

  it("rejects concurrent resume and preserves recovery when the displayed owner changes during its saved-session read", async () => {
    const state = await setup()
    const pending = state.sendHarnessVoiceInstruction(inputText, state.target, state.owner)
    await drainMicrotasks()
    await vi.advanceTimersByTimeAsync(119 * 400)
    expect(await pending).toBe(false)
    sessionGate = deferred<typeof inputSession>()
    const resume = state.resumeHarnessGoalVoiceObservation(state.owner)
    await expect(state.resumeHarnessGoalVoiceObservation(state.owner)).rejects.toThrow("already being checked")
    const newerOwner = Object.freeze({ ...state.owner })
    const newerUtterance = { ...state.useFriday.getState().utterance, heard: "Newer voice turn", plan: [], doing: null, awaiting: null, result: null }
    state.useFriday.setState({ utteranceOwner: newerOwner, utterance: newerUtterance, orb: "listening" })
    sessionGate.resolve(inputSession)
    await expect(resume).rejects.toThrow("instruction changed")
    expect(state.useFriday.getState().utterance).toBe(newerUtterance)
    expect(state.useFriday.getState().orb).toBe("listening")
    expect(nativeReads()).toHaveLength(120)
    state.useFriday.setState({ utteranceOwner: state.owner })
    sessionGate = null; progress = { segmentClosed: true }
    expect(await state.resumeHarnessGoalVoiceObservation(state.owner)).toBe(true)
    expect(submissions()).toHaveLength(1)
    expect(randomUUID).not.toHaveBeenCalled()
  })
})
