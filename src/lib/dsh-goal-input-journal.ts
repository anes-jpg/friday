import { z } from "zod"
import { captureDshGoalInput, dshGoalInputModeSchema, dshGoalInputOwnerKey, dshGoalInputOwnerSchema, dshGoalInputSubmitSchema, dshGoalInputTextHash, dshGoalInputTicketSchema, sameDshGoalInputEvidence, type DshGoalInputMode, type DshGoalInputOrigin, type DshGoalInputOwner, type DshGoalInputSubmit, type DshGoalInputTicket } from "./dsh-goal-inputs"

export interface DshGoalInputDraft { readonly text: string; readonly mode: DshGoalInputMode; readonly revision: number }
export interface DshGoalInputEntry {
  readonly owner: DshGoalInputOwner; readonly mode: DshGoalInputMode; readonly contentSha256: string | null
  readonly id: string; readonly request: DshGoalInputSubmit | null; readonly origin: DshGoalInputOrigin; readonly draftRevision: number | null
  readonly ticket: DshGoalInputTicket | null; readonly transportError: string | null; readonly lastReadError: string | null; readonly evidenceConflict: string | null
  readonly uncertainty: Readonly<Record<string, string>>; readonly progressUncertainty: string | null; readonly source: "local" | "history"
}
export interface DshGoalInputJournalSnapshot { readonly draft: DshGoalInputDraft; readonly entries: readonly DshGoalInputEntry[]; readonly persistenceError: string | null; readonly persistenceNotice: string | null }
export interface DshGoalInputStorage { getItem(key: string): string | null; setItem(key: string, value: string): void }
const originSchema = z.discriminatedUnion("kind", [z.object({ kind: z.literal("desktop") }).strict(), z.object({ kind: z.literal("voice"), utteranceId: z.string().uuid() }).strict()])
const draftSchema = z.object({ text: z.string().max(32_768), mode: dshGoalInputModeSchema, revision: z.number().int().nonnegative().safe() }).strict()
const note = z.string().max(4096).nullable()
const uncertaintySchema = z.record(z.string().min(1).max(200), z.string().min(1).max(4096)).refine(value => Object.keys(value).length <= 64)
const savedEntrySchema = z.object({ id: z.string().uuid(), owner: dshGoalInputOwnerSchema, mode: dshGoalInputModeSchema, contentSha256: z.string().regex(/^[a-f0-9]{64}$/).nullable(), request: dshGoalInputSubmitSchema.nullable(), origin: originSchema, draftRevision: z.number().int().nonnegative().safe().nullable(), transportError: note, uncertainty: uncertaintySchema, progressUncertainty: note, evidenceConflict: note }).strict()
const savedSchema = z.object({ version: z.literal(2), draft: draftSchema, entries: z.array(savedEntrySchema).max(512) }).strict()
const reason = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure)).slice(0, 4096)
const empty = (storage: boolean): DshGoalInputJournalSnapshot => ({ draft: { text: "", mode: "followup", revision: 0 }, entries: [], persistenceError: null, persistenceNotice: storage ? null : "This view can retain drafts and original IDs in memory only. Reloading the app may lose that local record; native history remains read only." })
const storageKey = (sessionKey: string) => `friday:goal-human-input:v1:${encodeURIComponent(sessionKey)}`

