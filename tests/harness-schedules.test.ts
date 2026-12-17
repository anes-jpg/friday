import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { DshSession } from "../src/lib/dsh-harness"
import { HARNESS_RUNTIME_DEFAULTS } from "../src/lib/harness-runtime-config"
const native = vi.hoisted(() => ({ desktop: true, invoke: vi.fn() }))
vi.mock("../src/lib/ipc", () => ({ get isDesktop() { return native.desktop }, invokeCommand: native.invoke }))
import { captureHarnessScheduleTarget, deleteHarnessSchedule, getHarnessScheduleHistory, harnessCleanupLabel, harnessDeliveryLabel, harnessExecutionLabel, harnessScheduleError, listHarnessSchedules, parseHarnessSchedule, parseHarnessScheduleRun, previewHarnessSchedule, readHarnessManualRequests, retainHarnessManualRequest, runHarnessSchedule, sameHarnessScheduleTarget, saveHarnessSchedule, setHarnessScheduleEnabled, settleHarnessManualRequest, stopHarnessSchedule, validateHarnessTiming, type HarnessDestination, type HarnessManualRequest, type HarnessScheduleDefinition, type HarnessScheduleRecord, type HarnessScheduleRun, type HarnessTiming } from "../src/lib/harness-schedules"

const session: DshSession = { id: "saved", sdkSessionId: "sdk-saved", projectId: "project", root: "C:/work", profile: "sdk", provider: "configured-provider", model: "exact-model", providerFingerprint: "a".repeat(64), name: "Saved work", status: "idle", createdAt: 1, updatedAt: 2, revision: 3 }
const target = { sessionId: session.id, sdkSessionId: session.sdkSessionId, context: { projectId: "project", root: "C:/work", profile: "sdk", provider: "configured-provider", model: "exact-model", providerFingerprint: "a".repeat(64) } }
const definition: HarnessScheduleDefinition = { schemaVersion: 1, title: "Review work", prompt: "  Keep this exact prompt.\n\nWith its whitespace.  ", timing: { kind: "daily", time: "09:00", time_zone: "Africa/Lagos" }, destination: { kind: "session", target }, plannerIdentity: "pinned-planner-v1", normalizedRule: { anchor: 1000 }, startWhenIdle: true, latePolicy: "coalesce" }
const schedule = (patch: Partial<HarnessScheduleRecord> = {}): HarnessScheduleRecord => ({ id: "schedule", revision: 3, definition: structuredClone(definition), destinationGeneration: 1, enabled: false, nextDueMs: 2000, lastAttemptId: null, activeAttemptId: null, floorEndMs: null, blockedCode: null, ...patch })
const manual: HarnessManualRequest = { id: "schedule", expectedRevision: 3, requestId: "manual-stable-id" }
const run = (patch: Partial<HarnessScheduleRun> = {}): HarnessScheduleRun => ({ key: { attemptId: "attempt", automationId: "schedule", definitionRevision: 3, snapshotSha256: "b".repeat(64) }, definition: structuredClone(definition), destinationGeneration: 1, trigger: { kind: "manual", request_id: manual.requestId }, acceptedAtMs: 1200, target: structuredClone(target), deliveryGroupId: null, leaseId: null, delivery: "not_submitted", turn: "queued", cleanup: "not_requested", notification: "pending", runtimeOwner: null, fridayTurnId: null, sdkMessageId: null, sdkTurn: null, stopRequestedAtMs: null, finishedAtMs: null, code: null, ...patch })
beforeEach(() => {
  vi.clearAllMocks(); native.desktop = true
  const values = new Map<string, string>()
  vi.stubGlobal("localStorage", { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key), clear: () => values.clear(), key: (index: number) => [...values.keys()][index] ?? null, get length() { return values.size } })
})
afterEach(() => vi.unstubAllGlobals())

