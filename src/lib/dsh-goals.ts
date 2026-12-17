import { invokeCommand, isDesktop } from "./ipc"
import type { DshSession, DshStatus } from "./dsh-harness"
import { canControlDshTeam, createDshTeamResponseGate, dshTeamViewIdentity } from "./dsh-team"

export interface DshGoalReason { code: string; message: string }
export interface DshGoalView {
  id: string; revision: number; objective: string
  phase: "active" | "paused" | "blocked" | "complete"
  maxGoalRounds: number; roundsStarted: number; createdAt: number; updatedAt: number
  activation: "armed" | "disarmed"; blockedReason?: DshGoalReason
}
export interface DshGoalMemberScope { runId: string; goalId: string; revision: number }
type GoalRef = { goalId: string; revision: number }
export type DshGoalOperation =
  | { kind: "inspect" }
  | { kind: "create"; objective: string; maxGoalRounds?: number }
  | ({ kind: "edit"; objective?: string; maxGoalRounds?: number } & GoalRef)
  | ({ kind: "pause" | "resume" | "complete" | "clear" | "stop" } & GoalRef)
  | ({ kind: "block"; code: string; message: string } & GoalRef)
  | { kind: "reconcile"; ticketId: string }
export type DshGoalRequestStatus = "queued" | "prepared" | "delivered" | "executing" | "succeeded" | "reconcile_required"
export interface DshGoalRequest {
  requestId: string; sessionId: string; sdkSessionId: string; runtimeId: string; runtimeGeneration: string
  operation: DshGoalOperation; status: DshGoalRequestStatus; runId: string | null
  createdAt: number; updatedAt: number; error: DshGoalReason | null
}
export interface DshGoalRun {
  id: string; state: "preparing" | "active" | "stopping" | "closing" | "reconcile_required" | "interrupted" | "released"
  revokedAt: number | null; goalId: string | null; goalRevision: number | null; lastRound: number
  turn: number | null; step: number | null; admissionId: string | null; updatedAt: number
}
export interface DshGoalSnapshot {
  sessionId: string; projectId: string | null; goal: DshGoalView | null; run: DshGoalRun | null
  stale: boolean; reconcileRequired: boolean; updatedAt: number | null
}
export interface DshGoalRecoveryPreview {
  ticketId: string; runId: string; goal: DshGoalView | null
  deadGeneration: { runtimeId: string; generation: string; epochId: string; proofId: string; basis: "guardian_process_tree_join" | "native_runtime_join" | "native_restart_witness" }
  expiresAt: number
}
export interface DshGoalExpectedRequest {
  requestId: string; runtimeId: string; operation: DshGoalOperation; runtimeGeneration?: string
}
/** No scope means independent controls only after the goal snapshot was read. */
export interface DshGoalMemberAccess {
  loaded: boolean; ownsSession: boolean; scope: DshGoalMemberScope | null
  runtimeGeneration: string | null
  canIndependent: boolean; canStartOrMessage: boolean; canStop: boolean; reason: string
}
export const DSH_GOAL_OBJECTIVE_LIMIT = 16_384
export const DSH_GOAL_DEFAULT_ROUNDS = 256
export const DSH_GOAL_INSPECTION_MAX_AGE = 60_000
const progress: Record<DshGoalRequestStatus, number> = { queued: 0, prepared: 1, delivered: 2, executing: 3, succeeded: 4, reconcile_required: 4 }
const uuid = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
const text = (value: unknown): value is string => typeof value === "string"
const integer = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0
const positive = (value: unknown): value is number => integer(value) && value > 0
const nullableText = (value: unknown): value is string | null => value === null || text(value)
const nullableTime = (value: unknown): value is number | null => value === null || integer(value)
const identifier = (value: unknown): value is string => text(value) && value.length > 0 && value.length <= 200 && !/[\x00-\x1f\x7f]/.test(value)
function row(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The goal service returned an invalid record. Inspect before continuing.")
  return value as Record<string, unknown>
}
function onlyKeys(value: Record<string, unknown>, keys: string[]) { return Object.keys(value).every(key => keys.includes(key)) }
export function dshGoalScalarLength(value: string): number { return Array.from(value).length }
function bounded(value: unknown, limit: number): value is string {
  if (!text(value) || !value.trim() || value.includes("\0")) return false
  let length = 0
  for (const scalar of value) { const point = scalar.codePointAt(0) ?? 0; if (point >= 0xd800 && point <= 0xdfff || ++length > limit) return false }
  return true
}
export function validateDshGoalOperation(operation: DshGoalOperation): void {
  const value = row(operation)
  const reference = identifier(value.goalId) && positive(value.revision)
  if (value.kind === "inspect" && onlyKeys(value, ["kind"])) return
  if (value.kind === "reconcile" && identifier(value.ticketId) && onlyKeys(value, ["kind", "ticketId"])) return
  if (value.kind === "create" && bounded(value.objective, DSH_GOAL_OBJECTIVE_LIMIT)
    && (value.maxGoalRounds === undefined || positive(value.maxGoalRounds)) && onlyKeys(value, ["kind", "objective", "maxGoalRounds"])) return
  if (value.kind === "edit" && reference && (value.objective !== undefined || value.maxGoalRounds !== undefined)
    && (value.objective === undefined || bounded(value.objective, DSH_GOAL_OBJECTIVE_LIMIT))
    && (value.maxGoalRounds === undefined || positive(value.maxGoalRounds)) && onlyKeys(value, ["kind", "goalId", "revision", "objective", "maxGoalRounds"])) return
  if (["pause", "resume", "complete", "clear", "stop"].includes(String(value.kind)) && reference && onlyKeys(value, ["kind", "goalId", "revision"])) return
  if (value.kind === "block" && reference && identifier(value.code) && bounded(value.message, 4096) && onlyKeys(value, ["kind", "goalId", "revision", "code", "message"])) return
  throw new Error("Enter an objective of 1–16,384 characters and a positive whole-number round limit. Edits need a changed field and the exact current goal revision.")
}
/** Preserve omissions on the wire: undefined is omitted; explicit null is invalid. */
export function captureDshGoalOperation(operation: DshGoalOperation): DshGoalOperation {
  const captured = Object.fromEntries(Object.entries(structuredClone(operation)).filter(([, value]) => value !== undefined)) as unknown as DshGoalOperation
  validateDshGoalOperation(captured)
  return captured
}
const operationIdentity = (operation: DshGoalOperation) => JSON.stringify(Object.entries(captureDshGoalOperation(operation)).sort(([a], [b]) => a.localeCompare(b)))
export const isDshGoalRequestTerminal = (record: Pick<DshGoalRequest, "status">) => progress[record.status] === 4
export const createDshGoalResponseGate = createDshTeamResponseGate
export const dshGoalViewIdentity = dshTeamViewIdentity
export function dshGoalSessionIdentity(session: DshSession): string {
  return JSON.stringify([session.id, session.sdkSessionId, session.projectId, session.root, session.profile, session.provider, session.model, session.providerFingerprint ?? null])
}
export function isDshGoalMemberScope(value: unknown): value is DshGoalMemberScope {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const scope = value as Record<string, unknown>
  return onlyKeys(scope, ["runId", "goalId", "revision"]) && identifier(scope.runId) && identifier(scope.goalId) && positive(scope.revision)
}
export function dshGoalScopeEqual(a: DshGoalMemberScope | null, b: DshGoalMemberScope | null): boolean {
  return a === null && b === null || Boolean(a && b && a.runId === b.runId && a.goalId === b.goalId && a.revision === b.revision)
}
function decodeReason(value: unknown): DshGoalReason {
  const item = row(value)
  if (!identifier(item.code) || !bounded(item.message, 8192)) throw new Error("The goal service returned an invalid explanation.")
  return { code: item.code, message: item.message }
}
function decodeGoal(value: unknown): DshGoalView {
  const item = row(value)
  if (!identifier(item.id) || !positive(item.revision) || !bounded(item.objective, DSH_GOAL_OBJECTIVE_LIMIT)
    || !["active", "paused", "blocked", "complete"].includes(String(item.phase)) || !["armed", "disarmed"].includes(String(item.activation))
    || !positive(item.maxGoalRounds) || !integer(item.roundsStarted) || !integer(item.createdAt) || !integer(item.updatedAt) || item.updatedAt < item.createdAt) throw new Error("The saved goal has invalid lifecycle evidence.")
  if (item.blockedReason !== undefined) decodeReason(item.blockedReason)
  return structuredClone(item) as unknown as DshGoalView
}
function decodeRun(value: unknown): DshGoalRun {
  const item = row(value)
  if (!identifier(item.id) || !["preparing", "active", "stopping", "closing", "reconcile_required", "interrupted", "released"].includes(String(item.state))
    || !nullableTime(item.revokedAt) || !nullableText(item.goalId) || !(item.goalRevision === null || positive(item.goalRevision))
    || !integer(item.lastRound) || !nullableTime(item.turn) || !nullableTime(item.step) || !nullableText(item.admissionId) || !integer(item.updatedAt)) throw new Error("The saved goal run has invalid ownership evidence.")
  return structuredClone(item) as unknown as DshGoalRun
}
function owner(session: DshSession) {
  if (!isDesktop) throw new Error("Real goal controls require the Windows app.")
  return { sessionId: session.id, projectId: session.projectId }
}
function decodeRequest(value: unknown, session: DshSession, expected: DshGoalExpectedRequest): DshGoalRequest {
  const item = row(value)
  if (!uuid(item.requestId) || !identifier(item.runtimeId) || !identifier(item.runtimeGeneration) || !Object.hasOwn(progress, String(item.status))
    || !nullableText(item.runId) || !integer(item.createdAt) || !integer(item.updatedAt) || item.updatedAt < item.createdAt) throw new Error("The goal service returned invalid request evidence.")
  validateDshGoalOperation(item.operation as DshGoalOperation)
  if (item.error !== null) decodeReason(item.error)
  if (item.sessionId !== session.id || item.sdkSessionId !== session.sdkSessionId || item.requestId !== expected.requestId
    || item.runtimeId !== expected.runtimeId || expected.runtimeGeneration !== undefined && item.runtimeGeneration !== expected.runtimeGeneration
    || operationIdentity(item.operation as DshGoalOperation) !== operationIdentity(expected.operation)) throw new Error("This goal response changed its session, runtime generation or operation. Check the original saved request.")
  return structuredClone(item) as unknown as DshGoalRequest
}
export function dshGoalRequestMatches(record: DshGoalRequest, expected: DshGoalExpectedRequest): boolean {
  return record.requestId === expected.requestId && record.runtimeId === expected.runtimeId
    && (expected.runtimeGeneration === undefined || record.runtimeGeneration === expected.runtimeGeneration) && operationIdentity(record.operation) === operationIdentity(expected.operation)
}
/** A failed read-only Inspect cannot replace an earlier unresolved mutation. */
export function retainDshGoalUncertainty<T extends { entry: DshGoalExpectedRequest }>(current: T | null, incoming: T): T {
  return current && current.entry.operation.kind !== "inspect" && incoming.entry.operation.kind === "inspect" ? current : incoming
}
/** Call only after the response passed its owner and progression checks. This settles evidence, not live authority. */
export function canClearDshGoalInspectUncertainty(current: DshGoalExpectedRequest | null, record: DshGoalRequest): boolean {
  return Boolean(current && record.status === "succeeded" && record.operation.kind === "inspect" && dshGoalRequestMatches(record, current))
}
export function canAdvanceDshGoalRequest(previous: DshGoalRequest, next: DshGoalRequest): boolean {
  const sameRequest = previous.sessionId === next.sessionId && previous.sdkSessionId === next.sdkSessionId
    && previous.createdAt === next.createdAt && previous.runId === next.runId && next.updatedAt >= previous.updatedAt
    && dshGoalRequestMatches(next, previous)
  if (!sameRequest) return false
  // Exact terminal re-reads are evidence, not a new lifecycle transition.
  if (isDshGoalRequestTerminal(previous)) return next.status === previous.status && next.updatedAt === previous.updatedAt
    && next.error?.code === previous.error?.code && next.error?.message === previous.error?.message
  return progress[next.status] >= progress[previous.status]
}
export function dshGoalFingerprint(goal: DshGoalView | null): string {
  if (!goal) return "null"
  return JSON.stringify([goal.id, goal.revision, goal.objective, goal.phase, goal.maxGoalRounds, goal.roundsStarted, goal.createdAt, goal.updatedAt, goal.activation, goal.blockedReason?.code ?? null, goal.blockedReason?.message ?? null])
}
export function canControlDshGoal(session: DshSession, runtime: DshStatus | undefined): boolean { return canControlDshTeam(session, runtime) }
export function isCurrentDshGoalInspection(record: DshGoalRequest | null, session: DshSession, runtime: DshStatus | undefined, now = Date.now()): record is DshGoalRequest {
  return Boolean(record && record.status === "succeeded" && record.operation.kind === "inspect" && record.sessionId === session.id && record.sdkSessionId === session.sdkSessionId
    && canControlDshGoal(session, runtime) && record.runtimeId === runtime?.runtimeId && now >= record.updatedAt && now - record.updatedAt <= DSH_GOAL_INSPECTION_MAX_AGE)
}
export function dshGoalMemberAccess(snapshot: DshGoalSnapshot | null, connected: boolean, inspected: boolean, blocked: boolean, runtimeGeneration: string | null = null): DshGoalMemberAccess {
  const run = snapshot?.run, goal = snapshot?.goal
  const ownsSession = Boolean(run && run.state !== "released") || Boolean(goal?.activation === "armed") || Boolean(snapshot?.reconcileRequired)
  const scope = run && goal && run.goalId === goal.id && run.goalRevision === goal.revision && run.state !== "released" ? { runId: run.id, goalId: goal.id, revision: goal.revision } : null
  const trusted = Boolean(snapshot && connected && inspected && runtimeGeneration && !snapshot.stale && !snapshot.reconcileRequired && !blocked)
  const active = trusted && Boolean(scope && goal?.phase === "active" && goal.activation === "armed" && run?.state === "active" && run.revokedAt === null)
  const stop = trusted && Boolean(scope && run && ["active", "closing", "stopping"].includes(run.state))
  return { loaded: Boolean(snapshot), ownsSession, scope, runtimeGeneration, canIndependent: trusted && !ownsSession, canStartOrMessage: Boolean(active), canStop: Boolean(stop), reason: !trusted ? "Inspect or recover this session’s goal before controlling members." : ownsSession ? active ? "New and messaged members belong to this exact goal run." : stop ? "This goal is closing. Only its exact member stops remain available." : "Inspect the goal before controlling its members." : "No goal owns this session; independent member controls are available." }
}
export async function getDshGoalSnapshot(session: DshSession): Promise<DshGoalSnapshot> {
  const captured = { ...session }, item = row(await invokeCommand<unknown>("dsh_goal_snapshot", owner(captured)))
  if (item.sessionId !== captured.id || item.projectId !== captured.projectId || typeof item.stale !== "boolean" || typeof item.reconcileRequired !== "boolean" || !nullableTime(item.updatedAt)) throw new Error("This saved goal belongs to another session or workspace.")
  return { sessionId: captured.id, projectId: captured.projectId, stale: item.stale, reconcileRequired: item.reconcileRequired, updatedAt: item.updatedAt,
    goal: item.goal === null ? null : decodeGoal(item.goal), run: item.run === null ? null : decodeRun(item.run) }
}
export async function submitDshGoal(session: DshSession, runtime: DshStatus | undefined, requestId: string, operation: DshGoalOperation, expectedGeneration?: string): Promise<DshGoalRequest> {
  const captured = { ...session }, commandOwner = owner(captured), runtimeId = runtime?.runtimeId
  if (!canControlDshGoal(captured, runtime) || !runtimeId) throw new Error("Connect this session’s exact runtime before controlling its goal.")
  if (!uuid(requestId)) throw new Error("Retain the original goal request ID.")
  const exact = captureDshGoalOperation(operation)
  return decodeRequest(await invokeCommand<unknown>("dsh_goal_submit", { ...commandOwner, runtimeId, requestId, operation: exact }), captured,
    { requestId, runtimeId, operation: exact, ...(expectedGeneration ? { runtimeGeneration: expectedGeneration } : {}) })
}
export async function getDshGoalRequest(session: DshSession, expected: DshGoalExpectedRequest): Promise<DshGoalRequest> {
  const captured = { ...session }, exact = structuredClone(expected)
  if (!uuid(exact.requestId)) throw new Error("Use the original submitted goal request ID.")
  return decodeRequest(await invokeCommand<unknown>("dsh_goal_request", { ...owner(captured), requestId: exact.requestId }), captured, exact)
}
export async function getDshGoalRecoveryPreview(session: DshSession, runtime: DshStatus | undefined, snapshot: DshGoalSnapshot, inspection: DshGoalRequest): Promise<DshGoalRecoveryPreview> {
  const captured = { ...session }, capturedSnapshot = structuredClone(snapshot), capturedInspection = structuredClone(inspection), runtimeId = runtime?.runtimeId
  if (!runtimeId || !isCurrentDshGoalInspection(capturedInspection, captured, runtime) || !capturedSnapshot.run || capturedSnapshot.goal?.activation === "armed"
    || capturedSnapshot.sessionId !== captured.id || capturedSnapshot.projectId !== captured.projectId) throw new Error("Run a fresh live inspection of the disarmed goal before requesting recovery evidence.")
  const item = row(await invokeCommand<unknown>("dsh_goal_recovery_preview", { ...owner(captured), runtimeId, runId: capturedSnapshot.run.id, inspectionRequestId: capturedInspection.requestId }))
  const dead = row(item.deadGeneration), now = Date.now()
  const goal = item.goal === null ? null : decodeGoal(item.goal)
  if (!identifier(item.ticketId) || item.runId !== capturedSnapshot.run.id || !integer(item.expiresAt) || item.expiresAt <= now || item.expiresAt > now + DSH_GOAL_INSPECTION_MAX_AGE
    || !identifier(dead.runtimeId) || !identifier(dead.generation) || !identifier(dead.epochId) || !identifier(dead.proofId)
    || !["guardian_process_tree_join", "native_runtime_join", "native_restart_witness"].includes(String(dead.basis)) || dshGoalFingerprint(goal) !== dshGoalFingerprint(capturedSnapshot.goal)) throw new Error("Recovery evidence changed or expired. Inspect again; no work was resumed.")
  return { ticketId: item.ticketId, runId: capturedSnapshot.run.id, goal, deadGeneration: structuredClone(dead) as unknown as DshGoalRecoveryPreview["deadGeneration"], expiresAt: item.expiresAt }
}
export function dshGoalOperationLabel(operation: DshGoalOperation): string {
  const labels: Record<DshGoalOperation["kind"], string> = { inspect: "Inspect goal", create: "Create goal", edit: "Edit goal", pause: "Pause goal", resume: "Resume goal", complete: "Mark goal complete", clear: "Clear goal", stop: "Stop goal", block: "Block goal", reconcile: "Recover interrupted goal" }
  return labels[operation.kind]
}
