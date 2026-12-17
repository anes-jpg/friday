import type { DshSession, DshStatus } from "./dsh-harness"
import { dshGoalRequestMatches, dshGoalScopeEqual, dshGoalSessionIdentity, type DshGoalExpectedRequest, type DshGoalMemberAccess, type DshGoalMemberScope, type DshGoalRecoveryPreview, type DshGoalRequest } from "./dsh-goals"
import { canAdvanceDshMemberControl, dshMemberBindingEqual, dshMemberControlMatchesRequest, dshMemberViewIdentity, isDshMemberControlTerminal, type DshMemberControlRecord, type DshMemberOperation, type DshMemberView } from "./dsh-members"

export interface DshMemberRecoveryEvidence {
  recoveryRequestId: string; ticketId: string; runId: string; runtimeId: string; generation: string
  proofId: string; basis: DshGoalRecoveryPreview["deadGeneration"]["basis"]
}
export interface DshMemberRequestEntry {
  readonly requestId: string; readonly runtimeId: string; readonly runtimeGeneration?: string
  readonly operation: DshMemberOperation; readonly goalScope: DshGoalMemberScope | null
  readonly binding?: DshMemberView; readonly record?: DshMemberControlRecord
  readonly source: "local" | "history"; readonly transportError?: string; readonly evidenceConflict?: string; readonly lastReadError?: string
  readonly retiredBy?: DshMemberRecoveryEvidence
}
interface JournalView { readonly key: string; readonly token: string; readonly loaded: boolean }
export interface DshMemberRequestSnapshot { readonly entries: readonly DshMemberRequestEntry[]; readonly view: JournalView | null; readonly goalPending: string | null }
export interface DshMemberActivity { loaded: boolean; blocking: number; unresolved: number; pending: number; goalPending: boolean }
export function dshMemberRequestViewIdentity(session: DshSession, runtime: DshStatus | undefined, access?: DshGoalMemberAccess): string {
  return JSON.stringify([dshMemberViewIdentity(session, runtime), access ? [access.ownsSession, access.scope, access.runtimeGeneration] : null])
}
export function isDshMemberRequestUnresolved(entry: DshMemberRequestEntry): boolean {
  return Boolean(entry.evidenceConflict || !entry.record || !isDshMemberControlTerminal(entry.record) || entry.record.status === "reconcile_required")
}
export function dshMemberRequestActivity(snapshot: DshMemberRequestSnapshot, viewKey: string): DshMemberActivity {
  const unresolved = snapshot.entries.filter(isDshMemberRequestUnresolved)
  return { loaded: Boolean(snapshot.view?.key === viewKey && snapshot.view.loaded), unresolved: unresolved.length, goalPending: snapshot.goalPending !== null,
    blocking: unresolved.filter(entry => entry.operation.kind !== "members_inspect" && !entry.retiredBy).length,
    pending: unresolved.filter(entry => !entry.transportError && !entry.retiredBy && (!entry.record || !isDshMemberControlTerminal(entry.record))).length }
}
/** Only revocation/observation bypass an unresolved mutation; native admission is still required. */
export function canAdmitDshMemberOperation(operation: DshMemberOperation, activity: DshMemberActivity): boolean {
  return operation.kind === "members_inspect" || activity.loaded && (operation.kind === "member_stop" || operation.kind === "members_stop_all" || activity.blocking === 0 && !activity.goalPending)
}
export function canAdmitDshGoalWithMembers(operation: DshGoalExpectedRequest["operation"], activity: DshMemberActivity): boolean {
  return ["inspect", "pause", "stop", "reconcile"].includes(operation.kind) || activity.loaded && activity.blocking === 0 && !activity.goalPending
}
/** Local Stop dedupe requires the complete binding. A saved Stop lacking that
 * binding can only force an exact evidence check, never authorize a new Stop. */