describe("typed Harness schedule timing", () => {
  const timings: HarnessTiming[] = [
    { kind: "after", after_seconds: 30 },
    { kind: "at", at: "2026-12-03T09:00:00+01:00" },
    { kind: "at", at: { date: "2026-12-03", time: "09:00", time_zone: "Africa/Lagos" } },
    { kind: "every", every_seconds: 120 },
    { kind: "daily", time: "09:00", time_zone: "Africa/Lagos" },
    { kind: "weekly", time: "09:00", time_zone: "America/New_York", weekdays: [1, 3, 7] },
    { kind: "cron", expression: "0 9 * * 1-5", time_zone: "UTC" },
    { kind: "rrule", expression: "DTSTART;TZID=Africa/Lagos:20261203T090000\nRRULE:FREQ=DAILY;COUNT=5" },
  ]
  it.each(timings)("preserves exact %s timing in the read-only native preview", async timing => {
    native.invoke.mockResolvedValue({ referenceTimeMs: 1000, plannerIdentity: "pinned", normalizedRule: {}, occurrences: [{ atMs: 2000, local: "Local date", utc: "UTC date" }], timeZone: "Africa/Lagos", exhausted: false })
    const result = await previewHarnessSchedule(timing, 1000)
    expect(result.referenceTimeMs).toBe(1000)
    expect(native.invoke).toHaveBeenCalledExactlyOnceWith("harness_schedule_preview", { request: { timing, referenceTimeMs: 1000, count: 5 } })
  })
  it("rejects non-five-field cron, zero/unsafe intervals, missing local zones and invalid weekdays before IPC", async () => {
    const invalid = [{ kind: "cron", expression: "0 0 9 * * *", time_zone: "UTC" }, { kind: "cron", expression: "@daily", time_zone: "UTC" }, { kind: "after", after_seconds: 0 }, { kind: "every", every_seconds: 1.1 }, { kind: "every", every_seconds: Number.MAX_SAFE_INTEGER + 1 }, { kind: "weekly", time: "09:00", time_zone: "UTC", weekdays: [0, 1] }, { kind: "weekly", time: "09:00", time_zone: "UTC", weekdays: [1, 1] }, { kind: "weekly", time: "09:00", time_zone: "UTC", weekdays: [] }, { kind: "daily", time: "09:00", time_zone: "" }, { kind: "at", at: "2026-12-03T09:00" }]
    for (const value of invalid) expect(() => validateHarnessTiming(value as HarnessTiming)).toThrow()
    await expect(previewHarnessSchedule(timings[0], 1000, 11)).rejects.toThrow()
    expect(native.invoke).not.toHaveBeenCalled()
  })
  it("rejects substituted reference time, malformed or out-of-order preview results", async () => {
    const response = { referenceTimeMs: 1000, plannerIdentity: "pinned", normalizedRule: {}, occurrences: [{ atMs: 2000, local: "local", utc: "utc" }], timeZone: "UTC", exhausted: false }
    for (const patch of [{ referenceTimeMs: 1001 }, { occurrences: [{ atMs: 999, local: "local", utc: "utc" }] }, { occurrences: [{ atMs: 3000, local: "local", utc: "utc" }, { atMs: 2000, local: "local", utc: "utc" }] }, { plannerIdentity: "" }, { occurrences: [{ atMs: 2000, local: "", utc: "utc" }] }]) {
      native.invoke.mockResolvedValue({ ...response, ...patch }); await expect(previewHarnessSchedule(timings[0], 1000)).rejects.toThrow()
    }
  })
})

