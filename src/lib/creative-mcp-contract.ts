import { z } from "zod"

const identity = z.string().min(1).max(200)
function isJsonValue(value: unknown, depth = 0, parents = new Set<object>()): boolean {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true
  if (typeof value === "number") return Number.isFinite(value)
  if (typeof value !== "object" || depth > 20 || parents.has(value)) return false
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return false
  if (Object.getOwnPropertySymbols(value).length) return false
  const descriptors = Object.getOwnPropertyDescriptors(value)
  if (Object.values(descriptors).some(property => property.get || property.set)) return false
  parents.add(value)
  const valid = Array.isArray(value)
    ? Array.from({ length: value.length }, (_, index) => Object.hasOwn(value, index) && isJsonValue(value[index], depth + 1, parents)).every(Boolean)
    : Object.values(value).every(item => isJsonValue(item, depth + 1, parents))
  parents.delete(value)
  return valid
}
const jsonArguments = z.record(z.unknown()).superRefine((value, context) => {
  if (!isJsonValue(value)) { context.addIssue({ code: z.ZodIssueCode.custom, message: "MCP arguments must contain only finite, acyclic JSON values." }); return }
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > 256_000) context.addIssue({ code: z.ZodIssueCode.custom, message: "MCP arguments exceed 256 KB." })
})
export const creativeMcpConnectionSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9-]{1,100}$/), name: z.string().min(1).max(160),
  transport: z.enum(["http", "stdio"]), url: z.string().max(2000), program: z.string().max(2000),
  args: z.array(z.string().max(4000)).max(64), source: z.string().max(2000), version: z.string().max(100),
})
export const creativeMcpOperationSchema = z.object({
  requestId: z.string().uuid(), threadId: identity, projectId: identity,
  expectedProjectRoot: z.string().max(32768).optional(), providerProfileId: identity,
  serviceGeneration: z.number().int().positive(),
  connection: creativeMcpConnectionSchema, sessionId: identity,
  label: z.string().min(1).max(400), tool: z.string().min(1).max(256), arguments: jsonArguments,
}).strict()
export type CreativeMcpOperation = z.infer<typeof creativeMcpOperationSchema>
export interface CreativeMcpDescriptor { label: string; tool: "mcp.call"; args: { serverId: string; sessionId: string; tool: string; arguments: Record<string, unknown> } }
export function captureCreativeMcpOperation(owner: Pick<CreativeMcpOperation, "requestId" | "threadId" | "projectId" | "expectedProjectRoot" | "providerProfileId" | "serviceGeneration" | "connection">, descriptor: CreativeMcpDescriptor): CreativeMcpOperation {
  if (descriptor.tool !== "mcp.call" || owner.connection.id !== descriptor.args.serverId) throw new Error("The operation uses a different connection.")
  return creativeMcpOperationSchema.parse(structuredClone({ ...owner, sessionId: descriptor.args.sessionId, label: descriptor.label, tool: descriptor.args.tool, arguments: descriptor.args.arguments }))
}
export function creativeMcpCall(operation: CreativeMcpOperation) {
  const op = creativeMcpOperationSchema.parse(operation)
  return { name: "mcp.call", args: { serverId: op.connection.id, sessionId: op.sessionId, tool: op.tool, arguments: op.arguments } }
}
export function creativeMcpDispatchLabel(operation: CreativeMcpOperation) { return `Creative service: ${creativeMcpOperationSchema.parse(operation).label}` }
/** Compare JSON values by meaning, never by an object's property insertion order. */
export function sameCreativeMcpValue(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (Array.isArray(left) || Array.isArray(right)) return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, index) => sameCreativeMcpValue(value, right[index]))
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false
  const a = left as Record<string, unknown>, b = right as Record<string, unknown>
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameCreativeMcpValue(a[key], b[key]))
}
const previewSchema = z.object({
  id: identity, run_id: identity, heard: z.string(), tier: z.enum(["Green", "Amber", "Red", "green", "amber", "red"]),
  status: z.literal("awaiting_confirm"), diff: z.string().nullable().optional(), expires_at: z.number().nullable().optional(),
  steps: z.array(z.object({ description: z.string(), completed: z.boolean(), tier: z.string() })),
  pending_tools: z.array(z.object({ id: identity, function: z.object({ name: z.string(), arguments: jsonArguments }) })).min(1),
}).passthrough()
export type CreativeMcpPreview = z.infer<typeof previewSchema>
const snapshotSchema = z.object({
  run: z.object({ id: identity, request_id: identity.nullable(), thread_id: identity, project_id: identity.nullable(), provider_profile_id: identity.nullable(), status: z.string() }).passthrough(),
  events: z.array(z.object({ run_id: identity, sequence: z.number().int(), step: z.string().nullable(), status: z.string(), detail: z.record(z.unknown()) }).passthrough()),
})
const historySchema = z.array(z.object({
  messageId: identity, runId: identity, status: z.string(), actions: z.array(z.object({
    id: identity, tool: z.string(), args: jsonArguments, status: z.string(), outcome: z.unknown().nullable(), reconcileRequired: z.boolean(),
  }).passthrough()),
}).passthrough())
export type CreativeMcpObservation =
  | { status: "missing" }
  | { status: "running"; runId: string }
  | { status: "approval"; runId: string; preview: CreativeMcpPreview }
  | { status: "completed"; requestId: string; runId: string; actionId: string; output: unknown }
  | { status: "failed" | "cancelled" | "interrupted" | "uncertain"; runId: string; error: string; requestId?: string; actionId?: string; output?: unknown }