export function findDshMemberRevocation(snapshot: DshMemberRequestSnapshot, operation: DshMemberOperation, runtimeId: string, runtimeGeneration: string | undefined, goalScope: DshGoalMemberScope | null, binding?: DshMemberView): DshMemberRequestEntry | undefined {
  if (operation.kind !== "member_stop" && operation.kind !== "members_stop_all") return undefined
  return snapshot.entries.find(entry => isDshMemberRequestUnresolved(entry) && !entry.retiredBy && entry.runtimeId === runtimeId
    && entry.runtimeGeneration === runtimeGeneration && dshGoalScopeEqual(entry.goalScope, goalScope)
    && (operation.kind === "members_stop_all" ? entry.operation.kind === "members_stop_all" : entry.operation.kind === "member_stop"
      && entry.operation.memberId === operation.memberId && entry.operation.runId === operation.runId
      && Boolean(binding && (entry.binding ? dshMemberBindingEqual(entry.binding, binding) : entry.source === "history"))))
}
function freeze(value: unknown): void {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return
  Object.freeze(value)
  for (const nested of Object.values(value)) freeze(nested)
}
/** Per-full-session memory, never goal scope or runtime view memory. No mutation is replayed here. */
export function createDshMemberRequestJournal(session: DshSession) {
  const owner = { sessionId: session.id, projectId: session.projectId, sdkSessionId: session.sdkSessionId }
  let state: DshMemberRequestSnapshot = { entries: [], view: null, goalPending: null }
  freeze(state)
  const listeners = new Set<() => void>()
  function publish(next: DshMemberRequestSnapshot) { freeze(next); state = next; for (const listener of listeners) listener() }
  function update(requestId: string, change: (entry: DshMemberRequestEntry) => DshMemberRequestEntry) {
    const previous = state.entries.find(entry => entry.requestId === requestId)
    if (!previous) return
    const next = change(previous)
    if (JSON.stringify(previous) !== JSON.stringify(next)) publish({ ...state, entries: state.entries.map(entry => entry === previous ? next : entry) })
  }
  function observe(requestId: string, record: DshMemberControlRecord): boolean {
    const previous = state.entries.find(entry => entry.requestId === requestId)
    if (!previous) return false
    const matches = record.sessionId === owner.sessionId && record.projectId === owner.projectId && record.sdkSessionId === owner.sdkSessionId
      && dshMemberControlMatchesRequest(record, previous, previous.runtimeId)
    if (!matches) { update(requestId, entry => ({ ...entry, evidenceConflict: "Saved evidence changed identity or moved backwards. Only the original request may be checked; nothing was replayed." })); return false }
    // A roster snapshot started earlier can arrive after a newer exact read.
    // Reject its regression without replacing the newer receipt or creating a new transition.
    if (previous.record && !canAdvanceDshMemberControl(previous.record, record)) { update(requestId, entry => ({ ...entry, lastReadError: "An older or rewritten lifecycle response was rejected; the retained evidence is unchanged." })); return false }
    update(requestId, entry => {
      const { transportError: _transport, lastReadError: _read, ...retained } = entry
      return { ...retained, runtimeGeneration: record.runtimeGeneration, record: structuredClone(record) }
    })
    return true
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    setGoalPending(requestId: string | null) { if (state.goalPending !== requestId) publish({ ...state, goalPending: requestId }) },
    activate(key: string, token: string) { publish({ ...state, view: { key, token, loaded: false } }) },
    release(token: string) { if (state.view?.token === token) publish({ ...state, view: null }) },
    setLoaded(token: string, loaded: boolean) { if (state.view?.token === token && state.view.loaded !== loaded) publish({ ...state, view: { ...state.view, loaded } }) },
    begin(entry: Omit<DshMemberRequestEntry, "source" | "record" | "transportError" | "evidenceConflict" | "lastReadError" | "retiredBy">) {
      if (state.entries.some(value => value.requestId === entry.requestId)) throw new Error("Retain and check the original member UUID; never replace or replay it.")
      publish({ ...state, entries: [{ ...structuredClone(entry), source: "local" }, ...state.entries] })
    },
    observe,
    transportFailed(requestId: string, message: string) { update(requestId, entry => isDshMemberRequestUnresolved(entry) ? { ...entry, transportError: message } : entry) },
    readFailed(requestId: string, message: string) { update(requestId, entry => ({ ...entry, lastReadError: message })) },
    adopt(records: readonly DshMemberControlRecord[], runtimeId: string | null | undefined, generation: string | null | undefined) {
      for (const record of records) {
        if (state.entries.some(entry => entry.requestId === record.requestId)) { observe(record.requestId, record); continue }
        if (!runtimeId || !generation || record.runtimeId !== runtimeId || record.runtimeGeneration !== generation
          || record.sessionId !== owner.sessionId || record.projectId !== owner.projectId || record.sdkSessionId !== owner.sdkSessionId
          || isDshMemberControlTerminal(record) && record.status !== "reconcile_required") continue
        // All prior goal revisions in this exact generation count. Never filter by current goal scope.
        publish({ ...state, entries: [...state.entries, { requestId: record.requestId, runtimeId: record.runtimeId, runtimeGeneration: record.runtimeGeneration,
          operation: structuredClone(record.operation), goalScope: structuredClone(record.goalScope), record: structuredClone(record), source: "history" }] })
      }
    },
    retireAfterRecovery(record: DshGoalRequest, expected: DshGoalExpectedRequest, preview: DshGoalRecoveryPreview): number {
      if (record.sessionId !== owner.sessionId || record.sdkSessionId !== owner.sdkSessionId || record.status !== "succeeded" || record.runId !== null
        || record.operation.kind !== "reconcile" || expected.operation.kind !== "reconcile" || record.operation.ticketId !== preview.ticketId
        || !dshGoalRequestMatches(record, expected) || preview.goal !== null && preview.goal.activation !== "disarmed" || !preview.deadGeneration.proofId || !preview.deadGeneration.epochId
        || record.runtimeId === preview.deadGeneration.runtimeId && record.runtimeGeneration === preview.deadGeneration.generation
        || !["guardian_process_tree_join", "native_runtime_join", "native_restart_witness"].includes(preview.deadGeneration.basis)) return 0
      let retired = 0
      const entries = state.entries.map(entry => {
        if (!isDshMemberRequestUnresolved(entry) || entry.retiredBy || entry.runtimeId !== preview.deadGeneration.runtimeId || entry.runtimeGeneration !== preview.deadGeneration.generation
          || !entry.goalScope || entry.goalScope.runId !== preview.runId || preview.goal !== null && entry.goalScope.goalId !== preview.goal.id) return entry
        retired += 1
        return { ...entry, retiredBy: { recoveryRequestId: record.requestId, ticketId: preview.ticketId, runId: preview.runId, runtimeId: preview.deadGeneration.runtimeId,
          generation: preview.deadGeneration.generation, proofId: preview.deadGeneration.proofId, basis: preview.deadGeneration.basis } }
      })
      if (retired) publish({ ...state, entries })
      return retired
    },
  }
}
export type DshMemberRequestJournal = ReturnType<typeof createDshMemberRequestJournal>
const journals = new Map<string, DshMemberRequestJournal>()
export function getDshMemberRequestJournal(session: DshSession): DshMemberRequestJournal {
  const identity = dshGoalSessionIdentity(session), existing = journals.get(identity)
  if (existing) return existing
  const journal = createDshMemberRequestJournal(session)
  journals.set(identity, journal)
  return journal
}
