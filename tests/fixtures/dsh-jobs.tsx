import React, { useState } from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { DshSession, DshStatus } from "../../src/lib/dsh-harness"
import type { DshHostAction } from "../../src/lib/dsh-host-actions"
import type { DshJob, DshJobChunk, DshJobOutput, DshJobStatus } from "../../src/lib/dsh-jobs"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/deepseek-harness.css"
import "../../src/styles/frosted-shell.css"
import "./dsh-jobs.css"

// Real Jobs and native-review components; every process/provider/IPC result here is synthetic.
const now = Date.now()
const sessionA: DshSession = { id: "jobs-session-a", sdkSessionId: "jobs-sdk-a", projectId: "jobs-project-a", root: "C:/fixture/jobs-a", profile: "sdk", provider: "fixture-provider", model: "exact-model", name: "Project folder A", status: "running", createdAt: now, updatedAt: now, revision: 1 }
const sessionB: DshSession = { ...sessionA, id: "jobs-session-b", sdkSessionId: "jobs-sdk-b", projectId: "jobs-project-b", root: "C:/fixture/jobs-b", name: "Project folder B" }
const sessions = [sessionA, sessionB]
let selected = sessionA.id
let runtime: DshStatus = { runtimeId: "jobs-runtime-a", providerId: sessionA.provider, model: sessionA.model, running: true, initialized: true, profile: sessionA.profile, cwd: sessionA.root, pendingRequests: 0, diagnostics: [], eventCount: 0 }
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const jobs = new Map<string, DshJob>()
const streams = new Map<string, DshJobChunk[]>()
const calls: Array<{ command: string; args: Record<string, unknown> }> = []
const unexpected: string[] = []
const deferred: Array<{ command: string; sessionId: string; jobId: string | null; resolve: () => void }> = []
let hold: { command: string; jobId?: string } | null = null
let failStop: { message: string; recordIntent: boolean } | null = null
let redraw: () => void = () => {}
const bytes = (text: string) => new TextEncoder().encode(text).length
function makeJob(id: string, label: string, session: DshSession, status: DshJobStatus = "running"): DshJob {
  const review = status === "awaiting_review"
  const terminal = ["completed", "failed", "cancelled", "interrupted"].includes(status)
  const action: DshHostAction = { id: "action-" + id, runtimeId: runtime.runtimeId || "", sessionId: session.id, sdkSessionId: session.sdkSessionId, callId: "call-" + id, requestId: "request-" + id, threadId: "thread-" + session.id, projectId: session.projectId, root: session.root || "", providerProfileId: session.provider, providerFingerprint: "fixture-fingerprint", tool: "shell.run", args: { command: "pnpm build", cwd: session.root }, status: review ? "awaiting_review" : terminal ? status : "running", runId: "run-" + id, plan: review ? { id: "plan-" + id, run_id: "run-" + id, expires_at: now + 3_600_000, heard: "Run this exact project command after review.", steps: [{ description: "Run pnpm build in the captured project folder.", tier: "Red", completed: false }], current_step_index: 0, diff: null, filename: session.root, tier: "Red", status: "awaiting_confirm", result_summary: null, undoable: false, pending_tools: null } : null, result: terminal ? { receipt_id: "receipt-" + id, undoable: false, tool_name: "shell.run", output: { exitCode: 0, synthetic: true }, duration_ms: 60, tier: "Red", allowed: true, args: { command: "pnpm build" } } : null, error: null, createdAt: now, updatedAt: now }
  const value: DshJob = { id, label, status, action, runtimeGeneration: "jobs-generation-a", upstreamJobId: "mirror-" + id, pid: review || terminal ? null : 42, spawnAttempted: !review, startIntentAt: review ? null : now, startedAt: review ? null : now, joinedAt: terminal ? now + 60 : null, stopRequestedAt: null, outputStart: 0, outputEnd: 0, result: terminal ? { exitCode: 0, synthetic: true } : null, error: null }
  jobs.set(id, value); streams.set(id, [])
  return value
}
function append(id: string, text: string, channel: "stdout" | "stderr" = "stdout", lossy = false) {
  const job = jobs.get(id), chunks = streams.get(id)
  if (!job || !chunks) throw new Error("Synthetic job is missing")
  const start = job.outputEnd, end = start + bytes(text)
  chunks.push({ start, end, text, channel, lossy }); job.outputEnd = end
}
makeJob("job-build", "Build the project", sessionA)
append("job-build", "Build started. Keep <script>window.untrustedJobs=true</script> as plain output.\n")
append("job-build", "warning: synthetic stderr channel\n", "stderr")
makeJob("job-review", "Review a project command", sessionA, "awaiting_review")
makeJob("job-result", "Completed project command", sessionA, "completed")
append("job-result", "Completed command output only.\n")
makeJob("job-gap", "Retained Unicode output", sessionA, "completed")
jobs.get("job-gap")!.outputStart = 64
jobs.get("job-gap")!.outputEnd = 64
append("job-gap", "retained 😀 output\n", "stdout")
append("job-gap", "replacement � reported explicitly\n", "stderr", true)
makeJob("job-stop", "Stop a running command", sessionA)
append("job-stop", "Waiting for an explicit synthetic stop.\n")
makeJob("job-late-stop", "Late stop receipt", sessionA)
append("job-late-stop", "Synthetic process still running.\n")
makeJob("job-unconfirmed", "Interrupted without join proof", sessionA)
makeJob("job-other", "Other folder saved command", sessionB, "completed")
append("job-other", "Folder B output stays separate.\n")

