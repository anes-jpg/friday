import { invokeCommand, isDesktop } from "./ipc"
import { dshRuntimeMatchesSession, type DshSession, type DshStatus } from "./dsh-harness"
import { dshHostActionBelongsTo, type DshHostAction } from "./dsh-host-actions"

export type DshJobStatus = "prepared" | "starting" | "awaiting_review" | "running" | "stopping" | "completed" | "failed" | "cancelled" | "interrupted"
export interface DshJob {
  id: string
  label: string
  status: DshJobStatus
  action: DshHostAction
  runtimeGeneration: string
  upstreamJobId: string | null
  pid: number | null
  spawnAttempted: boolean
  startIntentAt: number | null
  startedAt: number | null
  joinedAt: number | null
  stopRequestedAt: number | null
  outputStart: number
  outputEnd: number
  result: unknown | null
  error: string | null
}
export interface DshJobPage { items: DshJob[]; offset: number; limit: number; total: number }
export interface DshJobChunk { start: number; end: number; channel: "stdout" | "stderr"; text: string; lossy: boolean }
export interface DshJobGap { from: number; to: number; reason: string }
export interface DshJobOutput {
  job: DshJob
  after: number
  next: number
  availableFrom: number
  end: number
  gap: DshJobGap | null
  chunks: DshJobChunk[]
  hasMore: boolean
}
export interface DshJobOutputBuffer {
  jobId: string
  actionId: string
  runtimeGeneration: string
  cursor: number
  chunks: DshJobChunk[]
  gaps: DshJobGap[]
  discardedBefore: number
  availableFrom: number
  end: number
  hasMore: boolean
}
export const DSH_JOBS_PAGE_LIMIT = 32
export const DSH_JOB_READ_BYTES = 32_768
export const DSH_JOB_VIEW_BYTES = 131_072
const statuses = new Set<DshJobStatus>(["prepared", "starting", "awaiting_review", "running", "stopping", "completed", "failed", "cancelled", "interrupted"])
const terminal = new Set<DshJobStatus>(["completed", "failed", "cancelled", "interrupted"])
const progress: Record<DshJobStatus, number> = { prepared: 0, starting: 1, awaiting_review: 1, running: 2, stopping: 3, completed: 4, failed: 4, cancelled: 4, interrupted: 4 }
const labels: Record<DshJobStatus, string> = { prepared: "Queued", starting: "Starting", awaiting_review: "Needs review", running: "Running", stopping: "Stopping", completed: "Completed", failed: "Failed", cancelled: "Cancelled", interrupted: "Interrupted" }
const text = (value: unknown): value is string => typeof value === "string"
const nonempty = (value: unknown): value is string => text(value) && Boolean(value.trim())
const integer = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0
const nullableText = (value: unknown): value is string | null => value === null || text(value)
const nullableInteger = (value: unknown): value is number | null => value === null || integer(value)
const utf8 = (value: string) => new TextEncoder().encode(value)
function row(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The job service returned invalid saved evidence.")
  return value as Record<string, unknown>
}
function owner(session: DshSession) {
  if (!isDesktop) throw new Error("Background jobs require the FRIDAY Windows app.")
  return { sessionId: session.id, projectId: session.projectId }
}
export const isDshJobTerminal = (job: Pick<DshJob, "status">) => terminal.has(job.status)
/** Terminal scheduling prevents replay; only durable no-start or join evidence proves process settlement. */
export const isDshJobSettled = (job: Pick<DshJob, "status" | "spawnAttempted" | "joinedAt">) => isDshJobTerminal(job) && (job.spawnAttempted === false || integer(job.joinedAt))
export const dshJobStatusLabel = (status: DshJobStatus) => labels[status]
export const dshJobActionAnchor = (job: DshJob) => "dsh-host-action-" + job.action.id
export function dshJobBelongsTo(job: DshJob, session: DshSession): boolean {
  return dshHostActionBelongsTo(job.action, session)
}
/** Stopping revokes existing work; it never grants authority to start another job. */
export function canStopDshJob(job: DshJob, session: DshSession): boolean {
  return isDesktop && dshJobBelongsTo(job, session) && !isDshJobTerminal(job)
}
export function isDshJobConnected(job: DshJob, session: DshSession, runtime: DshStatus | undefined): boolean {
  return dshJobBelongsTo(job, session) && dshRuntimeMatchesSession(runtime, session) && job.action.runtimeId === runtime?.runtimeId
}
function sameJob(previous: DshJob, next: DshJob): boolean {
  const left = previous.action, right = next.action
  return previous.id === next.id && previous.runtimeGeneration === next.runtimeGeneration && left.id === right.id
    && left.runtimeId === right.runtimeId && left.sessionId === right.sessionId && left.sdkSessionId === right.sdkSessionId
    && left.projectId === right.projectId && left.root === right.root && left.callId === right.callId
    && left.requestId === right.requestId && left.threadId === right.threadId && left.tool === right.tool
    && left.providerProfileId === right.providerProfileId && left.providerFingerprint === right.providerFingerprint
    && JSON.stringify(left.args) === JSON.stringify(right.args)
    && (left.runId === null || left.runId === right.runId)
}
/** Saved list, output and stop receipts must not move a visible job backwards. */
export function canAdvanceDshJob(previous: DshJob, next: DshJob): boolean {
  return sameJob(previous, next) && next.action.updatedAt >= previous.action.updatedAt
    && next.outputStart >= previous.outputStart && next.outputEnd >= previous.outputEnd
    && progress[next.status] >= progress[previous.status] && (!isDshJobTerminal(previous) || next.status === previous.status)
    && (previous.joinedAt === null || next.joinedAt === previous.joinedAt)
    && (!previous.spawnAttempted || next.spawnAttempted)
    && (!isDshJobTerminal(previous) || previous.spawnAttempted === next.spawnAttempted)
    && (previous.stopRequestedAt === null || next.stopRequestedAt !== null)
}
function decodeJob(value: unknown, session: DshSession, expected?: DshJob): DshJob {
  const item = row(value), action = row(item.action)
  if (!nonempty(item.id) || !text(item.label) || !statuses.has(item.status as DshJobStatus) || !nonempty(item.runtimeGeneration)
    || !nullableText(item.upstreamJobId) || !nullableInteger(item.pid) || typeof item.spawnAttempted !== "boolean" || !nullableInteger(item.startIntentAt)
    || !nullableInteger(item.startedAt) || !nullableInteger(item.joinedAt) || !nullableInteger(item.stopRequestedAt)
    || item.spawnAttempted === false && (item.pid !== null || item.startedAt !== null || item.joinedAt !== null)
    || !integer(item.outputStart) || !integer(item.outputEnd) || item.outputStart > item.outputEnd || !nullableText(item.error)
    || !nonempty(action.id) || !nonempty(action.runtimeId) || !nonempty(action.sessionId) || !nonempty(action.sdkSessionId)
    || !nonempty(action.callId) || !nonempty(action.requestId) || !nonempty(action.threadId) || !nullableText(action.projectId)
    || !text(action.root) || !text(action.providerProfileId) || !text(action.providerFingerprint) || !text(action.tool)
    || !text(action.status) || !nullableText(action.runId) || !nullableText(action.error)
    || !integer(action.createdAt) || !integer(action.updatedAt) || action.updatedAt < action.createdAt
    || !("args" in action) || !("plan" in action) || !("result" in action) || !("result" in item)) throw new Error("The job service returned an invalid job.")
  if (action.result !== null) {
    const result = row(action.result)
    if (!nullableText(result.receipt_id) || typeof result.allowed !== "boolean" || typeof result.undoable !== "boolean" || !("output" in result)) throw new Error("The job contains invalid native result evidence.")
  }
  const job = item as unknown as DshJob
  if (!dshJobBelongsTo(job, session)) throw new Error("This job belongs to another Harness session or workspace.")
  if (expected && !sameJob(expected, job)) throw new Error("The job response changed its captured action or runtime generation. Refresh this workspace.")
  return job
}
export async function listDshJobs(session: DshSession, offset = 0): Promise<DshJobPage> {
  const captured = { ...session }, commandOwner = owner(captured)
  if (!integer(offset) || offset > 100_000) throw new Error("The saved jobs page is outside its supported range.")
  const value = row(await invokeCommand<unknown>("dsh_jobs_list", { ...commandOwner, offset, limit: DSH_JOBS_PAGE_LIMIT }))
  if (!Array.isArray(value.items) || value.items.length > DSH_JOBS_PAGE_LIMIT || value.offset !== offset
    || value.limit !== DSH_JOBS_PAGE_LIMIT || !integer(value.total) || value.items.length > 0 && value.total < offset + value.items.length) throw new Error("The job service returned an invalid saved page.")
  const items = value.items.map(item => decodeJob(item, captured))
  if (new Set(items.map(item => item.id)).size !== items.length) throw new Error("The saved job page contains duplicate jobs.")
  return { items, offset, limit: DSH_JOBS_PAGE_LIMIT, total: value.total }
}
export async function readDshJobOutput(session: DshSession, job: DshJob, after: number): Promise<DshJobOutput> {
  const captured = { ...session }, expected = structuredClone(job), commandOwner = owner(captured)
  if (!dshJobBelongsTo(expected, captured)) throw new Error("This job belongs to another Harness session or workspace.")
  if (!integer(after)) throw new Error("A job output cursor must be an absolute byte offset.")
  const value = row(await invokeCommand<unknown>("dsh_job_read", { ...commandOwner, jobId: expected.id, after, limit: DSH_JOB_READ_BYTES }))
  const current = decodeJob(value.job, captured, expected)
  if (value.after !== after || !integer(value.next) || !integer(value.availableFrom) || !integer(value.end)
    || value.availableFrom !== current.outputStart || value.end !== current.outputEnd || value.next < after
    || value.next > value.end || typeof value.hasMore !== "boolean" || value.hasMore !== (value.next < value.end)
    || !Array.isArray(value.chunks) || value.chunks.length > DSH_JOB_READ_BYTES) throw new Error("The job returned invalid output cursor evidence.")
  let cursor = after
  let gap: DshJobGap | null = null
  if (value.gap !== null) {
    const item = row(value.gap)
    if (item.from !== after || !integer(item.to) || item.to <= after || item.to < value.availableFrom || item.to > value.next || !nonempty(item.reason)) throw new Error("The job returned an invalid output gap.")
    gap = item as unknown as DshJobGap
    cursor = gap.to
  } else if (after < value.availableFrom) throw new Error("The retained output skipped bytes without a saved gap.")
  const start = cursor
  const chunks = value.chunks.map(value => {
    const item = row(value)
    if (item.start !== cursor || !integer(item.end) || item.end <= cursor || item.end > current.outputEnd
      || item.channel !== "stdout" && item.channel !== "stderr" || !text(item.text) || typeof item.lossy !== "boolean"
      || utf8(item.text).byteLength !== item.end - cursor) throw new Error("The job returned overlapping, incomplete or malformed output bytes.")
    cursor = item.end
    return item as unknown as DshJobChunk
  })
  if (cursor !== value.next || cursor - start > DSH_JOB_READ_BYTES || cursor === start && cursor < current.outputEnd) throw new Error("The job output page does not match its byte cursor.")
  return { job: current, after, next: value.next, availableFrom: value.availableFrom, end: value.end, gap, chunks, hasMore: value.hasMore }
}
export async function stopDshJob(session: DshSession, job: DshJob): Promise<DshJob> {
  const captured = { ...session }, expected = structuredClone(job), commandOwner = owner(captured)
  if (!canStopDshJob(expected, captured)) throw new Error("Only an unfinished job owned by this session can be stopped.")
  return decodeJob(await invokeCommand<unknown>("dsh_job_stop", { ...commandOwner, jobId: expected.id }), captured, expected)
}
export function createDshJobOutputBuffer(job: DshJob): DshJobOutputBuffer {
  return { jobId: job.id, actionId: job.action.id, runtimeGeneration: job.runtimeGeneration, cursor: 0, chunks: [], gaps: [], discardedBefore: 0, availableFrom: 0, end: 0, hasMore: false }
}
/** Append one non-consuming byte page, bounded independently of the native ring. */
export function appendDshJobOutput(buffer: DshJobOutputBuffer, page: DshJobOutput): DshJobOutputBuffer {
  if (buffer.jobId !== page.job.id || buffer.actionId !== page.job.action.id || buffer.runtimeGeneration !== page.job.runtimeGeneration
    || page.after !== buffer.cursor || page.next < buffer.cursor || page.availableFrom < buffer.availableFrom || page.end < buffer.end) throw new Error("This output page is late or belongs to another job.")
  const chunks = buffer.chunks.map(chunk => ({ ...chunk }))
  for (const value of page.chunks) {
    const chunk = { ...value }, previous = chunks.at(-1)
    if (previous && previous.end === chunk.start && previous.channel === chunk.channel && previous.lossy === chunk.lossy) {
      previous.end = chunk.end; previous.text += chunk.text
    } else chunks.push(chunk)
  }
  let retained = chunks.reduce((total, chunk) => total + chunk.end - chunk.start, 0)
  let discardedBefore = buffer.discardedBefore
  while (retained > DSH_JOB_VIEW_BYTES && chunks.length) {
    const first = chunks[0], bytes = first.end - first.start, remove = retained - DSH_JOB_VIEW_BYTES
    if (bytes <= remove) { chunks.shift(); retained -= bytes; discardedBefore = first.end; continue }
    const encoded = utf8(first.text)
    let cut = remove
    while (cut < encoded.length && (encoded[cut] & 0xc0) === 0x80) cut += 1
    chunks[0] = { ...first, start: first.start + cut, text: new TextDecoder().decode(encoded.slice(cut)) }
    retained -= cut; discardedBefore = first.start + cut
  }
  return { ...buffer, cursor: page.next, chunks, gaps: [...buffer.gaps, ...(page.gap ? [page.gap] : [])].slice(-32), discardedBefore, availableFrom: page.availableFrom, end: page.end, hasMore: page.hasMore }
}

/** Capture every value which can change a session's execution authority. */
export function dshJobsViewIdentity(session: DshSession, runtime: DshStatus | undefined): string {
  return JSON.stringify([session.id, session.sdkSessionId, session.projectId, session.root, session.profile, session.provider, session.model, session.providerFingerprint, session.status === "archived", runtime?.runtimeId, runtime?.running, runtime?.initialized, runtime?.cwd, runtime?.profile, runtime?.providerId, runtime?.model])
}

/** List, per-job output and stop responses advance independently under one owner. */
export function createDshJobsResponseGate() {
  let identity = "", generation = 0, sequence = 0
  const latest = new Map<string, number>()
  return {
    setOwner(next: string) { if (next !== identity) { identity = next; generation += 1; latest.clear() } },
    begin(channel: string) { const request = { identity, generation, channel, sequence: ++sequence }; latest.set(channel, request.sequence); return request },
    invalidate() { generation += 1; latest.clear() },
    accepts(request: { identity: string; generation: number; channel: string; sequence: number }) { return request.identity === identity && request.generation === generation && latest.get(request.channel) === request.sequence },
  }
}
