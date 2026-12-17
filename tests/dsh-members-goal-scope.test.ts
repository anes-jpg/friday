import { beforeEach, describe, expect, it, vi } from "vitest"
import type { DshSession, DshStatus } from "../src/lib/dsh-harness"
import type { DshGoalMemberAccess, DshGoalMemberScope } from "../src/lib/dsh-goals"
import type { DshMemberControlRecord, DshMemberOperation, DshMemberView } from "../src/lib/dsh-members"
const mocks = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: mocks.invoke }))
import { canAdvanceDshMemberControl, canMessageDshMember, canStartDshMember, canStopAllDshMembers, canStopDshMember, cancelDshMemberControl, dshMemberBindingEqual, dshMemberControlInContext, dshMemberControlMatchesRequest, getDshMemberControl, listDshMembers, submitDshMemberControl } from "../src/lib/dsh-members"

const session: DshSession = { id: "root", sdkSessionId: "sdk-root", projectId: "project", root: "C:/work", profile: "sdk", provider: "configured", model: "exact", name: "Root", status: "running", createdAt: 1, updatedAt: 1, revision: 1 }
const runtime: DshStatus = { runtimeId: "runtime", running: true, initialized: true, profile: "sdk", providerId: "configured", model: "exact", cwd: "C:/work", pendingRequests: 0, diagnostics: [], eventCount: 0 }
const scope: DshGoalMemberScope = { runId: "goal-run", goalId: "goal", revision: 2 }
const access = (patch: Partial<DshGoalMemberAccess> = {}): DshGoalMemberAccess => ({ loaded: true, ownsSession: true, scope: structuredClone(scope), runtimeGeneration: "generation", canIndependent: false, canStartOrMessage: true, canStop: true, reason: "Exact goal", ...patch })
const requestId = "11111111-2222-3333-4444-555555555555", bindingId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
const operation: DshMemberOperation = { kind: "member_start", mode: "spawn", name: "researcher", label: "Research", prompt: "Read approved sources" }
const member = (patch: Partial<DshMemberView> = {}): DshMemberView => ({ id: bindingId, sessionId: session.id, projectId: session.projectId, sdkSessionId: session.sdkSessionId, memberSdkSessionId: "sdk-child", parentSdkSessionId: session.sdkSessionId, runId: "member-run", name: "researcher", provider: "spawn", messageId: "message", requestId, runtimeId: "runtime", runtimeGeneration: "generation", root: "C:/work", expectedProjectRoot: "C:/work", providerProfileId: "configured", providerFingerprint: "fingerprint", threadId: `harness-member-${bindingId}`, status: "running", revokedAt: null, endedAt: null, cleanupConfirmed: false, output: null, outputTruncated: false, error: null, createdAt: 1, updatedAt: 2, stale: false, goalScope: structuredClone(scope), ...patch })
const record = (patch: Partial<DshMemberControlRecord> = {}): DshMemberControlRecord => ({ requestId, sessionId: session.id, projectId: session.projectId, sdkSessionId: session.sdkSessionId, runtimeId: "runtime", runtimeGeneration: "generation", operation: structuredClone(operation), status: "queued", createdAt: 1, updatedAt: 2, result: null, error: null, errorCode: null, goalScope: structuredClone(scope), ...patch })
beforeEach(() => { vi.clearAllMocks() })

