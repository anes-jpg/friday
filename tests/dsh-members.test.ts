import { beforeEach, describe, expect, it, vi } from "vitest"
import type { DshSession, DshStatus } from "../src/lib/dsh-harness"
import type { DshMemberControlRecord, DshMemberOperation, DshMemberView } from "../src/lib/dsh-members"
const mocks = vi.hoisted(() => ({ desktop: true, invoke: vi.fn() }))
vi.mock("../src/lib/ipc", () => ({ get isDesktop() { return mocks.desktop }, invokeCommand: mocks.invoke }))
import { canAdvanceDshMemberControl, canMessageDshMember, canStopDshMember, cancelDshMemberControl, createDshMemberResponseGate, dshMemberBelongsTo, dshMemberControlMatchesRequest, dshMemberViewIdentity, getDshMemberControl, listDshMemberControls, listDshMembers, submitDshMemberControl, validateDshMemberOperation } from "../src/lib/dsh-members"

const session: DshSession = { id: "root", sdkSessionId: "sdk-root", projectId: "project", root: "C:/work", profile: "sdk", provider: "configured", model: "exact", name: "Root", status: "running", createdAt: 1, updatedAt: 1, revision: 1 }
const runtime: DshStatus = { runtimeId: "runtime", running: true, initialized: true, profile: "sdk", providerId: "configured", model: "exact", cwd: "C:/work", pendingRequests: 0, diagnostics: [], eventCount: 0 }
const requestId = "11111111-2222-3333-4444-555555555555"
const bindingId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
const operation: DshMemberOperation = { kind: "member_start", mode: "spawn", name: "researcher", label: "Research", prompt: "Read the approved context" }
const member = (patch: Partial<DshMemberView> = {}): DshMemberView => ({ id: bindingId, sessionId: session.id, projectId: session.projectId, sdkSessionId: session.sdkSessionId, memberSdkSessionId: "sdk-child", parentSdkSessionId: session.sdkSessionId, runId: "run", name: "researcher", provider: "spawn", messageId: "message", requestId, runtimeId: "runtime", runtimeGeneration: "generation", root: "C:/work", expectedProjectRoot: "C:/work", providerProfileId: "configured", providerFingerprint: "fingerprint", threadId: `harness-member-${bindingId}`, status: "running", revokedAt: null, endedAt: null, cleanupConfirmed: false, output: null, outputTruncated: false, error: null, createdAt: 1, updatedAt: 2, stale: false, goalScope: null, ...patch })
const control = (patch: Partial<DshMemberControlRecord> = {}): DshMemberControlRecord => ({ requestId, sessionId: session.id, projectId: session.projectId, sdkSessionId: session.sdkSessionId, runtimeId: "runtime", runtimeGeneration: "generation", operation: structuredClone(operation), status: "queued", createdAt: 1, updatedAt: 2, result: null, error: null, errorCode: null, goalScope: null, ...patch })
beforeEach(() => { vi.clearAllMocks(); mocks.desktop = true })

