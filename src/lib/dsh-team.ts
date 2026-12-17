import { invokeCommand, isDesktop } from "./ipc"
import { dshRuntimeMatchesSession, type DshSession, type DshStatus } from "./dsh-harness"

export type DshTeamTaskStatus = "pending" | "in_progress" | "completed" | "deleted"
export interface DshTeamTask {
  id: string
  revision: number
  subject: string
  description: string
  status: DshTeamTaskStatus
  ownerId?: string
  ownerName?: string
  blockedBy: string[]
  writeScopes: string[]
  ready: boolean
  writeScopeWarnings: string[]
}
export type DshTeamUpdate =
  | { kind: "team_update_task"; taskId: string; expectedRevision: number; action: "claim" | "release" | "complete" | "reopen" | "delete" }
  | { kind: "team_update_task"; taskId: string; expectedRevision: number; action: "edit"; subject?: string; description?: string; writeScopes?: string[] }
  | { kind: "team_update_task"; taskId: string; expectedRevision: number; action: "set_dependencies"; blockedBy: string[] }
  | { kind: "team_update_task"; taskId: string; expectedRevision: number; action: "reassign"; owner?: string }
export type DshTeamOperation =
  | { kind: "team_inspect" }
  | { kind: "team_set_enabled"; enabled: boolean }
  | { kind: "team_create_task"; subject: string; description: string; blockedBy: string[]; writeScopes: string[] }
  | DshTeamUpdate
export type DshControlStatus = "queued" | "delivered" | "executing" | "succeeded" | "failed" | "cancelled" | "interrupted" | "reconcile_required"
export interface DshTeamControlRecord {
  requestId: string
  sessionId: string
  projectId: string | null
  sdkSessionId: string
  runtimeId: string
  runtimeGeneration: string
  operation: DshTeamOperation
  status: DshControlStatus
  createdAt: number
  updatedAt: number
  result: unknown | null
  error: string | null
  errorCode: string | null
}
export interface DshTeamControlPage { items: DshTeamControlRecord[]; offset: number; limit: number; total: number }
export interface DshTeamSnapshot {
  sessionId: string
  projectId: string | null
  runtimeId: string | null
  runtimeGeneration: string | null
  revision: number
  enabled: boolean
  tasks: DshTeamTask[]
  updatedAt: number | null
  stale: boolean
  reconcileRequired: boolean
  offset: number
  limit: number
  total: number
}
export const DSH_TEAM_SUBJECT_LIMIT = 200
export const DSH_TEAM_DESCRIPTION_LIMIT = 16_384
export const DSH_TEAM_TASK_LIMIT = 256
export const DSH_TEAM_PAGE_LIMIT = 32
const controlStatuses = new Set<DshControlStatus>(["queued", "delivered", "executing", "succeeded", "failed", "cancelled", "interrupted", "reconcile_required"])
const terminalStatuses = new Set<DshControlStatus>(["succeeded", "failed", "cancelled", "interrupted", "reconcile_required"])
export const isDshTeamControlTerminal = (record: Pick<DshTeamControlRecord, "status">) => terminalStatuses.has(record.status)
export const isDshTeamPersistenceUncertain = (record: DshTeamControlRecord) => record.status === "reconcile_required" || record.errorCode === "TEAM_TASK_PERSISTENCE_UNCONFIRMED"

