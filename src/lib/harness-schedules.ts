import { invokeCommand, isDesktop } from "./ipc"
import type { DshSession } from "./dsh-harness"
import { savedHarnessRuntimeConfig, sameHarnessRuntimeConfig, type HarnessRuntimeConfig } from "./harness-runtime-config"

export type HarnessTiming =
  | { kind: "after"; after_seconds: number }
  | { kind: "at"; at: string | { date: string; time: string; time_zone: string } }
  | { kind: "every"; every_seconds: number }
  | { kind: "daily"; time: string; time_zone: string }
  | { kind: "weekly"; time: string; time_zone: string; weekdays: number[] }
  | { kind: "cron"; expression: string; time_zone: string }
  | { kind: "rrule"; expression: string }
export interface HarnessScheduleContext {
  projectId: string | null; root: string | null; profile: string
  provider: string; model: string; providerFingerprint: string
  runtimeConfig?: HarnessRuntimeConfig | null
}
export interface HarnessSessionTarget { sessionId: string; sdkSessionId: string; context: HarnessScheduleContext }
export interface HarnessSessionCreateSpec { context: HarnessScheduleContext; agentPreset: string | null }
export type HarnessDestination =
  | { kind: "session"; target: HarnessSessionTarget }
  | { kind: "new_once"; create: HarnessSessionCreateSpec }
  | { kind: "new"; create: HarnessSessionCreateSpec }
export interface HarnessScheduleDefinition {
  schemaVersion: 1; title: string; prompt: string; timing: HarnessTiming; destination: HarnessDestination
  plannerIdentity: string; normalizedRule: unknown; startWhenIdle: boolean; latePolicy: "coalesce"
}
export interface HarnessScheduleRecord {
  id: string; revision: number; definition: HarnessScheduleDefinition; destinationGeneration: number
  enabled: boolean; nextDueMs: number | null; lastAttemptId: string | null; activeAttemptId: string | null
  floorEndMs: number | null; blockedCode: string | null
}
export interface HarnessScheduleSaveRequest {
  id: string; expectedRevision: number | null; title: string; prompt: string; timing: HarnessTiming
  destination: HarnessDestination; enabled: boolean; startWhenIdle: boolean; referenceTimeMs: number
}
export interface HarnessSchedulePreview {
  referenceTimeMs: number; plannerIdentity: string; normalizedRule: unknown
  occurrences: { atMs: number; local: string; utc: string }[]; timeZone: string | null; exhausted: boolean
}
export interface HarnessAttemptKey { attemptId: string; automationId: string; definitionRevision: number; snapshotSha256: string }
export type HarnessDeliveryState = "not_submitted" | "effective_pending" | "acknowledged" | "uncertain"
export type HarnessTurnState = "submitting" | "queued" | "running" | "awaiting_review" | "awaiting_input" | "completed" | "failed" | "interrupted" | "unknown"
export type HarnessCleanupState = "not_requested" | "requested" | "joining" | "joined" | "unconfirmed"
export type HarnessScheduleTrigger = { kind: "manual"; request_id: string } | { kind: "scheduled"; decision: { originalDueMs: number; occurrenceAtMs: number; nextDueMs: number | null; coalescedCount: number | null } }
export interface HarnessScheduleRun {
  key: HarnessAttemptKey; definition: HarnessScheduleDefinition; destinationGeneration: number; trigger: HarnessScheduleTrigger
  acceptedAtMs: number; target: HarnessSessionTarget; deliveryGroupId: string | null; leaseId: string | null
  delivery: HarnessDeliveryState; turn: HarnessTurnState; cleanup: HarnessCleanupState
  notification: "pending" | "delivered" | "failed"; runtimeOwner: { runtimeId: string; hostGeneration: string } | null
  fridayTurnId: string | null; sdkMessageId: string | null; sdkTurn: number | null
  stopRequestedAtMs: number | null; finishedAtMs: number | null; code: string | null
}
export interface HarnessHistoryCursor { acceptedAtMs: number; attemptId: string }
export interface HarnessHistoryPage { items: HarnessScheduleRun[]; next: HarnessHistoryCursor | null; earlierRecordsUnavailable: boolean; earlierRecordsPruned: boolean }
export interface HarnessScheduleClaimResult { runs: HarnessScheduleRun[]; duplicate: boolean }
export interface HarnessStopResult { attempts: HarnessAttemptKey[]; runtimeWide: boolean; cleanup: HarnessCleanupState; code?: string | null }
export interface HarnessManualRequest { id: string; expectedRevision: number; requestId: string }

