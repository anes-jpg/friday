import { beforeEach, describe, expect, it, vi } from "vitest"
import type { DshSession, DshStatus } from "../src/lib/dsh-harness"
import type { DshTeamControlRecord, DshTeamOperation, DshTeamSnapshot, DshTeamTask } from "../src/lib/dsh-team"

const mocks = vi.hoisted(() => ({ desktop: true, invoke: vi.fn() }))
vi.mock("../src/lib/ipc", () => ({ get isDesktop() { return mocks.desktop }, invokeCommand: mocks.invoke }))
import { canAdvanceDshTeamControl, canChangeDshTeam, canControlDshTeam, cancelDshTeamControl, createDshTeamResponseGate, dshTeamLines, dshTeamOperationLabel, dshTeamViewIdentity, getDshTeamControl, getDshTeamSnapshot, isDshTeamControlTerminal, isDshTeamPersistenceUncertain, listDshTeamControls, submitDshTeamControl, validateDshTeamOperation } from "../src/lib/dsh-team"

const session: DshSession = { id: "session-a", sdkSessionId: "sdk-a", projectId: "project-a", root: "C:/work/a", profile: "sdk", provider: "provider-a", model: "exact-model", name: "Work", status: "running", createdAt: 1, updatedAt: 1, revision: 1 }
const runtime: DshStatus = { runtimeId: "runtime-a", running: true, initialized: true, profile: "sdk", providerId: "provider-a", model: "exact-model", cwd: session.root, pendingRequests: 0, diagnostics: [], eventCount: 0 }
const requestId = "27627d4f-c3b1-41f7-8143-371c7b2165ac"
const task = (index = 1): DshTeamTask => ({ id: `task-${index}`, revision: 1, subject: `Task ${index}`, description: "Saved work", status: "pending", blockedBy: [], writeScopes: [], ready: true, writeScopeWarnings: [] })
const snapshot = (overrides: Partial<DshTeamSnapshot> = {}): DshTeamSnapshot => ({ sessionId: session.id, projectId: session.projectId, runtimeId: runtime.runtimeId, runtimeGeneration: "generation-a", revision: 3, enabled: true, tasks: [task()], updatedAt: 1, stale: false, reconcileRequired: false, offset: 0, limit: 32, total: 1, ...overrides })
const record = (overrides: Partial<DshTeamControlRecord> = {}): DshTeamControlRecord => ({ requestId, sessionId: session.id, projectId: session.projectId, sdkSessionId: session.sdkSessionId, runtimeId: "runtime-a", runtimeGeneration: "generation-a", operation: { kind: "team_inspect" }, status: "queued", createdAt: 1, updatedAt: 2, result: null, error: null, errorCode: null, ...overrides })
beforeEach(() => { vi.clearAllMocks(); mocks.desktop = true })