describe("real Harness member client", () => {
  it("decodes flattened bindings without requiring a live runtime", async () => {
    mocks.invoke.mockResolvedValue([member({ stale: true })])
    expect((await listDshMembers(session))[0].stale).toBe(true)
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_members_list", { sessionId: "root", projectId: "project" })
  })
  it("refuses nested DTOs, malformed bindings, duplicate epochs and foreign owners", async () => {
    for (const values of [[{ binding: member(), stale: false }], [member({ sessionId: "other" })], [member({ projectId: null })], [member({ sdkSessionId: "other" })], [member({ memberSdkSessionId: session.sdkSessionId })], [member({ threadId: "harness-native-root" })], [member({ id: "not-uuid" })], [member(), member()], [member({ cleanupConfirmed: "yes" as unknown as boolean })]]) {
      mocks.invoke.mockResolvedValue(values)
      await expect(listDshMembers(session)).rejects.toThrow()
    }
  })
  it("blocks stale, revoked, ended, archived, wrong-provider and wrong-runtime messages", () => {
    expect(canMessageDshMember(member(), session, runtime)).toBe(true)
    for (const patch of [{ stale: true }, { revokedAt: 1 }, { endedAt: 1 }, { status: "stopping" as const }, { runtimeId: "other" }]) expect(canMessageDshMember(member(patch), session, runtime)).toBe(false)
    expect(canMessageDshMember(member(), { ...session, status: "archived" }, runtime)).toBe(false)
    expect(canMessageDshMember(member(), session, { ...runtime, providerId: "other" })).toBe(false)
    expect(canMessageDshMember(member(), session, undefined)).toBe(false)
    expect(canStopDshMember(member({ status: "stopping", revokedAt: 1 }), session, runtime)).toBe(true)
    expect(canStopDshMember(member({ status: "stopping", revokedAt: 1, stale: true }), session, runtime)).toBe(true)
    expect(canStopDshMember(member({ status: "completed", revokedAt: 1, endedAt: 2, stale: true }), session, runtime)).toBe(true)
    for (const patch of [{ runtimeId: "retired" }, { expectedProjectRoot: "C:/other" }, { providerProfileId: "other" }, { cleanupConfirmed: true }]) expect(canStopDshMember(member({ status: "completed", revokedAt: 1, endedAt: 2, stale: true, ...patch }), session, runtime)).toBe(false)
    expect(canStopDshMember(member({ status: "stopping", revokedAt: 1, stale: true }), { ...session, providerFingerprint: "changed" }, runtime)).toBe(false)
    expect(canStopDshMember(member({ endedAt: 1 }), session, runtime)).toBe(false)
    expect(dshMemberBelongsTo(member(), { ...session, projectId: null })).toBe(false)
  })
  it("uses the separate bounded member operation history, never Team family history", async () => {
    mocks.invoke.mockResolvedValue({ items: [control()], offset: 0, limit: 32, total: 1 })
    expect((await listDshMemberControls(session)).items).toHaveLength(1)
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_member_controls_list", { sessionId: "root", projectId: "project", offset: 0, limit: 32 })
    mocks.invoke.mockResolvedValue({ items: [control({ operation: { kind: "team_inspect" } as unknown as DshMemberOperation })], offset: 0, limit: 32, total: 1 })
    await expect(listDshMemberControls(session)).rejects.toThrow()
  })
  it("validates actual native operation fields, including exact SDK actor and run", () => {
    for (const value of [operation, { ...operation, mode: "fork" }, { kind: "member_message", memberId: "sdk-child", prompt: "Continue" }, { kind: "member_stop", memberId: "sdk-child", runId: "exact-run" }, { kind: "members_stop_all" }, { kind: "members_inspect" }]) expect(() => validateDshMemberOperation(value as DshMemberOperation)).not.toThrow()
    for (const value of [{ ...operation, name: "../bad" }, { ...operation, name: "Research helper" }, { ...operation, name: "lead" }, { ...operation, name: "a".repeat(33) }, { ...operation, name: "2helper" }, { ...operation, label: "" }, { ...operation, prompt: "x".repeat(16_385) }, { kind: "member_stop", memberId: "sdk-child", runId: "" }, { kind: "member_message", memberId: "", prompt: "hello" }]) expect(() => validateDshMemberOperation(value as DshMemberOperation)).toThrow()
  })
  it("uses the adapter's UTF-16 bounds before dispatching multi-byte prompts and labels", () => {
    expect(() => validateDshMemberOperation({ ...operation, label: "😀".repeat(100), prompt: "😀".repeat(8192) })).not.toThrow()
    expect(() => validateDshMemberOperation({ ...operation, label: "😀".repeat(101) })).toThrow()
    expect(() => validateDshMemberOperation({ ...operation, prompt: "😀".repeat(8193) })).toThrow()
  })
  it("captures submit owner, runtime and operation across await", async () => {
    let resolve: (value: unknown) => void = () => {}
    mocks.invoke.mockImplementation(() => new Promise(yes => { resolve = yes }))
    const capturedSession = { ...session }, capturedRuntime = { ...runtime }, mutable = structuredClone(operation)
    const pending = submitDshMemberControl(capturedSession, capturedRuntime, requestId, mutable, "generation")
    capturedSession.id = "other"; capturedRuntime.runtimeId = "other"; mutable.prompt = "Changed after dispatch"
    resolve(control())
    expect(await pending).toEqual(control())
    expect(mocks.invoke.mock.calls[0][1]).toMatchObject({ sessionId: "root", runtimeId: "runtime", operation })
  })
  it("rejects substituted submit owner, request, actor, operation and generation", async () => {
    for (const patch of [{ sessionId: "other" }, { requestId: "aaaaaaaa-2222-3333-4444-555555555555" }, { runtimeId: "other" }, { runtimeGeneration: "other" }, { operation: { kind: "member_message", memberId: "sibling", prompt: "hello" } as DshMemberOperation }]) {
      mocks.invoke.mockResolvedValue(control(patch))
      await expect(submitDshMemberControl(session, runtime, requestId, operation, "generation")).rejects.toThrow()
    }
  })
  it("keeps captured get/cancel operation identities immutable while replies are delayed", async () => {
    const original = control({ operation: { kind: "member_stop", memberId: "sdk-child", runId: "run" } })
    for (const command of [getDshMemberControl, cancelDshMemberControl]) {
      const expected = structuredClone(original)
      let resolve: (value: unknown) => void = () => {}
      mocks.invoke.mockImplementation(() => new Promise(yes => { resolve = yes }))
      const pending = command(session, requestId, expected)
      expected.operation = { kind: "members_stop_all" }
      resolve({ ...original, status: "succeeded" })
      expect((await pending).operation).toEqual(original.operation)
    }
  })
  it("rejects changed member or run on saved status/cancellation", async () => {
    const previous = control({ operation: { kind: "member_stop", memberId: "sdk-child", runId: "run" } })
    mocks.invoke.mockResolvedValue(control({ operation: { kind: "member_stop", memberId: "sdk-child", runId: "other" } }))
    await expect(getDshMemberControl(session, requestId, previous)).rejects.toThrow(/generation or operation/)
    await expect(cancelDshMemberControl(session, requestId, previous)).rejects.toThrow(/generation or operation/)
  })
  it("allows only forward evidence for the same immutable request", () => {
    const previous = control({ status: "executing" })
    expect(canAdvanceDshMemberControl(previous, control({ status: "succeeded", updatedAt: 3 }))).toBe(true)
    for (const patch of [{ status: "delivered" as const }, { runtimeGeneration: "other" }, { updatedAt: 1 }, { operation: { kind: "members_stop_all" } as DshMemberOperation }]) expect(canAdvanceDshMemberControl(previous, control(patch))).toBe(false)
    expect(canAdvanceDshMemberControl(control({ status: "succeeded" }), control({ status: "failed" }))).toBe(false)
    expect(dshMemberControlMatchesRequest(control(), { requestId, operation: { kind: "members_stop_all" } }, "runtime")).toBe(false)
  })
  it("fences older reads, other channels and A→B→A delayed responses", () => {
    const gate = createDshMemberResponseGate(), a = dshMemberViewIdentity(session, runtime)
    gate.setOwner(a)
    const old = gate.begin("saved"), latest = gate.begin("saved"), controlRequest = gate.begin("control")
    expect(gate.accepts(old)).toBe(false); expect(gate.accepts(latest)).toBe(true); expect(gate.accepts(controlRequest)).toBe(true)
    gate.setOwner("B"); gate.setOwner(a)
    expect(gate.accepts(latest)).toBe(false)
    const live = gate.begin("dispatch"); gate.invalidate(); expect(gate.accepts(live)).toBe(false)
  })
  it("does not dispatch in browser, offline or archived sessions", async () => {
    mocks.desktop = false
    await expect(listDshMembers(session)).rejects.toThrow(/Windows app/)
    mocks.desktop = true
    await expect(submitDshMemberControl(session, undefined, requestId, operation)).rejects.toThrow(/exact runtime/)
    await expect(submitDshMemberControl({ ...session, status: "archived" }, runtime, requestId, operation)).rejects.toThrow(/exact runtime/)
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
})
