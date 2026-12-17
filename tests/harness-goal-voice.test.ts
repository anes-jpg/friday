import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { DshGoalInputContext, DshGoalInputProgress, DshGoalInputSubmit, DshGoalInputTicket } from "../src/lib/dsh-goal-inputs"
import type { DshHostAction } from "../src/lib/dsh-host-actions"
import type { HarnessVoiceDestination } from "../src/lib/harness-workspace"
import type { UtteranceOwner } from "../src/lib/store"
import { anotherInputId, inputContext, inputId, inputOwner, inputProgress, inputRuntime, inputSession, inputText, inputTicket } from "./fixtures/goal-human-input"

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), speak: vi.fn(), context: vi.fn() }))
vi.mock("../src/lib/ipc", async original => ({ ...await original<typeof import("../src/lib/ipc")>(), isDesktop: true, invokeCommand: mocks.invoke }))
vi.mock("../src/lib/store", async original => ({ ...await original<typeof import("../src/lib/store")>(), speakWithNativeVoice: mocks.speak }))
vi.mock("../src/lib/dsh-goal-inputs", async original => ({ ...await original<typeof import("../src/lib/dsh-goal-inputs")>(), loadDshGoalInputContext: mocks.context }))
let request: DshGoalInputSubmit | null, context: DshGoalInputContext, records: DshHostAction[], ticketOverrides: Partial<DshGoalInputTicket>, progressOverrides: Partial<DshGoalInputProgress>
let receiptLost: boolean, runtimeRunning: boolean