describe("captured destinations and revision-bound writes", () => {
  it("captures custom working limits by value and refuses changed or corrupt policies", async () => {
    const runtimeConfig = { ...HARNESS_RUNTIME_DEFAULTS, contextWindowTokens: 65_536 }
    const captured = captureHarnessScheduleTarget({ ...session, runtimeConfig })
    runtimeConfig.contextWindowTokens = 131_072
    expect(captured.context.runtimeConfig?.contextWindowTokens).toBe(65_536)
    expect(sameHarnessScheduleTarget(captured, { ...captured, context: { ...captured.context, runtimeConfig } })).toBe(false)
    expect(sameHarnessScheduleTarget(captured, target)).toBe(false)
    expect(() => captureHarnessScheduleTarget({ ...session, runtimeConfig: { ...HARNESS_RUNTIME_DEFAULTS } })).toThrow(/not canonical/)
    expect(() => captureHarnessScheduleTarget({ ...session, runtimeConfig: { ...runtimeConfig, maxOutputTokens: 257 } })).toThrow()
    for (const kind of ["session", "new_once", "new"] as const) {
      const destination: HarnessDestination = kind === "session" ? { kind, target: captured } : { kind, create: { context: captured.context, agentPreset: null } }
      const input = { id: "schedule", expectedRevision: 3, title: definition.title, prompt: definition.prompt, timing: structuredClone(definition.timing), destination, enabled: false, startWhenIdle: true, referenceTimeMs: 1000 }
      native.invoke.mockResolvedValue(schedule({ revision: 4, definition: { ...definition, destination } }))
      await saveHarnessSchedule(input)
      expect(native.invoke).toHaveBeenLastCalledWith("harness_schedule_save", { request: input })
    }
    const malformed = { ...structuredClone(target), context: { ...target.context, runtimeConfig: { ...HARNESS_RUNTIME_DEFAULTS, maxOutputTokens: 257 } } }
    expect(() => parseHarnessSchedule(schedule({ definition: { ...definition, destination: { kind: "session", target: malformed } } }))).toThrow()
  })
  it("captures native and SDK identities without retaining mutable selection", () => {
    const mutable = { ...session }, captured = captureHarnessScheduleTarget(mutable)
    mutable.id = "other"; mutable.root = "C:/other"; mutable.model = "other-model"
    expect(captured).toEqual(target)
    for (const patch of [{ status: "archived" as const }, { providerFingerprint: null }, { providerFingerprint: "fake" }, { root: null }]) expect(() => captureHarnessScheduleTarget({ ...session, ...patch })).toThrow()
    expect(sameHarnessScheduleTarget(target, { ...target, sdkSessionId: "different" })).toBe(false)
    expect(sameHarnessScheduleTarget(target, { ...target, context: { ...target.context, root: "C:/other" } })).toBe(false)
  })
  it.each(["session", "new_once", "new"] as const)("saves %s with exact prompt, context and requested preset", async kind => {
    const destination: HarnessDestination = kind === "session" ? { kind, target: structuredClone(target) } : { kind, create: { context: structuredClone(target.context), agentPreset: "exact-requested-preset" } }
    const input = { id: "schedule", expectedRevision: 3, title: definition.title, prompt: definition.prompt, timing: structuredClone(definition.timing), destination, enabled: false, startWhenIdle: true, referenceTimeMs: 1000 }
    native.invoke.mockResolvedValue(schedule({ revision: 4, definition: { ...structuredClone(definition), destination } }))
    await saveHarnessSchedule(input)
    expect(native.invoke).toHaveBeenCalledWith("harness_schedule_save", { request: input })
    expect(input.prompt).toBe("  Keep this exact prompt.\n\nWith its whitespace.  ")
  })
  it("takes an immutable save snapshot across an await", async () => {
    const destination: HarnessDestination = { kind: "new_once", create: { context: structuredClone(target.context), agentPreset: "requested" } }
    const input = { id: "schedule", expectedRevision: 3, title: definition.title, prompt: definition.prompt, timing: structuredClone(definition.timing), destination, enabled: true, startWhenIdle: true, referenceTimeMs: 1000 }
    let resolve: (value: unknown) => void = () => {}
    native.invoke.mockImplementation(() => new Promise(yes => { resolve = yes }))
    const pending = saveHarnessSchedule(input)
    input.prompt = "redirected"; destination.create.context.root = "C:/redirected"; destination.create.agentPreset = "other"
    resolve(schedule({ revision: 4 }))
    await pending
    expect(native.invoke.mock.calls[0][1].request).toMatchObject({ prompt: definition.prompt, destination: { create: { context: { root: "C:/work" }, agentPreset: "requested" } } })
  })
  it("binds pause and delete to captured revisions, and rejects mismatched acknowledgements", async () => {
    native.invoke.mockResolvedValue(schedule({ revision: 4, enabled: true }))
    await setHarnessScheduleEnabled(schedule(), true)
    expect(native.invoke).toHaveBeenLastCalledWith("harness_schedule_set_enabled", { id: "schedule", expectedRevision: 3, enabled: true })
    native.invoke.mockResolvedValue({ deleted: true }); await deleteHarnessSchedule(schedule())
    expect(native.invoke).toHaveBeenLastCalledWith("harness_schedule_delete", { id: "schedule", expectedRevision: 3 })
    native.invoke.mockResolvedValue(schedule({ id: "other", revision: 4, enabled: true })); await expect(setHarnessScheduleEnabled(schedule(), true)).rejects.toThrow()
    native.invoke.mockResolvedValue({ deleted: false }); await expect(deleteHarnessSchedule(schedule())).rejects.toThrow(/not confirmed/)
  })
  it("rejects missing native DTO fields, unsupported versions, corrupt presets and duplicate list identities", async () => {
    for (const value of [schedule({ revision: -1 }), schedule({ definition: { ...definition, schemaVersion: 2 } as unknown as HarnessScheduleDefinition }), schedule({ definition: { ...definition, destination: { kind: "new", create: { context: target.context, agentPreset: "" } } } }), { ...schedule(), floorEndMs: undefined }]) expect(() => parseHarnessSchedule(value)).toThrow()
    native.invoke.mockResolvedValue([schedule(), schedule()]); await expect(listHarnessSchedules()).rejects.toThrow()
  })
})

