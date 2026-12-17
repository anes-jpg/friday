import { z } from "zod"
import { invokeCommand, isDesktop } from "./ipc"
import { canAdvanceDshGoalRequest, type DshGoalReason, type DshGoalRequest } from "./dsh-goals"
import { dshGoalInputOwnerKey, dshGoalInputOwnerSchema, dshGoalInputTicketSchema, type DshGoalInputOwner, type DshGoalInputTicket } from "./dsh-goal-inputs"
import { dshGoalInputStopAcceptance } from "./dsh-goal-input-stop-capability"

const identifier = z.string().min(1).max(200).refine(value => Boolean(value.trim()) && !/[\u0000-\u001f\u007f]/.test(value))
const uuid = z.string().uuid()
const integer = z.number().int().nonnegative().safe()
const explanation = z.object({ code: identifier, message: z.string().min(1).max(8192) }).strict()
const operation = z.object({ kind: z.literal("stop"), goalId: identifier, revision: z.number().int().positive().safe() }).strict()
const requestSchema = z.object({ requestId: uuid, sessionId: identifier, sdkSessionId: identifier, runtimeId: identifier, runtimeGeneration: identifier,
  operation, status: z.enum(["queued", "prepared", "delivered", "executing", "succeeded", "reconcile_required"]), runId: identifier.nullable(),
  createdAt: integer, updatedAt: integer, error: explanation.nullable() }).strict().refine(value => value.updatedAt >= value.createdAt)
export const dshGoalInputStopCaptureSchema = dshGoalInputOwnerSchema.extend({ ticketId: uuid, requestId: uuid }).strict()
  .refine(value => value.ticketId !== value.requestId, "Stop requires a new UUID separate from the original input ticket.")
export type DshGoalInputStopCapture = Readonly<z.infer<typeof dshGoalInputStopCaptureSchema>>
const receiptSchema = dshGoalInputOwnerSchema.extend({ ticketId: uuid, requestId: uuid, request: requestSchema,
  senderClosed: z.boolean(), workJoined: z.boolean(), unconfirmedReason: explanation.nullable() }).strict()
export interface DshGoalInputStopReceipt extends DshGoalInputOwner {
  ticketId: string; requestId: string; request: DshGoalRequest
  senderClosed: boolean; workJoined: boolean; unconfirmedReason: DshGoalReason | null
}
export interface DshGoalInputStopEntry {
  readonly capture: DshGoalInputStopCapture; readonly phase: "retained" | "checking" | "observed" | "unconfirmed"; readonly attempted: boolean
  readonly receipt: DshGoalInputStopReceipt | null; readonly nativeUncertainty: DshGoalReason | null; readonly evidenceError: string | null
  readonly firstError: string | null; readonly lastError: string | null; readonly createdAt: number; readonly updatedAt: number
}
export interface DshGoalInputStopSnapshot { readonly entries: readonly DshGoalInputStopEntry[]; readonly persistenceError: string | null }
export interface DshGoalInputStopStorage { getItem(key: string): string | null; setItem(key: string, value: string): void }
const note = z.string().max(4096).nullable()
const entrySchema = z.object({ capture: dshGoalInputStopCaptureSchema, phase: z.enum(["retained", "checking", "observed", "unconfirmed"]), attempted: z.boolean(),
  receipt: receiptSchema.nullable(), nativeUncertainty: explanation.nullable(), evidenceError: note, firstError: note, lastError: note, createdAt: integer, updatedAt: integer }).strict()
const savedSchema = z.object({ version: z.literal(1), entries: z.array(entrySchema).max(256) }).strict()
const storageKey = "friday:goal-input-stop:v1"
const reason = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure)).slice(0, 4096)
const inputKey = (owner: DshGoalInputOwner, ticketId: string) => JSON.stringify([dshGoalInputOwnerKey(owner), ticketId])
const captureKey = (capture: DshGoalInputStopCapture) => JSON.stringify([inputKey(capture, capture.ticketId), capture.requestId])