function destination(): HarnessVoiceDestination {
  return Object.freeze({ kind: "harness", sessionId: inputSession.id, sdkSessionId: inputSession.sdkSessionId, projectId: inputSession.projectId,
    root: inputSession.root, runtimeId: inputOwner.runtimeId, runtimeGeneration: inputOwner.runtimeGeneration, sessionKey: inputContext().sessionKey,
    providerProfileId: inputSession.provider, model: inputSession.model, goalInput: Object.freeze({ runId: inputOwner.runId, mode: "followup" }) })
}
function ownerFor(target: HarnessVoiceDestination): UtteranceOwner {
  return Object.freeze({ threadId: null, recordingId: inputId, requestId: inputId, runId: inputOwner.runId,
    projectId: inputSession.projectId ?? undefined, expectedProjectRoot: inputSession.root ?? undefined, providerProfileId: inputSession.provider, destination: target })
}
function action(id = "action-a", status = "completed", tier: "Amber" | "Red" = "Amber"): DshHostAction {
  return { id, runtimeId: inputOwner.runtimeId, sessionId: inputSession.id, sdkSessionId: inputSession.sdkSessionId, memberBindingId: null, rootSdkSessionId: null,
    callId: `call-${id}`, requestId: `native-request-${id}`, threadId: "native-thread-a", projectId: inputSession.projectId, root: inputSession.root!, providerProfileId: inputSession.provider, providerFingerprint: inputSession.providerFingerprint!,
    tool: "fs.write", args: { path: "C:/original/outline.md", text: "Reviewed outline" }, status, runId: `action-execution-run-${id}`,
    plan: { id: `plan-${id}`, run_id: `action-execution-run-${id}`, expires_at: Date.now() + 60_000, heard: inputText, steps: [{ description: "Save the reviewed outline", tier, completed: status === "completed" }], current_step_index: 0,
      diff: "-Original\n+Reviewed outline", filename: "C:/original/outline.md", tier, status: "awaiting_confirm", result_summary: null, undoable: true, pending_tools: [] },
    result: status === "completed" ? { receipt_id: `receipt-${id}`, undoable: true, tool_name: "fs.write", output: { saved: true }, duration_ms: 1, tier, allowed: true, args: {} } : null,
    error: null, createdAt: 1, updatedAt: 2 }
}
async function originalTicket(): Promise<DshGoalInputTicket> {
  if (!request) throw new Error("No original native input fixture")
  const progress = inputProgress({ batchTicketIds: [request.requestId], segmentClosed: true, ...progressOverrides })
  return inputTicket({ ...inputOwner, ticketId: request.requestId, requestedMode: request.mode, origin: { kind: "voice", utteranceId: request.requestId },
    state: "used", messageId: "message-a", actualFrame: { turn: 7, step: 3 }, delivered: true, inserted: true, accepted: true, progress, ...ticketOverrides }, request.text)
}
async function native(command: string, args?: Record<string, unknown>): Promise<unknown> {
  if (command === "dsh_session_get") return structuredClone(inputSession)
  if (command === "dsh_status") return { ...inputRuntime, running: runtimeRunning, ...(runtimeRunning ? {} : { runtimeId: null }) }
  if (command === "dsh_goal_voice_input_submit") {
    request = args?.input as DshGoalInputSubmit
    if (receiptLost) throw new Error("Original receipt transport lost")
    return originalTicket()
  }
  if (command === "dsh_goal_input_get") {
    if (!request || JSON.stringify(args?.input) !== JSON.stringify({ ...inputOwner, ticketId: request.requestId, includeText: false })) throw new Error("Fixture refused a retargeted original lookup")
    return originalTicket()
  }
  if (command === "dsh_host_actions_list") return structuredClone(records)
  if (command === "dsh_host_action_confirm" || command === "dsh_host_action_cancel") {
    const selected = records.find(record => record.id === args?.actionId)
    if (!selected) throw new Error("Exact action unavailable")
    selected.status = command.endsWith("confirm") ? "completed" : "cancelled"
    progressOverrides = { ...progressOverrides, segmentClosed: true }
    return structuredClone(selected)
  }
  if (command === "dsh_host_action_undo") return "Restored the original file using the original receipt."
  throw new Error(`Unexpected goal voice command: ${command}`)
}
async function setup() {
  const { useFriday } = await import("../src/lib/store")
  const { useHarnessWorkspace } = await import("../src/lib/harness-workspace")
  const voice = await import("../src/lib/harness-voice")
  const journal = (await import("../src/lib/dsh-goal-input-journal")).getDshGoalInputJournal(inputContext().sessionKey)
  useFriday.setState({ utteranceOwner: null, voiceRecording: null, orb: "idle", activeThreadId: "unrelated-chat", utterance: { heard: "", partial: "", plan: [], doing: null, awaiting: null, result: null } })
  useHarnessWorkspace.setState({ selectedSessionId: "unrelated-session", voiceTarget: null, voiceTurn: null })
  const captureOwner = (target: HarnessVoiceDestination) => { const owner = ownerFor(target); useFriday.setState({ utteranceOwner: owner }); return owner }
  return { useFriday, useHarnessWorkspace, journal, captureOwner, ...voice }
}
beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks()
  const values = new Map<string, string>()
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) }, removeItem: (key: string) => { values.delete(key) } }
  vi.stubGlobal("localStorage", storage); vi.stubGlobal("sessionStorage", storage); vi.stubGlobal("window", { dispatchEvent: vi.fn() })
  request = null; context = inputContext(); records = []; ticketOverrides = {}; progressOverrides = {}; receiptLost = false; runtimeRunning = true
  mocks.context.mockImplementation(async () => structuredClone(context))
  mocks.invoke.mockImplementation(native)
})
afterEach(() => vi.unstubAllGlobals())