describe("manual occurrence identity and uncertain transport", () => {
  it("keeps the same request and original revision across uncertain delivery and explicit check", async () => {
    retainHarnessManualRequest(manual)
    native.invoke.mockRejectedValue(new Error("transport closed"))
    await expect(runHarnessSchedule(manual)).rejects.toThrow("transport closed")
    expect(readHarnessManualRequests()).toEqual([manual])
    expect(() => retainHarnessManualRequest({ ...manual, requestId: "fresh-id" })).toThrow(/already has/)
    native.invoke.mockResolvedValue({ runs: [run()], duplicate: true })
    const receipt = await runHarnessSchedule(readHarnessManualRequests()[0])
    expect(receipt.duplicate).toBe(true)
    expect(native.invoke.mock.calls[0][1]).toEqual(native.invoke.mock.calls[1][1])
    expect(native.invoke).toHaveBeenLastCalledWith("harness_schedule_run", manual)
    expect(native.invoke.mock.calls.some(call => call[0] === "harness_schedule_set_enabled")).toBe(false)
    settleHarnessManualRequest(manual); expect(readHarnessManualRequests()).toEqual([])
  })
  it("retains an uncertain request if a reply substitutes its request or revision", async () => {
    retainHarnessManualRequest(manual)
    for (const value of [run({ trigger: { kind: "manual", request_id: "other" } }), run({ key: { ...run().key, definitionRevision: 4 } })]) {
      native.invoke.mockResolvedValue({ runs: [value], duplicate: false }); await expect(runHarnessSchedule(manual)).rejects.toThrow(/does not match/)
      expect(readHarnessManualRequests()).toEqual([manual])
    }
  })
  it("does not overwrite a newer retained request when settling an older identity", () => {
    retainHarnessManualRequest(manual); settleHarnessManualRequest({ ...manual, requestId: "older-id" }); expect(readHarnessManualRequests()).toEqual([manual])
  })
  it("blocks a fresh submission when retained storage is corrupt or unavailable", () => {
    localStorage.setItem("friday-harness-schedule-pending-v1", "corrupt")
    expect(() => retainHarnessManualRequest(manual)).toThrow(/unreadable/)
    localStorage.setItem("friday-harness-schedule-pending-v1", JSON.stringify([{ id: "schedule", requestId: "missing-revision" }]))
    expect(() => retainHarnessManualRequest(manual)).toThrow(/invalid/)
    vi.stubGlobal("localStorage", undefined); expect(() => retainHarnessManualRequest(manual)).toThrow(/unavailable/)
  })
})