/** Durable draft/request identity only. Stored rows never restore live authority or a right to resend. */
export function createDshGoalInputJournal(sessionKey: string, storage?: DshGoalInputStorage) {
  const session: unknown = JSON.parse(sessionKey)
  if (!Array.isArray(session) || session.length !== 8 || [0, 1, 4, 5, 6].some(index => typeof session[index] !== "string" || !session[index])
    || [2, 3, 7].some(index => session[index] !== null && typeof session[index] !== "string")) throw new Error("Invalid saved session identity.")
  const belongs = (owner: DshGoalInputOwner) => owner.sessionId === session[0] && owner.sdkSessionId === session[1] && owner.projectId === session[2]
  const listeners = new Set<() => void>()
  let snapshot = empty(Boolean(storage))
  if (storage) {
    try {
      const raw = storage.getItem(storageKey(sessionKey))
      if (raw !== null) {
        if (raw.length > 6_000_000) throw new Error("Retained input data exceeds its bound; the original storage was kept.")
        const saved = savedSchema.parse(JSON.parse(raw))
        if (new Set(saved.entries.map(entry => entry.id)).size !== saved.entries.length || saved.entries.some(entry => !belongs(entry.owner) || entry.origin.kind === "voice" && entry.origin.utteranceId !== entry.id || entry.request && (entry.request.requestId !== entry.id || entry.request.mode !== entry.mode || dshGoalInputOwnerKey(entry.request) !== dshGoalInputOwnerKey(entry.owner)))) throw new Error("Retained input identities conflict; original storage was kept.")
        snapshot = { ...snapshot, draft: saved.draft, entries: saved.entries.map(entry => ({ ...entry, owner: Object.freeze(entry.owner), request: entry.request && Object.freeze(entry.request), origin: Object.freeze(entry.origin),
          ticket: null, transportError: entry.transportError ?? "This earlier input has no confirmed receipt in this view. Inspect its original UUID; it will not be replayed.", lastReadError: null, source: entry.request ? "local" : "history" })) }
      }
    } catch (failure) { snapshot = { ...snapshot, persistenceError: `Retained drafts could not be read: ${reason(failure)}` } }
  }
  function publish(next: DshGoalInputJournalSnapshot, mustPersist = false) {
    snapshot = next
    let failure: unknown = null
    if (storage && !snapshot.persistenceError?.startsWith("Retained drafts could not be read")) {
      try {
        const retained = JSON.stringify({ version: 2, draft: snapshot.draft, entries: snapshot.entries.map(entry => ({ id: entry.id, owner: entry.owner, mode: entry.mode, contentSha256: entry.contentSha256, request: entry.request, origin: entry.origin, draftRevision: entry.draftRevision, transportError: entry.transportError, uncertainty: entry.uncertainty, progressUncertainty: entry.progressUncertainty, evidenceConflict: entry.evidenceConflict })) })
        if (retained.length > 6_000_000) throw new Error("The bounded retained record is full; prior storage and in-memory entries were preserved.")
        storage.setItem(storageKey(sessionKey), retained); snapshot = { ...snapshot, persistenceError: null }
      }
      catch (error) { failure = error; snapshot = { ...snapshot, persistenceError: `Draft/request retention failed: ${reason(error)}. The in-memory draft is kept.` } }
    } else if (mustPersist && storage && snapshot.persistenceError) failure = new Error(snapshot.persistenceError)
    for (const listener of listeners) listener()
    if (mustPersist && failure) throw new Error("The original request could not be retained before sending. Nothing was submitted; keep this draft and restore storage first.")
  }
  function entryFor(id: string) { return snapshot.entries.find(entry => entry.id === id) }
  function change(id: string, update: (entry: DshGoalInputEntry) => DshGoalInputEntry) { publish({ ...snapshot, entries: snapshot.entries.map(entry => entry.id === id ? update(entry) : entry) }) }
  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    getSnapshot: () => snapshot,
    entryFor,
    setDraft(text: string, mode = snapshot.draft.mode) { publish({ ...snapshot, draft: draftSchema.parse({ text, mode, revision: snapshot.draft.revision + 1 }) }) },
    /** Synchronous UUID + intent retention precedes hashing, IPC or any other await. */
    prepare(owner: DshGoalInputOwner, mode: DshGoalInputMode, text: string, source: "desktop" | "voice", requestId: string = crypto.randomUUID()): DshGoalInputEntry {
      if (!belongs(owner)) throw new Error("This input belongs to a different saved session. Nothing was submitted.")
      if (entryFor(requestId)) throw new Error("This exact request UUID already exists. Inspect it; the original message will not be submitted again.")
      if (snapshot.entries.filter(entry => entry.request).length >= 128 || snapshot.entries.length >= 512) throw new Error("This session has reached its retained request bound. Its drafts and unresolved UUIDs were kept; no new input was sent.")
      if (source === "desktop" && snapshot.entries.some(entry => entry.draftRevision === snapshot.draft.revision && entry.request?.text === text && entry.request.mode === mode && dshGoalInputOwnerKey(entry.request) === dshGoalInputOwnerKey(owner))) throw new Error("This exact draft revision was already submitted. Inspect its input record or edit a new input.")
      const request = captureDshGoalInput(owner, requestId, mode, text)
      const entry: DshGoalInputEntry = { id: requestId, owner: Object.freeze(dshGoalInputOwnerSchema.parse(owner)), mode, contentSha256: null, request, origin: Object.freeze(source === "voice" ? { kind: "voice", utteranceId: requestId } : { kind: "desktop" }), draftRevision: source === "desktop" ? snapshot.draft.revision : null,
        ticket: null, transportError: null, lastReadError: null, evidenceConflict: null, uncertainty: {}, progressUncertainty: null, source: "local" }
      publish({ ...snapshot, entries: [entry, ...snapshot.entries] }, true)
      return entry
    },
    transportFailed(id: string, failure: unknown, dispatched = true) { change(id, entry => ({ ...entry, transportError: entry.transportError ?? `${dispatched ? "Receipt unconfirmed" : "Submission not started"}: ${reason(failure)}. Inspect this original input; it will not be automatically resent.` })) },
    readFailed(id: string, failure: unknown) { change(id, entry => ({ ...entry, lastReadError: reason(failure) })) },
    /** Read-only evidence can settle a missing receipt but cannot erase witnessed native uncertainty. */
    async accept(value: DshGoalInputTicket): Promise<void> {
      const ticket = dshGoalInputTicketSchema.parse(value)
      if (!belongs(ticket)) throw new Error("Saved input evidence belongs to another session; it was excluded.")
      const initial = entryFor(ticket.ticketId)
      if (initial && (dshGoalInputOwnerKey(initial.owner) !== dshGoalInputOwnerKey(ticket) || initial.mode !== ticket.requestedMode || JSON.stringify(initial.origin) !== JSON.stringify(ticket.origin) || initial.contentSha256 !== null && initial.contentSha256 !== ticket.contentSha256)) { change(initial.id, entry => ({ ...entry, evidenceConflict: "Saved evidence changed the original input identity. The earlier record was kept." })); return }
      if (initial?.request) {
        if (dshGoalInputOwnerKey(initial.request) !== dshGoalInputOwnerKey(ticket) || initial.request.mode !== ticket.requestedMode || JSON.stringify(initial.origin) !== JSON.stringify(ticket.origin)
          || await dshGoalInputTextHash(initial.request.text) !== ticket.contentSha256) { change(initial.id, entry => ({ ...entry, evidenceConflict: "Saved evidence changed the original owner, text, mode or origin. The original draft and UUID were kept." })); return }
      }
      const current = entryFor(ticket.ticketId)
      if (current?.ticket && !sameDshGoalInputEvidence(current.ticket, ticket)) { change(current.id, entry => ({ ...entry, evidenceConflict: "Input evidence moved backwards or changed its causal identity. The earlier evidence was kept; nothing was resent." })); return }
      if (!current && snapshot.entries.length >= 512) throw new Error("This view reached its retained history bound. Existing drafts, UUIDs and uncertainty were kept; read older inputs from a fresh view.")
      const savedOwner: DshGoalInputOwner = Object.freeze({ runtimeId: ticket.runtimeId, runtimeGeneration: ticket.runtimeGeneration, sessionId: ticket.sessionId, sdkSessionId: ticket.sdkSessionId, projectId: ticket.projectId, runId: ticket.runId })
      const next: DshGoalInputEntry = { id: ticket.ticketId, owner: current?.owner ?? savedOwner, mode: ticket.requestedMode, contentSha256: ticket.contentSha256, request: current?.request ?? null, origin: current?.origin ?? ticket.origin, draftRevision: current?.draftRevision ?? null, source: current?.source ?? "history",
        ticket: current?.ticket?.text !== undefined && ticket.text === undefined ? { ...ticket, text: current.ticket.text } : ticket, transportError: current?.transportError ?? null, lastReadError: null, evidenceConflict: current?.evidenceConflict ?? null,
        uncertainty: { ...ticket.uncertainty, ...(current?.uncertainty ?? {}) }, progressUncertainty: current?.progressUncertainty ?? ticket.progress?.unconfirmedReason ?? null }
      publish({ ...snapshot, entries: current ? snapshot.entries.map(entry => entry.id === next.id ? next : entry) : [...snapshot.entries, next] })
    },
  }
}
export type DshGoalInputJournal = ReturnType<typeof createDshGoalInputJournal>
const journals = new Map<string, DshGoalInputJournal>()
export function getDshGoalInputJournal(sessionKey: string): DshGoalInputJournal {
  let journal = journals.get(sessionKey)
  if (!journal) {
    let storage: DshGoalInputStorage | undefined
    try { if (typeof sessionStorage !== "undefined") storage = sessionStorage } catch { /* Memory retention remains explicit when WebView storage is unavailable. */ }
    journal = createDshGoalInputJournal(sessionKey, storage); journals.set(sessionKey, journal)
  }
  return journal
}
export function dshGoalInputEntryUncertain(entry: DshGoalInputEntry): boolean { return Boolean(entry.evidenceConflict || entry.progressUncertainty || Object.keys(entry.uncertainty).length || entry.transportError && !entry.ticket || entry.ticket?.state === "unconfirmed") }
export function dshGoalInputEntryLabel(entry: DshGoalInputEntry): string {
  if (dshGoalInputEntryUncertain(entry)) return "Unconfirmed — original input retained"
  if (!entry.ticket) return "Waiting for native receipt — not work completion"
  if (entry.ticket.state === "turn_ended") return "Recorded turn ended — review its outcome"
  if (entry.ticket.state === "retained_as_draft") return "Retained as draft — not used"
  if (entry.ticket.state === "used" && !entry.ticket.accepted) return "Admitted — awaiting message acceptance"
  return { saved: "Saved — pending delivery", delivered: "Delivery consumed — receipt not proven", queued: "Queued — insertion witnessed", used: "Used in the recorded turn", unconfirmed: "Unconfirmed — original input retained" }[entry.ticket.state]
}