describe("voice input to an occupied goal", () => {
  it("retains the recording UUID before the first await and uses only the private voice input route", async () => {
    const state = await setup(), target = destination(), owner = state.captureOwner(target)
    const pending = state.sendHarnessVoiceInstruction(inputText, target, owner)
    expect(state.journal.entryFor(inputId)?.request).toMatchObject({ ...inputOwner, requestId: inputId, text: inputText })
    expect(state.useFriday.getState().utteranceOwner).toBe(owner)
    expect(await pending).toBe(true)
    expect(state.useFriday.getState().utteranceOwner).toBe(owner)
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_goal_voice_input_submit", { input: { ...inputOwner, requestId: inputId, mode: "followup", text: inputText } })
    expect(mocks.invoke.mock.calls.some(call => ["dsh_session_prompt", "dsh_session_turn", "dsh_goal_input_submit"].includes(String(call[0])))).toBe(false)
    expect(state.useHarnessWorkspace.getState().voiceTurn?.turn).toBeNull()
    expect(state.useHarnessWorkspace.getState().selectedSessionId).toBe("unrelated-session")
  })
  it.each(["generation", "run"] as const)("retains the original input and fails closed when its captured %s changed", async changed => {
    const state = await setup(), target = destination(), owner = state.captureOwner(target)
    context = changed === "generation" ? { ...context, runtimeGeneration: "replacement-generation" } : { ...context, owner: { ...inputOwner, runId: "resumed-run" } }
    expect(await state.sendHarnessVoiceInstruction(inputText, target, owner)).toBe(false)
    expect(state.journal.entryFor(inputId)?.request).toMatchObject({ runtimeGeneration: inputOwner.runtimeGeneration, runId: inputOwner.runId })
    expect(mocks.invoke.mock.calls.some(call => ["dsh_goal_voice_input_submit", "dsh_session_prompt"].includes(String(call[0])))).toBe(false)
    expect(state.useFriday.getState().utterance.result).toBeNull()
  })
  it("settles a lost receipt by its exact original get and never resends or assigns a new UUID", async () => {
    const state = await setup(), target = destination(), owner = state.captureOwner(target)
    receiptLost = true
    expect(await state.sendHarnessVoiceInstruction(inputText, target, owner)).toBe(true)
    expect(state.journal.entryFor(inputId)?.transportError).toContain("transport lost")
    await expect(state.sendHarnessVoiceInstruction(inputText, target, owner)).rejects.toThrow("UUID was already handled")
    expect(mocks.invoke.mock.calls.filter(call => call[0] === "dsh_goal_voice_input_submit")).toHaveLength(1)
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_goal_input_get", { input: { ...inputOwner, ticketId: inputId, includeText: false } })
  })
  it("keeps a null causal result and sticky uncertainty pending instead of inventing a prompt turn or success", async () => {
    const state = await setup(), target = destination()
    ticketOverrides = { state: "unconfirmed", messageId: null, actualFrame: null, accepted: false, inserted: false, delivered: false, senderClosed: true, progress: null, uncertainty: { insertion: "Exact source was not witnessed" } }
    expect(await state.sendHarnessVoiceInstruction(inputText, target, state.captureOwner(target))).toBe(false)
    expect(state.useHarnessWorkspace.getState().voiceTurn).toMatchObject({ turn: null, actions: [], input: { ticket: { progress: null }, uncertainty: expect.stringContaining("not witnessed") } })
    expect(state.useFriday.getState().utterance.result).toBeNull()
    expect(mocks.speak).not.toHaveBeenCalled()
    expect(mocks.invoke.mock.calls.some(call => call[0] === "dsh_session_turn")).toBe(false)
  })
  it("labels a native shared batch response instead of silently selecting one input", async () => {
    const state = await setup(), target = destination()
    progressOverrides = { association: "shared_batch", batchTicketIds: [inputId, anotherInputId], batchMessageIds: ["message-a", "message-b"], responseText: "The native shared answer." }
    expect(await state.sendHarnessVoiceInstruction(inputText, target, state.captureOwner(target))).toBe(true)
    expect(state.useFriday.getState().utterance.result?.show).toContain("Shared response for 2 inputs")
    expect(state.useFriday.getState().utterance.result?.show).toContain("The native shared answer.")
    expect(state.useFriday.getState().utterance.result?.say).toContain("goal may still")
  })
  it("uses native exact action IDs plus call provenance and never mistakes an action execution run for the goal run", async () => {
    const state = await setup(), target = destination(), owned = action(), other = action("unrelated")
    records = [owned, other]
    progressOverrides = { actionIds: [owned.id], calls: [{ sdkSessionId: owned.sdkSessionId, callId: owned.callId, turn: 7, step: 4 }] }
    expect(await state.sendHarnessVoiceInstruction(inputText, target, state.captureOwner(target))).toBe(true)
    expect(owned.runId).not.toBe(inputOwner.runId)
    expect(state.useHarnessWorkspace.getState().voiceTurn?.actions.map(record => record.id)).toEqual([owned.id])
    expect(state.goalInputActionBelongsTo((await originalTicket()), { ...other, callId: owned.callId }, inputSession, target)).toBe(false)
    expect(state.goalInputActionBelongsTo((await originalTicket()), { ...owned, providerFingerprint: "different-provider" }, inputSession, target)).toBe(false)
  })
  it("requires explicit Red confirm against the exact published native preview", async () => {
    const state = await setup(), target = destination(), owner = state.captureOwner(target), reviewed = action("red-action", "awaiting_review", "Red")
    records = [reviewed]
    progressOverrides = { segmentClosed: false, actionIds: [reviewed.id], calls: [{ sdkSessionId: reviewed.sdkSessionId, callId: reviewed.callId, turn: 7, step: 4 }] }
    const pending = state.sendHarnessVoiceInstruction(inputText, target, owner)
    await vi.waitFor(() => expect(state.useFriday.getState().utterance.awaiting?.tier).toBe("red"))
    await expect(state.sendHarnessVoiceInstruction("Go ahead", target)).rejects.toThrow("explicit confirm")
    expect(mocks.invoke.mock.calls.some(call => call[0] === "dsh_host_action_confirm")).toBe(false)
    expect(await state.sendHarnessVoiceInstruction("Confirm", target)).toBe(true)
    await pending
    expect(state.useFriday.getState().utteranceOwner).toBe(owner)
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_host_action_confirm", { sessionId: inputSession.id, projectId: inputSession.projectId, runtimeId: inputOwner.runtimeId, actionId: reviewed.id, planId: reviewed.plan!.id, explicitRed: true })
  })
  it("refuses review if an equal-looking owner object replaces the original during an awaited read", async () => {
    const state = await setup(), target = destination(), owner = state.captureOwner(target), reviewed = action("review-action", "awaiting_review")
    records = [reviewed]
    progressOverrides = { segmentClosed: false, actionIds: [reviewed.id], calls: [{ sdkSessionId: reviewed.sdkSessionId, callId: reviewed.callId, turn: 7, step: 4 }] }
    const pending = state.sendHarnessVoiceInstruction(inputText, target, owner)
    await vi.waitFor(() => expect(state.useFriday.getState().utterance.awaiting).not.toBeNull())
    let release!: (value: typeof inputSession) => void
    mocks.invoke.mockImplementation((command: string, args?: Record<string, unknown>) => command === "dsh_session_get" ? new Promise<typeof inputSession>(resolve => { release = resolve }) : native(command, args))
    const approval = state.sendHarnessVoiceInstruction("Go ahead", target)
    await vi.waitFor(() => expect(release).toBeTypeOf("function"))
    state.useFriday.setState({ utteranceOwner: Object.freeze({ ...owner }) })
    release(inputSession)
    await expect(approval).rejects.toThrow("instruction changed")
    expect(mocks.invoke.mock.calls.some(call => call[0] === "dsh_host_action_confirm")).toBe(false)
    await expect(state.cancelHarnessVoiceInstruction(owner)).rejects.toThrow("Voice Stop")
    await pending
  })
  it("keeps captured-goal voice Stop unavailable and still undoes the original saved receipt after runtime shutdown", async () => {
    const state = await setup(), target = destination(), owner = state.captureOwner(target), owned = action()
    records = [owned]
    progressOverrides = { actionIds: [owned.id], calls: [{ sdkSessionId: owned.sdkSessionId, callId: owned.callId, turn: 7, step: 4 }] }
    await state.sendHarnessVoiceInstruction(inputText, target, owner)
    context = { ...context, owner: { ...inputOwner, runId: "later-resumed-goal-run" } }
    await expect(state.cancelHarnessVoiceInstruction(owner)).rejects.toThrow("exact captured goal run is unavailable")
    expect(state.useHarnessWorkspace.getState().voiceTurn?.input?.stopNotice).toContain("may still be running")
    expect(mocks.invoke.mock.calls.some(call => ["dsh_stop", "dsh_goal_submit", "dsh_session_prompt"].includes(String(call[0])))).toBe(false)
    runtimeRunning = false
    expect(await state.undoHarnessVoiceAction(owner, owned.id, owned.result!.receipt_id!)).toContain("original receipt")
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_host_action_undo", { sessionId: inputSession.id, projectId: inputSession.projectId, actionId: owned.id, receiptId: owned.result!.receipt_id })
    expect(state.useHarnessWorkspace.getState().voiceTurn?.actions[0].result?.undoable).toBe(false)
  })
})
