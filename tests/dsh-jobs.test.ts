import { beforeEach, describe, expect, it, vi } from "vitest"
import type { DshSession, DshStatus } from "../src/lib/dsh-harness"
import type { DshHostAction } from "../src/lib/dsh-host-actions"
import type { DshJob, DshJobOutput, DshJobPage } from "../src/lib/dsh-jobs"

const mocks = vi.hoisted(() => ({ desktop: true, invoke: vi.fn() }))
vi.mock("../src/lib/ipc", () => ({ get isDesktop() { return mocks.desktop }, invokeCommand: mocks.invoke }))
import { DSH_JOB_VIEW_BYTES, appendDshJobOutput, canAdvanceDshJob, canStopDshJob, createDshJobOutputBuffer, createDshJobsResponseGate, dshJobActionAnchor, dshJobStatusLabel, dshJobsViewIdentity, isDshJobConnected, isDshJobSettled, isDshJobTerminal, listDshJobs, readDshJobOutput, stopDshJob } from "../src/lib/dsh-jobs"

const session: DshSession = { id: "session-a", sdkSessionId: "sdk-a", projectId: "project-a", root: "C:/work/a", profile: "sdk", provider: "provider-a", model: "exact-model", name: "Project", status: "running", createdAt: 1, updatedAt: 1, revision: 1 }
const runtime: DshStatus = { runtimeId: "runtime-a", running: true, initialized: true, profile: "sdk", providerId: "provider-a", model: "exact-model", cwd: session.root, pendingRequests: 0, diagnostics: [], eventCount: 0 }
const action = (overrides: Partial<DshHostAction> = {}): DshHostAction => ({ id: "action-a", runtimeId: "runtime-a", sessionId: session.id, sdkSessionId: session.sdkSessionId, callId: "call-a", requestId: "request-a", threadId: "thread-a", projectId: session.projectId, root: session.root || "", providerProfileId: session.provider, providerFingerprint: "fingerprint-a", tool: "shell.run", args: { command: "pnpm build" }, status: "running", runId: "run-a", plan: null, result: null, error: null, createdAt: 1, updatedAt: 2, ...overrides })
const job = (overrides: Partial<DshJob> = {}): DshJob => ({ id: "job-a", label: "Build project", status: "running", action: action(), runtimeGeneration: "generation-a", upstreamJobId: "upstream-a", pid: 100, spawnAttempted: true, startIntentAt: 1, startedAt: 2, joinedAt: null, stopRequestedAt: null, outputStart: 0, outputEnd: 5, result: null, error: null, ...overrides })
const page = (overrides: Partial<DshJobPage> = {}): DshJobPage => ({ items: [job()], offset: 0, limit: 32, total: 1, ...overrides })
const output = (overrides: Partial<DshJobOutput> = {}): DshJobOutput => ({ job: job(), after: 0, next: 5, availableFrom: 0, end: 5, gap: null, chunks: [{ start: 0, end: 5, channel: "stdout", text: "hello", lossy: false }], hasMore: false, ...overrides })
beforeEach(() => { vi.clearAllMocks(); mocks.desktop = true })