describe("exact goal member scope", () => {
  it("routes scoped mutation only through native goal admission", async () => {
    mocks.invoke.mockResolvedValue(record())
    expect(await submitDshMemberControl(session, runtime, requestId, operation, "generation", scope)).toEqual(record())
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_goal_member_control_submit", { sessionId: session.id, projectId: session.projectId, runtimeId: "runtime", requestId, operation, goalScope: scope })
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
  })
  it("never retries a rejected scoped request through generic dispatch", async () => {
    mocks.invoke.mockRejectedValue(new Error("Exact goal is closing"))
    await expect(submitDshMemberControl(session, runtime, requestId, operation, "generation", scope)).rejects.toThrow(/closing/)
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
    expect(mocks.invoke.mock.calls[0][0]).toBe("dsh_goal_member_control_submit")
  })
  it("captures scope and generation before awaiting a delayed receipt", async () => {
    const mutable = structuredClone(scope)
    let resolve: (value: unknown) => void = () => {}
    mocks.invoke.mockImplementation(() => new Promise(yes => { resolve = yes }))
    const pending = submitDshMemberControl(session, runtime, requestId, operation, "generation", mutable)
    mutable.goalId = "other"; mutable.revision = 3
    resolve(record())
    expect((await pending).goalScope).toEqual(scope)
    expect(mocks.invoke.mock.calls[0][1].goalScope).toEqual(scope)
  })
  it("refuses scoped StopAll, scoped Inspect and malformed scopes before dispatch", async () => {
    for (const op of [{ kind: "members_stop_all" }, { kind: "members_inspect" }]) await expect(submitDshMemberControl(session, runtime, requestId, op as DshMemberOperation, "generation", scope)).rejects.toThrow()
    await expect(submitDshMemberControl(session, runtime, requestId, operation, "generation", { ...scope, revision: 0 })).rejects.toThrow()
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
  it("rejects dropped, substituted or unexpected returned scope", async () => {
    for (const goalScope of [null, { ...scope, runId: "other" }, { ...scope, goalId: "other" }, { ...scope, revision: 1 }]) {
      mocks.invoke.mockResolvedValue(record({ goalScope }))
      await expect(submitDshMemberControl(session, runtime, requestId, operation, "generation", scope)).rejects.toThrow()
    }
    mocks.invoke.mockResolvedValue(record())
    await expect(submitDshMemberControl(session, runtime, requestId, operation, "generation")).rejects.toThrow()
    const malformed = { ...member(), goalScope: undefined }
    mocks.invoke.mockResolvedValue([malformed])
    await expect(listDshMembers(session)).rejects.toThrow()
  })
  it("keeps independent controls separate from active owned goals", () => {
    expect(canStartDshMember(access())).toBe(true)
    expect(canStopAllDshMembers(access())).toBe(false)
    expect(canMessageDshMember(member(), session, runtime, access())).toBe(true)
    expect(canMessageDshMember(member(), session, runtime)).toBe(false)
    expect(canMessageDshMember(member({ goalScope: null }), session, runtime, access())).toBe(false)
    expect(canMessageDshMember(member({ goalScope: null }), session, runtime)).toBe(true)
    for (const context of [access({ loaded: false }), access({ canStartOrMessage: false }), access({ runtimeGeneration: "old" }), access({ scope: { ...scope, revision: 3 } }), access({ ownsSession: false, canIndependent: true, scope: null })]) expect(canMessageDshMember(member(), session, runtime, context)).toBe(false)
  })
  it("permits only exact individual Stop during owned closing, with no new input", () => {
    const closing = access({ canStartOrMessage: false, canStop: true })
    expect(canStartDshMember(closing)).toBe(false)
    expect(canMessageDshMember(member(), session, runtime, closing)).toBe(false)
    expect(canStopDshMember(member({ status: "stopping", revokedAt: 2 }), session, runtime, closing)).toBe(true)
    expect(canStopDshMember(member({ status: "stopping", revokedAt: 2, stale: true }), session, runtime, closing)).toBe(true)
    expect(canStopDshMember(member({ status: "completed", revokedAt: 2, endedAt: 3, stale: true }), session, runtime, closing)).toBe(true)
    expect(canStopDshMember(member({ status: "stopping", revokedAt: 2, stale: true, runtimeGeneration: "old" }), session, runtime, closing)).toBe(false)
    expect(canStopDshMember(member({ stale: true }), session, runtime, closing)).toBe(false)
    expect(canStopDshMember(member(), session, runtime, access({ canStop: false }))).toBe(false)
    expect(canStopAllDshMembers(closing)).toBe(false)
  })
  it("matches immutable binding identity rather than member name or actor alone", () => {
    expect(dshMemberBindingEqual(member(), member({ name: "Renamed display", status: "completed" }))).toBe(true)
    for (const patch of [{ id: "bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee" }, { runId: "another-member-run" }, { runtimeGeneration: "another-generation" }, { providerFingerprint: "changed-endpoint" }, { goalScope: { ...scope, revision: 3 } }]) expect(dshMemberBindingEqual(member(), member(patch))).toBe(false)
  })
  it("retains exact scope in reads, cancellation, progression and adopted history", async () => {
    const expected = record()
    mocks.invoke.mockResolvedValue(record({ goalScope: { ...scope, revision: 3 } }))
    await expect(getDshMemberControl(session, requestId, expected)).rejects.toThrow()
    await expect(cancelDshMemberControl(session, requestId, expected)).rejects.toThrow()
    expect(canAdvanceDshMemberControl(expected, record({ status: "succeeded", updatedAt: 3, goalScope: null }))).toBe(false)
    expect(dshMemberControlMatchesRequest(record(), { requestId, operation, goalScope: null }, "runtime")).toBe(false)
    expect(dshMemberControlInContext(record(), access())).toBe(true)
    expect(dshMemberControlInContext(record({ goalScope: null }), access())).toBe(false)
    expect(dshMemberControlInContext(record({ runtimeGeneration: "old" }), access())).toBe(false)
    expect(dshMemberControlInContext(record({ goalScope: { ...scope, runId: "another" } }), access())).toBe(false)
    expect(dshMemberControlInContext(record({ operation: { kind: "members_inspect" }, goalScope: null }), access())).toBe(true)
  })
})
