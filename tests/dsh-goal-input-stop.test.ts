// Source-only regression candidate. All checks are UNRUN in this authoring packet.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { DshGoalRequest } from "../src/lib/dsh-goals"
import type { DshGoalInputStopCapture, DshGoalInputStopReceipt, DshGoalInputStopStorage } from "../src/lib/dsh-goal-input-stop"
import { inputId, inputOwner, inputTicket } from "./fixtures/goal-human-input"

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), acceptance: { available: true, reason: "Native acceptance has not finished." } }))
vi.mock("../src/lib/ipc", async original => ({ ...await original<typeof import("../src/lib/ipc")>(), isDesktop: true, invokeCommand: mocks.invoke }))
vi.mock("../src/lib/dsh-goal-input-stop-capability", () => ({ dshGoalInputStopAcceptance: mocks.acceptance }))
const stopId = "77328e74-dd01-4c59-9876-a75a1fa281d5"
const otherId = "dc19e0e7-4c62-4975-a933-8c8d1ee904ae"
function storage() {
  const values = new Map<string, string>()
  let failWrites = false
  const adapter: DshGoalInputStopStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => { if (failWrites) throw new Error("Storage full"); values.set(key, value) } }
  return { adapter, values, fail(value: boolean) { failWrites = value } }
}
function request(capture: DshGoalInputStopCapture, overrides: Partial<DshGoalRequest> = {}): DshGoalRequest {
  return { requestId: capture.requestId, runtimeId: capture.runtimeId, runtimeGeneration: capture.runtimeGeneration, sessionId: capture.sessionId,
    sdkSessionId: capture.sdkSessionId, runId: capture.runId, operation: { kind: "stop", goalId: "native-goal-a", revision: 4 }, status: "queued", createdAt: 1, updatedAt: 2, error: null, ...overrides }
}
function receipt(capture: DshGoalInputStopCapture, overrides: Partial<DshGoalInputStopReceipt> = {}): DshGoalInputStopReceipt {
  return { ...capture, request: request(capture), senderClosed: false, workJoined: false, unconfirmedReason: null, ...overrides }
}
async function setup() {
  const api = await import("../src/lib/dsh-goal-input-stop")
  const retained = storage(), journal = api.createDshGoalInputStopJournal(retained.adapter), ticket = await inputTicket()
  const entry = journal.prepare(ticket, stopId)
  return { ...api, ...retained, journal, ticket, capture: entry.capture }
}
beforeEach(() => { vi.resetModules(); vi.clearAllMocks(); mocks.acceptance.available = true })
afterEach(() => vi.restoreAllMocks())