describe("owned background job client", () => {
  it("reads saved jobs without a live runtime and sends the exact captured owner", async () => {
    mocks.invoke.mockResolvedValue(page())
    expect((await listDshJobs(session)).items[0].id).toBe("job-a")
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_jobs_list", { sessionId: "session-a", projectId: "project-a", offset: 0, limit: 32 })
  })
  it("uses bounded independent saved pages without inventing an aggregate snapshot", async () => {
    mocks.invoke.mockResolvedValue(page({ offset: 32, total: 33 }))
    expect((await listDshJobs(session, 32)).offset).toBe(32)
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_jobs_list", { sessionId: "session-a", projectId: "project-a", offset: 32, limit: 32 })
    await expect(listDshJobs(session, -1)).rejects.toThrow(/range/)
    await expect(listDshJobs(session, 100_001)).rejects.toThrow(/range/)
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
  })
  it("rejects foreign session, project and SDK evidence", async () => {
    for (const changed of [{ sessionId: "other" }, { projectId: null }, { sdkSessionId: "other" }]) {
      mocks.invoke.mockResolvedValue(page({ items: [job({ action: action(changed) })] }))
      await expect(listDshJobs(session)).rejects.toThrow(/another Harness session/)
    }
  })
  it("rejects malformed, duplicate and incomplete saved pages", async () => {
    for (const value of [page({ items: [job(), job()], total: 2 }), page({ offset: 32 }), page({ limit: 100 }), page({ total: 0 }), page({ items: [job({ outputStart: 10 })] }), page({ items: [job({ status: "killed" as DshJob["status"] })] })]) {
      mocks.invoke.mockResolvedValue(value)
      await expect(listDshJobs(session)).rejects.toThrow()
    }
  })
  it("does not fabricate jobs or dispatch mutations in browser preview", async () => {
    mocks.desktop = false
    await expect(listDshJobs(session)).rejects.toThrow(/Windows app/)
    await expect(readDshJobOutput(session, job(), 0)).rejects.toThrow(/Windows app/)
    await expect(stopDshJob(session, job())).rejects.toThrow(/Windows app/)
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
  it("requires an explicit boolean process-start gate and rejects contradictory no-start evidence", async () => {
    for (const spawnAttempted of [undefined, null, "true", 1]) {
      mocks.invoke.mockResolvedValue({ ...page(), items: [{ ...job(), spawnAttempted }] })
      await expect(listDshJobs(session)).rejects.toThrow(/invalid job/)
    }
    mocks.invoke.mockResolvedValue(page({ items: [job({ spawnAttempted: false })] }))
    await expect(listDshJobs(session)).rejects.toThrow(/invalid job/)
    const neverStarted = job({ status: "cancelled", spawnAttempted: false, pid: null, startedAt: null, joinedAt: null, outputEnd: 0 })
    mocks.invoke.mockResolvedValue(page({ items: [neverStarted] }))
    expect((await listDshJobs(session)).items[0].spawnAttempted).toBe(false)
  })
  it("reads with a job-specific non-consuming absolute byte cursor", async () => {
    mocks.invoke.mockResolvedValue(output())
    expect((await readDshJobOutput(session, job(), 0)).next).toBe(5)
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_job_read", { sessionId: "session-a", projectId: "project-a", jobId: "job-a", after: 0, limit: 32_768 })
  })
  it("rejects changed job, action, command, run or runtime generation on output", async () => {
    for (const changed of [job({ id: "other" }), job({ runtimeGeneration: "other" }), job({ action: action({ id: "other" }) }), job({ action: action({ runtimeId: "other" }) }), job({ action: action({ runId: "other" }) }), job({ action: action({ args: { command: "other" } }) })]) {
      mocks.invoke.mockResolvedValue(output({ job: changed }))
      await expect(readDshJobOutput(session, job(), 0)).rejects.toThrow(/captured action or runtime generation/)
    }
  })
  it("validates text with UTF-8 byte lengths rather than JavaScript character count", async () => {
    const text = "Aé😀", bytes = new TextEncoder().encode(text).length
    mocks.invoke.mockResolvedValue(output({ job: job({ outputEnd: bytes }), next: bytes, end: bytes, chunks: [{ start: 0, end: bytes, text, channel: "stderr", lossy: true }] }))
    const result = await readDshJobOutput(session, job(), 0)
    expect(result.next).toBe(7)
    expect(result.chunks[0]).toMatchObject({ text: "Aé😀", channel: "stderr", lossy: true })
  })
  it("preserves an explicit native retention gap", async () => {
    mocks.invoke.mockResolvedValue(output({ job: job({ outputStart: 12, outputEnd: 17 }), next: 17, availableFrom: 12, end: 17, gap: { from: 0, to: 12, reason: "retention" }, chunks: [{ start: 12, end: 17, text: "hello", channel: "stdout", lossy: false }] }))
    const result = await readDshJobOutput(session, job(), 0)
    expect(result.gap).toEqual({ from: 0, to: 12, reason: "retention" })
    expect(result.next).toBe(17)
  })
  it("accepts explicit forward normalization from inside a UTF-8 scalar", async () => {
    mocks.invoke.mockResolvedValue(output({ job: job({ outputEnd: 7 }), after: 2, next: 7, end: 7, gap: { from: 2, to: 3, reason: "UTF-8 boundary" }, chunks: [{ start: 3, end: 7, text: "😀", channel: "stdout", lossy: false }] }))
    expect((await readDshJobOutput(session, job(), 2)).gap?.to).toBe(3)
  })
  it("refuses overlaps, missing gaps, cursor leaps, wrong channels and wrong byte lengths", async () => {
    const invalid = [
      output({ after: 1 }),
      output({ next: 4 }),
      output({ hasMore: true }),
      output({ chunks: [{ start: 1, end: 6, text: "hello", channel: "stdout", lossy: false }] }),
      output({ chunks: [{ start: 0, end: 5, text: "ééééé", channel: "stdout", lossy: false }] }),
      output({ chunks: [{ start: 0, end: 5, text: "hello", channel: "other" as "stdout", lossy: false }] }),
      output({ job: job({ outputStart: 1 }), availableFrom: 1 }),
      output({ gap: { from: 0, to: 6, reason: "bad gap" } }),
      output({ next: 0, chunks: [], hasMore: true }),
    ]
    for (const value of invalid) {
      mocks.invoke.mockResolvedValue(value)
      await expect(readDshJobOutput(session, job(), 0)).rejects.toThrow()
    }
  })
  it("accepts an empty terminal output and propagates a cursor-ahead refusal without rewinding", async () => {
    mocks.invoke.mockResolvedValue(output({ job: job({ outputEnd: 0, status: "completed", joinedAt: 3 }), next: 0, end: 0, chunks: [] }))
    expect((await readDshJobOutput(session, job(), 0)).chunks).toEqual([])
    mocks.invoke.mockRejectedValue(new Error("Output cursor is ahead of this job"))
    await expect(readDshJobOutput(session, job(), 9)).rejects.toThrow(/ahead/)
  })
  it("stops the exact saved job offline without adding a runtime or minting a command", async () => {
    const stopping = job({ status: "stopping", stopRequestedAt: 3 })
    mocks.invoke.mockResolvedValue(stopping)
    expect(canStopDshJob(job(), { ...session, status: "stopped" })).toBe(true)
    expect((await stopDshJob(session, job())).status).toBe("stopping")
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_job_stop", { sessionId: "session-a", projectId: "project-a", jobId: "job-a" })
    expect(isDshJobTerminal(stopping)).toBe(false)
  })
  it("distinguishes terminal scheduling from confirmed process settlement", () => {
    for (const status of ["prepared", "starting", "awaiting_review", "running", "stopping"] as const) expect(isDshJobTerminal(job({ status }))).toBe(false)
    for (const status of ["completed", "failed", "cancelled", "interrupted"] as const) {
      const current = job({ status })
      expect(isDshJobTerminal(current)).toBe(true)
      expect(canStopDshJob(current, session)).toBe(false)
      expect(isDshJobSettled(current)).toBe(false)
      expect(isDshJobSettled(job({ status, joinedAt: 4 }))).toBe(true)
      expect(isDshJobSettled(job({ status, spawnAttempted: false, pid: null, startedAt: null }))).toBe(true)
    }
    expect(isDshJobSettled(job({ status: "interrupted", pid: null, startedAt: null }))).toBe(false)
    expect(isDshJobSettled(job({ status: "interrupted", joinedAt: Number.NaN }))).toBe(false)
    expect(isDshJobSettled(job({ status: "starting", spawnAttempted: false, pid: null, startedAt: null }))).toBe(false)
    expect(dshJobStatusLabel("prepared")).toBe("Queued")
    expect(dshJobStatusLabel("cancelled")).toBe("Cancelled")
  })
  it("refuses terminal or foreign stops and rejects a changed stop receipt", async () => {
    await expect(stopDshJob(session, job({ status: "completed" }))).rejects.toThrow(/unfinished job/)
    await expect(stopDshJob(session, job({ action: action({ projectId: "other" }) }))).rejects.toThrow(/unfinished job/)
    expect(mocks.invoke).not.toHaveBeenCalled()
    mocks.invoke.mockResolvedValue(job({ runtimeGeneration: "other" }))
    await expect(stopDshJob(session, job())).rejects.toThrow(/runtime generation/)
  })
  it("captures mutable session, job and command evidence before awaiting native output", async () => {
    const capturedSession = { ...session }, capturedJob = job()
    mocks.invoke.mockImplementationOnce(() => {
      capturedSession.id = "other"
      capturedJob.runtimeGeneration = "other"
      capturedJob.action.args = { command: "changed after dispatch" }
      return Promise.resolve(output())
    })
    expect((await readDshJobOutput(capturedSession, capturedJob, 0)).job.id).toBe("job-a")
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_job_read", { sessionId: "session-a", projectId: "project-a", jobId: "job-a", after: 0, limit: 32_768 })
  })
  it("rejects stale saved state after stopping or terminal settlement", () => {
    const running = job(), stopping = job({ status: "stopping", stopRequestedAt: 3 }), completed = job({ status: "completed", joinedAt: 4 })
    expect(canAdvanceDshJob(running, stopping)).toBe(true)
    expect(canAdvanceDshJob(stopping, running)).toBe(false)
    expect(canAdvanceDshJob(completed, running)).toBe(false)
    expect(canAdvanceDshJob(completed, job({ status: "failed", joinedAt: 4 }))).toBe(false)
    expect(canAdvanceDshJob(running, job({ action: action({ updatedAt: 1 }) }))).toBe(false)
    expect(canAdvanceDshJob(running, job({ outputEnd: 4 }))).toBe(false)
    expect(canAdvanceDshJob(running, job({ action: action({ args: { command: "other" } }) }))).toBe(false)
    expect(canAdvanceDshJob(running, job({ spawnAttempted: false, pid: null, startedAt: null }))).toBe(false)
    const queued = job({ status: "prepared", spawnAttempted: false, pid: null, startedAt: null })
    expect(canAdvanceDshJob(queued, running)).toBe(true)
    expect(canAdvanceDshJob({ ...queued, status: "cancelled" }, job({ status: "cancelled", joinedAt: 4 }))).toBe(false)
  })
  it("fences navigation, restored selection and concurrent list/output/stop channels", () => {
    const gate = createDshJobsResponseGate()
    gate.setOwner("folder-a")
    const list = gate.begin("list"), outputRequest = gate.begin("output:job-a"), stop = gate.begin("stop:job-a")
    expect(gate.accepts(list)).toBe(true)
    expect(gate.accepts(outputRequest)).toBe(true)
    expect(gate.accepts(stop)).toBe(true)
    const latestList = gate.begin("list")
    expect(gate.accepts(list)).toBe(false)
    expect(gate.accepts(outputRequest)).toBe(true)
    gate.setOwner("folder-b"); gate.setOwner("folder-a")
    expect(gate.accepts(latestList)).toBe(false)
    expect(gate.accepts(stop)).toBe(false)
    gate.invalidate()
    expect(gate.accepts(outputRequest)).toBe(false)
  })
  it("includes provider, root and runtime replacements in view identity", () => {
    const original = dshJobsViewIdentity(session, runtime)
    for (const changed of [{ ...session, root: "C:/work/b" }, { ...session, provider: "other" }, { ...session, model: "other" }, { ...session, providerFingerprint: "changed" }, { ...session, sdkSessionId: "other" }]) expect(dshJobsViewIdentity(changed, runtime)).not.toBe(original)
    expect(dshJobsViewIdentity(session, { ...runtime, runtimeId: "replacement" })).not.toBe(original)
    expect(isDshJobConnected(job(), session, runtime)).toBe(true)
    expect(isDshJobConnected(job(), session, undefined)).toBe(false)
    expect(dshJobActionAnchor(job())).toBe("dsh-host-action-action-a")
  })
})

describe("independent bounded job output view", () => {
  it("appends exactly once and coalesces adjacent chunks with matching channels", () => {
    let buffer = appendDshJobOutput(createDshJobOutputBuffer(job()), output())
    const next = output({ job: job({ outputEnd: 11 }), after: 5, next: 11, end: 11, chunks: [{ start: 5, end: 11, text: " world", channel: "stdout", lossy: false }] })
    buffer = appendDshJobOutput(buffer, next)
    expect(buffer.chunks).toEqual([{ start: 0, end: 11, text: "hello world", channel: "stdout", lossy: false }])
    expect(() => appendDshJobOutput(buffer, next)).toThrow(/late or belongs/)
  })
  it("keeps stdout, stderr and lossy replacement evidence distinct", () => {
    const first = appendDshJobOutput(createDshJobOutputBuffer(job()), output())
    const next = output({ job: job({ outputEnd: 6 }), after: 5, next: 6, end: 6, chunks: [{ start: 5, end: 6, text: "!", channel: "stderr", lossy: true }] })
    const buffer = appendDshJobOutput(first, next)
    expect(buffer.chunks).toHaveLength(2)
    expect(buffer.chunks[1]).toMatchObject({ channel: "stderr", lossy: true })
  })
  it("keeps every job cursor independent and refuses foreign generation pages", () => {
    const a = appendDshJobOutput(createDshJobOutputBuffer(job()), output())
    const b = createDshJobOutputBuffer(job({ id: "job-b" }))
    expect(b.cursor).toBe(0)
    expect(a.cursor).toBe(5)
    expect(() => appendDshJobOutput(b, output())).toThrow(/late or belongs/)
    expect(() => appendDshJobOutput(a, output({ after: 5, job: job({ runtimeGeneration: "replacement" }) }))).toThrow(/late or belongs/)
  })
  it("retains native output gap reasons without inventing missing content", () => {
    const value = output({ job: job({ outputStart: 12, outputEnd: 17 }), next: 17, availableFrom: 12, end: 17, gap: { from: 0, to: 12, reason: "retained ring advanced" }, chunks: [{ start: 12, end: 17, text: "hello", channel: "stdout", lossy: false }] })
    const buffer = appendDshJobOutput(createDshJobOutputBuffer(job()), value)
    expect(buffer.cursor).toBe(17)
    expect(buffer.gaps).toEqual([{ from: 0, to: 12, reason: "retained ring advanced" }])
    expect(buffer.chunks[0].text).toBe("hello")
  })
  it("bounds the local display to 128 KiB without splitting a Unicode scalar", () => {
    let buffer = createDshJobOutputBuffer(job())
    for (const text of ["😀".repeat(8192), "😀".repeat(8192), "😀".repeat(8192), "😀".repeat(8192), "😀"]) {
      const after = buffer.cursor, next = after + new TextEncoder().encode(text).length
      const value = output({ job: job({ outputEnd: next }), after, next, end: next, chunks: [{ start: after, end: next, text, channel: "stdout", lossy: false }] })
      buffer = appendDshJobOutput(buffer, value)
    }
    expect(new TextEncoder().encode(buffer.chunks.map(chunk => chunk.text).join("")).length).toBeLessThanOrEqual(DSH_JOB_VIEW_BYTES)
    expect(buffer.chunks[0].text).not.toContain("�")
    expect(buffer.discardedBefore).toBe(4)
    expect(buffer.cursor).toBe(DSH_JOB_VIEW_BYTES + 4)
  })
  it("refuses a regressing native end or retained boundary", () => {
    const buffer = { ...appendDshJobOutput(createDshJobOutputBuffer(job()), output()), availableFrom: 2, end: 9 }
    expect(() => appendDshJobOutput(buffer, output({ after: 5, next: 5, chunks: [] }))).toThrow(/late or belongs/)
  })
})