function owned(args: Record<string, unknown>): DshSession {
  const session = sessions.find(value => value.id === args.sessionId)
  if (!session || session.projectId !== args.projectId) throw new Error("Synthetic exact-session/project refusal")
  return session
}
function ownedJob(args: Record<string, unknown>, session: DshSession): DshJob {
  const job = jobs.get(String(args.jobId))
  if (!job || job.action.sessionId !== session.id || job.action.projectId !== session.projectId || job.action.sdkSessionId !== session.sdkSessionId) throw new Error("Synthetic exact-job ownership refusal")
  return job
}
function maybeHold(command: string, session: DshSession, value: unknown, jobId?: string): unknown {
  const captured = structuredClone(value)
  if (!hold || hold.command !== command || hold.jobId && hold.jobId !== jobId) return captured
  hold = null
  return new Promise(resolve => deferred.push({ command, sessionId: session.id, jobId: jobId || null, resolve: () => resolve(captured) }))
}
function output(job: DshJob, after: number, limit: number): DshJobOutput {
  if (!Number.isSafeInteger(after) || after < 0 || after > job.outputEnd || limit !== 32_768) throw new Error("Synthetic invalid output cursor or page limit")
  let cursor = Math.max(after, job.outputStart), remaining = limit
  let gap = after < cursor ? { from: after, to: cursor, reason: "Synthetic retained native ring discarded earlier bytes." } : null
  const chunks: DshJobChunk[] = []
  for (const chunk of streams.get(job.id) || []) {
    if (chunk.end <= cursor) continue
    const encoded = new TextEncoder().encode(chunk.text)
    let begin = Math.max(0, cursor - chunk.start)
    const original = begin
    while (begin < encoded.length && (encoded[begin] & 0xc0) === 0x80) begin += 1
    if (begin > original) { cursor = chunk.start + begin; gap = { from: after, to: cursor, reason: "Synthetic cursor advanced to the next UTF-8 boundary." } }
    let end = Math.min(encoded.length, begin + remaining)
    while (end > begin && end < encoded.length && (encoded[end] & 0xc0) === 0x80) end -= 1
    if (end === begin) break
    const text = new TextDecoder().decode(encoded.slice(begin, end)), next = chunk.start + end
    chunks.push({ start: cursor, end: next, text, channel: chunk.channel, lossy: chunk.lossy })
    remaining -= end - begin; cursor = next
    if (!remaining) break
  }
  return { job: structuredClone(job), after, next: cursor, availableFrom: job.outputStart, end: job.outputEnd, gap, chunks, hasMore: cursor < job.outputEnd }
}
mockIPC((command, payload) => {
  const args = (payload || {}) as Record<string, unknown>
  calls.push({ command, args: structuredClone(args) })
  if (!["dsh_jobs_list", "dsh_job_read", "dsh_job_stop", "dsh_host_actions_list"].includes(command)) { unexpected.push(command); throw new Error("Unexpected jobs fixture IPC: " + command) }
  const session = owned(args)
  if (command === "dsh_jobs_list") {
    const offset = Number(args.offset), limit = Number(args.limit), items = [...jobs.values()].filter(job => job.action.sessionId === session.id)
    if (!Number.isSafeInteger(offset) || offset < 0 || limit !== 32) throw new Error("Synthetic jobs require bounded 32-item pages")
    return maybeHold(command, session, { items: items.slice(offset, offset + limit), offset, limit, total: items.length })
  }
  if (command === "dsh_host_actions_list") return structuredClone([...jobs.values()].filter(job => job.action.sessionId === session.id).map(job => job.action))
  const job = ownedJob(args, session)
  if (command === "dsh_job_read") return maybeHold(command, session, output(job, Number(args.after), Number(args.limit)), job.id)
  if (failStop && !failStop.recordIntent) { const failure = failStop; failStop = null; throw new Error(failure.message) }
  if (!["completed", "failed", "cancelled", "interrupted"].includes(job.status)) {
    job.status = "stopping"; job.stopRequestedAt ||= Date.now(); job.error = "Synthetic cancellation requested; process has not joined."
  }
  if (failStop) { const failure = failStop; failStop = null; throw new Error(failure.message) }
  return maybeHold(command, session, job, job.id)
})
const { HarnessJobs } = await import("../../src/components/workbench/HarnessJobs")
const { HarnessHostActions } = await import("../../src/components/workbench/HarnessHostActions")
const fixture = {
  snapshot: () => ({ selected, runtime: structuredClone(runtime), calls: structuredClone(calls), unexpected: [...unexpected], jobs: [...jobs.values()].map(job => structuredClone(job)), deferred: deferred.map(value => ({ command: value.command, sessionId: value.sessionId, jobId: value.jobId })), modelOutputCursor: 0 }),
  select(value: "a" | "b") { selected = value === "a" ? sessionA.id : sessionB.id; runtime = { ...runtime, cwd: sessions.find(session => session.id === selected)?.root || null }; redraw() },
  offline(value: boolean) { runtime = { ...runtime, running: !value, initialized: !value }; redraw() },
  append,
  defer(command: "dsh_jobs_list" | "dsh_job_read" | "dsh_job_stop", jobId?: string) { hold = { command, jobId } },
  resolve() { for (const value of deferred.splice(0)) value.resolve() },
  failNextStop(message = "Synthetic stop receipt was lost", recordIntent = true) { failStop = { message, recordIntent } },
  recoverUnconfirmed(id: string) {
    const job = jobs.get(id)
    if (!job) throw new Error("Synthetic job not found")
    job.status = "interrupted"; job.pid = null; job.startedAt = null; job.joinedAt = null; job.result = null; job.spawnAttempted = true
    job.error = "Synthetic restart recovery could not durably confirm process join."
    job.action = { ...job.action, status: "interrupted", updatedAt: Date.now(), plan: null, result: null }
  },
  async settle(id: string, status: "completed" | "failed" | "cancelled" | "interrupted" = "cancelled") {
    const job = jobs.get(id)
    if (!job) throw new Error("Synthetic job not found")
    job.status = status; job.joinedAt = Date.now(); job.result = { exitCode: status === "completed" ? 0 : null, stopped: status === "cancelled", synthetic: true }; job.error = status === "failed" ? "Synthetic process failed" : null
    job.action = { ...job.action, status, updatedAt: Date.now(), plan: null, result: { receipt_id: "receipt-" + id, undoable: false, tool_name: "shell.run", output: job.result, duration_ms: 60, tier: "Red", allowed: true, args: job.action.args } }
    await queryClient.invalidateQueries({ queryKey: ["dsh-host-actions", job.action.sessionId, job.action.projectId] })
  },
  async refreshActions() { await queryClient.invalidateQueries({ queryKey: ["dsh-host-actions"] }) },
  changeRuntime() { runtime = { ...runtime, runtimeId: "replacement-runtime-" + Date.now() }; redraw() },
  manyJobs() {
    for (const [id, job] of jobs) if (job.action.sessionId === selected) { jobs.delete(id); streams.delete(id) }
    const session = sessions.find(value => value.id === selected) || sessionA
    for (let index = 0; index < 70; index += 1) { const id = "paged-" + index; makeJob(id, "Saved command " + (index + 1), session, "completed"); append(id, "Saved output " + (index + 1) + "\n") }
    void queryClient.invalidateQueries({ queryKey: ["dsh-host-actions"] })
  },
}
declare global { interface Window { dshJobsFixture: typeof fixture; untrustedJobs?: boolean } }
window.dshJobsFixture = fixture
document.documentElement.classList.add("dark", "reduce-motion")
function Fixture() {
  const [, update] = useState(0)
  redraw = () => update(value => value + 1)
  const session = sessions.find(value => value.id === selected) || sessionA
  return <main className="dsh-workspace dsh-job-fixture"><h1>{session.name}</h1><p>Production job and action-review UI with synthetic native IPC. No real process, provider, filesystem operation or upstream job runs in this fixture.</p><div className="dsh-job-fixture-controls"><button type="button" onClick={() => fixture.select("a")}>Folder A</button><button type="button" onClick={() => fixture.select("b")}>Folder B</button></div><HarnessJobs session={{ ...session }} runtime={{ ...runtime }} /><HarnessHostActions session={{ ...session }} runtime={{ ...runtime }} /></main>
}
const root = document.getElementById("root")
if (!root) throw new Error("Jobs fixture root is missing")
createRoot(root).render(<QueryClientProvider client={queryClient}><Fixture /></QueryClientProvider>)
