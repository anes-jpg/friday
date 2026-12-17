import { invokeCommand, isDesktop } from "./ipc"
import { dshRuntimeMatchesSession, type DshSession, type DshStatus } from "./dsh-harness"
import { decodeDshOfficePreview, type DshOfficePreviewContent } from "./dsh-office-preview"

export type DshHostTier = "Green" | "Amber" | "Red"
/** Nested native records deliberately retain their Rust snake_case fields. */
export interface DshHostPlan {
  id: string
  run_id: string | null
  expires_at: number | null
  heard: string
  steps: Array<{ description: string; tier: DshHostTier; completed: boolean }>
  current_step_index: number
  diff: string | null
  filename: string | null
  tier: DshHostTier
  status: string
  result_summary: string | null
  undoable: boolean
  pending_tools: unknown[] | null
}
export interface DshHostResult {
  receipt_id: string | null
  undoable: boolean
  tool_name: string
  output: unknown
  duration_ms: number
  tier: DshHostTier
  allowed: boolean
  args: unknown
}
export interface DshHostAction {
  id: string
  runtimeId: string
  sessionId: string
  sdkSessionId: string
  memberBindingId?: string | null
  rootSdkSessionId?: string | null
  callId: string
  requestId: string
  threadId: string
  projectId: string | null
  root: string
  providerProfileId: string
  providerFingerprint: string
  tool: string
  args: unknown
  status: string
  runId: string | null
  plan: DshHostPlan | null
  result: DshHostResult | null
  error: string | null
  createdAt: number
  updatedAt: number
}
export interface DshOfficePreview {
  mediaType: string
  base64: string
  bytes: number
  sha256: string
  destination: string
  stage: "prepared" | "published" | "undone"
}
export const isDshHostOfficeAction = (action: DshHostAction) => ["office.convert", "office.recalculate", "office.render"].includes(action.tool)
export type DshHostSession = Pick<DshSession, "id" | "projectId" | "sdkSessionId" | "status" | "profile" | "provider" | "model">
const terminal = new Set(["completed", "failed", "refused", "cancelled", "interrupted"])
export const isDshHostActionTerminal = (action: DshHostAction) => terminal.has(action.status)
export function dshHostActionBelongsTo(action: DshHostAction, session: Pick<DshHostSession, "id" | "projectId" | "sdkSessionId">): boolean {
  if (action.sessionId !== session.id || action.projectId !== session.projectId) return false
  if (action.memberBindingId == null && action.rootSdkSessionId == null) return action.sdkSessionId === session.sdkSessionId
  return typeof action.memberBindingId === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(action.memberBindingId)
    && action.rootSdkSessionId === session.sdkSessionId && typeof action.sdkSessionId === "string" && Boolean(action.sdkSessionId.trim())
    && action.sdkSessionId !== session.sdkSessionId && action.threadId === `harness-member-${action.memberBindingId}`
}
/** A reply may update status/results, never the action's captured actor or owner. */
export function dshHostActionIdentity(action: DshHostAction): string {
  return JSON.stringify([action.id, action.runtimeId, action.sessionId, action.projectId, action.sdkSessionId, action.memberBindingId ?? null,
    action.rootSdkSessionId ?? null, action.threadId, action.callId, action.requestId, action.root, action.providerProfileId, action.providerFingerprint])
}
function owner(session: Pick<DshHostSession, "id" | "projectId">) {
  if (!isDesktop) throw new Error("Harness actions require the Windows app.")
  return { sessionId: session.id, projectId: session.projectId }
}
function checkOwner(action: DshHostAction, session: DshHostSession) {
  if (!dshHostActionBelongsTo(action, session)) throw new Error("This action belongs to another Harness session or workspace.")
}
export function canMutateDshHostAction(action: DshHostAction, session: DshHostSession, runtime: DshStatus | undefined): boolean {
  return isDesktop && dshHostActionBelongsTo(action, session) && session.status !== "archived"
    && dshRuntimeMatchesSession(runtime, session) && action.runtimeId === runtime?.runtimeId
}
export function canConfirmDshHostAction(action: DshHostAction, session: DshHostSession, runtime: DshStatus | undefined, confirmation: string, now = Date.now()): boolean {
  const plan = action.plan
  return canMutateDshHostAction(action, session, runtime) && action.status === "awaiting_review" && Boolean(plan?.id)
    && plan?.status === "awaiting_confirm" && plan.run_id === action.runId
    && (plan.expires_at === null || plan.expires_at > now)
    && (plan.tier === "Amber" || (plan.tier === "Red" && confirmation.trim() === "confirm"))
}
export function dshHostUndoReceipt(action: DshHostAction): string | null {
  const result = action.result
  return action.status === "completed" && result?.allowed && result.undoable && result.receipt_id?.trim() ? result.receipt_id : null
}
function checkedResult(result: DshHostAction, action: DshHostAction, session: DshHostSession): DshHostAction {
  if (dshHostActionIdentity(result) !== dshHostActionIdentity(action) || !dshHostActionBelongsTo(result, session)) throw new Error("The native action response belongs to another request. Refresh this session before continuing.")
  return result
}
export async function getDshHostActions(session: DshHostSession): Promise<DshHostAction[]> {
  const captured = { ...session }
  const result = await invokeCommand<DshHostAction[]>("dsh_host_actions_list", owner(captured))
  if (!Array.isArray(result) || result.some(action => !dshHostActionBelongsTo(action, captured))) throw new Error("Native action history returned another session's records.")
  return result
}
export async function confirmDshHostAction(action: DshHostAction, session: DshHostSession, runtime: DshStatus | undefined, confirmation: string): Promise<DshHostAction> {
  action = structuredClone(action); session = { ...session }
  checkOwner(action, session)
  const commandOwner = owner(session)
  if (!canConfirmDshHostAction(action, session, runtime, confirmation) || !action.plan) throw new Error("Review this exact unexpired native plan in its connected session. Red actions require typing confirm.")
  const result = await invokeCommand<DshHostAction>("dsh_host_action_confirm", { ...commandOwner, runtimeId: action.runtimeId, actionId: action.id, planId: action.plan.id, explicitRed: action.plan.tier === "Red" })
  return checkedResult(result, action, session)
}
export async function cancelDshHostAction(action: DshHostAction, session: DshHostSession, runtime: DshStatus | undefined): Promise<DshHostAction> {
  action = structuredClone(action); session = { ...session }
  checkOwner(action, session)
  const commandOwner = owner(session)
  if (!canMutateDshHostAction(action, session, runtime) || isDshHostActionTerminal(action)) throw new Error("Connect this action's owning runtime and session before cancelling it.")
  const result = await invokeCommand<DshHostAction>("dsh_host_action_cancel", { ...commandOwner, runtimeId: action.runtimeId, actionId: action.id })
  return checkedResult(result, action, session)
}
export async function undoDshHostAction(action: DshHostAction, session: DshHostSession): Promise<string> {
  action = structuredClone(action); session = { ...session }
  checkOwner(action, session)
  const commandOwner = owner(session)
  const receiptId = dshHostUndoReceipt(action)
  if (!receiptId) throw new Error("This action has no native reversible receipt.")
  const result = await invokeCommand<string>("dsh_host_action_undo", { ...commandOwner, actionId: action.id, receiptId })
  if (typeof result !== "string" || !result.trim()) throw new Error("Undo returned no confirmation. Inspect the saved receipt before retrying.")
  return result
}
export async function getDshHostOfficePreview(action: DshHostAction, session: DshHostSession): Promise<DshOfficePreviewContent> {
  action = structuredClone(action); session = { ...session }
  checkOwner(action, session)
  const commandOwner = owner(session)
  if (!isDshHostOfficeAction(action)) throw new Error("This action does not own an Office output preview.")
  const result = await invokeCommand<unknown>("dsh_office_preview", { ...commandOwner, actionId: action.id })
  return decodeDshOfficePreview(result)
}
