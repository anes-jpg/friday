import { beforeEach, describe, expect, it, vi } from "vitest"
import type { DshGoalSnapshot } from "../src/lib/dsh-goals"
import { anotherInputId, inputContext, inputId, inputOwner, inputRuntime, inputSession, inputText, inputTicket, inputProgress, admittedInput } from "./fixtures/goal-human-input"
import { captureDshGoalInput, decodeDshGoalInputTicket, dshGoalInputTicketSchema, dshGoalInputLabel, dshGoalInputTextHash, getDshGoalInput, isCurrentDshGoalInputContext, listDshGoalInputs, loadDshGoalInputContext, sameDshGoalInputEvidence, submitDshGoalInput, submitDshGoalVoiceInput } from "../src/lib/dsh-goal-inputs"

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), goal: vi.fn(), team: vi.fn() }))
vi.mock("../src/lib/ipc", async original => ({ ...await original<typeof import("../src/lib/ipc")>(), isDesktop: true, invokeCommand: mocks.invoke }))
vi.mock("../src/lib/dsh-goals", async original => ({ ...await original<typeof import("../src/lib/dsh-goals")>(), getDshGoalSnapshot: mocks.goal }))
vi.mock("../src/lib/dsh-team", async original => ({ ...await original<typeof import("../src/lib/dsh-team")>(), getDshTeamSnapshot: mocks.team }))
const snapshot: DshGoalSnapshot = { sessionId: inputSession.id, projectId: inputSession.projectId, stale: false, reconcileRequired: false, updatedAt: 1,
  goal: { id: "goal-a", revision: 1, objective: "Review the outline", phase: "active", maxGoalRounds: 256, roundsStarted: 1, createdAt: 1, updatedAt: 1, activation: "armed" },
  run: { id: inputOwner.runId, state: "active", revokedAt: null, goalId: "goal-a", goalRevision: 1, lastRound: 1, turn: 7, step: 3, admissionId: "admission-a", updatedAt: 1 } }
beforeEach(() => {
  vi.clearAllMocks()
  mocks.goal.mockResolvedValue(structuredClone(snapshot))
  mocks.team.mockResolvedValue({ runtimeId: inputOwner.runtimeId, runtimeGeneration: inputOwner.runtimeGeneration, stale: false, reconcileRequired: false })
  mocks.invoke.mockResolvedValue(structuredClone(inputRuntime))
})