function requireAccepted() {
  if (!dshGoalInputStopAcceptance.available) throw new Error(dshGoalInputStopAcceptance.reason)
  if (!isDesktop) throw new Error("Captured-goal Stop requires the Windows app. No command was sent.")
}

export function captureDshGoalInputStop(ticket: DshGoalInputTicket, requestId: string): DshGoalInputStopCapture {
  const original = dshGoalInputTicketSchema.parse(ticket)
  return Object.freeze(dshGoalInputStopCaptureSchema.parse({ runtimeId: original.runtimeId, runtimeGeneration: original.runtimeGeneration,
    sessionId: original.sessionId, sdkSessionId: original.sdkSessionId, projectId: original.projectId, runId: original.runId, ticketId: original.ticketId, requestId }))
}

/** A saved native Stop request proves that repeating this UUID cannot enter the first-mutation branch. */
export function decodeDshGoalInputStopRequest(value: unknown, capture: DshGoalInputStopCapture): DshGoalRequest {
  const request = requestSchema.parse(value)
  if (request.requestId !== capture.requestId || request.sessionId !== capture.sessionId || request.sdkSessionId !== capture.sdkSessionId
    || request.runtimeId !== capture.runtimeId || request.runtimeGeneration !== capture.runtimeGeneration || request.runId !== capture.runId) {
    throw new Error("Saved Stop proof changed its original UUID, native owner or goal run. No Stop refresh was sent.")
  }
  return request
}

export function decodeDshGoalInputStopReceipt(value: unknown, capture: DshGoalInputStopCapture): DshGoalInputStopReceipt {
  const receipt = receiptSchema.parse(value)
  if (dshGoalInputOwnerKey(receipt) !== dshGoalInputOwnerKey(capture) || receipt.ticketId !== capture.ticketId || receipt.requestId !== capture.requestId
    || receipt.workJoined && !receipt.senderClosed) throw new Error("Stop receipt changed its original input owner or cleanup evidence.")
  const request = decodeDshGoalInputStopRequest(receipt.request, capture)
  return { ...receipt, request }
}

export function dshGoalInputStopConfirmed(entry: DshGoalInputStopEntry): boolean {
  return Boolean(entry.phase === "observed" && !entry.lastError && !entry.evidenceError && !entry.nativeUncertainty && entry.receipt
    && !entry.receipt.unconfirmedReason && !entry.receipt.request.error && entry.receipt.request.status === "succeeded"
    && entry.receipt.senderClosed && entry.receipt.workJoined)
}

export function dshGoalInputStopSummary(entry: DshGoalInputStopEntry): string {
  if (dshGoalInputStopConfirmed(entry)) return "The captured goal work stopped. Saved changes were not undone."
  if (entry.lastError || entry.evidenceError || entry.nativeUncertainty || entry.receipt?.unconfirmedReason || entry.receipt?.request.error) return "Stop is unconfirmed. The captured goal or its native actions may still be running."
  if (!entry.receipt) return entry.phase === "checking" ? "Checking the original Stop request. Native work is not yet confirmed stopped." : "The Stop intent is retained. Native work is not confirmed stopped."
  if (entry.receipt.workJoined) return "Native work joined, but the Stop request still needs review."
  if (entry.receipt.senderClosed) return "The original input sender closed. Native work is not yet confirmed stopped."
  return `Stop request ${entry.receipt.request.status}. The captured goal or its native actions may still be running.`
}