describe("owned team board client", () => {
  it("reads saved board without requiring a connected runtime", async () => {
    mocks.invoke.mockResolvedValue(snapshot({ stale: true }))
    expect((await getDshTeamSnapshot(session)).tasks).toEqual([task()])
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_team_snapshot", { sessionId: session.id, projectId: session.projectId, offset: 0, limit: 32 })
  })
  it("aggregates bounded consistent snapshot pages", async () => {
    const tasks = Array.from({ length: 35 }, (_, index) => task(index))
    mocks.invoke.mockResolvedValueOnce(snapshot({ tasks: tasks.slice(0, 32), total: 35 })).mockResolvedValueOnce(snapshot({ offset: 32, tasks: tasks.slice(32), total: 35 }))
    expect((await getDshTeamSnapshot(session)).tasks).toEqual(tasks)
    expect(mocks.invoke.mock.calls.map(call => call[1].offset)).toEqual([0, 32])
  })
  it("restarts snapshot paging after a revision or runtime-generation change", async () => {
    const tasks = Array.from({ length: 33 }, (_, index) => task(index))
    mocks.invoke.mockResolvedValueOnce(snapshot({ tasks: tasks.slice(0, 32), total: 33 }))
      .mockResolvedValueOnce(snapshot({ revision: 4, offset: 32, tasks: tasks.slice(32), total: 33 }))
      .mockResolvedValueOnce(snapshot({ revision: 4, runtimeGeneration: "new-generation" }))
    expect((await getDshTeamSnapshot(session)).revision).toBe(4)
    expect(mocks.invoke.mock.calls.map(call => call[1].offset)).toEqual([0, 32, 0])
  })
  it("refuses an endlessly changing board after three bounded attempts", async () => {
    const tasks = Array.from({ length: 33 }, (_, index) => task(index))
    mocks.invoke.mockImplementation((_command, args) => Promise.resolve(snapshot({ offset: args.offset, tasks: args.offset ? tasks.slice(32) : tasks.slice(0, 32), total: 33, runtimeGeneration: args.offset ? "changed" : "original" })))
    await expect(getDshTeamSnapshot(session)).rejects.toThrow(/changed while loading/)
    expect(mocks.invoke).toHaveBeenCalledTimes(6)
  })
  it("rejects foreign, incomplete, duplicate and malformed snapshot pages", async () => {
    for (const value of [snapshot({ sessionId: "foreign" }), snapshot({ projectId: null }), snapshot({ total: 2 }), snapshot({ tasks: [task(), task()], total: 2 }), snapshot({ tasks: [{ ...task(), revision: 0 }] }), snapshot({ tasks: [{ ...task(), status: "running" as DshTeamTask["status"] }] }), snapshot({ total: 257 })]) {
      mocks.invoke.mockResolvedValue(value)
      await expect(getDshTeamSnapshot(session)).rejects.toThrow()
    }
  })
  it("reads bounded saved history and validates SDK ownership", async () => {
    mocks.invoke.mockResolvedValue({ items: [record()], offset: 0, limit: 32, total: 1 })
    expect((await listDshTeamControls(session)).items).toHaveLength(1)
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_control_list", { sessionId: session.id, projectId: session.projectId, offset: 0, limit: 32 })
    mocks.invoke.mockResolvedValue({ items: [record({ sdkSessionId: "foreign" })], offset: 0, limit: 32, total: 1 })
    await expect(listDshTeamControls(session)).rejects.toThrow(/another session/)
  })
  it("gets and cancels only the exact request without minting another operation", async () => {
    mocks.invoke.mockResolvedValue(record())
    await getDshTeamControl(session, requestId)
    expect(mocks.invoke).toHaveBeenLastCalledWith("dsh_control_get", { sessionId: session.id, projectId: session.projectId, requestId })
    await cancelDshTeamControl(session, requestId, record())
    expect(mocks.invoke).toHaveBeenLastCalledWith("dsh_control_cancel", { sessionId: session.id, projectId: session.projectId, requestId })
  })
  it("rejects a changed request ID, operation, runtime or generation on polling and cancellation", async () => {
    for (const value of [record({ requestId: "other" }), record({ runtimeId: "other" }), record({ runtimeGeneration: "other" }), record({ operation: { kind: "team_set_enabled", enabled: true } })]) {
      mocks.invoke.mockResolvedValue(value)
      await expect(getDshTeamControl(session, requestId, record())).rejects.toThrow()
      await expect(cancelDshTeamControl(session, requestId, record())).rejects.toThrow()
    }
  })
  it("submits exact request identity, runtime, operation and expected task revision", async () => {
    const operation: DshTeamOperation = { kind: "team_update_task", taskId: "task-1", expectedRevision: 7, action: "set_dependencies", blockedBy: ["task-2"] }
    mocks.invoke.mockResolvedValue(record({ operation }))
    await submitDshTeamControl(session, runtime, requestId, operation)
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_control_submit", { sessionId: session.id, projectId: session.projectId, runtimeId: "runtime-a", requestId, operation })
  })
  it("captures dispatch runtime and operation before awaiting a receipt", async () => {
    const currentRuntime = { ...runtime }
    const operation: DshTeamOperation = { kind: "team_update_task", taskId: "task-1", expectedRevision: 7, action: "set_dependencies", blockedBy: ["task-2"] }
    const exactOperation = structuredClone(operation)
    mocks.invoke.mockImplementationOnce(() => {
      currentRuntime.runtimeId = "replacement-runtime"
      operation.blockedBy.push("changed-after-dispatch")
      return Promise.resolve(record({ operation: exactOperation }))
    })
    expect((await submitDshTeamControl(session, currentRuntime, requestId, operation, "generation-a")).runtimeId).toBe("runtime-a")
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_control_submit", { sessionId: session.id, projectId: session.projectId, runtimeId: "runtime-a", requestId, operation: exactOperation })
  })
  it("rejects a receipt from a replacement generation after task admission", async () => {
    const operation: DshTeamOperation = { kind: "team_update_task", taskId: "task-1", expectedRevision: 7, action: "claim" }
    mocks.invoke.mockResolvedValue(record({ runtimeGeneration: "replacement-generation", operation }))
    await expect(submitDshTeamControl(session, runtime, requestId, operation, "generation-a")).rejects.toThrow(/another runtime generation or operation/)
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
  })
  it("does not mistake queued acceptance or reconciliation for completion", () => {
    for (const status of ["queued", "delivered", "executing"] as const) expect(isDshTeamControlTerminal(record({ status }))).toBe(false)
    for (const status of ["succeeded", "failed", "cancelled", "interrupted", "reconcile_required"] as const) expect(isDshTeamControlTerminal(record({ status }))).toBe(true)
    expect(isDshTeamPersistenceUncertain(record({ status: "reconcile_required" }))).toBe(true)
    expect(isDshTeamPersistenceUncertain(record({ status: "failed", errorCode: "TEAM_TASK_PERSISTENCE_UNCONFIRMED" }))).toBe(true)
    expect(isDshTeamPersistenceUncertain(record({ status: "succeeded" }))).toBe(false)
  })
  it("never fabricates browser data or dispatches without the exact live runtime", async () => {
    mocks.desktop = false
    await expect(getDshTeamSnapshot(session)).rejects.toThrow(/Windows app/)
    await expect(listDshTeamControls(session)).rejects.toThrow(/Windows app/)
    await expect(submitDshTeamControl(session, runtime, requestId, { kind: "team_inspect" })).rejects.toThrow(/Windows app/)
    mocks.desktop = true
    for (const value of [undefined, { ...runtime, runtimeId: null }, { ...runtime, initialized: false }, { ...runtime, running: false }, { ...runtime, model: "other" }, { ...runtime, providerId: "other" }, { ...runtime, profile: "other" }]) await expect(submitDshTeamControl(session, value, requestId, { kind: "team_inspect" })).rejects.toThrow(/exact runtime/)
    await expect(submitDshTeamControl({ ...session, status: "archived" }, runtime, requestId, { kind: "team_inspect" })).rejects.toThrow(/exact runtime/)
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
  it("keeps disabled, stale, uncertain and earlier-runtime boards read-only", () => {
    expect(canChangeDshTeam(snapshot(), session, runtime)).toBe(true)
    for (const value of [null, snapshot({ stale: true }), snapshot({ reconcileRequired: true }), snapshot({ runtimeId: "earlier" }), snapshot({ enabled: false }), snapshot({ sessionId: "other" })]) expect(canChangeDshTeam(value, session, runtime)).toBe(false)
    expect(canChangeDshTeam(snapshot({ enabled: false }), session, runtime, false)).toBe(true)
    expect(canControlDshTeam(session, undefined)).toBe(false)
  })
  it("checks original UUID and rejects a mismatched submit receipt", async () => {
    await expect(submitDshTeamControl(session, runtime, "not-a-uuid", { kind: "team_inspect" })).rejects.toThrow(/original request ID/)
    expect(mocks.invoke).not.toHaveBeenCalled()
    for (const value of [record({ runtimeId: "other" }), record({ operation: { kind: "team_set_enabled", enabled: true } })]) {
      mocks.invoke.mockResolvedValue(value)
      await expect(submitDshTeamControl(session, runtime, requestId, { kind: "team_inspect" })).rejects.toThrow(/another runtime generation or operation/)
    }
  })
})

describe("team operation and response safeguards", () => {
  it("validates every exact supported operation without a fabricated teammate launch", () => {
    const base = { kind: "team_update_task" as const, taskId: "task-1", expectedRevision: 3 }
    const operations: DshTeamOperation[] = [{ kind: "team_inspect" }, { kind: "team_set_enabled", enabled: false }, { kind: "team_create_task", subject: "Plan", description: "Read the brief", blockedBy: [], writeScopes: [] }, ...(["claim", "release", "complete", "reopen", "delete"] as const).map(action => ({ ...base, action })), { ...base, action: "edit", subject: "Updated" }, { ...base, action: "set_dependencies", blockedBy: [] }, { ...base, action: "reassign", owner: session.sdkSessionId }, { ...base, action: "reassign" }]
    for (const value of operations) { expect(() => validateDshTeamOperation(value)).not.toThrow(); expect(dshTeamOperationLabel(value)).toBeTruthy() }
  })
  it("rejects empty text, oversized values, missing revisions and unknown actions", () => {
    const create = { kind: "team_create_task", subject: "Plan", description: "Read", blockedBy: [], writeScopes: [] }
    for (const value of [{ ...create, subject: " " }, { ...create, subject: "x".repeat(201) }, { ...create, description: "" }, { ...create, description: "x".repeat(16385) }, { kind: "team_update_task", taskId: "task", action: "complete", expectedRevision: 0 }, { kind: "team_update_task", taskId: "task", action: "edit", expectedRevision: 1 }, { kind: "spawn_teammate" }]) expect(() => validateDshTeamOperation(value as DshTeamOperation)).toThrow()
  })
  it("uses root, provider, SDK and runtime ownership in view identity", () => {
    const identity = dshTeamViewIdentity(session, runtime)
    for (const changed of [{ ...session, id: "other" }, { ...session, sdkSessionId: "other" }, { ...session, projectId: "other" }, { ...session, root: "C:/other" }, { ...session, provider: "other" }, { ...session, status: "archived" as const }]) expect(dshTeamViewIdentity(changed, runtime)).not.toBe(identity)
    expect(dshTeamViewIdentity(session, { ...runtime, runtimeId: "new" })).not.toBe(identity)
    expect(dshTeamViewIdentity(session, { ...runtime, cwd: "C:/other" })).not.toBe(identity)
  })
  it("invalidates late responses after A→B→A, root/runtime replacement and unmount", () => {
    const gate = createDshTeamResponseGate()
    gate.setOwner("A")
    const earlier = gate.begin("saved"), control = gate.begin("control")
    expect(gate.accepts(earlier)).toBe(true)
    expect(gate.accepts(control)).toBe(true)
    gate.begin("saved")
    expect(gate.accepts(earlier)).toBe(false)
    expect(gate.accepts(control)).toBe(true)
    gate.setOwner("B"); gate.setOwner("A")
    expect(gate.accepts(control)).toBe(false)
    const current = gate.begin("control")
    gate.invalidate()
    expect(gate.accepts(current)).toBe(false)
  })
  it("normalizes advisory scope lines without interpreting or granting them", () => {
    expect(dshTeamLines(" src/components\r\ndocs\n\nsrc/components\n ../outside ")).toEqual(["src/components", "docs", "../outside"])
  })
  it("does not regress newer control evidence when a delayed admission receipt arrives", () => {
    const executing = record({ status: "executing", updatedAt: 5 })
    expect(canAdvanceDshTeamControl(record(), executing)).toBe(true)
    expect(canAdvanceDshTeamControl(executing, record({ updatedAt: 6 }))).toBe(false)
    expect(canAdvanceDshTeamControl(executing, record({ status: "succeeded", updatedAt: 4 }))).toBe(false)
    expect(canAdvanceDshTeamControl(executing, record({ status: "succeeded", updatedAt: 5 }))).toBe(true)
    expect(canAdvanceDshTeamControl(record({ status: "succeeded" }), record())).toBe(false)
    for (const changed of [record({ requestId: "other" }), record({ runtimeGeneration: "other" }), record({ operation: { kind: "team_set_enabled", enabled: false } })]) expect(canAdvanceDshTeamControl(record(), changed)).toBe(false)
  })
})
