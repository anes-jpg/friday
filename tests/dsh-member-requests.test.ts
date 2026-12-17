import { describe, expect, it, vi } from "vitest"
import type { DshSession } from "../src/lib/dsh-harness"
import type { DshGoalExpectedRequest, DshGoalMemberScope, DshGoalRecoveryPreview, DshGoalRequest } from "../src/lib/dsh-goals"
import type { DshMemberControlRecord, DshMemberOperation, DshMemberView } from "../src/lib/dsh-members"
vi.mock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: vi.fn() }))
import { canAdvanceDshMemberControl, createDshMemberResponseGate } from "../src/lib/dsh-members"
import { canAdmitDshGoalWithMembers, canAdmitDshMemberOperation, createDshMemberRequestJournal, dshMemberRequestActivity, findDshMemberRevocation, getDshMemberRequestJournal, isDshMemberRequestUnresolved } from "../src/lib/dsh-member-requests"

const session: DshSession = { id: "root", sdkSessionId: "sdk-root", projectId: "project", root: "C:/work", profile: "sdk", provider: "configured", model: "exact", name: "Root", status: "running", createdAt: 1, updatedAt: 1, revision: 1 }
const scope: DshGoalMemberScope = { runId: "goal-run", goalId: "goal", revision: 2 }
const id = "11111111-2222-3333-4444-555555555555", otherId = "22222222-2222-3333-4444-555555555555", inspectId = "33333333-2222-3333-4444-555555555555"
const start: DshMemberOperation = { kind: "member_start", mode: "spawn", name: "researcher", label: "Research", prompt: "Read approved sources" }
const entry = (requestId = id, operation: DshMemberOperation = start, goalScope: DshGoalMemberScope | null = scope) => ({ requestId, runtimeId: "runtime", runtimeGeneration: "generation", operation: structuredClone(operation), goalScope: structuredClone(goalScope) })
const record = (patch: Partial<DshMemberControlRecord> = {}): DshMemberControlRecord => ({ ...entry(), sessionId: session.id, projectId: session.projectId, sdkSessionId: session.sdkSessionId, status: "queued", createdAt: 1, updatedAt: 2, result: null, error: null, errorCode: null, ...patch })
const binding = (patch: Partial<DshMemberView> = {}): DshMemberView => ({ id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", sessionId: session.id, projectId: session.projectId, sdkSessionId: session.sdkSessionId, memberSdkSessionId: "sdk-child", parentSdkSessionId: session.sdkSessionId, runId: "member-run", name: "researcher", provider: "spawn", messageId: "message", requestId: id, runtimeId: "runtime", runtimeGeneration: "generation", root: "C:/work", expectedProjectRoot: "C:/work", providerProfileId: "configured", providerFingerprint: "fingerprint", threadId: "harness-member-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", status: "running", revokedAt: null, endedAt: null, cleanupConfirmed: false, output: null, outputTruncated: false, error: null, createdAt: 1, updatedAt: 2, stale: false, goalScope: structuredClone(scope), ...patch })
function ready() { const journal = createDshMemberRequestJournal(session); journal.activate("view", "lease"); journal.setLoaded("lease", true); return journal }
const preview = (): DshGoalRecoveryPreview => ({ ticketId: "aaaaaaaa-2222-3333-4444-555555555555", runId: scope.runId, goal: { id: scope.goalId, revision: 5, objective: "Original objective", phase: "paused", activation: "disarmed", maxGoalRounds: 256, roundsStarted: 2, createdAt: 1, updatedAt: 5 }, deadGeneration: { runtimeId: "runtime", generation: "generation", epochId: "native-epoch", proofId: "native-join", basis: "native_runtime_join" }, expiresAt: 60_000 })
function recovery(value = preview()) {
  const expected: DshGoalExpectedRequest = { requestId: "bbbbbbbb-2222-3333-4444-555555555555", runtimeId: "new-runtime", runtimeGeneration: "new-generation", operation: { kind: "reconcile", ticketId: value.ticketId } }
  const saved: DshGoalRequest = { ...expected, runtimeGeneration: "new-generation", sessionId: session.id, sdkSessionId: session.sdkSessionId, status: "succeeded", runId: null, createdAt: 10, updatedAt: 11, error: null }
  return { expected, saved }
}

describe("member request journal continuity", () => {
  it("retains original UUID, scope and transport uncertainty through goal remounts", () => {
    const journal = ready(), captured = entry()
    journal.begin(captured); journal.transportFailed(id, "Receipt lost")
    captured.goalScope!.revision = 90; captured.operation = { kind: "members_inspect" }
    journal.release("lease"); journal.activate("revision-3", "new-lease"); journal.setLoaded("new-lease", true)
    const saved = journal.getSnapshot().entries[0]
    expect(saved.requestId).toBe(id); expect(saved.goalScope).toEqual(scope); expect(saved.operation).toEqual(start)
    expect(saved.transportError).toBe("Receipt lost")
    expect(dshMemberRequestActivity(journal.getSnapshot(), "revision-3")).toMatchObject({ loaded: true, unresolved: 1, blocking: 1 })
    expect(Object.isFrozen(saved.operation)).toBe(true)
  })
  it("shares only the complete stable owner, never another project, root or provider", () => {
    const journal = getDshMemberRequestJournal(session)
    expect(getDshMemberRequestJournal({ ...session, name: "Renamed" })).toBe(journal)
    for (const patch of [{ id: "other" }, { sdkSessionId: "other" }, { projectId: "other" }, { root: "C:/other" }, { provider: "other" }, { model: "other" }, { providerFingerprint: "other" }]) expect(getDshMemberRequestJournal({ ...session, ...patch })).not.toBe(journal)
  })
  it("requires the current mount lease and rejects A-to-B-to-A callbacks", () => {
    const journal = ready(), gate = createDshMemberResponseGate()
    gate.setOwner("A"); const old = gate.begin("read")
    journal.release("lease"); journal.activate("B", "B-lease"); gate.setOwner("B")
    journal.activate("view", "new-A-lease"); gate.setOwner("A")
    journal.setLoaded("lease", true); journal.release("B-lease")
    expect(dshMemberRequestActivity(journal.getSnapshot(), "view").loaded).toBe(false)
    expect(gate.accepts(old)).toBe(false)
    journal.setLoaded("new-A-lease", true)
    expect(dshMemberRequestActivity(journal.getSnapshot(), "view").loaded).toBe(true)
  })
  it("never overwrites an older UUID with Inspect or Stop or their completed reads", () => {
    const journal = ready(), stop: DshMemberOperation = { kind: "member_stop", memberId: "sdk-child", runId: "member-run" }
    journal.begin(entry()); journal.transportFailed(id, "Receipt lost")
    journal.begin(entry(otherId, stop)); journal.begin(entry(inspectId, { kind: "members_inspect" }, null))
    journal.observe(inspectId, record({ requestId: inspectId, operation: { kind: "members_inspect" }, goalScope: null, status: "succeeded", updatedAt: 3 }))
    journal.observe(otherId, record({ requestId: otherId, operation: stop, status: "succeeded", updatedAt: 3 }))
    expect(journal.getSnapshot().entries).toHaveLength(3)
    expect(journal.getSnapshot().entries.find(value => value.requestId === id)?.transportError).toBe("Receipt lost")
    expect(dshMemberRequestActivity(journal.getSnapshot(), "view").blocking).toBe(1)
    journal.observe(id, record({ status: "succeeded", updatedAt: 4 }))
    expect(dshMemberRequestActivity(journal.getSnapshot(), "view").blocking).toBe(0)
    expect(journal.getSnapshot().entries.find(value => value.requestId === id)?.transportError).toBeUndefined()
  })
  it("restores all unresolved prior revisions in the exact current generation", () => {
    const journal = ready()
    journal.adopt([record(), record({ requestId: otherId, goalScope: { ...scope, revision: 1 }, status: "reconcile_required" }), record({ requestId: inspectId, runtimeGeneration: "unrelated" })], "runtime", "generation")
    expect(journal.getSnapshot().entries.map(value => value.requestId)).toEqual([id, otherId])
    expect(dshMemberRequestActivity(journal.getSnapshot(), "view").blocking).toBe(2)
    journal.adopt([record({ requestId: inspectId })], "runtime", null)
    expect(journal.getSnapshot().entries).toHaveLength(2)
  })
  it("keeps multiple unresolved UUIDs beyond the native history display page", () => {
    const journal = ready()
    for (let i = 0; i < 48; i += 1) journal.begin(entry(`00000000-0000-0000-0000-${String(i).padStart(12, "0")}`))
    journal.adopt([], "runtime", "generation")
    expect(journal.getSnapshot().entries).toHaveLength(48)
    expect(dshMemberRequestActivity(journal.getSnapshot(), "view").blocking).toBe(48)
    expect(() => journal.begin(entry("00000000-0000-0000-0000-000000000000"))).toThrow(/original/)
  })
  it("rejects substituted request, owner, generation, operation or scope without replacing evidence", () => {
    for (const patch of [{ requestId: otherId }, { sessionId: "other" }, { projectId: "other" }, { sdkSessionId: "other" }, { runtimeId: "other" }, { runtimeGeneration: "other" }, { goalScope: { ...scope, revision: 3 } }, { operation: { kind: "members_inspect" } as DshMemberOperation }]) {
      const journal = ready(); journal.begin(entry()); journal.observe(id, record())
      expect(journal.observe(id, record({ ...patch, status: "succeeded", updatedAt: 3 }))).toBe(false)
      const saved = journal.getSnapshot().entries[0]
      expect(saved.record).toEqual(record()); expect(saved.evidenceConflict).toBeTruthy()
      expect(isDshMemberRequestUnresolved(saved)).toBe(true)
    }
  })
  it("accepts unchanged terminal reads, rejects regressions, and keeps reconcile unresolved", () => {
    const journal = ready(), terminal = record({ status: "succeeded", updatedAt: 3, result: { accepted: true } })
    journal.begin(entry()); expect(journal.observe(id, terminal)).toBe(true)
    expect(journal.observe(id, structuredClone(terminal))).toBe(true)
    expect(journal.observe(id, record())).toBe(false)
    expect(journal.getSnapshot().entries[0].record).toEqual(terminal)
    expect(isDshMemberRequestUnresolved(journal.getSnapshot().entries[0])).toBe(false)
    expect(canAdvanceDshMemberControl(terminal, { ...terminal, result: { accepted: false } })).toBe(false)
    expect(canAdvanceDshMemberControl(terminal, { ...terminal, updatedAt: 4 })).toBe(false)
    expect(canAdvanceDshMemberControl(record(), record({ createdAt: 9, status: "succeeded", updatedAt: 9 }))).toBe(false)
    const uncertain = ready(); uncertain.begin(entry()); uncertain.observe(id, record({ status: "reconcile_required", updatedAt: 3 }))
    expect(uncertain.observe(id, record({ status: "reconcile_required", updatedAt: 3 }))).toBe(true)
    expect(dshMemberRequestActivity(uncertain.getSnapshot(), "view").blocking).toBe(1)
  })
  it("fences ordinary parent and member input synchronously while keeping revocation separate", () => {
    const journal = ready()
    const before = dshMemberRequestActivity(journal.getSnapshot(), "view")
    expect(canAdmitDshGoalWithMembers({ kind: "create", objective: "Work" }, before)).toBe(true)
    journal.begin(entry())
    const current = dshMemberRequestActivity(journal.getSnapshot(), "view")
    for (const kind of ["edit", "resume", "complete", "clear"] as const) expect(canAdmitDshGoalWithMembers({ kind, goalId: "goal", revision: 2 }, current)).toBe(false)
    expect(canAdmitDshGoalWithMembers({ kind: "create", objective: "Work" }, current)).toBe(false)
    expect(canAdmitDshMemberOperation(start, current)).toBe(false)
    expect(canAdmitDshMemberOperation({ kind: "member_message", memberId: "sdk-child", prompt: "More" }, current)).toBe(false)
    for (const kind of ["pause", "stop"] as const) expect(canAdmitDshGoalWithMembers({ kind, goalId: "goal", revision: 2 }, current)).toBe(true)
    expect(canAdmitDshGoalWithMembers({ kind: "reconcile", ticketId: "ticket" }, current)).toBe(true)
    expect(canAdmitDshMemberOperation({ kind: "members_inspect" }, current)).toBe(true)
    expect(canAdmitDshMemberOperation({ kind: "member_stop", memberId: "sdk-child", runId: "member-run" }, current)).toBe(true)
    expect(canAdmitDshMemberOperation({ kind: "members_stop_all" }, current)).toBe(true)
    journal.activate("revision-3", "next")
    expect(canAdmitDshMemberOperation({ kind: "member_stop", memberId: "sdk-child", runId: "member-run" }, dshMemberRequestActivity(journal.getSnapshot(), "revision-3"))).toBe(false)
  })
  it("dedupes only the same captured Stop, never a same-name/actor replacement", () => {
    const journal = ready(), operation: DshMemberOperation = { kind: "member_stop", memberId: "sdk-child", runId: "member-run" }
    journal.begin({ ...entry(id, operation), binding: binding() })
    expect(findDshMemberRevocation(journal.getSnapshot(), operation, "runtime", "generation", scope, binding())?.requestId).toBe(id)
    for (const changed of [binding({ id: "another-binding" }), binding({ runId: "another-run" }), binding({ runtimeGeneration: "new" }), binding({ providerFingerprint: "new" })]) expect(findDshMemberRevocation(journal.getSnapshot(), operation, "runtime", "generation", scope, changed)).toBeUndefined()
    expect(findDshMemberRevocation(journal.getSnapshot(), operation, "runtime", "generation", { ...scope, revision: 3 }, binding())).toBeUndefined()
    expect(findDshMemberRevocation(journal.getSnapshot(), start, "runtime", "generation", scope)).toBeUndefined()
    const historical = ready()
    historical.adopt([record({ operation })], "runtime", "generation")
    expect(findDshMemberRevocation(historical.getSnapshot(), operation, "runtime", "generation", scope, binding())?.requestId).toBe(id)
    // Redirecting to the original saved UUID grants no authority to a replacement binding.
    expect(historical.getSnapshot().entries[0].binding).toBeUndefined()
  })
  it("fences member input synchronously when the parent goal command starts first", () => {
    const journal = ready()
    expect(canAdmitDshMemberOperation(start, dshMemberRequestActivity(journal.getSnapshot(), "view"))).toBe(true)
    journal.setGoalPending("exact-parent-request")
    const current = dshMemberRequestActivity(journal.getSnapshot(), "view")
    expect(canAdmitDshMemberOperation(start, current)).toBe(false)
    expect(canAdmitDshGoalWithMembers({ kind: "create", objective: "More" }, current)).toBe(false)
    expect(canAdmitDshMemberOperation({ kind: "member_stop", memberId: "sdk-child", runId: "member-run" }, current)).toBe(true)
    journal.setGoalPending(null)
    expect(canAdmitDshMemberOperation(start, dshMemberRequestActivity(journal.getSnapshot(), "view"))).toBe(true)
  })
  it("releases only the exact proven dead-run barrier, retaining the unknown original outcome", () => {
    const journal = ready(), value = preview(), { saved, expected } = recovery(value)
    journal.begin(entry()); journal.transportFailed(id, "Lost original receipt")
    journal.begin({ ...entry(otherId), runtimeGeneration: "another-generation" })
    expect(journal.retireAfterRecovery(saved, expected, value)).toBe(1)
    expect(dshMemberRequestActivity(journal.getSnapshot(), "view")).toMatchObject({ unresolved: 2, blocking: 1 })
    const original = journal.getSnapshot().entries.find(item => item.requestId === id)
    expect(original?.requestId).toBe(id); expect(original?.transportError).toBe("Lost original receipt"); expect(original?.record).toBeUndefined()
    expect(original?.retiredBy).toMatchObject({ proofId: "native-join", runId: scope.runId, recoveryRequestId: saved.requestId })
    expect(journal.observe(id, record({ status: "reconcile_required", updatedAt: 5 }))).toBe(true)
    expect(journal.getSnapshot().entries.find(item => item.requestId === id)?.retiredBy).toBeTruthy()
    expect(dshMemberRequestActivity(journal.getSnapshot(), "view").blocking).toBe(1)
  })
  it("cannot treat Inspect, an unconfirmed reconcile or a different ticket/run as recovery", () => {
    const value = preview(), { saved, expected } = recovery(value)
    for (const changed of [{ ...saved, status: "reconcile_required" as const }, { ...saved, operation: { kind: "inspect" as const } }, { ...saved, sessionId: "other" }, { ...saved, runtimeGeneration: "substituted" }, { ...saved, runId: scope.runId }, { ...saved, operation: { kind: "reconcile" as const, ticketId: "wrong" } }]) {
      const journal = ready(); journal.begin(entry())
      expect(journal.retireAfterRecovery(changed, expected, value)).toBe(0)
      expect(dshMemberRequestActivity(journal.getSnapshot(), "view").blocking).toBe(1)
    }
    for (const changed of [{ ...value, runId: "other" }, { ...value, deadGeneration: { ...value.deadGeneration, generation: "other" } }, { ...value, deadGeneration: { ...value.deadGeneration, proofId: "" } }]) {
      const journal = ready(); journal.begin(entry()); expect(journal.retireAfterRecovery(saved, expected, changed)).toBe(0)
    }
  })
  it("can retire the exact native-proven occupied run after its goal view was cleared", () => {
    const journal = ready(), value = { ...preview(), goal: null }, { saved, expected } = recovery(value)
    journal.begin(entry())
    expect(journal.retireAfterRecovery(saved, expected, value)).toBe(1)
    expect(dshMemberRequestActivity(journal.getSnapshot(), "view")).toMatchObject({ unresolved: 1, blocking: 0 })
    expect(journal.getSnapshot().entries[0].record).toBeUndefined()
  })
})