export interface CreativeMcpServiceStateSnapshot {
  requestId: string
  generation: number
  status: "prepared" | "dispatching" | "running" | "approval" | "cancel_requested" | "completed" | "failed" | "cancelled" | "interrupted" | "uncertain"
}

/** The persisted claim is the last awaited gate; the synchronous fence is adjacent to dispatch. */
export async function dispatchAfterCreativeMcpClaim<T>(
  operation: CreativeMcpOperation,
  beginDispatch: (captured: CreativeMcpOperation) => Promise<void>,
  assertStillDispatchable: (captured: CreativeMcpOperation) => void,
  dispatch: () => Promise<T>,
): Promise<T> {
  const captured = creativeMcpOperationSchema.parse(structuredClone(operation))
  await beginDispatch(captured)
  assertStillDispatchable(captured)
  return dispatch()
}

/** Store adapters use this before saving observations so stale replies cannot overwrite cancellation or a newer request. */
export function canCommitCreativeMcpObservation(operation: CreativeMcpOperation, current: CreativeMcpServiceStateSnapshot, observation?: CreativeMcpObservation): boolean {
  const op = creativeMcpOperationSchema.parse(operation)
  if (current.requestId !== op.requestId || current.generation !== op.serviceGeneration) return false
  if (current.status === "cancel_requested") return observation?.status === "cancelled"
  return !["cancelled", "completed", "failed", "interrupted", "uncertain"].includes(current.status)
}

function receiptOutput(value: unknown, tool: string): unknown {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const wrapped = value as Record<string, unknown>
    // A top-level explicit error/refusal cannot be erased by a nested output.
    if (wrapped.isError === true || wrapped.allowed === false) return value
    if ((wrapped.tool_name === tool || wrapped.name === tool) && Object.hasOwn(wrapped, "output")) return wrapped.output
  }
  return value
}

