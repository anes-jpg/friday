import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { DshSession, DshStatus } from "../src/lib/dsh-harness"
import type { DshGoalExpectedRequest, DshGoalOperation, DshGoalRecoveryPreview, DshGoalRequest, DshGoalSnapshot, DshGoalView } from "../src/lib/dsh-goals"
const mocks = vi.hoisted(() => ({ desktop: true, invoke: vi.fn() }))
vi.mock("../src/lib/ipc", () => ({ get isDesktop() { return mocks.desktop }, invokeCommand: mocks.invoke }))
import { canAdvanceDshGoalRequest, canClearDshGoalInspectUncertainty, captureDshGoalOperation, createDshGoalResponseGate, dshGoalFingerprint, dshGoalMemberAccess, dshGoalRequestMatches, dshGoalScalarLength, dshGoalSessionIdentity, dshGoalViewIdentity, getDshGoalRecoveryPreview, getDshGoalRequest, getDshGoalSnapshot, isCurrentDshGoalInspection, isDshGoalMemberScope, retainDshGoalUncertainty, submitDshGoal, validateDshGoalOperation } from "../src/lib/dsh-goals"

const session: DshSession = { id: "goal-root", sdkSessionId: "sdk-goal-root", projectId: "project", root: "C:/work", profile: "sdk", provider: "configured", model: "exact", name: "Goal root", status: "running", createdAt: 1, updatedAt: 1, revision: 1 }
const runtime: DshStatus = { runtimeId: "runtime", running: true, initialized: true, profile: "sdk", providerId: "configured", model: "exact", cwd: "C:/work", pendingRequests: 0, diagnostics: [], eventCount: 0 }
const requestId = "11111111-2222-3333-4444-555555555555"
const operation: DshGoalOperation = { kind: "create", objective: "Prepare a checked plan" }
const goal = (patch: Partial<DshGoalView> = {}): DshGoalView => ({ id: "goal-1", revision: 1, objective: "Prepare a checked plan", phase: "active", maxGoalRounds: 256, roundsStarted: 2, createdAt: 1, updatedAt: 2, activation: "armed", ...patch })
const record = (patch: Partial<DshGoalRequest> = {}): DshGoalRequest => ({ requestId, sessionId: session.id, sdkSessionId: session.sdkSessionId, runtimeId: "runtime", runtimeGeneration: "generation", operation: structuredClone(operation), status: "queued", runId: "run-1", createdAt: 1, updatedAt: 2, error: null, ...patch })
const snapshot = (patch: Partial<DshGoalSnapshot> = {}): DshGoalSnapshot => ({ sessionId: session.id, projectId: session.projectId, goal: goal(), run: { id: "run-1", state: "active", revokedAt: null, goalId: "goal-1", goalRevision: 1, lastRound: 2, turn: 1, step: 2, admissionId: "admission", updatedAt: 2 }, stale: false, reconcileRequired: false, updatedAt: 2, ...patch })
const inspection = () => record({ operation: { kind: "inspect" }, status: "succeeded", updatedAt: 10_000 })
const interrupted = () => snapshot({ goal: goal({ activation: "disarmed", phase: "paused" }), run: { ...snapshot().run!, state: "interrupted", revokedAt: 3 }, reconcileRequired: true })
const preview = (): DshGoalRecoveryPreview => ({ ticketId: "ticket", runId: "run-1", goal: interrupted().goal, deadGeneration: { runtimeId: "retired-runtime", generation: "retired-generation", epochId: "epoch", proofId: "proof", basis: "native_runtime_join" }, expiresAt: 50_000 })
beforeEach(() => { vi.clearAllMocks(); mocks.desktop = true })
afterEach(() => { vi.restoreAllMocks() })

