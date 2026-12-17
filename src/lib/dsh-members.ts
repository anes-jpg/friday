import { invokeCommand, isDesktop } from "./ipc"
import type { DshSession, DshStatus } from "./dsh-harness"
import { canControlDshTeam, createDshTeamResponseGate, dshTeamViewIdentity, type DshControlStatus } from "./dsh-team"
import { dshGoalScopeEqual, isDshGoalMemberScope, type DshGoalMemberAccess, type DshGoalMemberScope } from "./dsh-goals"

export type DshMemberStatus = "running" | "stopping" | "completed" | "failed" | "cancelled" | "interrupted"
/** The native view flattens its captured binding alongside stale. */
export interface DshMemberView {
  id: string
  sessionId: string
  projectId: string | null
  sdkSessionId: string
  memberSdkSessionId: string
  parentSdkSessionId: string
  runId: string
  name: string
  provider: "spawn" | "fork"
  messageId: string
  requestId: string
  runtimeId: string
  runtimeGeneration: string
  root: string
  expectedProjectRoot: string | null
  providerProfileId: string
  providerFingerprint: string
  threadId: string
  status: DshMemberStatus
  revokedAt: number | null
  endedAt: number | null
  cleanupConfirmed: boolean
  output: string | null
  outputTruncated: boolean
  error: string | null
  createdAt: number
  updatedAt: number
  stale: boolean
  goalScope: DshGoalMemberScope | null
}
export type DshMemberOperation =
  | { kind: "members_inspect" }
  | { kind: "member_start"; mode: "spawn" | "fork"; name: string; label: string; prompt: string }
  | { kind: "member_message"; memberId: string; prompt: string }
  | { kind: "member_stop"; memberId: string; runId: string }
  | { kind: "members_stop_all" }
