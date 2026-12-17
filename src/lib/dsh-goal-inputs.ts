import { z } from "zod"
import { invokeCommand, isDesktop } from "./ipc"
import { dshRuntimeMatchesSession, getDshStatus, type DshSession, type DshStatus } from "./dsh-harness"
import { dshGoalSessionIdentity, dshGoalViewIdentity, getDshGoalSnapshot } from "./dsh-goals"
import { getDshTeamSnapshot } from "./dsh-team"

export const DSH_GOAL_INPUT_BYTES = 16_384
export const DSH_GOAL_INPUT_CONTEXT_AGE = 5_000
const identifier = z.string().min(1).max(200).refine(value => value.trim().length > 0 && !/[\u0000-\u001f\u007f]/.test(value))
const uuid = z.string().uuid()
const step = z.number().int().positive().safe()
const hash = z.string().regex(/^[a-f0-9]{64}$/)
const bytes = (value: string) => new TextEncoder().encode(value).length
const scalarText = (value: string) => !Array.from(value).some(character => { const point = character.codePointAt(0) ?? 0; return point >= 0xd800 && point <= 0xdfff })
const inputText = z.string().refine(value => Boolean(value.trim()) && !value.includes("\0") && scalarText(value) && bytes(value) <= DSH_GOAL_INPUT_BYTES, "Enter text containing at most 16,384 UTF-8 bytes.")
export const dshGoalInputModeSchema = z.enum(["followup", "steer", "inject"])
export type DshGoalInputMode = z.infer<typeof dshGoalInputModeSchema>
export const dshGoalInputOwnerSchema = z.object({ runtimeId: identifier, runtimeGeneration: identifier, sessionId: identifier, sdkSessionId: identifier, projectId: identifier.nullable(), runId: identifier }).strict()
export type DshGoalInputOwner = Readonly<z.infer<typeof dshGoalInputOwnerSchema>>
export const dshGoalInputSubmitSchema = dshGoalInputOwnerSchema.extend({ requestId: uuid, mode: dshGoalInputModeSchema, text: inputText }).strict()
export type DshGoalInputSubmit = Readonly<z.infer<typeof dshGoalInputSubmitSchema>>
const originSchema = z.discriminatedUnion("kind", [z.object({ kind: z.literal("desktop") }).strict(), z.object({ kind: z.literal("voice"), utteranceId: uuid }).strict()])
export type DshGoalInputOrigin = z.infer<typeof originSchema>
const frameSchema = z.object({ turn: step, step }).strict()
const callSchema = z.object({ sdkSessionId: identifier, callId: identifier, turn: step, step }).strict()
const progressSchema = z.object({
  association: z.enum(["exact", "shared_batch"]), batchTicketIds: z.array(uuid).min(1).max(16), batchMessageIds: z.array(identifier).min(1).max(16),
  turn: step, firstStep: step, throughStep: step.nullable(), closedAtStep: step.nullable(), segmentClosed: z.boolean(),
  responseText: z.string().refine(value => scalarText(value) && bytes(value) <= 65_536), responseTruncated: z.boolean(),
  calls: z.array(callSchema).max(256), actionIds: z.array(identifier).max(256), unconfirmedReason: z.string().min(1).max(4096).nullable(),
}).strict()
export type DshGoalInputProgress = z.infer<typeof progressSchema>
export const dshGoalInputTicketSchema = dshGoalInputOwnerSchema.extend({
  ticketId: uuid, laneId: identifier, requestedMode: dshGoalInputModeSchema, origin: originSchema, contentSha256: hash,
  state: z.enum(["saved", "delivered", "queued", "used", "turn_ended", "retained_as_draft", "unconfirmed"]),
  messageId: identifier.nullable(), actualFrame: frameSchema.nullable(), delivered: z.boolean(), inserted: z.boolean(), accepted: z.boolean(),
  turnEnded: z.boolean(), senderClosed: z.boolean(), uncertainty: z.record(identifier, z.string().min(1).max(4096)).refine(value => Object.keys(value).length <= 64),
  progress: progressSchema.nullable(), text: inputText.optional(),
}).strict().superRefine((ticket, context) => {
  const fail = (message: string) => context.addIssue({ code: z.ZodIssueCode.custom, message })
  if (ticket.origin.kind === "voice" && ticket.origin.utteranceId !== ticket.ticketId) fail("Voice origin changed its exact utterance request.")
  if (ticket.inserted && (!ticket.delivered || !ticket.messageId) || ticket.actualFrame && (!ticket.inserted || !ticket.messageId)
    || ticket.accepted && !ticket.actualFrame || ticket.turnEnded && !ticket.accepted) fail("Input stage lacks its preceding native evidence.")
  if (Object.keys(ticket.uncertainty).length && ticket.state !== "unconfirmed") fail("Native uncertainty must remain visible.")
  if (ticket.state === "saved" && ticket.delivered || ticket.state === "delivered" && (!ticket.delivered || ticket.inserted)
    || ticket.state === "queued" && (!ticket.inserted || ticket.actualFrame) || ticket.state === "used" && !ticket.actualFrame
    || ticket.state === "turn_ended" && !ticket.turnEnded || ticket.state === "retained_as_draft" && (!ticket.senderClosed || ticket.actualFrame)) fail("Input label contradicts its witnessed stage.")
  const progress = ticket.progress
  if (!progress) return
  if (!ticket.accepted && (progress.responseText || progress.calls.length || progress.actionIds.length)) fail("Input response lacks independently witnessed message acceptance.")
  const unique = (values: string[]) => new Set(values).size === values.length
  if (!ticket.actualFrame || !ticket.messageId || progress.turn !== ticket.actualFrame.turn || progress.firstStep !== ticket.actualFrame.step
    || progress.batchTicketIds.length !== progress.batchMessageIds.length || !unique(progress.batchTicketIds) || !unique(progress.batchMessageIds)
    || !progress.batchTicketIds.includes(ticket.ticketId) || progress.batchMessageIds[progress.batchTicketIds.indexOf(ticket.ticketId)] !== ticket.messageId
    || progress.association === "exact" && progress.batchTicketIds.length !== 1 || progress.association === "shared_batch" && progress.batchTicketIds.length < 2
    || !unique(progress.actionIds) || new Set(progress.calls.map(call => JSON.stringify([call.sdkSessionId, call.callId, call.turn, call.step]))).size !== progress.calls.length
    || progress.throughStep !== null && progress.throughStep < progress.firstStep || progress.closedAtStep !== null && (!progress.segmentClosed || progress.closedAtStep < progress.firstStep)
    || progress.throughStep !== null && progress.closedAtStep !== null && progress.throughStep >= progress.closedAtStep) fail("Input response changed its exact admitted source segment.")
})
export type DshGoalInputTicket = z.infer<typeof dshGoalInputTicketSchema>
export interface DshGoalInputPage { tickets: DshGoalInputTicket[]; nextBeforeSequence: number | null }
export interface DshGoalInputContext {
  readonly sessionKey: string; readonly viewKey: string; readonly capturedAt: number
  readonly runtimeId: string; readonly runtimeGeneration: string
  readonly kind: "goal" | "independent" | "blocked"; readonly owner: DshGoalInputOwner | null; readonly reason: string
}
export const dshGoalInputOwnerKey = (owner: DshGoalInputOwner) => JSON.stringify([owner.runtimeId, owner.runtimeGeneration, owner.sessionId, owner.sdkSessionId, owner.projectId, owner.runId])
export function captureDshGoalInput(owner: DshGoalInputOwner, requestId: string, mode: DshGoalInputMode, text: string): DshGoalInputSubmit {
  return Object.freeze(dshGoalInputSubmitSchema.parse({ ...dshGoalInputOwnerSchema.parse(owner), requestId, mode, text }))
}
export async function dshGoalInputTextHash(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`friday-goal-input-text-v1\0${text}`))
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("")
}
function desktop() { if (!isDesktop) throw new Error("Goal input requires the Windows app. No browser command was sent.") }
export function decodeDshGoalInputTicket(value: unknown, owner: DshGoalInputOwner, ticketId: string, includeText = false): DshGoalInputTicket {
  const ticket = dshGoalInputTicketSchema.parse(value)
  if (dshGoalInputOwnerKey(ticket) !== dshGoalInputOwnerKey(owner) || ticket.ticketId !== ticketId
    || includeText !== Object.hasOwn(ticket, "text")) throw new Error("This input receipt changed its captured owner or original UUID. Inspect the original request; it was not resent.")
  return ticket
}
async function submit(request: DshGoalInputSubmit, voice: boolean, beforeDispatch?: () => void): Promise<DshGoalInputTicket> {
  desktop()
  const captured = Object.freeze(dshGoalInputSubmitSchema.parse(request))
  const contentSha256 = await dshGoalInputTextHash(captured.text)
  beforeDispatch?.()
  const result = await invokeCommand<unknown>(voice ? "dsh_goal_voice_input_submit" : "dsh_goal_input_submit", { input: captured })
  const ticket = decodeDshGoalInputTicket(result, captured, captured.requestId)
  if (ticket.contentSha256 !== contentSha256 || ticket.requestedMode !== captured.mode || ticket.origin.kind !== (voice ? "voice" : "desktop")) throw new Error("Input receipt changed its immutable bytes, mode or origin. Keep the original request for inspection.")
  return ticket
}
export const submitDshGoalInput = (request: DshGoalInputSubmit) => submit(request, false)
export const submitDshGoalVoiceInput = (request: DshGoalInputSubmit, beforeDispatch?: () => void) => submit(request, true, beforeDispatch)
/** Reads old captured owners after stop/revocation; never recaptures live authority or sends text. */
export async function getDshGoalInput(owner: DshGoalInputOwner, ticketId: string, includeText = false): Promise<DshGoalInputTicket> {
  desktop()
  const captured = Object.freeze(dshGoalInputOwnerSchema.parse(owner)), id = uuid.parse(ticketId)
  const value = await invokeCommand<unknown>("dsh_goal_input_get", { input: { ...captured, ticketId: id, includeText } })
  const ticket = decodeDshGoalInputTicket(value, captured, id, includeText)
  if (ticket.text !== undefined && await dshGoalInputTextHash(ticket.text) !== ticket.contentSha256) throw new Error("Saved input text does not match its native digest.")
  return ticket
}
export async function listDshGoalInputs(session: Pick<DshSession, "id" | "sdkSessionId" | "projectId">, options: { runId?: string | null; beforeSequence?: number | null; limit?: number; includeText?: boolean } = {}): Promise<DshGoalInputPage> {
  desktop()
  const input = z.object({ sessionId: identifier, sdkSessionId: identifier, projectId: identifier.nullable(), runId: identifier.nullable(), beforeSequence: step.nullable(), limit: z.number().int().min(1).max(50), includeText: z.boolean() }).strict().parse({
    sessionId: session.id, sdkSessionId: session.sdkSessionId, projectId: session.projectId, runId: options.runId ?? null, beforeSequence: options.beforeSequence ?? null, limit: options.limit ?? 20, includeText: options.includeText ?? false,
  })
  const page = z.object({ tickets: z.array(dshGoalInputTicketSchema).max(input.limit), nextBeforeSequence: step.nullable() }).strict().parse(await invokeCommand<unknown>("dsh_goal_input_list", { input }))
  if (new Set(page.tickets.map(ticket => ticket.ticketId)).size !== page.tickets.length || page.nextBeforeSequence !== null && (!page.tickets.length || input.beforeSequence !== null && page.nextBeforeSequence >= input.beforeSequence)
    || page.tickets.some(ticket => ticket.sessionId !== input.sessionId || ticket.sdkSessionId !== input.sdkSessionId || ticket.projectId !== input.projectId || input.runId !== null && ticket.runId !== input.runId || Object.hasOwn(ticket, "text") !== input.includeText)) throw new Error("Input history changed its owner, cursor or text disclosure scope.")
  for (const ticket of page.tickets) if (ticket.text !== undefined && await dshGoalInputTextHash(ticket.text) !== ticket.contentSha256) throw new Error("Input history contains text with a different native digest.")
  return page
}
/** A conservative preflight from existing read-only APIs; native submit recaptures and checks authority atomically. */
export async function loadDshGoalInputContext(session: DshSession, runtime: DshStatus | undefined): Promise<DshGoalInputContext> {
  desktop()
  const captured = Object.freeze({ ...session }), expected = runtime && Object.freeze({ ...runtime })
  if (!dshRuntimeMatchesSession(expected, captured) || !expected?.runtimeId || captured.status === "archived") throw new Error("Connect this exact saved session before choosing an input destination.")
  const before = await getDshGoalSnapshot(captured)
  const team = await getDshTeamSnapshot(captured)
  const after = await getDshGoalSnapshot(captured)
  const currentRuntime = await getDshStatus()
  if (JSON.stringify(before) !== JSON.stringify(after) || !dshRuntimeMatchesSession(currentRuntime, captured) || currentRuntime.runtimeId !== expected.runtimeId
    || team.runtimeId !== expected.runtimeId || !team.runtimeGeneration || team.stale || team.reconcileRequired || after.stale || after.reconcileRequired) throw new Error("The goal or runtime changed while its destination was read. Your draft is kept; refresh before sending.")
  const run = after.run, goal = after.goal
  const occupied = Boolean(run && run.state !== "released") || goal?.activation === "armed"
  const active = Boolean(run && goal && run.state === "active" && run.revokedAt === null && run.goalId === goal.id && run.goalRevision === goal.revision && goal.phase === "active" && goal.activation === "armed")
  return Object.freeze({ sessionKey: dshGoalSessionIdentity(captured), viewKey: dshGoalViewIdentity(captured, expected), capturedAt: Date.now(), runtimeId: expected.runtimeId, runtimeGeneration: team.runtimeGeneration,
    kind: active ? "goal" : occupied ? "blocked" : "independent", owner: active && run ? Object.freeze({ runtimeId: expected.runtimeId, runtimeGeneration: team.runtimeGeneration, sessionId: captured.id, sdkSessionId: captured.sdkSessionId, projectId: captured.projectId, runId: run.id }) : null,
    reason: active ? "Send bounded human input to this exact active goal run." : occupied ? "This goal is closing or needs recovery. Your draft is kept." : "No goal owns this session. General prompts remain independent.",
  })
}
export function isCurrentDshGoalInputContext(context: DshGoalInputContext | null, session: DshSession, runtime: DshStatus | undefined, now = Date.now()): context is DshGoalInputContext {
  return Boolean(context && context.viewKey === dshGoalViewIdentity(session, runtime) && context.sessionKey === dshGoalSessionIdentity(session) && dshRuntimeMatchesSession(runtime, session) && context.runtimeId === runtime?.runtimeId && context.capturedAt <= now && now - context.capturedAt <= DSH_GOAL_INPUT_CONTEXT_AGE)
}
export function dshGoalInputLabel(ticket: DshGoalInputTicket): string {
  if (Object.keys(ticket.uncertainty).length || ticket.progress?.unconfirmedReason || ticket.state === "unconfirmed") return "Unconfirmed — inspect original input"
  if (ticket.state === "used" && !ticket.accepted) return "Admitted — awaiting message acceptance"
  const labels: Record<DshGoalInputTicket["state"], string> = { saved: "Saved — waiting for delivery", delivered: "Delivery consumed — receipt not proven", queued: "Queued — insertion witnessed", used: "Used in the recorded turn", turn_ended: "Recorded turn ended — outcome still needs review", retained_as_draft: "Retained as draft — not used", unconfirmed: "Unconfirmed — inspect original input" }
  return labels[ticket.state]
}
export function sameDshGoalInputEvidence(previous: DshGoalInputTicket, next: DshGoalInputTicket): boolean {
  if (dshGoalInputOwnerKey(previous) !== dshGoalInputOwnerKey(next) || previous.ticketId !== next.ticketId || previous.laneId !== next.laneId || previous.requestedMode !== next.requestedMode || previous.contentSha256 !== next.contentSha256 || JSON.stringify(previous.origin) !== JSON.stringify(next.origin)) return false
  if (previous.messageId !== null && previous.messageId !== next.messageId || previous.actualFrame && JSON.stringify(previous.actualFrame) !== JSON.stringify(next.actualFrame)) return false
  if ((["delivered", "inserted", "accepted", "turnEnded", "senderClosed"] as const).some(key => previous[key] && !next[key])) return false
  const a = previous.progress, b = next.progress
  if (a && (!b || a.turn !== b.turn || a.firstStep !== b.firstStep || a.association !== b.association || JSON.stringify(a.batchTicketIds) !== JSON.stringify(b.batchTicketIds) || JSON.stringify(a.batchMessageIds) !== JSON.stringify(b.batchMessageIds) || a.segmentClosed && !b.segmentClosed
    || a.throughStep !== null && (b.throughStep === null || b.throughStep < a.throughStep) || a.closedAtStep !== null && a.closedAtStep !== b.closedAtStep || !b.responseText.startsWith(a.responseText) || a.responseTruncated && !b.responseTruncated
    || a.actionIds.some(id => !b.actionIds.includes(id)) || a.calls.some(call => !b.calls.some(value => JSON.stringify(value) === JSON.stringify(call))))) return false
  return true
}