const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The Harness schedule service returned an invalid record. Reload before changing it.")
  return value as Record<string, unknown>
}
const text = (value: unknown): value is string => typeof value === "string"
const nonempty = (value: unknown): value is string => text(value) && Boolean(value.trim())
const integer = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value)
const natural = (value: unknown): value is number => integer(value) && value >= 0
const nullableText = (value: unknown) => value === null || text(value)
const nullableTime = (value: unknown) => value === null || integer(value)
function assert(condition: unknown, message = "The Harness schedule service returned an unsupported record. Reload before changing it."): asserts condition { if (!condition) throw new Error(message) }
function requireDesktop() { if (!isDesktop) throw new Error("Harness schedules require the FRIDAY Windows app. No schedule was submitted.") }
export const harnessScheduleError = (failure: unknown): string => {
  const message = failure instanceof Error ? failure.message : typeof failure === "string" ? failure : "The native schedule service did not return a readable response."
  return /unknown command|command .*not found|not implemented/i.test(message) ? "Harness scheduling is unavailable in this app version. Update the native app, then reload. No delivery is confirmed." : message
}
export function validateHarnessTiming(timing: HarnessTiming): void {
  const t = record(timing)
  switch (t.kind) {
    case "after": assert(natural(t.after_seconds) && t.after_seconds > 0, "Enter a whole number of seconds greater than zero."); break
    case "every": assert(natural(t.every_seconds) && t.every_seconds > 0, "Enter a whole number of seconds greater than zero."); break
    case "at": {
      if (text(t.at)) assert(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(t.at), "Use an ISO date-time with Z or an explicit UTC offset.")
      else { const at = record(t.at); assert(text(at.date) && /^\d{4}-\d{2}-\d{2}$/.test(at.date) && text(at.time) && /^\d{2}:\d{2}(?::\d{2})?$/.test(at.time) && nonempty(at.time_zone), "Choose the local date, time and IANA timezone.") }
      break
    }
    case "daily": case "weekly":
      assert(text(t.time) && /^\d{2}:\d{2}(?::\d{2})?$/.test(t.time) && nonempty(t.time_zone), "Choose a local time and IANA timezone.")
      if (t.kind === "weekly") assert(Array.isArray(t.weekdays) && t.weekdays.length > 0 && t.weekdays.every(day => integer(day) && day >= 1 && day <= 7) && new Set(t.weekdays).size === t.weekdays.length, "Choose at least one weekday (Monday to Sunday).")
      break
    case "cron": assert(nonempty(t.expression) && t.expression.trim().split(/\s+/).length === 5 && nonempty(t.time_zone), "Cron requires exactly five fields and an IANA timezone; seconds and macros are unsupported."); break
    case "rrule": assert(nonempty(t.expression) && t.expression.length <= 16_384, "Enter a bounded RRULE with its DTSTART and timezone or UTC start."); break
    default: throw new Error("Choose a supported schedule type.")
  }
}
function validateContext(value: unknown): asserts value is HarnessScheduleContext {
  const c = record(value)
  assert(nullableText(c.projectId) && nullableText(c.root) && (c.projectId === null) === (c.root === null) && nonempty(c.profile) && nonempty(c.provider) && nonempty(c.model) && text(c.providerFingerprint) && /^[a-f0-9]{64}$/i.test(c.providerFingerprint), "The saved session context is incomplete. Reload or choose a current saved conversation.")
  savedHarnessRuntimeConfig(c.runtimeConfig)
}
function validateTarget(value: unknown): asserts value is HarnessSessionTarget { const t = record(value); assert(nonempty(t.sessionId) && nonempty(t.sdkSessionId)); validateContext(t.context) }
export function validateHarnessDestination(value: HarnessDestination): void {
  const d = record(value)
  if (d.kind === "session") validateTarget(d.target)
  else if (d.kind === "new_once" || d.kind === "new") { const create = record(d.create); validateContext(create.context); assert(create.agentPreset === null || nonempty(create.agentPreset) && create.agentPreset.length <= 200, "An agent preset must be an exact nonempty identifier.") }
  else throw new Error("Choose a supported conversation destination.")
}
export function captureHarnessScheduleTarget(session: DshSession): HarnessSessionTarget {
  assert(session.status !== "archived", "Choose an available conversation. Archived conversations cannot receive scheduled work.")
  const runtimeConfig = savedHarnessRuntimeConfig(session.runtimeConfig)
  const target = { sessionId: session.id, sdkSessionId: session.sdkSessionId, context: { projectId: session.projectId, root: session.root, profile: session.profile, provider: session.provider, model: session.model, providerFingerprint: session.providerFingerprint ?? "", ...(runtimeConfig ? { runtimeConfig } : {}) } }
  validateTarget(target)
  return structuredClone(target)
}
function parseDefinition(value: unknown): HarnessScheduleDefinition {
  const d = record(value)
  assert(d.schemaVersion === 1 && nonempty(d.title) && nonempty(d.prompt) && nonempty(d.plannerIdentity) && "normalizedRule" in d && typeof d.startWhenIdle === "boolean" && d.latePolicy === "coalesce")
  validateHarnessTiming(d.timing as HarnessTiming); validateHarnessDestination(d.destination as HarnessDestination)
  return value as HarnessScheduleDefinition
}
export function parseHarnessSchedule(value: unknown): HarnessScheduleRecord {
  const r = record(value)
  assert(nonempty(r.id) && natural(r.revision) && natural(r.destinationGeneration) && typeof r.enabled === "boolean" && nullableTime(r.nextDueMs) && nullableText(r.lastAttemptId) && nullableText(r.activeAttemptId) && nullableTime(r.floorEndMs) && nullableText(r.blockedCode))
  parseDefinition(r.definition)
  return structuredClone(value as HarnessScheduleRecord)
}
function parseKey(value: unknown): HarnessAttemptKey { const k = record(value); assert(nonempty(k.attemptId) && nonempty(k.automationId) && natural(k.definitionRevision) && text(k.snapshotSha256) && /^[a-f0-9]{64}$/i.test(k.snapshotSha256)); return value as HarnessAttemptKey }
const delivery = new Set(["not_submitted", "effective_pending", "acknowledged", "uncertain"])
const turns = new Set(["submitting", "queued", "running", "awaiting_review", "awaiting_input", "completed", "failed", "interrupted", "unknown"])
const cleanup = new Set(["not_requested", "requested", "joining", "joined", "unconfirmed"])
export function parseHarnessScheduleRun(value: unknown): HarnessScheduleRun {
  const r = record(value); parseKey(r.key); parseDefinition(r.definition); validateTarget(r.target)
  assert(natural(r.destinationGeneration) && integer(r.acceptedAtMs) && text(r.delivery) && delivery.has(r.delivery) && text(r.turn) && turns.has(r.turn) && text(r.cleanup) && cleanup.has(r.cleanup))
  const t = record(r.trigger)
  if (t.kind === "manual") assert(nonempty(t.request_id))
  else { assert(t.kind === "scheduled"); const d = record(t.decision); assert(integer(d.originalDueMs) && integer(d.occurrenceAtMs) && nullableTime(d.nextDueMs) && (d.coalescedCount === null || natural(d.coalescedCount))) }
  assert(["pending", "delivered", "failed"].includes(String(r.notification)) && nullableText(r.deliveryGroupId) && nullableText(r.leaseId) && nullableText(r.fridayTurnId) && nullableText(r.sdkMessageId) && (r.sdkTurn === null || natural(r.sdkTurn)) && nullableTime(r.stopRequestedAtMs) && nullableTime(r.finishedAtMs) && nullableText(r.code))
  if (r.runtimeOwner !== null) { const o = record(r.runtimeOwner); assert(nonempty(o.runtimeId) && nonempty(o.hostGeneration)) }
  return structuredClone(value as HarnessScheduleRun)
}
export function sameHarnessScheduleTarget(a: HarnessSessionTarget, b: HarnessSessionTarget): boolean {
  try { validateTarget(a); validateTarget(b) } catch { return false }
  return a.sessionId === b.sessionId && a.sdkSessionId === b.sdkSessionId && a.context.projectId === b.context.projectId && a.context.root === b.context.root && a.context.profile === b.context.profile && a.context.provider === b.context.provider && a.context.model === b.context.model && a.context.providerFingerprint === b.context.providerFingerprint && sameHarnessRuntimeConfig(a.context.runtimeConfig, b.context.runtimeConfig)
}
export async function listHarnessSchedules(): Promise<HarnessScheduleRecord[]> {
  requireDesktop(); const value = await invokeCommand<unknown>("harness_schedule_list"); assert(Array.isArray(value)); const values = value.map(parseHarnessSchedule); assert(new Set(values.map(row => row.id)).size === values.length); return values
}
export async function previewHarnessSchedule(timing: HarnessTiming, referenceTimeMs: number, count = 5): Promise<HarnessSchedulePreview> {
  requireDesktop(); validateHarnessTiming(timing); assert(integer(referenceTimeMs) && natural(count) && count >= 1 && count <= 10)
  const request = structuredClone({ timing, referenceTimeMs, count })
  const value = record(await invokeCommand<unknown>("harness_schedule_preview", { request }))
  assert(value.referenceTimeMs === referenceTimeMs && nonempty(value.plannerIdentity) && "normalizedRule" in value && nullableText(value.timeZone) && typeof value.exhausted === "boolean" && Array.isArray(value.occurrences) && value.occurrences.length <= count)
  let last = referenceTimeMs
  for (const item of value.occurrences) { const date = record(item); assert(integer(date.atMs) && date.atMs >= last && nonempty(date.local) && nonempty(date.utc)); last = date.atMs }
  return structuredClone(value as unknown as HarnessSchedulePreview)
}
export async function saveHarnessSchedule(input: HarnessScheduleSaveRequest): Promise<HarnessScheduleRecord> {
  requireDesktop(); const request = structuredClone(input)
  assert(nonempty(request.id) && (request.expectedRevision === null || natural(request.expectedRevision)) && nonempty(request.title) && request.title.length <= 300 && nonempty(request.prompt) && request.prompt.length <= 100_000 && integer(request.referenceTimeMs), "Give the schedule a name, exact prompt and captured preview time.")
  validateHarnessTiming(request.timing); validateHarnessDestination(request.destination)
  const saved = parseHarnessSchedule(await invokeCommand<unknown>("harness_schedule_save", { request }))
  assert(saved.id === request.id && (request.expectedRevision === null || saved.revision > request.expectedRevision), "The save reply does not match this schedule revision. Reload before saving again.")
  return saved
}
export async function setHarnessScheduleEnabled(schedule: HarnessScheduleRecord, enabled: boolean): Promise<HarnessScheduleRecord> {
  requireDesktop(); const request = { id: schedule.id, expectedRevision: schedule.revision, enabled }
  const saved = parseHarnessSchedule(await invokeCommand<unknown>("harness_schedule_set_enabled", request)); assert(saved.id === request.id && saved.enabled === enabled && saved.revision > request.expectedRevision); return saved
}
export async function runHarnessSchedule(input: HarnessManualRequest): Promise<HarnessScheduleClaimResult> {
  requireDesktop(); const request = { ...input }; assert(nonempty(request.id) && natural(request.expectedRevision) && nonempty(request.requestId))
  const value = record(await invokeCommand<unknown>("harness_schedule_run", request)); assert(Array.isArray(value.runs) && value.runs.length > 0 && typeof value.duplicate === "boolean")
  const runs = value.runs.map(parseHarnessScheduleRun)
  assert(runs.some(run => run.key.automationId === request.id && run.key.definitionRevision === request.expectedRevision && run.trigger.kind === "manual" && run.trigger.request_id === request.requestId), "The Run receipt does not match this request. Keep its request ID and inspect history before starting another run.")
  return { runs, duplicate: value.duplicate }
}
export async function stopHarnessSchedule(key: HarnessAttemptKey): Promise<HarnessStopResult> {
  requireDesktop(); const captured = structuredClone(parseKey(key)); const value = record(await invokeCommand<unknown>("harness_schedule_stop", { key: captured }))
  assert(Array.isArray(value.attempts) && typeof value.runtimeWide === "boolean" && text(value.cleanup) && cleanup.has(value.cleanup) && (value.code === undefined || nullableText(value.code)))
  const attempts = value.attempts.map(parseKey); assert(attempts.some(item => item.attemptId === captured.attemptId && item.automationId === captured.automationId && item.definitionRevision === captured.definitionRevision && item.snapshotSha256 === captured.snapshotSha256))
  return structuredClone(value as unknown as HarnessStopResult)
}
export async function getHarnessScheduleHistory(automationId: string, before: HarnessHistoryCursor | null = null): Promise<HarnessHistoryPage> {
  requireDesktop(); const query = structuredClone({ automationId, limit: 32, before })
  const value = record(await invokeCommand<unknown>("harness_schedule_history", { query })); assert(Array.isArray(value.items) && value.items.length <= query.limit && typeof value.earlierRecordsUnavailable === "boolean" && typeof value.earlierRecordsPruned === "boolean")
  const items = value.items.map(parseHarnessScheduleRun); assert(items.every(run => run.key.automationId === automationId) && new Set(items.map(run => run.key.attemptId)).size === items.length)
  if (value.next !== null) { const next = record(value.next); assert(integer(next.acceptedAtMs) && nonempty(next.attemptId)) }
  return { items, next: structuredClone(value.next as HarnessHistoryCursor | null), earlierRecordsUnavailable: value.earlierRecordsUnavailable, earlierRecordsPruned: value.earlierRecordsPruned }
}
export async function deleteHarnessSchedule(schedule: HarnessScheduleRecord): Promise<void> {
  requireDesktop(); const value = record(await invokeCommand<unknown>("harness_schedule_delete", { id: schedule.id, expectedRevision: schedule.revision })); assert(value.deleted === true, "Deletion was not confirmed. Reload before trying again.")
}