function row(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The team service returned an invalid record. Refresh before continuing.")
  return value as Record<string, unknown>
}
const text = (value: unknown): value is string => typeof value === "string"
const integer = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(text)
const nullableText = (value: unknown): value is string | null => value === null || text(value)
function owner(session: DshSession) {
  if (!isDesktop) throw new Error("Team boards require the Windows app.")
  return { sessionId: session.id, projectId: session.projectId }
}
export function dshTeamSnapshotBelongsTo(snapshot: DshTeamSnapshot, session: DshSession): boolean {
  return snapshot.sessionId === session.id && snapshot.projectId === session.projectId
}
export function dshTeamControlBelongsTo(record: DshTeamControlRecord, session: DshSession): boolean {
  return record.sessionId === session.id && record.projectId === session.projectId && record.sdkSessionId === session.sdkSessionId
}
export function canControlDshTeam(session: DshSession, runtime: DshStatus | undefined): boolean {
  return isDesktop && session.status !== "archived" && dshRuntimeMatchesSession(runtime, session)
}
export function canChangeDshTeam(snapshot: DshTeamSnapshot | null, session: DshSession, runtime: DshStatus | undefined, requireEnabled = true): boolean {
  return Boolean(snapshot && canControlDshTeam(session, runtime) && dshTeamSnapshotBelongsTo(snapshot, session)
    && snapshot.runtimeId === runtime?.runtimeId && snapshot.runtimeGeneration && !snapshot.stale && !snapshot.reconcileRequired
    && (!requireEnabled || snapshot.enabled))
}
export function dshTeamViewIdentity(session: DshSession, runtime: DshStatus | undefined): string {
  return JSON.stringify([session.id, session.sdkSessionId, session.projectId, session.root, session.profile, session.provider, session.model, session.providerFingerprint, session.status === "archived", runtime?.runtimeId, runtime?.running, runtime?.initialized, runtime?.cwd, runtime?.profile, runtime?.providerId, runtime?.model])
}
/** Each channel has a latest request; an A → B → A selection cannot revive old work. */
export function createDshTeamResponseGate() {
  let identity = "", generation = 0, sequence = 0
  const latest = new Map<string, number>()
  return {
    setOwner(next: string) { if (next !== identity) { identity = next; generation += 1; latest.clear() } },
    begin(channel: string) { const request = { identity, generation, channel, sequence: ++sequence }; latest.set(channel, request.sequence); return request },
    invalidate() { generation += 1; latest.clear() },
    accepts(request: { identity: string; generation: number; channel: string; sequence: number }) { return request.identity === identity && request.generation === generation && latest.get(request.channel) === request.sequence },
  }
}
export function dshTeamOperationLabel(operation: DshTeamOperation): string {
  if (operation.kind === "team_inspect") return "Refresh board"
  if (operation.kind === "team_set_enabled") return operation.enabled ? "Enable team board" : "Disable team board"
  if (operation.kind === "team_create_task") return "Create task"
  const labels: Record<DshTeamUpdate["action"], string> = { claim: "Claim task", release: "Release task", complete: "Complete task", reopen: "Reopen task", delete: "Delete task", edit: "Edit task", set_dependencies: "Change dependencies", reassign: "Reassign task" }
  return labels[operation.action]
}
export function dshTeamLines(value: string): string[] { return [...new Set(value.split(/\r?\n/).map(item => item.trim()).filter(Boolean))] }
export function validateDshTeamOperation(operation: DshTeamOperation): void {
  const value = row(operation)
  if (value.kind === "team_inspect") return
  if (value.kind === "team_set_enabled" && typeof value.enabled === "boolean") return
  const validateSubject = (subject: unknown) => { if (!text(subject) || !subject.trim() || subject.length > DSH_TEAM_SUBJECT_LIMIT) throw new Error("Enter a task subject of 1–200 characters.") }
  const validateDescription = (description: unknown) => { if (!text(description) || !description.trim() || description.length > DSH_TEAM_DESCRIPTION_LIMIT) throw new Error("Enter a task description of 1–16,384 characters.") }
  if (value.kind === "team_create_task") {
    validateSubject(value.subject); validateDescription(value.description)
    if (strings(value.blockedBy) && strings(value.writeScopes)) return
  }
  if (value.kind === "team_update_task" && text(value.taskId) && value.taskId.trim() && integer(value.expectedRevision) && value.expectedRevision > 0) {
    if (["claim", "release", "complete", "reopen", "delete"].includes(String(value.action))) return
    if (value.action === "set_dependencies" && strings(value.blockedBy)) return
    if (value.action === "reassign" && (value.owner === undefined || text(value.owner) && value.owner.trim())) return
    if (value.action === "edit") {
      if (value.subject !== undefined) validateSubject(value.subject)
      if (value.description !== undefined) validateDescription(value.description)
      if (value.writeScopes !== undefined && !strings(value.writeScopes)) throw new Error("Write scopes must be a list of workspace prefixes.")
      if (value.subject !== undefined || value.description !== undefined || value.writeScopes !== undefined) return
    }
  }
  throw new Error("This task operation is incomplete. Refresh the current task revision before continuing.")
}
function decodeTask(value: unknown): DshTeamTask {
  const item = row(value)
  if (!text(item.id) || !item.id || !integer(item.revision) || item.revision < 1 || !text(item.subject) || !text(item.description)
    || !["pending", "in_progress", "completed", "deleted"].includes(String(item.status))
    || item.ownerId !== undefined && !text(item.ownerId) || item.ownerName !== undefined && !text(item.ownerName)
    || !strings(item.blockedBy) || !strings(item.writeScopes) || typeof item.ready !== "boolean" || !strings(item.writeScopeWarnings)) throw new Error("The saved board contains an invalid task. Refresh before making changes.")
  return item as unknown as DshTeamTask
}
function decodeControl(value: unknown, session: DshSession, requestId?: string): DshTeamControlRecord {
  const item = row(value)
  if (!text(item.requestId) || !text(item.sessionId) || !nullableText(item.projectId) || !text(item.sdkSessionId)
    || !text(item.runtimeId) || !item.runtimeId || !text(item.runtimeGeneration) || !item.runtimeGeneration || !controlStatuses.has(item.status as DshControlStatus)
    || !integer(item.createdAt) || !integer(item.updatedAt) || !nullableText(item.error) || !nullableText(item.errorCode)) throw new Error("The team service returned invalid operation evidence.")
  validateDshTeamOperation(item.operation as DshTeamOperation)
  const record = item as unknown as DshTeamControlRecord
  if (!dshTeamControlBelongsTo(record, session) || requestId !== undefined && record.requestId !== requestId) throw new Error("This team operation belongs to another session or request. Refresh this workspace.")
  return record
}
export async function getDshTeamSnapshot(session: DshSession): Promise<DshTeamSnapshot> {
  const captured = { ...session }
  const commandOwner = owner(captured)
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let first: DshTeamSnapshot | null = null, changed = false
    const tasks: DshTeamTask[] = []
    for (let offset = 0; offset < DSH_TEAM_TASK_LIMIT; offset += DSH_TEAM_PAGE_LIMIT) {
      const value = row(await invokeCommand<unknown>("dsh_team_snapshot", { ...commandOwner, offset, limit: DSH_TEAM_PAGE_LIMIT }))
      if (!text(value.sessionId) || !nullableText(value.projectId) || !nullableText(value.runtimeId) || !nullableText(value.runtimeGeneration)
        || !integer(value.revision) || typeof value.enabled !== "boolean" || !Array.isArray(value.tasks) || value.tasks.length > DSH_TEAM_PAGE_LIMIT
        || value.updatedAt !== null && !integer(value.updatedAt) || typeof value.stale !== "boolean" || typeof value.reconcileRequired !== "boolean"
        || value.offset !== offset || value.limit !== DSH_TEAM_PAGE_LIMIT || !integer(value.total) || value.total > DSH_TEAM_TASK_LIMIT || value.total < offset + value.tasks.length) throw new Error("The team service returned an invalid saved board.")
      const page = { ...value, tasks: value.tasks.map(decodeTask) } as unknown as DshTeamSnapshot
      if (!dshTeamSnapshotBelongsTo(page, captured)) throw new Error("This saved board belongs to another session or workspace.")
      if (!first) first = page
      if (page.revision !== first.revision || page.runtimeId !== first.runtimeId || page.runtimeGeneration !== first.runtimeGeneration || page.total !== first.total || page.enabled !== first.enabled || page.stale !== first.stale || page.reconcileRequired !== first.reconcileRequired) { changed = true; break }
      tasks.push(...page.tasks)
      if (tasks.length >= first.total) {
        if (tasks.length !== first.total || new Set(tasks.map(task => task.id)).size !== tasks.length) throw new Error("The saved board contains inconsistent task pages. Refresh before changing work.")
        return { ...first, tasks }
      }
      if (page.tasks.length !== DSH_TEAM_PAGE_LIMIT) throw new Error("The saved board is missing a task page. Refresh before changing work.")
    }
    if (!changed) break
  }
  throw new Error("The saved board changed while loading its pages. Refresh again before changing work.")
}
export async function listDshTeamControls(session: DshSession): Promise<DshTeamControlPage> {
  const captured = { ...session }
  const value = row(await invokeCommand<unknown>("dsh_control_list", { ...owner(captured), offset: 0, limit: DSH_TEAM_PAGE_LIMIT }))
  if (!Array.isArray(value.items) || value.items.length > DSH_TEAM_PAGE_LIMIT || value.offset !== 0 || value.limit !== DSH_TEAM_PAGE_LIMIT || !integer(value.total) || value.total < value.items.length) throw new Error("The team service returned invalid operation history.")
  return { items: value.items.map(item => decodeControl(item, captured)), offset: 0, limit: value.limit, total: value.total }
}
type DshTeamControlIdentity = Pick<DshTeamControlRecord, "runtimeId" | "runtimeGeneration" | "operation">
const operationIdentity = (operation: DshTeamOperation) => JSON.stringify(Object.entries(operation).filter(([, value]) => value !== undefined).sort(([left], [right]) => left.localeCompare(right)))
const controlProgress: Record<DshControlStatus, number> = { queued: 0, delivered: 1, executing: 2, succeeded: 3, failed: 3, cancelled: 3, interrupted: 3, reconcile_required: 3 }
export function canAdvanceDshTeamControl(previous: DshTeamControlRecord, next: DshTeamControlRecord): boolean {
  return !isDshTeamControlTerminal(previous) && previous.requestId === next.requestId && previous.sessionId === next.sessionId
    && previous.projectId === next.projectId && previous.sdkSessionId === next.sdkSessionId
    && previous.runtimeId === next.runtimeId && previous.runtimeGeneration === next.runtimeGeneration
    && operationIdentity(previous.operation) === operationIdentity(next.operation)
    && next.updatedAt >= previous.updatedAt && controlProgress[next.status] >= controlProgress[previous.status]
}
function checkControlIdentity(record: DshTeamControlRecord, expected?: DshTeamControlIdentity): DshTeamControlRecord {
  if (expected && (record.runtimeId !== expected.runtimeId || record.runtimeGeneration !== expected.runtimeGeneration || operationIdentity(record.operation) !== operationIdentity(expected.operation))) throw new Error("This saved request changed runtime generation or operation. Refresh before continuing.")
  return record
}
export async function getDshTeamControl(session: DshSession, requestId: string, expected?: DshTeamControlIdentity | null): Promise<DshTeamControlRecord> {
  const captured = { ...session }
  return checkControlIdentity(decodeControl(await invokeCommand<unknown>("dsh_control_get", { ...owner(captured), requestId }), captured, requestId), expected || undefined)
}
export async function cancelDshTeamControl(session: DshSession, requestId: string, expected?: DshTeamControlIdentity): Promise<DshTeamControlRecord> {
  const captured = { ...session }
  return checkControlIdentity(decodeControl(await invokeCommand<unknown>("dsh_control_cancel", { ...owner(captured), requestId }), captured, requestId), expected)
}
export async function submitDshTeamControl(session: DshSession, runtime: DshStatus | undefined, requestId: string, operation: DshTeamOperation, expectedGeneration?: string | null): Promise<DshTeamControlRecord> {
  const captured = { ...session }
  const commandOwner = owner(captured)
  if (!canControlDshTeam(captured, runtime) || !runtime?.runtimeId) throw new Error("Connect this session’s exact runtime before changing or refreshing its team board.")
  const runtimeId = runtime.runtimeId
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(requestId)) throw new Error("A team operation requires its original request ID.")
  const capturedOperation = structuredClone(operation)
  validateDshTeamOperation(capturedOperation)
  const record = decodeControl(await invokeCommand<unknown>("dsh_control_submit", { ...commandOwner, runtimeId, requestId, operation: capturedOperation }), captured, requestId)
  if (record.runtimeId !== runtimeId || expectedGeneration && record.runtimeGeneration !== expectedGeneration || operationIdentity(record.operation) !== operationIdentity(capturedOperation)) throw new Error("The team operation returned another runtime generation or operation. Check its saved status before retrying.")
  return record
}