describe("durable goal client", () => {
  it("counts Unicode scalars and preserves omitted optionals on the wire", () => {
    expect(dshGoalScalarLength("a😀" )).toBe(2)
    expect(() => validateDshGoalOperation({ kind: "create", objective: "😀".repeat(16_384) })).not.toThrow()
    expect(() => validateDshGoalOperation({ kind: "create", objective: "😀".repeat(16_385) })).toThrow()
    const captured = captureDshGoalOperation({ kind: "create", objective: "Plan", maxGoalRounds: undefined })
    expect(captured).toEqual({ kind: "create", objective: "Plan" })
    expect(Object.hasOwn(captured, "maxGoalRounds")).toBe(false)
    for (const value of [{ kind: "create", objective: "\0" }, { kind: "create", objective: "\ud800" }, { kind: "create", objective: "   " }, { kind: "create", objective: "Plan", maxGoalRounds: null }, { kind: "create", objective: "Plan", maxGoalRounds: 0 }, { kind: "create", objective: "Plan", maxGoalRounds: Number.MAX_SAFE_INTEGER + 1 }, { kind: "inspect", objective: "unexpected" }]) expect(() => captureDshGoalOperation(value as unknown as DshGoalOperation)).toThrow()
  })
  it("requires exact goal revisions and real edited fields", () => {
    for (const value of [{ kind: "edit", goalId: "goal-1", revision: 1, objective: "New result" }, { kind: "edit", goalId: "goal-1", revision: 1, maxGoalRounds: 512 }, { kind: "stop", goalId: "goal-1", revision: 1 }, { kind: "reconcile", ticketId: "ticket" }]) expect(() => validateDshGoalOperation(value as DshGoalOperation)).not.toThrow()
    for (const value of [{ kind: "edit", goalId: "goal-1", revision: 1 }, { kind: "edit", goalId: "goal-1", revision: 1, objective: null }, { kind: "pause", goalId: "goal-1", revision: 0 }, { kind: "reconcile", ticketId: "" }, { kind: "block", goalId: "goal-1", revision: 1, code: "reason", message: "x".repeat(4097) }]) expect(() => validateDshGoalOperation(value as unknown as DshGoalOperation)).toThrow()
  })
  it("captures owner, runtime and operation before dispatch awaits", async () => {
    let resolve: (value: unknown) => void = () => {}
    mocks.invoke.mockImplementation(() => new Promise(yes => { resolve = yes }))
    const owner = { ...session }, activeRuntime = { ...runtime }, mutable = structuredClone(operation)
    const pending = submitDshGoal(owner, activeRuntime, requestId, mutable, "generation")
    owner.id = "other"; activeRuntime.runtimeId = "other"; mutable.objective = "Substituted"
    resolve(record())
    expect(await pending).toEqual(record())
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_goal_submit", { sessionId: session.id, projectId: session.projectId, runtimeId: "runtime", requestId, operation })
  })
  it("rejects changed runtime, generation, owner, request or operation", async () => {
    for (const patch of [{ sessionId: "other" }, { sdkSessionId: "sibling" }, { runtimeId: "other" }, { runtimeGeneration: "other" }, { requestId: "aaaaaaaa-2222-3333-4444-555555555555" }, { operation: { kind: "create", objective: "Different" } as DshGoalOperation }]) {
      mocks.invoke.mockResolvedValue(record(patch))
      await expect(submitDshGoal(session, runtime, requestId, operation, "generation")).rejects.toThrow()
    }
    expect(dshGoalRequestMatches(record(), { requestId, runtimeId: "runtime", runtimeGeneration: "other", operation })).toBe(false)
  })
  it("keeps the original exact UUID and immutable operation when reading uncertainty", async () => {
    let resolve: (value: unknown) => void = () => {}
    mocks.invoke.mockImplementation(() => new Promise(yes => { resolve = yes }))
    const expected = { requestId, runtimeId: "runtime", runtimeGeneration: "generation", operation: structuredClone(operation) }
    const pending = getDshGoalRequest(session, expected)
    expected.operation.objective = "Another request"
    resolve(record({ status: "succeeded" }))
    expect((await pending).requestId).toBe(requestId)
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_goal_request", { sessionId: session.id, projectId: session.projectId, requestId })
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
  })
  it("accepts forward progress and unchanged terminal reads without permitting terminal rewrites", () => {
    const previous = record({ status: "executing" })
    expect(canAdvanceDshGoalRequest(previous, record({ status: "succeeded", updatedAt: 3 }))).toBe(true)
    for (const patch of [{ status: "delivered" as const }, { runtimeGeneration: "other" }, { runId: "other" }, { updatedAt: 1 }, { createdAt: 0 }]) expect(canAdvanceDshGoalRequest(previous, record(patch))).toBe(false)
    const terminal = record({ status: "reconcile_required", error: { code: "UNCERTAIN", message: "Inspect" } })
    expect(canAdvanceDshGoalRequest(terminal, structuredClone(terminal))).toBe(true)
    for (const patch of [{ status: "succeeded" as const }, { updatedAt: 3 }, { error: null }, { error: { code: "UNCERTAIN", message: "Changed" } }]) expect(canAdvanceDshGoalRequest(terminal, { ...terminal, ...patch })).toBe(false)
  })
  it("settles a lost Inspect receipt through its original exact read without resubmission", async () => {
    const exact = { requestId, runtimeId: "runtime", runtimeGeneration: "generation", operation: { kind: "inspect" } as const }
    mocks.invoke.mockRejectedValueOnce(new Error("Receipt lost after admission"))
    await expect(submitDshGoal(session, runtime, requestId, exact.operation, "generation")).rejects.toThrow(/Receipt lost/)
    const failure = { entry: exact, transport: true, message: "Receipt unconfirmed" }
    const uncertain = retainDshGoalUncertainty(null, failure)
    const completed = inspection()
    mocks.invoke.mockResolvedValueOnce(completed)
    const accepted = await getDshGoalRequest(session, exact)
    expect(canClearDshGoalInspectUncertainty(uncertain.entry, accepted)).toBe(true)
    expect(uncertain).toBe(failure)
    expect(mocks.invoke.mock.calls.map(([command]) => command)).toEqual(["dsh_goal_submit", "dsh_goal_request"])
    expect(mocks.invoke.mock.calls[1][1]).toEqual({ sessionId: session.id, projectId: session.projectId, requestId })
  })
  it("keeps the older mutation barrier when a newer Inspect receipt is lost or later confirmed", () => {
    const mutation: { entry: DshGoalExpectedRequest; transport: boolean; message: string } = { entry: { requestId, runtimeId: "runtime", runtimeGeneration: "generation", operation: structuredClone(operation) }, transport: true, message: "Original mutation receipt unavailable" }
    const inspectId = "aaaaaaaa-2222-3333-4444-555555555555"
    const inspectFailure: typeof mutation = { entry: { requestId: inspectId, runtimeId: "runtime", operation: { kind: "inspect" } }, transport: true, message: "New Inspect receipt unavailable" }
    const capturedMutation = structuredClone(mutation), capturedInspect = structuredClone(inspectFailure)
    const retained = retainDshGoalUncertainty(mutation, inspectFailure)
    expect(retained).toBe(mutation)
    expect(canClearDshGoalInspectUncertainty(retained.entry, inspection())).toBe(false)
    expect(canClearDshGoalInspectUncertainty(retained.entry, { ...inspection(), requestId: inspectId })).toBe(false)
    expect(mutation).toEqual(capturedMutation)
    expect(inspectFailure).toEqual(capturedInspect)
    expect(retainDshGoalUncertainty(inspectFailure, mutation)).toBe(mutation)
  })
  it("clears Inspect uncertainty only for its exact successful native evidence", () => {
    const exact = { requestId, runtimeId: "runtime", runtimeGeneration: "generation", operation: { kind: "inspect" } as const }
    expect(canClearDshGoalInspectUncertainty(exact, inspection())).toBe(true)
    expect(canClearDshGoalInspectUncertainty(null, inspection())).toBe(false)
    for (const changed of [
      { ...inspection(), requestId: "aaaaaaaa-2222-3333-4444-555555555555" },
      { ...inspection(), runtimeId: "other" },
      { ...inspection(), runtimeGeneration: "other" },
      record({ status: "succeeded" }),
      ...(["queued", "prepared", "delivered", "executing", "reconcile_required"] as const).map(status => ({ ...inspection(), status })),
    ]) expect(canClearDshGoalInspectUncertainty(exact, changed)).toBe(false)
  })
  it("can settle an earlier-runtime Inspect uncertainty without granting that runtime live authority", () => {
    const earlier = { ...inspection(), runtimeId: "earlier-runtime", updatedAt: 10_000 }
    const exact = { requestId, runtimeId: "earlier-runtime", runtimeGeneration: "generation", operation: { kind: "inspect" } as const }
    expect(canClearDshGoalInspectUncertainty(exact, earlier)).toBe(true)
    expect(isCurrentDshGoalInspection(earlier, session, runtime, 10_000)).toBe(false)
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
  it("validates saved snapshot ownership and lifecycle before granting any UI control", async () => {
    mocks.invoke.mockResolvedValue(snapshot())
    expect(await getDshGoalSnapshot(session)).toEqual(snapshot())
    for (const value of [snapshot({ sessionId: "other" }), snapshot({ projectId: null }), snapshot({ goal: goal({ maxGoalRounds: 0 }) }), snapshot({ run: { ...snapshot().run!, state: "invented" as "active" } }), { ...snapshot(), stale: "yes" }]) {
      mocks.invoke.mockResolvedValue(value)
      await expect(getDshGoalSnapshot(session)).rejects.toThrow()
    }
  })
  it("isolates selection epochs and asynchronous response channels, including A→B→A", () => {
    const gate = createDshGoalResponseGate(), identity = dshGoalViewIdentity(session, runtime)
    gate.setOwner(identity)
    const old = gate.begin("snapshot"), fresh = gate.begin("snapshot"), mutation = gate.begin("dispatch")
    expect(gate.accepts(old)).toBe(false); expect(gate.accepts(fresh)).toBe(true); expect(gate.accepts(mutation)).toBe(true)
    gate.setOwner("B"); gate.setOwner(identity)
    expect(gate.accepts(fresh)).toBe(false); expect(gate.accepts(mutation)).toBe(false)
    const restored = gate.begin("request"); gate.invalidate(); expect(gate.accepts(restored)).toBe(false)
    expect(dshGoalSessionIdentity(session)).not.toBe(dshGoalSessionIdentity({ ...session, providerFingerprint: "new endpoint" }))
  })
  it("requires a current successful Inspect, rather than any successful mutation, for recovery", () => {
    expect(isCurrentDshGoalInspection(inspection(), session, runtime, 10_000)).toBe(true)
    expect(isCurrentDshGoalInspection(inspection(), session, runtime, 70_001)).toBe(false)
    for (const value of [record({ status: "succeeded", updatedAt: 10_000 }), { ...inspection(), runtimeId: "old" }, { ...inspection(), sessionId: "other" }, { ...inspection(), status: "executing" as const }]) expect(isCurrentDshGoalInspection(value, session, runtime, 10_000)).toBe(false)
    expect(isCurrentDshGoalInspection(inspection(), session, undefined, 10_000)).toBe(false)
  })
  it("requests native recovery proof for the exact old run and full disarmed goal", async () => {
    vi.spyOn(Date, "now").mockReturnValue(10_000)
    mocks.invoke.mockResolvedValue(preview())
    expect(await getDshGoalRecoveryPreview(session, runtime, interrupted(), inspection())).toEqual(preview())
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_goal_recovery_preview", { sessionId: session.id, projectId: session.projectId, runtimeId: "runtime", runId: "run-1", inspectionRequestId: requestId })
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
    expect(dshGoalFingerprint(goal())).not.toBe(dshGoalFingerprint(goal({ roundsStarted: 3 })))
  })
  it("displays a native restart witness without issuing any restart or replay command", async () => {
    vi.spyOn(Date, "now").mockReturnValue(10_000)
    const witness: DshGoalRecoveryPreview = { ...preview(), deadGeneration: { ...preview().deadGeneration, basis: "native_restart_witness" } }
    mocks.invoke.mockResolvedValue(witness)
    expect((await getDshGoalRecoveryPreview(session, runtime, interrupted(), inspection())).deadGeneration.basis).toBe("native_restart_witness")
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
    expect(mocks.invoke.mock.calls[0][0]).toBe("dsh_goal_recovery_preview")
  })
  it("rejects changed preview goal, proof, run, expiration and armed recovery", async () => {
    vi.spyOn(Date, "now").mockReturnValue(10_000)
    for (const value of [{ ...preview(), goal: goal({ activation: "disarmed", objective: "Changed" }) }, { ...preview(), runId: "other" }, { ...preview(), expiresAt: 10_000 }, { ...preview(), expiresAt: 70_001 }, { ...preview(), deadGeneration: { ...preview().deadGeneration, proofId: "" } }, { ...preview(), deadGeneration: { ...preview().deadGeneration, basis: "pid_only" } }]) {
      mocks.invoke.mockResolvedValue(value)
      await expect(getDshGoalRecoveryPreview(session, runtime, interrupted(), inspection())).rejects.toThrow()
    }
    mocks.invoke.mockClear()
    await expect(getDshGoalRecoveryPreview(session, runtime, snapshot(), inspection())).rejects.toThrow()
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
  it("grants scoped member input only to an inspected armed active exact run", () => {
    const access = dshGoalMemberAccess(snapshot(), true, true, false, "generation")
    expect(access.scope).toEqual({ runId: "run-1", goalId: "goal-1", revision: 1 })
    expect(access.canStartOrMessage).toBe(true); expect(access.canIndependent).toBe(false); expect(access.canStop).toBe(true)
    expect(dshGoalMemberAccess(snapshot(), true, false, false, "generation").canStartOrMessage).toBe(false)
    expect(dshGoalMemberAccess(snapshot(), true, true, false).canStartOrMessage).toBe(false)
    expect(dshGoalMemberAccess(snapshot({ stale: true }), true, true, false, "generation").canStartOrMessage).toBe(false)
    expect(dshGoalMemberAccess(snapshot({ goal: goal({ activation: "disarmed", phase: "paused" }), run: { ...snapshot().run!, state: "closing", revokedAt: 3 } }), true, true, false, "generation")).toMatchObject({ canStartOrMessage: false, canStop: true })
    expect(dshGoalMemberAccess(snapshot({ run: { ...snapshot().run!, goalRevision: 2 } }), true, true, false, "generation").scope).toBeNull()
    expect(dshGoalMemberAccess(snapshot({ goal: null, run: null }), true, true, false, "generation")).toMatchObject({ ownsSession: false, canIndependent: true })
    expect(isDshGoalMemberScope({ runId: "r", goalId: "g", revision: 1, actor: "spoof" })).toBe(false)
  })
  it("does not dispatch goals in browser, offline or archived sessions", async () => {
    mocks.desktop = false
    await expect(getDshGoalSnapshot(session)).rejects.toThrow(/Windows app/)
    mocks.desktop = true
    await expect(submitDshGoal(session, undefined, requestId, operation)).rejects.toThrow(/exact runtime/)
    await expect(submitDshGoal({ ...session, status: "archived" }, runtime, requestId, operation)).rejects.toThrow(/exact runtime/)
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
})