describe("immutable occurrence history and separate phases", () => {
  it("reads retained history with its exact schedule and cursor", async () => {
    native.invoke.mockResolvedValue({ items: [run()], next: { acceptedAtMs: 1200, attemptId: "attempt" }, earlierRecordsUnavailable: false, earlierRecordsPruned: true })
    expect((await getHarnessScheduleHistory("schedule")).earlierRecordsPruned).toBe(true)
    expect(native.invoke).toHaveBeenLastCalledWith("harness_schedule_history", { query: { automationId: "schedule", limit: 32, before: null } })
    native.invoke.mockResolvedValue({ items: [run({ key: { ...run().key, automationId: "foreign" } })], next: null, earlierRecordsUnavailable: false, earlierRecordsPruned: false })
    await expect(getHarnessScheduleHistory("schedule")).rejects.toThrow()
  })
  it("keeps completed execution, uncertain delivery and unconfirmed cleanup independent", () => {
    const saved = parseHarnessScheduleRun(run({ turn: "completed", delivery: "uncertain", cleanup: "unconfirmed", finishedAtMs: 2000 }))
    expect(harnessExecutionLabel(saved)).toBe("AI turn completed")
    expect(harnessDeliveryLabel(saved)).toContain("uncertain")
    expect(harnessCleanupLabel(saved)).toBe("Cleanup unconfirmed")
    expect(() => parseHarnessScheduleRun(run({ turn: "success" as unknown as "completed" }))).toThrow()
  })
  it("supports scheduled coalescing evidence separately from a manual request", () => {
    const saved = parseHarnessScheduleRun(run({ trigger: { kind: "scheduled", decision: { originalDueMs: 1000, occurrenceAtMs: 2000, nextDueMs: 3000, coalescedCount: 4 } } }))
    expect(saved.trigger).toMatchObject({ kind: "scheduled", decision: { coalescedCount: 4 } })
  })
  it("retains an unknown skipped-time count without treating it as zero", () => {
    const scheduled = run({ trigger: { kind: "scheduled", decision: { originalDueMs: 1000, occurrenceAtMs: 2000, nextDueMs: 3000, coalescedCount: null } } })
    expect(parseHarnessScheduleRun(scheduled).trigger).toMatchObject({ decision: { coalescedCount: null } })
    for (const coalescedCount of [undefined, -1, 1.5]) expect(() => parseHarnessScheduleRun({ ...scheduled, trigger: { kind: "scheduled", decision: { ...scheduled.trigger.kind === "scheduled" ? scheduled.trigger.decision : {}, coalescedCount } } })).toThrow()
  })
  it("sends the exact attempt key to Stop and accepts only matching public receipts", async () => {
    native.invoke.mockResolvedValue({ attempts: [run().key], runtimeWide: true, cleanup: "joining", code: null })
    expect(await stopHarnessSchedule(run().key)).toMatchObject({ runtimeWide: true, cleanup: "joining" })
    expect(native.invoke).toHaveBeenLastCalledWith("harness_schedule_stop", { key: run().key })
    native.invoke.mockResolvedValue({ attempts: [{ ...run().key, snapshotSha256: "c".repeat(64) }], runtimeWide: true, cleanup: "joined" })
    await expect(stopHarnessSchedule(run().key)).rejects.toThrow()
  })
  it("reports an unavailable native backend without fabricating a browser schedule", async () => {
    expect(harnessScheduleError("unknown command harness_schedule_list")).toContain("unavailable in this app version")
    native.desktop = false
    await expect(listHarnessSchedules()).rejects.toThrow(/Windows app/)
    await expect(previewHarnessSchedule(definition.timing, 1000)).rejects.toThrow(/Windows app/)
    await expect(runHarnessSchedule(manual)).rejects.toThrow(/Windows app/)
    await expect(getHarnessScheduleHistory("schedule")).rejects.toThrow(/Windows app/)
    expect(native.invoke).not.toHaveBeenCalled()
  })
})