/** Durable identity grants inspection only after restore; it never restores a first-dispatch capability. */
export function createDshGoalInputStopJournal(storage?: DshGoalInputStopStorage) {
  let snapshot: DshGoalInputStopSnapshot = { entries: [], persistenceError: null }
  let loadError: string | null = null
  const listeners = new Set<() => void>(), fresh = new Set<string>(), busy = new Set<string>(), nativeProof = new Set<string>()
  if (storage) {
    try {
      const raw = storage.getItem(storageKey)
      if (raw !== null) {
        if (raw.length > 2_000_000) throw new Error("Retained Stop data exceeds its bound; it was kept without overwriting.")
        const saved = savedSchema.parse(JSON.parse(raw))
        if (new Set(saved.entries.map(entry => entry.capture.requestId)).size !== saved.entries.length
          || new Set(saved.entries.map(entry => inputKey(entry.capture, entry.capture.ticketId))).size !== saved.entries.length) throw new Error("Retained Stop UUIDs or original-ticket identities conflict.")
        snapshot = { entries: saved.entries.map(entry => ({ ...entry, capture: Object.freeze(entry.capture),
          receipt: entry.receipt ? decodeDshGoalInputStopReceipt(entry.receipt, entry.capture) : null,
          nativeUncertainty: entry.nativeUncertainty ?? entry.receipt?.unconfirmedReason ?? null,
          phase: "unconfirmed", lastError: "This retained Stop needs native inspection. It grants no permission to send the Stop again." })), persistenceError: null }
      }
    } catch (failure) { loadError = `Retained Stop records could not be read: ${reason(failure)}`; snapshot = { entries: [], persistenceError: loadError } }
  }
  const entryFor = (requestId: string) => snapshot.entries.find(entry => entry.capture.requestId === requestId)
  const entryForTicket = (owner: DshGoalInputOwner, ticketId: string) => snapshot.entries.find(entry => inputKey(entry.capture, entry.capture.ticketId) === inputKey(owner, ticketId))
  function publish(entries: readonly DshGoalInputStopEntry[], required = false) {
    let persistenceError: string | null = loadError
    if (!loadError) {
      try {
        if (!storage) throw new Error("Durable local storage is unavailable. No first Stop may be dispatched.")
        const raw = JSON.stringify({ version: 1, entries })
        if (raw.length > 2_000_000) throw new Error("The retained Stop record is full; existing UUIDs were preserved.")
        storage.setItem(storageKey, raw)
      } catch (failure) { persistenceError = reason(failure) }
    }
    snapshot = { entries, persistenceError }
    for (const listener of listeners) listener()
    if (required && persistenceError) throw new Error(`Stop identity could not be retained before dispatch: ${persistenceError}`)
  }
  function change(requestId: string, update: (entry: DshGoalInputStopEntry) => DshGoalInputStopEntry, required = false) {
    publish(snapshot.entries.map(entry => entry.capture.requestId === requestId ? update(entry) : entry), required)
  }
  function retained(requestId: string): DshGoalInputStopEntry {
    const entry = entryFor(requestId)
    if (!entry) throw new Error("The original retained Stop UUID is unavailable. No replacement Stop was created.")
    return entry
  }
  function fail(requestId: string, failure: unknown, evidence = false) {
    const message = reason(failure)
    change(requestId, entry => ({ ...entry, phase: "unconfirmed", firstError: entry.firstError ?? message, lastError: message,
      evidenceError: evidence ? entry.evidenceError ?? message : entry.evidenceError, updatedAt: Math.max(Date.now(), entry.updatedAt) }))
  }
  function accept(requestId: string, value: unknown) {
    const entry = retained(requestId)
    let receipt: DshGoalInputStopReceipt
    try {
      receipt = decodeDshGoalInputStopReceipt(value, entry.capture)
      const prior = entry.receipt
      if (prior && (!canAdvanceDshGoalRequest(prior.request, receipt.request) || prior.senderClosed && !receipt.senderClosed || prior.workJoined && !receipt.workJoined)) {
        throw new Error("Stop evidence moved backwards or changed its exact saved request. Earlier evidence was kept.")
      }
    } catch (failure) { fail(requestId, failure, true); return }
    nativeProof.add(requestId)
    change(requestId, current => ({ ...current, phase: "observed", receipt, nativeUncertainty: current.nativeUncertainty ?? receipt.unconfirmedReason,
      lastError: null, updatedAt: Math.max(Date.now(), current.updatedAt) }))
  }
  async function perform(requestId: string, first: boolean, beforeCommand?: () => void): Promise<DshGoalInputStopEntry> {
    requireAccepted()
    const entry = retained(requestId), capture = entry.capture
    if (busy.has(requestId)) throw new Error("This original Stop request is already being checked.")
    if (first && !fresh.has(requestId)) throw new Error("This Stop UUID cannot be dispatched again. Inspect its saved native request instead.")
    busy.add(requestId)
    try {
      if (first) {
        fresh.delete(requestId)
        beforeCommand?.()
        change(requestId, current => ({ ...current, attempted: true, phase: "checking", lastError: null, updatedAt: Math.max(Date.now(), current.updatedAt) }), true)
      } else {
        change(requestId, current => ({ ...current, phase: "checking", updatedAt: Math.max(Date.now(), current.updatedAt) }))
        if (!nativeProof.has(requestId)) {
          // A transport failure does not prove delivery. Missing proof must never turn refresh into first execution.
          const raw = await invokeCommand<unknown>("dsh_goal_request", { sessionId: capture.sessionId, projectId: capture.projectId, requestId: capture.requestId })
          const proof = decodeDshGoalInputStopRequest(raw, capture)
          if (entry.receipt && !canAdvanceDshGoalRequest(entry.receipt.request, proof)) throw new Error("Saved Stop proof changed its earlier exact request evidence.")
          nativeProof.add(requestId)
        }
      }
      beforeCommand?.()
      if (captureKey(retained(requestId).capture) !== captureKey(capture)) throw new Error("The retained original Stop capture changed. No command was sent.")
      accept(requestId, await invokeCommand<unknown>("dsh_goal_input_stop", { input: capture }))
    } catch (failure) { fail(requestId, failure) }
    finally { busy.delete(requestId) }
    return retained(requestId)
  }
  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    getSnapshot: () => snapshot,
    entryFor,
    entryForTicket,
    prepare(ticket: DshGoalInputTicket, requestId?: string): DshGoalInputStopEntry {
      requireAccepted()
      const prior = entryForTicket(ticket, ticket.ticketId)
      if (prior) return prior
      if (!storage || loadError) throw new Error(loadError || "Durable local storage is unavailable. Nothing was stopped.")
      if (snapshot.entries.length >= 256) throw new Error("Retained Stop requests reached their bound. Existing UUIDs were kept; no new Stop was created.")
      const capture = captureDshGoalInputStop(ticket, requestId ?? crypto.randomUUID())
      if (entryFor(capture.requestId)) throw new Error("This Stop UUID already identifies another retained intent.")
      const entry: DshGoalInputStopEntry = { capture, phase: "retained", attempted: false, receipt: null, nativeUncertainty: null, evidenceError: null, firstError: null, lastError: null, createdAt: Date.now(), updatedAt: Date.now() }
      publish([...snapshot.entries, entry], true)
      fresh.add(capture.requestId)
      return entry
    },
    submit: (requestId: string, beforeCommand?: () => void) => perform(requestId, true, beforeCommand),
    inspect: (requestId: string, beforeCommand?: () => void) => perform(requestId, false, beforeCommand),
  }
}
export type DshGoalInputStopJournal = ReturnType<typeof createDshGoalInputStopJournal>
let journal: DshGoalInputStopJournal | null = null
export function getDshGoalInputStopJournal(): DshGoalInputStopJournal {
  if (!journal) {
    let storage: DshGoalInputStopStorage | undefined
    try { if (typeof localStorage !== "undefined") storage = localStorage } catch { /* No storage means no first Stop dispatch. */ }
    journal = createDshGoalInputStopJournal(storage)
  }
  return journal
}