describe("explicit captured-goal Stop identity", () => {
  it("ships disabled and prevents both a new UUID and IPC while unavailable", async () => {
    const actual = await vi.importActual<typeof import("../src/lib/dsh-goal-input-stop-capability")>("../src/lib/dsh-goal-input-stop-capability")
    expect(actual.dshGoalInputStopAcceptance.available).toBe(false)
    expect(Object.isFrozen(actual.dshGoalInputStopAcceptance)).toBe(true)
    const { createDshGoalInputStopJournal } = await import("../src/lib/dsh-goal-input-stop")
    const ticket = await inputTicket(), retained = storage(), random = vi.spyOn(crypto, "randomUUID")
    mocks.acceptance.available = false
    expect(() => createDshGoalInputStopJournal(retained.adapter).prepare(ticket)).toThrow("acceptance")
    expect(random).not.toHaveBeenCalled(); expect(mocks.invoke).not.toHaveBeenCalled()
  })
  it("persists a distinct original Stop identity and attempted marker before the first IPC", async () => {
    const state = await setup()
    mocks.invoke.mockImplementation(async (command: string, args: Record<string, unknown>) => {
      expect(command).toBe("dsh_goal_input_stop")
      expect(JSON.parse([...state.values.values()][0]).entries[0]).toMatchObject({ capture: { ...inputOwner, ticketId: inputId, requestId: stopId }, attempted: true })
      expect(args).toEqual({ input: state.capture })
      return receipt(state.capture)
    })
    await state.journal.submit(stopId)
    expect(Object.isFrozen(state.capture)).toBe(true)
    expect(state.capture.requestId).not.toBe(state.capture.ticketId)
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
  })
  it("reuses one intent for an original full owner/ticket and never grants a second first dispatch", async () => {
    const state = await setup(), random = vi.spyOn(crypto, "randomUUID")
    expect(state.journal.prepare(state.ticket, otherId).capture.requestId).toBe(stopId)
    expect(random).not.toHaveBeenCalled()
    mocks.invoke.mockResolvedValue(receipt(state.capture))
    await state.journal.submit(stopId)
    await expect(state.journal.submit(stopId)).rejects.toThrow("cannot be dispatched again")
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
  })
  it("fails before dispatch when durable identity storage is unavailable or fails", async () => {
    const api = await import("../src/lib/dsh-goal-input-stop"), ticket = await inputTicket(), retained = storage()
    expect(() => api.createDshGoalInputStopJournal().prepare(ticket, stopId)).toThrow("storage")
    retained.fail(true)
    const journal = api.createDshGoalInputStopJournal(retained.adapter)
    expect(() => journal.prepare(ticket, stopId)).toThrow("before dispatch")
    await expect(journal.submit(stopId)).rejects.toThrow("cannot be dispatched again")
    expect(journal.entryFor(stopId)?.capture.ticketId).toBe(inputId)
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
  it("consumes first-dispatch permission conservatively when the attempted write fails", async () => {
    const state = await setup()
    state.fail(true)
    expect((await state.journal.submit(stopId)).phase).toBe("unconfirmed")
    await expect(state.journal.submit(stopId)).rejects.toThrow("cannot be dispatched again")
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
  it("does not dispatch or later replay when its exact-owner callback fails before IPC", async () => {
    const state = await setup()
    const result = await state.journal.submit(stopId, () => { throw new Error("Original owner changed") })
    expect(result.firstError).toContain("owner changed")
    await expect(state.journal.submit(stopId)).rejects.toThrow("cannot be dispatched again")
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
  it("rejects malformed original tickets and an input UUID reused as Stop UUID", async () => {
    const state = await setup()
    expect(() => state.captureDshGoalInputStop({ ...state.ticket, state: "used", actualFrame: null }, otherId)).toThrow()
    expect(() => state.captureDshGoalInputStop(state.ticket, inputId)).toThrow("new UUID")
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
  it("preserves corrupt retained data and refuses to overwrite it with another Stop", async () => {
    const api = await import("../src/lib/dsh-goal-input-stop"), retained = storage(), ticket = await inputTicket()
    retained.adapter.setItem("friday:goal-input-stop:v1", "{broken")
    const journal = api.createDshGoalInputStopJournal(retained.adapter)
    expect(() => journal.prepare(ticket, stopId)).toThrow("could not be read")
    expect([...retained.values.values()]).toEqual(["{broken"])
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
  it("does not silently evict unresolved identities at its retention bound", async () => {
    const state = await setup()
    for (let index = 0; index < 255; index += 1) state.journal.prepare({ ...state.ticket, ticketId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}` }, `10000000-0000-4000-8000-${String(index).padStart(12, "0")}`)
    expect(() => state.journal.prepare({ ...state.ticket, ticketId: otherId }, "20000000-0000-4000-8000-000000000000")).toThrow("bound")
    expect(state.journal.getSnapshot().entries).toHaveLength(256)
    expect(state.journal.entryFor(stopId)?.capture.ticketId).toBe(inputId)
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
})

describe("uncertain Stop inspection is never an implicit first Stop", () => {
  it("keeps an ambiguous first transport unresolved when no saved native request exists", async () => {
    const state = await setup()
    mocks.invoke.mockImplementation(async (command: string) => { if (command === "dsh_goal_input_stop") throw new Error("Reply lost"); return null })
    await state.journal.submit(stopId)
    const result = await state.journal.inspect(stopId)
    expect(result.phase).toBe("unconfirmed"); expect(result.firstError).toBe("Reply lost")
    expect(mocks.invoke.mock.calls.filter(call => call[0] === "dsh_goal_input_stop")).toHaveLength(1)
    expect(mocks.invoke).toHaveBeenLastCalledWith("dsh_goal_request", { sessionId: inputOwner.sessionId, projectId: inputOwner.projectId, requestId: stopId })
  })
  it.each(["requestId", "sessionId", "sdkSessionId", "runtimeId", "runtimeGeneration", "runId", "operation"] as const)("rejects mismatched saved %s proof without repeating Stop", async field => {
    const state = await setup(), proof = { ...request(state.capture), [field]: field === "operation" ? { kind: "pause", goalId: "native-goal-a", revision: 4 } : field === "requestId" ? otherId : "replacement" }
    mocks.invoke.mockImplementation(async (command: string) => { if (command === "dsh_goal_input_stop") throw new Error("Reply lost"); return proof })
    await state.journal.submit(stopId); await state.journal.inspect(stopId)
    expect(mocks.invoke.mock.calls.filter(call => call[0] === "dsh_goal_input_stop")).toHaveLength(1)
    expect(state.journal.entryFor(stopId)?.phase).toBe("unconfirmed")
  })
  it("permits only the same captured command after exact saved native Stop proof", async () => {
    const state = await setup()
    mocks.invoke.mockRejectedValueOnce(new Error("Reply lost"))
    await state.journal.submit(stopId)
    mocks.invoke.mockImplementation(async (command: string) => command === "dsh_goal_request" ? request(state.capture) : receipt(state.capture, { request: request(state.capture, { status: "succeeded", updatedAt: 4 }), senderClosed: true, workJoined: true }))
    const result = await state.journal.inspect(stopId)
    expect(state.dshGoalInputStopConfirmed(result)).toBe(true)
    expect(result.firstError).toBe("Reply lost")
    expect(mocks.invoke.mock.calls.filter(call => call[0] === "dsh_goal_input_stop").map(call => call[1])).toEqual([{ input: state.capture }, { input: state.capture }])
  })
  it("does not restore first-dispatch permission or trust a persisted receipt as live native proof", async () => {
    const state = await setup()
    mocks.invoke.mockResolvedValue(receipt(state.capture, { request: request(state.capture, { status: "succeeded" }), senderClosed: true, workJoined: true }))
    await state.journal.submit(stopId)
    const restored = state.createDshGoalInputStopJournal(state.adapter)
    expect(state.dshGoalInputStopConfirmed(restored.entryFor(stopId)!)).toBe(false)
    expect(restored.prepare(state.ticket, otherId).capture.requestId).toBe(stopId)
    await expect(restored.submit(stopId)).rejects.toThrow("cannot be dispatched again")
    mocks.invoke.mockClear(); mocks.invoke.mockResolvedValue(null)
    await restored.inspect(stopId)
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
    expect(mocks.invoke.mock.calls[0][0]).toBe("dsh_goal_request")
  })
  it("checks original ownership again after saved proof and before the same-command inspection", async () => {
    const state = await setup()
    mocks.invoke.mockRejectedValueOnce(new Error("Reply lost")); await state.journal.submit(stopId)
    mocks.invoke.mockResolvedValue(request(state.capture))
    await state.journal.inspect(stopId, () => { throw new Error("Original owner changed during proof read") })
    expect(mocks.invoke.mock.calls.filter(call => call[0] === "dsh_goal_input_stop")).toHaveLength(1)
    expect(state.journal.entryFor(stopId)?.lastError).toContain("owner changed")
  })
  it("serializes inspection of an in-flight original request", async () => {
    const state = await setup()
    let release!: (value: unknown) => void
    mocks.invoke.mockImplementation(() => new Promise(resolve => { release = resolve }))
    const first = state.journal.submit(stopId)
    await expect(state.journal.inspect(stopId)).rejects.toThrow("already being checked")
    release(receipt(state.capture)); await first
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
  })
})

describe("native cleanup evidence", () => {
  it.each([
    ["queued", false, false], ["prepared", false, false], ["queued", true, false], ["succeeded", false, false], ["succeeded", true, false],
  ] as const)("does not call %s with sender=%s and joined=%s stopped", async (status, senderClosed, workJoined) => {
    const state = await setup()
    mocks.invoke.mockResolvedValue(receipt(state.capture, { request: request(state.capture, { status }), senderClosed, workJoined }))
    const result = await state.journal.submit(stopId)
    expect(state.dshGoalInputStopConfirmed(result)).toBe(false)
    expect(state.dshGoalInputStopSummary(result)).not.toContain("work stopped")
  })
  it("keeps native uncertainty sticky through a later succeeded/joined observation", async () => {
    const state = await setup()
    mocks.invoke.mockResolvedValueOnce(receipt(state.capture, { unconfirmedReason: { code: "join_pending", message: "Original native cleanup remains uncertain" } }))
    await state.journal.submit(stopId)
    mocks.invoke.mockResolvedValue(receipt(state.capture, { request: request(state.capture, { status: "succeeded", updatedAt: 4 }), senderClosed: true, workJoined: true }))
    const result = await state.journal.inspect(stopId)
    expect(result.nativeUncertainty?.code).toBe("join_pending")
    expect(state.dshGoalInputStopConfirmed(result)).toBe(false)
    expect(state.dshGoalInputStopSummary(result)).toContain("unconfirmed")
  })
  it("retains earlier flags and a sticky conflict if later evidence moves backwards", async () => {
    const state = await setup()
    mocks.invoke.mockResolvedValueOnce(receipt(state.capture, { request: request(state.capture, { status: "succeeded" }), senderClosed: true, workJoined: true }))
    await state.journal.submit(stopId)
    mocks.invoke.mockResolvedValueOnce(receipt(state.capture, { request: request(state.capture, { updatedAt: 4 }), senderClosed: true, workJoined: false }))
    const conflicted = await state.journal.inspect(stopId)
    expect(conflicted.receipt?.workJoined).toBe(true); expect(conflicted.evidenceError).toContain("backwards")
    mocks.invoke.mockResolvedValue(receipt(state.capture, { request: request(state.capture, { status: "succeeded", updatedAt: 5 }), senderClosed: true, workJoined: true }))
    expect(state.dshGoalInputStopConfirmed(await state.journal.inspect(stopId))).toBe(false)
  })
  it("rejects workJoined without sender closure and a changed original ticket/owner", async () => {
    const state = await setup()
    expect(() => state.decodeDshGoalInputStopReceipt(receipt(state.capture, { workJoined: true }), state.capture)).toThrow("cleanup")
    expect(() => state.decodeDshGoalInputStopReceipt(receipt(state.capture, { ticketId: otherId }), state.capture)).toThrow("owner")
    expect(() => state.decodeDshGoalInputStopReceipt(receipt(state.capture, { projectId: "another-project" }), state.capture)).toThrow("owner")
    expect(() => state.decodeDshGoalInputStopReceipt(receipt(state.capture, { request: request(state.capture, { operation: { kind: "pause", goalId: "native-goal-a", revision: 4 } }) }), state.capture)).toThrow()
  })
})