/** Retain a manual occurrence's identity before the transport call; never auto-replay it. */
const pendingKey = "friday-harness-schedule-pending-v1"
export function readHarnessManualRequests(): HarnessManualRequest[] {
  if (typeof localStorage === "undefined") return []
  try { const value: unknown = JSON.parse(localStorage.getItem(pendingKey) ?? "[]"); if (!Array.isArray(value)) return []; return value.filter((item): item is HarnessManualRequest => { if (!item || typeof item !== "object") return false; const r = item as Record<string, unknown>; return nonempty(r.id) && natural(r.expectedRevision) && nonempty(r.requestId) }).slice(0, 200) } catch { return [] }
}
export function retainHarnessManualRequest(request: HarnessManualRequest): void {
  assert(typeof localStorage !== "undefined", "Local request storage is unavailable; Run was not submitted.")
  const raw = localStorage.getItem(pendingKey)
  if (raw !== null) {
    let stored: unknown
    try { stored = JSON.parse(raw) } catch { throw new Error("Retained Run request storage is unreadable. Inspect native history before restoring request storage; Run was not submitted.") }
    assert(Array.isArray(stored) && stored.length <= 200 && stored.every(item => { if (!item || typeof item !== "object") return false; const value = item as Record<string, unknown>; return nonempty(value.id) && natural(value.expectedRevision) && nonempty(value.requestId) }), "Retained Run request storage is invalid. Inspect native history before restoring it; Run was not submitted.")
  }
  const pending = readHarnessManualRequests(); const existing = pending.find(item => item.id === request.id)
  assert(!existing || existing.requestId === request.requestId && existing.expectedRevision === request.expectedRevision, "This schedule already has an unconfirmed Run request. Inspect it before starting another.")
  if (!existing) { assert(pending.length < 200, "Too many unconfirmed Run requests. Resolve existing requests first."); localStorage.setItem(pendingKey, JSON.stringify([...pending, request])) }
}
export function settleHarnessManualRequest(request: HarnessManualRequest): void {
  if (typeof localStorage !== "undefined") localStorage.setItem(pendingKey, JSON.stringify(readHarnessManualRequests().filter(item => item.id !== request.id || item.requestId !== request.requestId)))
}
export function harnessTimingLabel(timing: HarnessTiming): string {
  switch (timing.kind) {
    case "after": return `Once after ${timing.after_seconds} seconds`
    case "at": return typeof timing.at === "string" ? `Once at ${timing.at}` : `${timing.at.date} ${timing.at.time} · ${timing.at.time_zone}`
    case "every": return `Every ${timing.every_seconds} seconds`
    case "daily": return `Daily ${timing.time} · ${timing.time_zone}`
    case "weekly": return `${timing.weekdays.map(day => ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][day - 1]).join(", ")} ${timing.time} · ${timing.time_zone}`
    case "cron": return `${timing.expression} · ${timing.time_zone}`
    case "rrule": return "Advanced RRULE"
  }
}
export const harnessExecutionLabel = (run: HarnessScheduleRun): string => ({ submitting: "Submitting", queued: "Queued", running: "Working", awaiting_review: "Review needed", awaiting_input: "Input needed", completed: "AI turn completed", failed: "Failed", interrupted: "Interrupted", unknown: "Outcome unknown" })[run.turn]
export const harnessDeliveryLabel = (run: HarnessScheduleRun): string => ({ not_submitted: "Not submitted", effective_pending: "Submission in progress; delivery unconfirmed", acknowledged: "Delivery acknowledged", uncertain: "Delivery uncertain — do not replay" })[run.delivery]
export const harnessCleanupLabel = (run: Pick<HarnessScheduleRun, "cleanup">): string => ({ not_requested: "Not requested", requested: "Stop requested", joining: "Waiting for runtime and jobs to join", joined: "Cleanup confirmed", unconfirmed: "Cleanup unconfirmed" })[run.cleanup]