export interface DshMemberControlRecord {
  requestId: string; sessionId: string; projectId: string | null; sdkSessionId: string
  runtimeId: string; runtimeGeneration: string; operation: DshMemberOperation; status: DshControlStatus
  createdAt: number; updatedAt: number; result: unknown | null; error: string | null; errorCode: string | null
  goalScope: DshGoalMemberScope | null
}
export interface DshMemberControlPage { items: DshMemberControlRecord[]; offset: number; limit: number; total: number }
export const DSH_MEMBER_PROMPT_LIMIT = 16_384
export const DSH_MEMBER_NAME_LIMIT = 32
export const DSH_MEMBER_HISTORY_LIMIT = 200
export const DSH_MEMBER_PAGE_LIMIT = 32
const uuid = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
const text = (value: unknown): value is string => typeof value === "string"
const nonempty = (value: unknown): value is string => text(value) && Boolean(value.trim())
const integer = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0
const nullableText = (value: unknown) => value === null || text(value)
const nullableTime = (value: unknown) => value === null || integer(value)
const statuses = new Set(["running", "stopping", "completed", "failed", "cancelled", "interrupted"])
const progress: Record<DshControlStatus, number> = { queued: 0, delivered: 1, executing: 2, succeeded: 3, failed: 3, cancelled: 3, interrupted: 3, reconcile_required: 3 }
export const isDshMemberControlTerminal = (record: Pick<DshMemberControlRecord, "status">) => progress[record.status] === 3
export const canControlDshMembers = canControlDshTeam
export const createDshMemberResponseGate = createDshTeamResponseGate
export const dshMemberViewIdentity = dshTeamViewIdentity
function row(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The members service returned an invalid record.")
  return value as Record<string, unknown>
}
function owner(session: DshSession) {
  if (!isDesktop) throw new Error("Harness members require the Windows app.")
  return { sessionId: session.id, projectId: session.projectId }
}
export function dshMemberBelongsTo(member: DshMemberView, session: DshSession): boolean {
  return member.sessionId === session.id && member.projectId === session.projectId && member.sdkSessionId === session.sdkSessionId
    && member.memberSdkSessionId !== session.sdkSessionId && uuid(member.id) && member.threadId === `harness-member-${member.id}`
}
export function canStartDshMember(access?: DshGoalMemberAccess): boolean {
  return !access || access.loaded && (access.ownsSession ? access.canStartOrMessage && access.scope !== null : access.canIndependent)
}
export function canStopAllDshMembers(access?: DshGoalMemberAccess): boolean {
  return !access || access.loaded && !access.ownsSession && access.canIndependent
}
function memberScopeAllowed(member: DshMemberView, access: DshGoalMemberAccess | undefined, stop: boolean): boolean {
  if (member.goalScope === null) return !access || access.loaded && !access.ownsSession && access.canIndependent
  // Native labels revoked/stopping/ended activations stale. That prevents new
  // input, but exact historical Stop/cleanup keeps its captured scope checks.
  return Boolean(access?.loaded && access.ownsSession && (stop || !member.stale) && access.runtimeGeneration === member.runtimeGeneration
    && dshGoalScopeEqual(member.goalScope, access.scope) && (stop ? access.canStop : access.canStartOrMessage))
}
export function dshMemberBindingEqual(a: DshMemberView, b: DshMemberView): boolean {
  return a.id === b.id && a.sessionId === b.sessionId && a.projectId === b.projectId && a.sdkSessionId === b.sdkSessionId
    && a.memberSdkSessionId === b.memberSdkSessionId && a.parentSdkSessionId === b.parentSdkSessionId && a.runId === b.runId
    && a.runtimeId === b.runtimeId && a.runtimeGeneration === b.runtimeGeneration && a.root === b.root
    && a.expectedProjectRoot === b.expectedProjectRoot && a.providerProfileId === b.providerProfileId
    && a.providerFingerprint === b.providerFingerprint && dshGoalScopeEqual(a.goalScope, b.goalScope)
}
export function dshMemberControlInContext(record: DshMemberControlRecord, access?: DshGoalMemberAccess): boolean {
  if (record.operation.kind === "members_inspect") return record.goalScope === null
  if (!access) return record.goalScope === null
  return access.loaded && (access.ownsSession ? record.goalScope !== null && dshGoalScopeEqual(record.goalScope, access.scope)
    && (!access.runtimeGeneration || record.runtimeGeneration === access.runtimeGeneration) : record.goalScope === null)
}
export function canMessageDshMember(member: DshMemberView, session: DshSession, runtime: DshStatus | undefined, access?: DshGoalMemberAccess): boolean {
  return canControlDshMembers(session, runtime) && dshMemberBelongsTo(member, session) && !member.stale && member.revokedAt === null
    && member.endedAt === null && member.status === "running" && member.runtimeId === runtime?.runtimeId
    && member.expectedProjectRoot === session.root && member.providerProfileId === session.provider
    && (!session.providerFingerprint || member.providerFingerprint === session.providerFingerprint) && memberScopeAllowed(member, access, false)
}
export function canStopDshMember(member: DshMemberView, session: DshSession, runtime: DshStatus | undefined, access?: DshGoalMemberAccess): boolean {
  const stopNeeded = !member.stale && member.status === "running" && member.endedAt === null && member.revokedAt === null
    || member.status === "stopping" && member.revokedAt !== null
    || member.endedAt !== null && !member.cleanupConfirmed && member.status !== "running" && member.status !== "stopping"
  return canControlDshMembers(session, runtime) && dshMemberBelongsTo(member, session) && member.runtimeId === runtime?.runtimeId
    && member.expectedProjectRoot === session.root && member.providerProfileId === session.provider
    && (!session.providerFingerprint || member.providerFingerprint === session.providerFingerprint) && stopNeeded && memberScopeAllowed(member, access, true)
}
function decodeMember(value: unknown, session: DshSession): DshMemberView {
  const item = row(value)
  for (const key of ["id", "sessionId", "sdkSessionId", "memberSdkSessionId", "parentSdkSessionId", "runId", "name", "messageId", "requestId", "runtimeId", "runtimeGeneration", "root", "providerProfileId", "providerFingerprint", "threadId"]) {
    if (!nonempty(item[key])) throw new Error("The saved member is missing its exact captured identity.")
  }
  if (!nullableText(item.projectId) || !nullableText(item.expectedProjectRoot) || !["spawn", "fork"].includes(String(item.provider))
    || !statuses.has(String(item.status)) || !integer(item.createdAt) || !integer(item.updatedAt) || !nullableTime(item.revokedAt) || !nullableTime(item.endedAt)
    || typeof item.cleanupConfirmed !== "boolean" || typeof item.outputTruncated !== "boolean" || typeof item.stale !== "boolean"
    || !(item.goalScope === null || isDshGoalMemberScope(item.goalScope))
    || !nullableText(item.output) || !nullableText(item.error) || text(item.output) && item.output.length > 65_536 || text(item.error) && item.error.length > 8192) throw new Error("The saved member has invalid lifecycle or output evidence.")
  const member = item as unknown as DshMemberView
  if (!dshMemberBelongsTo(member, session)) throw new Error("This member belongs to another session or binding.")
  return member
}
export function validateDshMemberOperation(operation: DshMemberOperation): void {
  const value = row(operation)
  const bounded = (item: unknown, max: number) => nonempty(item) && item.length <= max && !item.includes("\0")
  const identifier = (item: unknown) => bounded(item, 200) && !/[\x00-\x1f\x7f]/.test(String(item))
  if (value.kind === "members_inspect" || value.kind === "members_stop_all") return
  if (value.kind === "member_start" && (value.mode === "spawn" || value.mode === "fork") && text(value.name)
    && /^[a-z][a-z0-9-]{0,31}$/.test(value.name) && value.name !== "lead" && bounded(value.label, 200) && bounded(value.prompt, DSH_MEMBER_PROMPT_LIMIT)) return
  if (value.kind === "member_message" && identifier(value.memberId) && bounded(value.prompt, DSH_MEMBER_PROMPT_LIMIT)) return
  if (value.kind === "member_stop" && identifier(value.memberId) && identifier(value.runId)) return
  throw new Error("Use a lowercase member name of 1–32 letters, numbers or hyphens, starting with a letter; lead is reserved. A task label has 200 characters and a prompt 16,384. Stop requires the exact actor and run.")
}
export function dshMemberOperationLabel(operation: DshMemberOperation): string {
  if (operation.kind === "members_inspect") return "Inspect members"
  if (operation.kind === "members_stop_all") return "Stop all members"
  if (operation.kind === "member_start") return operation.mode === "fork" ? "Fork member" : "Spawn member"
  return operation.kind === "member_message" ? "Message member" : "Stop member"
}
function decodeControl(value: unknown, session: DshSession, requestId?: string): DshMemberControlRecord {
  const item = row(value)
  if (!uuid(item.requestId) || !nonempty(item.runtimeId) || !nonempty(item.runtimeGeneration) || !Object.hasOwn(progress, String(item.status))
    || !integer(item.createdAt) || !integer(item.updatedAt) || !nullableText(item.error) || !nullableText(item.errorCode)
    || !(item.goalScope === null || isDshGoalMemberScope(item.goalScope))) throw new Error("The members service returned invalid operation evidence.")
  validateDshMemberOperation(item.operation as DshMemberOperation)
  if (item.goalScope !== null && !["member_start", "member_message", "member_stop"].includes(String(row(item.operation).kind))) throw new Error("This operation cannot carry goal member authority.")
  if (item.sessionId !== session.id || item.projectId !== session.projectId || item.sdkSessionId !== session.sdkSessionId || requestId !== undefined && item.requestId !== requestId) throw new Error("This member operation belongs to another session or request.")
  return item as unknown as DshMemberControlRecord
}
const operationIdentity = (operation: DshMemberOperation) => JSON.stringify(Object.entries(operation).filter(([, value]) => value !== undefined).sort(([a], [b]) => a.localeCompare(b)))
export function dshMemberControlMatchesRequest(record: DshMemberControlRecord, expected: { requestId: string; operation: DshMemberOperation; goalScope?: DshGoalMemberScope | null; runtimeGeneration?: string }, runtimeId: string | null | undefined): boolean {
  return record.requestId === expected.requestId && record.runtimeId === runtimeId && operationIdentity(record.operation) === operationIdentity(expected.operation)
    && dshGoalScopeEqual(record.goalScope, expected.goalScope ?? null) && (expected.runtimeGeneration === undefined || record.runtimeGeneration === expected.runtimeGeneration)
}
type ControlIdentity = Pick<DshMemberControlRecord, "runtimeId" | "operation"> & { runtimeGeneration?: string; goalScope?: DshGoalMemberScope | null }
function checkIdentity(record: DshMemberControlRecord, expected?: ControlIdentity): DshMemberControlRecord {
  if (expected && (record.runtimeId !== expected.runtimeId || expected.runtimeGeneration !== undefined && record.runtimeGeneration !== expected.runtimeGeneration || operationIdentity(record.operation) !== operationIdentity(expected.operation)
    || !dshGoalScopeEqual(record.goalScope, expected.goalScope ?? null))) throw new Error("This member request changed runtime generation or operation or goal scope. Check saved evidence before retrying.")
  return record
}
export function canAdvanceDshMemberControl(previous: DshMemberControlRecord, next: DshMemberControlRecord): boolean {
  const sameRequest = previous.requestId === next.requestId && previous.sessionId === next.sessionId
    && previous.projectId === next.projectId && previous.sdkSessionId === next.sdkSessionId && previous.runtimeId === next.runtimeId
    && previous.runtimeGeneration === next.runtimeGeneration && operationIdentity(previous.operation) === operationIdentity(next.operation) && dshGoalScopeEqual(previous.goalScope, next.goalScope)
    && previous.createdAt === next.createdAt && next.updatedAt >= previous.updatedAt
  if (!sameRequest) return false
  // An unchanged terminal re-read confirms evidence, never a new transition.
  if (isDshMemberControlTerminal(previous)) return next.status === previous.status && next.updatedAt === previous.updatedAt
    && next.error === previous.error && next.errorCode === previous.errorCode && JSON.stringify(next.result) === JSON.stringify(previous.result)
  return progress[next.status] >= progress[previous.status]
}
export async function listDshMembers(session: DshSession): Promise<DshMemberView[]> {
  const captured = { ...session }
  const values = await invokeCommand<unknown>("dsh_members_list", owner(captured))
  if (!Array.isArray(values) || values.length > DSH_MEMBER_HISTORY_LIMIT) throw new Error("The members service returned invalid saved history.")
  const members = values.map(value => decodeMember(value, captured))
  if (new Set(members.map(member => member.id)).size !== members.length) throw new Error("The saved member history repeats a binding.")
  return members
}
export async function listDshMemberControls(session: DshSession): Promise<DshMemberControlPage> {
  const captured = { ...session }
  const value = row(await invokeCommand<unknown>("dsh_member_controls_list", { ...owner(captured), offset: 0, limit: DSH_MEMBER_PAGE_LIMIT }))
  if (!Array.isArray(value.items) || value.items.length > DSH_MEMBER_PAGE_LIMIT || value.offset !== 0 || value.limit !== DSH_MEMBER_PAGE_LIMIT || !integer(value.total) || value.total < value.items.length) throw new Error("The members service returned invalid operation history.")
  return { items: value.items.map(item => decodeControl(item, captured)), offset: 0, limit: DSH_MEMBER_PAGE_LIMIT, total: value.total }
}
export async function submitDshMemberControl(session: DshSession, runtime: DshStatus | undefined, requestId: string, operation: DshMemberOperation, expectedGeneration?: string, goalScope: DshGoalMemberScope | null = null): Promise<DshMemberControlRecord> {
  const captured = { ...session }, commandOwner = owner(captured), runtimeId = runtime?.runtimeId
  if (!canControlDshMembers(captured, runtime) || !runtimeId) throw new Error("Connect this session’s exact runtime before controlling members.")
  if (!uuid(requestId)) throw new Error("Retain the original member operation request ID.")
  const capturedOperation = structuredClone(operation)
  validateDshMemberOperation(capturedOperation)
  const capturedScope = goalScope === null ? null : structuredClone(goalScope)
  if (capturedScope !== null && (!isDshGoalMemberScope(capturedScope) || !["member_start", "member_message", "member_stop"].includes(capturedOperation.kind))) throw new Error("Goal member controls permit only exact scoped Start, Message or Stop; Stop all is unavailable.")
  // There is deliberately no generic fallback if native scoped admission fails.
  const command = capturedScope === null ? "dsh_control_submit" : "dsh_goal_member_control_submit"
  const record = decodeControl(await invokeCommand<unknown>(command, { ...commandOwner, runtimeId, requestId, operation: capturedOperation, ...(capturedScope ? { goalScope: capturedScope } : {}) }), captured, requestId)
  return checkIdentity(record, { runtimeId, operation: capturedOperation, runtimeGeneration: expectedGeneration, goalScope: capturedScope })
}
async function readControl(command: "dsh_control_get" | "dsh_control_cancel", session: DshSession, requestId: string, expected?: ControlIdentity): Promise<DshMemberControlRecord> {
  const captured = { ...session }, capturedExpected = expected && structuredClone(expected)
  return checkIdentity(decodeControl(await invokeCommand<unknown>(command, { ...owner(captured), requestId }), captured, requestId), capturedExpected)
}
export const getDshMemberControl = (session: DshSession, requestId: string, expected?: ControlIdentity) => readControl("dsh_control_get", session, requestId, expected)
export const cancelDshMemberControl = (session: DshSession, requestId: string, expected: ControlIdentity) => readControl("dsh_control_cancel", session, requestId, expected)