describe("strict goal input wire contract", () => {
  it("captures exact text and only the documented submit fields", () => {
    const text = "  Exact bytes\nkept.  "
    const request = captureDshGoalInput(inputOwner, inputId, "steer", text)
    expect(request).toEqual({ ...inputOwner, requestId: inputId, mode: "steer", text })
    expect(Object.isFrozen(request)).toBe(true)
    const forgedOwner = { ...inputOwner, origin: "desktop" }
    expect(() => captureDshGoalInput(forgedOwner, inputId, "steer", text)).toThrow()
  })
  it.each(["", " ", "nul\0text", "\ud800", "😀".repeat(4097)])("rejects invalid or over-byte-bound text before IPC", text => {
    expect(() => captureDshGoalInput(inputOwner, inputId, "followup", text)).toThrow()
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
  it("uses separate native desktop and voice routes with stable request identity", async () => {
    const request = captureDshGoalInput(inputOwner, inputId, "followup", inputText)
    mocks.invoke.mockResolvedValueOnce(await inputTicket()).mockResolvedValueOnce(await inputTicket({ origin: { kind: "voice", utteranceId: inputId } }))
    await submitDshGoalInput(request)
    await submitDshGoalVoiceInput(request)
    expect(mocks.invoke).toHaveBeenNthCalledWith(1, "dsh_goal_input_submit", { input: request })
    expect(mocks.invoke).toHaveBeenNthCalledWith(2, "dsh_goal_voice_input_submit", { input: request })
    expect(Object.keys(request).some(key => ["origin", "lease", "messageId", "authority"].includes(key))).toBe(false)
  })
  it("checks the original owner again after asynchronous hashing and before voice dispatch", async () => {
    const request = captureDshGoalInput(inputOwner, inputId, "followup", inputText)
    const guard = vi.fn(() => { throw new Error("Original owner changed") })
    await expect(submitDshGoalVoiceInput(request, guard)).rejects.toThrow("Original owner changed")
    expect(guard).toHaveBeenCalledOnce()
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
  it("rejects forged owner/origin/digest/text disclosure in receipts", async () => {
    const ticket = await inputTicket()
    expect(() => decodeDshGoalInputTicket({ ...ticket, runtimeGeneration: "other" }, inputOwner, inputId)).toThrow()
    expect(() => decodeDshGoalInputTicket({ ...ticket, origin: { kind: "voice", utteranceId: anotherInputId } }, inputOwner, inputId)).toThrow()
    expect(() => decodeDshGoalInputTicket({ ...ticket, text: inputText }, inputOwner, inputId)).toThrow()
    mocks.invoke.mockResolvedValue({ ...ticket, contentSha256: "0".repeat(64) })
    await expect(submitDshGoalInput(captureDshGoalInput(inputOwner, inputId, "followup", inputText))).rejects.toThrow("immutable bytes")
  })
  it("inspects only the original six-field owner after stop and requests text explicitly", async () => {
    mocks.invoke.mockResolvedValue(await inputTicket({ text: inputText }))
    await getDshGoalInput(inputOwner, inputId, true)
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_goal_input_get", { input: { ...inputOwner, ticketId: inputId, includeText: true } })
    expect(mocks.invoke.mock.calls.every(call => call[0] === "dsh_goal_input_get")).toBe(true)
  })
  it("keeps list scope, descending cursor and explicit disclosure bounded", async () => {
    mocks.invoke.mockResolvedValue({ tickets: [await inputTicket()], nextBeforeSequence: 8 })
    await listDshGoalInputs(inputSession, { beforeSequence: 9, limit: 20 })
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_goal_input_list", { input: { sessionId: inputSession.id, sdkSessionId: inputSession.sdkSessionId, projectId: inputSession.projectId, runId: null, beforeSequence: 9, limit: 20, includeText: false } })
    mocks.invoke.mockResolvedValue({ tickets: [await inputTicket()], nextBeforeSequence: 9 })
    await expect(listDshGoalInputs(inputSession, { beforeSequence: 9 })).rejects.toThrow("cursor")
    await expect(listDshGoalInputs(inputSession, { limit: 51 })).rejects.toThrow()
  })
  it("retains exact native admission while independently awaiting message acceptance", async () => {
    const pending = await admittedInput({ accepted: false, progress: inputProgress({ throughStep: null, responseText: "" }) })
    expect(dshGoalInputTicketSchema.safeParse(pending).success).toBe(true)
    expect(decodeDshGoalInputTicket(pending, inputOwner, inputId)).toMatchObject({ actualFrame: { turn: 7, step: 3 }, accepted: false })
    expect(dshGoalInputLabel(pending)).toBe("Admitted — awaiting message acceptance")
    expect(dshGoalInputTicketSchema.safeParse({ ...pending, progress: inputProgress() }).success).toBe(false)
    expect(dshGoalInputTicketSchema.safeParse({ ...pending, actualFrame: null }).success).toBe(false)
  })
  it("rejects contradictory stages, causal segment replacements and response regressions", async () => {
    const admitted = await admittedInput({ progress: inputProgress() })
    expect(dshGoalInputTicketSchema.safeParse({ ...admitted, inserted: false }).success).toBe(false)
    expect(dshGoalInputTicketSchema.safeParse({ ...admitted, progress: inputProgress({ batchTicketIds: [anotherInputId] }) }).success).toBe(false)
    expect(sameDshGoalInputEvidence(admitted, { ...admitted, progress: inputProgress({ responseText: "unrelated response" }) })).toBe(false)
    expect(sameDshGoalInputEvidence(admitted, { ...admitted, accepted: false })).toBe(false)
    expect(sameDshGoalInputEvidence(admitted, { ...admitted, progress: inputProgress({ responseText: `${admitted.progress?.responseText} More evidence.`, throughStep: 6 }) })).toBe(true)
  })
  it("labels native placement and uncertainty without claiming goal completion", async () => {
    expect(dshGoalInputLabel(await inputTicket({ state: "delivered", delivered: true }))).toContain("receipt not proven")
    expect(dshGoalInputLabel(await admittedInput({ state: "turn_ended", turnEnded: true }))).toContain("outcome still needs review")
    expect(dshGoalInputLabel(await admittedInput({ state: "unconfirmed", uncertainty: { admission: "Source conflict" } }))).toContain("Unconfirmed")
    expect(await dshGoalInputTextHash("x")).not.toBe(await dshGoalInputTextHash(" x"))
  })
})

describe("fresh occupied-goal destination capture", () => {
  it("captures only a stable exact active run and runtime generation", async () => {
    const context = await loadDshGoalInputContext(inputSession, inputRuntime)
    expect(context).toMatchObject({ kind: "goal", owner: inputOwner, runtimeGeneration: inputOwner.runtimeGeneration })
    expect(mocks.goal).toHaveBeenCalledTimes(2)
    expect(Object.isFrozen(context.owner)).toBe(true)
  })
  it("fails closed on a run change, stale team evidence, or runtime replacement", async () => {
    mocks.goal.mockResolvedValueOnce(snapshot).mockResolvedValueOnce({ ...snapshot, run: { ...snapshot.run, id: "new-run" } })
    await expect(loadDshGoalInputContext(inputSession, inputRuntime)).rejects.toThrow("changed")
    mocks.goal.mockResolvedValue(snapshot)
    mocks.team.mockResolvedValue({ runtimeId: inputOwner.runtimeId, runtimeGeneration: "generation-a", stale: true, reconcileRequired: false })
    await expect(loadDshGoalInputContext(inputSession, inputRuntime)).rejects.toThrow("changed")
    mocks.team.mockResolvedValue({ runtimeId: inputOwner.runtimeId, runtimeGeneration: "generation-a", stale: false, reconcileRequired: false })
    mocks.invoke.mockResolvedValue({ ...inputRuntime, runtimeId: "new-runtime" })
    await expect(loadDshGoalInputContext(inputSession, inputRuntime)).rejects.toThrow("changed")
  })
  it("blocks closing goals and expires old or future context instead of routing it independently", async () => {
    mocks.goal.mockResolvedValue({ ...snapshot, run: { ...snapshot.run, state: "closing" } })
    expect((await loadDshGoalInputContext(inputSession, inputRuntime)).kind).toBe("blocked")
    const context = inputContext()
    expect(isCurrentDshGoalInputContext(context, inputSession, inputRuntime, context.capturedAt + 5001)).toBe(false)
    expect(isCurrentDshGoalInputContext(context, inputSession, inputRuntime, context.capturedAt - 1)).toBe(false)
  })
})