/** Durable native receipts, not synthesized assistant prose, establish outcomes. */
export function observeCreativeMcp(operation: CreativeMcpOperation, rawSnapshot: unknown, rawHistory: unknown): CreativeMcpObservation {
  const op = creativeMcpOperationSchema.parse(operation)
  if (rawSnapshot === null) return { status: "missing" }
  const { run, events } = snapshotSchema.parse(rawSnapshot)
  if (run.request_id !== op.requestId || run.thread_id !== op.threadId || run.project_id !== op.projectId || (run.provider_profile_id ?? undefined) !== op.providerProfileId) throw new Error("Native operation ownership changed.")
  if (events.some(event => event.run_id !== run.id)) throw new Error("Native events belong to another run.")
  const ordered = [...events].sort((a, b) => a.sequence - b.sequence)
  if (new Set(ordered.map(event => event.sequence)).size !== ordered.length) throw new Error("Native events have duplicate sequence numbers.")
  if (run.status === "queued" || run.status === "running") return { status: "running", runId: run.id }
  const call = creativeMcpCall(op)
  if (run.status === "awaiting_confirmation") {
    const latest = ordered.at(-1)
    if (latest?.status !== "awaiting_confirmation") throw new Error("The current approval event is unavailable.")
    const preview = previewSchema.parse(latest.detail.plan)
    if (preview.run_id !== run.id || preview.pending_tools.length !== 1 || preview.pending_tools[0].function.name !== call.name || !sameCreativeMcpValue(preview.pending_tools[0].function.arguments, call.args)) throw new Error("The approval does not match this exact MCP operation.")
    return { status: "approval", runId: run.id, preview }
  }
  if (["failed", "cancelled", "interrupted"].includes(run.status)) {
    const rows = historySchema.parse(rawHistory).filter(row => row.runId === run.id && row.messageId === `msg-${run.id}-assistant`)
    const actions = rows.length === 1 ? rows[0].actions.filter(action => action.tool === call.name && sameCreativeMcpValue(action.args, call.args)) : []
    const action = actions.length === 1 ? actions[0] : undefined
    return {
      status: action?.reconcileRequired ? "uncertain" : run.status as "failed" | "cancelled" | "interrupted", runId: run.id,
      error: String(ordered.at(-1)?.detail.error ?? ordered.at(-1)?.detail.message ?? "Execution stopped. Check the external project before retrying; its outcome may be unknown."),
      ...(action && action.outcome !== null ? { requestId: op.requestId, actionId: action.id, output: receiptOutput(action.outcome, call.name) } : {}),
    }
  }
  if (run.status !== "completed" || ordered.at(-1)?.status !== "completed") throw new Error("Unrecognized or incomplete native terminal state.")
  const histories = historySchema.parse(rawHistory).filter(row => row.runId === run.id && row.messageId === `msg-${run.id}-assistant`)
  if (histories.length !== 1 || histories[0].status !== "completed") return { status: "uncertain", runId: run.id, error: "The completed native receipt is unavailable. Do not replay this operation." }
  const matches = histories[0].actions.filter(action => action.tool === call.name && sameCreativeMcpValue(action.args, call.args))
  if (matches.length !== 1 || histories[0].actions.length !== 1) return { status: "uncertain", runId: run.id, error: "The native action receipt does not uniquely match this operation." }
  const action = matches[0]
  if (action.reconcileRequired || action.status !== "completed" || action.outcome === null) return { status: "uncertain", runId: run.id, error: "The external action needs reconciliation; no automatic retry is safe." }
  let output: unknown = action.outcome
  const failedOutput = (value: unknown) => value !== null && typeof value === "object" && (("isError" in value && value.isError === true) || ("allowed" in value && value.allowed === false))
  if (failedOutput(output)) return { status: "failed", requestId: op.requestId, runId: run.id, actionId: action.id, output, error: "The MCP service reported an error or refusal. Inspect the retained receipt; remote effects may still be uncertain." }
  // Current RunContext::after_tool stores r.output directly. Retained older
  // receipts can carry the exact ToolExecutionResult wrapper; unwrap only
  // when its name matches this action, never arbitrary output-like objects.
  output = receiptOutput(output, call.name)
  if (output === null || output === undefined) return { status: "uncertain", runId: run.id, error: "The MCP action has no retained output. Do not replay it." }
  if (failedOutput(output)) return { status: "failed", requestId: op.requestId, runId: run.id, actionId: action.id, output, error: "The MCP service reported an error or refusal. Inspect the retained receipt; remote effects may still be uncertain." }
  return { status: "completed", requestId: op.requestId, runId: run.id, actionId: action.id, output }
}
