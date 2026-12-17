import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react"
import { ChevronDown, CircleAlert, History, RefreshCw, Target, X } from "lucide-react"
import { Button } from "../ui/button"
import { Input } from "../ui/input"
import { Textarea } from "../ui/textarea"
import { HarnessMembers } from "./HarnessMembers"
import { isDesktop } from "../../lib/ipc"
import type { DshSession, DshStatus } from "../../lib/dsh-harness"
import { DSH_GOAL_DEFAULT_ROUNDS, DSH_GOAL_OBJECTIVE_LIMIT, canAdvanceDshGoalRequest, canClearDshGoalInspectUncertainty, canControlDshGoal, captureDshGoalOperation, createDshGoalResponseGate, dshGoalFingerprint, dshGoalMemberAccess, dshGoalOperationLabel, dshGoalRequestMatches, dshGoalScalarLength, dshGoalSessionIdentity, dshGoalViewIdentity, getDshGoalRecoveryPreview, getDshGoalRequest, getDshGoalSnapshot, isCurrentDshGoalInspection, isDshGoalRequestTerminal, retainDshGoalUncertainty, submitDshGoal, type DshGoalExpectedRequest, type DshGoalOperation, type DshGoalRecoveryPreview, type DshGoalRequest, type DshGoalSnapshot, type DshGoalView } from "../../lib/dsh-goals"
import { canAdmitDshGoalWithMembers, dshMemberRequestActivity, dshMemberRequestViewIdentity, getDshMemberRequestJournal } from "../../lib/dsh-member-requests"
import "../../styles/dsh-team.css"
import "../../styles/dsh-goals.css"

interface Props { session: DshSession; runtime: DshStatus | undefined }
interface Entry extends DshGoalExpectedRequest { record?: DshGoalRequest; recovery?: DshGoalRecoveryPreview }
interface Uncertain { entry: Entry; message: string; transport: boolean }
interface Draft { objective: string; cap: string }
type Editor = { kind: "create"; draft: Draft } | { kind: "edit"; goal: DshGoalView; draft: Draft }
type Confirmation = { kind: "stop" | "clear" | "complete"; goal: DshGoalView }
interface Memory { draft: Draft; edit: Extract<Editor, { kind: "edit" }> | null; entries: Entry[]; pending: Entry | null; uncertain: Uncertain | null }
// This UI session's own submitted UUIDs only. Never infer a request from a snapshot.
const memories = new Map<string, Memory>()
function memoryFor(identity: string): Memory {
  const saved = memories.get(identity)
  if (saved) return saved
  if (memories.size >= 64) {
    const removable = [...memories].find(([, value]) => !value.pending && !value.uncertain && !value.edit && !value.draft.objective && !value.draft.cap)
    if (removable) memories.delete(removable[0])
  }
  const memory: Memory = { draft: { objective: "", cap: "" }, edit: null, entries: [], pending: null, uncertain: null }
  memories.set(identity, memory)
  return memory
}
const failureText = (failure: unknown) => failure instanceof Error ? failure.message : String(failure)
const readable = (value: string) => value.replaceAll("_", " ")
function roundCap(value: string): number | undefined {
  if (!value.trim()) return undefined
  const parsed = Number(value)
  if (!/^\d+$/.test(value.trim()) || !Number.isSafeInteger(parsed) || parsed < 1) throw new Error("Round limit must be a positive whole number.")
  return parsed
}
function GoalEditor({ editor, disabled, error, onDraft, onClose, onUseCurrent, canUseCurrent, onSave }: { editor: Editor; disabled: boolean; error: string; onDraft: (draft: Draft) => void; onClose: () => void; onUseCurrent: () => void; canUseCurrent: boolean; onSave: (operation: DshGoalOperation) => void }) {
  const [failure, setFailure] = useState("")
  const count = dshGoalScalarLength(editor.draft.objective)
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (disabled) return
    try {
      const cap = roundCap(editor.draft.cap), objective = editor.draft.objective.trim()
      const operation: DshGoalOperation = editor.kind === "create" ? { kind: "create", objective, ...(cap !== undefined ? { maxGoalRounds: cap } : {}) }
        : { kind: "edit", goalId: editor.goal.id, revision: editor.goal.revision,
          ...(objective !== editor.goal.objective ? { objective } : {}), ...(cap !== undefined && cap !== editor.goal.maxGoalRounds ? { maxGoalRounds: cap } : {}) }
      onSave(captureDshGoalOperation(operation))
      setFailure("")
    } catch (reason) { setFailure(failureText(reason)) }
  }
  return <form className="dsh-team-editor" aria-label={editor.kind === "create" ? "Create a goal" : "Edit current goal"} onSubmit={save}>
    <header><strong>{editor.kind === "create" ? "What should FRIDAY work toward?" : "Edit this goal"}</strong><Button type="button" size="icon-sm" variant="ghost" onClick={onClose} aria-label="Close goal editor"><X size={14} /></Button></header>
    <label className="dsh-team-field">Objective<Textarea aria-label="Goal objective" value={editor.draft.objective} onChange={event => onDraft({ ...editor.draft, objective: event.target.value })} rows={4} maxLength={DSH_GOAL_OBJECTIVE_LIMIT * 2} required disabled={disabled} aria-invalid={count > DSH_GOAL_OBJECTIVE_LIMIT} /><small>{count.toLocaleString()} / {DSH_GOAL_OBJECTIVE_LIMIT.toLocaleString()} characters. Describe the result you want and any limits.</small></label>
    <label className="dsh-team-field">Automatic round limit<Input aria-label="Goal round limit" value={editor.draft.cap} onChange={event => onDraft({ ...editor.draft, cap: event.target.value })} inputMode="numeric" pattern="[0-9]+" placeholder={String(editor.kind === "create" ? DSH_GOAL_DEFAULT_ROUNDS : editor.goal.maxGoalRounds)} disabled={disabled} /><small>A round is an automatic continuation, not a percentage of completion. {editor.kind === "create" ? `Leave blank to use ${DSH_GOAL_DEFAULT_ROUNDS} rounds.` : "Leave blank to keep the saved limit. Lowering it does not erase rounds already started."}</small></label>
    {editor.kind === "edit" && <p className="dsh-team-note">Editing revision {editor.goal.revision}. A changed goal must be inspected before this form can save.</p>}
    <p className="dsh-team-note">This creates real AI work in this session’s folder using its configured model. Native actions keep FRIDAY’s existing previews and confirmations.</p>
    {(failure || error) && <p className="dsh-error" role="alert">{failure || error}</p>}
    {error && editor.kind === "edit" && <Button type="button" size="sm" variant="outline" disabled={!canUseCurrent} onClick={onUseCurrent}>Use current saved revision with this draft</Button>}
    <footer><Button type="button" size="sm" variant="ghost" onClick={onClose}>Keep draft and close</Button><Button type="submit" size="sm" variant="primary" disabled={disabled || !editor.draft.objective.trim() || count > DSH_GOAL_OBJECTIVE_LIMIT}>{editor.kind === "create" ? "Create and start goal" : "Save goal changes"}</Button></footer>
  </form>
}
function GoalWorkspace({ session, runtime, identity }: Props & { identity: string }) {
  const memberJournal = getDshMemberRequestJournal(session)
  const memberRequests = useSyncExternalStore(memberJournal.subscribe, memberJournal.getSnapshot, memberJournal.getSnapshot)
  const memory = useRef(memoryFor(dshGoalSessionIdentity(session))).current
  if (memory.pending && memory.pending.runtimeId !== runtime?.runtimeId) {
    memory.uncertain = retainDshGoalUncertainty(memory.uncertain, { entry: memory.pending, transport: false, message: "An earlier runtime has an unresolved goal request. Inspect this runtime and check the original UUID; its work was not replayed." })
    memory.pending = null
  }
  const gate = useRef(createDshGoalResponseGate())
  gate.current.setOwner(identity)
  const [snapshot, setSnapshot] = useState<DshGoalSnapshot | null>(null)
  const [snapshotReady, setSnapshotReady] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [entries, setEntries] = useState<Entry[]>(() => memory.entries)
  const [pending, setPending] = useState<Entry | null>(() => memory.pending)
  const pendingRef = useRef(pending)
  const [uncertain, setUncertain] = useState<Uncertain | null>(() => memory.uncertain)
  const uncertainRef = useRef(uncertain)
  const [authority, setAuthority] = useState<DshGoalRequest | null>(null)
  const [inspection, setInspection] = useState<DshGoalRequest | null>(null)
  const [editor, setEditor] = useState<Editor | null>(() => memory.edit && structuredClone(memory.edit))
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const [preview, setPreview] = useState<DshGoalRecoveryPreview | null>(null)
  const [previewExpired, setPreviewExpired] = useState(false)
  const [confirmText, setConfirmText] = useState("")
  const [previewing, setPreviewing] = useState(false)
  const lock = useRef(Boolean(pending))
  // Restored pending/history evidence must not grant a newly mounted view authority.
  const freshInspections = useRef(new Set<string>())
  const live = canControlDshGoal(session, runtime)
  const goal = snapshot?.goal ?? null, run = snapshot?.run ?? null
  const trusted = Boolean(snapshotReady && snapshot && !snapshot.stale && !snapshot.reconcileRequired && authority?.status === "succeeded" && authority.runtimeId === runtime?.runtimeId)
  const revokingDisabled = !live || !trusted || Boolean(pending) || Boolean(uncertain) || previewing
  const memberAccess = dshGoalMemberAccess(snapshot, live, Boolean(authority?.status === "succeeded" && authority.runtimeId === runtime?.runtimeId), !snapshotReady || Boolean(pending) || Boolean(uncertain) || previewing, authority?.runtimeGeneration ?? null)
  const memberContext = dshMemberRequestViewIdentity(session, runtime, memberAccess)
  const memberActivity = dshMemberRequestActivity(memberRequests, memberContext)
  const disabled = revokingDisabled || !memberActivity.loaded || memberActivity.blocking > 0
  const occupied = Boolean(run && run.state !== "released")
  const goalKey = dshGoalFingerprint(goal)
  const receiveRef = useRef<(record: DshGoalRequest) => void>(() => {})
  function savePending(value: Entry | null) { memberJournal.setGoalPending(value?.requestId ?? null); memory.pending = value; pendingRef.current = value; setPending(value) }
  function saveUncertain(value: Uncertain | null) {
    const next = value ? retainDshGoalUncertainty(uncertainRef.current, value) : null
    memory.uncertain = next; uncertainRef.current = next; setUncertain(next)
  }
  function saveEntry(entry: Entry) {
    setEntries(previous => {
      const next = [entry, ...previous.filter(value => value.requestId !== entry.requestId)]
      // Never discard an unresolved UUID just to keep recent display entries bounded.
      memory.entries = next.filter((value, index) => index < 32 || !value.record || !isDshGoalRequestTerminal(value.record))
      return memory.entries
    })
  }
  const loadSnapshot = useCallback(async () => {
    if (!isDesktop) return null
    const request = gate.current.begin("snapshot")
    setLoading(true)
    try {
      const value = await getDshGoalSnapshot({ ...session })
      if (!gate.current.accepts(request)) return null
      setSnapshot(value); setSnapshotReady(true); setError(""); setLoading(false)
      return value
    } catch (reason) {
      if (gate.current.accepts(request)) { setSnapshotReady(false); setLoading(false); setError(`Saved goal could not be read: ${failureText(reason)}`) }
      return null
    }
  }, [identity])
  useEffect(() => { memberJournal.setGoalPending(pendingRef.current?.requestId ?? null) }, [identity, memberJournal])
  useEffect(() => {
    let disposed = false, timer: number | undefined
    async function refresh() {
      if (disposed) return
      if (document.visibilityState !== "hidden") await loadSnapshot()
      if (!disposed && live) timer = window.setTimeout(() => void refresh(), 1600)
    }
    void refresh()
    return () => { disposed = true; if (timer !== undefined) window.clearTimeout(timer); gate.current.invalidate() }
  }, [loadSnapshot, live])
  useEffect(() => { gate.current.begin("preview"); setPreviewing(false); setPreview(null); setConfirmText("") }, [goalKey, run?.id, run?.state])
  useEffect(() => {
    if (!preview) return
    setPreviewExpired(Date.now() >= preview.expiresAt)
    const timer = window.setTimeout(() => setPreviewExpired(true), Math.max(0, preview.expiresAt - Date.now()) + 1)
    return () => window.clearTimeout(timer)
  }, [preview])
  function receive(record: DshGoalRequest) {
    const current = pendingRef.current
    if (!current) return
    if (!dshGoalRequestMatches(record, current) || current.record && !canAdvanceDshGoalRequest(current.record, record)) {
      lock.current = false; savePending(null)
      saveUncertain({ entry: current, transport: false, message: "Saved request evidence changed identity or moved backwards. Inspect the goal; this response was not applied and no operation was replayed." })
      return
    }
    const next = { ...current, runtimeGeneration: record.runtimeGeneration, record }
    saveEntry(next)
    if (!isDshGoalRequestTerminal(record)) { savePending(next); return }
    lock.current = false; savePending(null)
    if (record.status === "reconcile_required") {
      if (record.operation.kind !== "inspect" || !uncertainRef.current) saveUncertain({ entry: next, transport: false, message: record.error?.message || "The saved outcome is unconfirmed. Inspect the current goal before requesting recovery." })
      setNotice("")
    } else {
      if (record.operation.kind === "inspect") {
        if (canClearDshGoalInspectUncertainty(uncertainRef.current?.entry ?? null, record)) saveUncertain(null)
        if (freshInspections.current.has(record.requestId)) { setAuthority(record); setInspection(record); setNotice("Live goal inspection completed. Saved progress and cleanup state are shown below.") }
        else setNotice("This earlier inspection is saved evidence. Inspect the current runtime before making changes.")
      }
      else {
        if (record.operation.kind === "reconcile" && current.recovery) memberJournal.retireAfterRecovery(record, current, current.recovery)
        setInspection(null); setEditor(null); setConfirmation(null); setPreview(null); setConfirmText("")
        if (record.operation.kind === "create") memory.draft = { objective: "", cap: "" }
        if (record.operation.kind === "edit" || record.operation.kind === "clear" || record.operation.kind === "reconcile") memory.edit = null
        if (uncertainRef.current?.entry.requestId === record.requestId || record.operation.kind === "reconcile") saveUncertain(null)
        setNotice(record.operation.kind === "reconcile" ? "Recovery request completed. The old work was not replayed; the saved goal stays disarmed until you explicitly resume it." : `${dshGoalOperationLabel(record.operation)} request completed. The goal and cleanup state below show what is confirmed.`)
      }
    }
    void loadSnapshot()
  }
  receiveRef.current = receive
  useEffect(() => {
    if (!pending) return
    let disposed = false, timer: number | undefined
    async function poll() {
      const current = pendingRef.current
      if (disposed || !current || current.requestId !== pending?.requestId) return
      if (document.visibilityState === "hidden") { timer = window.setTimeout(() => void poll(), 1400); return }
      const request = gate.current.begin("request")
      try {
        const record = await getDshGoalRequest({ ...session }, structuredClone(current))
        if (disposed || !gate.current.accepts(request)) return
        receiveRef.current(record)
        if (isDshGoalRequestTerminal(record)) return
      } catch (reason) { if (!disposed && gate.current.accepts(request)) setNotice(`This exact request is still unconfirmed: ${failureText(reason)}`) }
      if (!disposed) timer = window.setTimeout(() => void poll(), 1100)
    }
    timer = window.setTimeout(() => void poll(), 500)
    return () => { disposed = true; if (timer !== undefined) window.clearTimeout(timer) }
  }, [pending?.requestId, identity])
  async function submit(operation: DshGoalOperation) {
    if (lock.current || !live || !runtime?.runtimeId || previewing) return
    if (!canAdmitDshGoalWithMembers(operation, dshMemberRequestActivity(memberJournal.getSnapshot(), memberContext))) return
    if (operation.kind !== "inspect" && operation.kind !== "reconcile" && (operation.kind === "pause" || operation.kind === "stop" ? revokingDisabled : disabled)) return
    if (operation.kind === "reconcile" && (!preview || previewExpired || confirmText.trim().toLowerCase() !== "confirm" || Date.now() >= preview.expiresAt
      || operation.ticketId !== preview.ticketId || preview.runId !== run?.id || dshGoalFingerprint(preview.goal) !== goalKey)) return
    let exact: DshGoalOperation
    try { exact = captureDshGoalOperation(operation) } catch (reason) { setError(failureText(reason)); return }
    if ("goalId" in exact && (!goal || exact.goalId !== goal.id || exact.revision !== goal.revision)) { setError("This goal changed. Inspect it and reopen the form before saving."); return }
    const entry: Entry = { requestId: crypto.randomUUID(), runtimeId: runtime.runtimeId, operation: exact,
      ...(operation.kind !== "inspect" && authority?.runtimeId === runtime.runtimeId ? { runtimeGeneration: authority.runtimeGeneration } : {}),
      ...(operation.kind === "reconcile" && preview ? { recovery: structuredClone(preview) } : {}) }
    const request = gate.current.begin("dispatch")
    gate.current.begin("request"); gate.current.begin("snapshot")
    lock.current = true; savePending(entry); saveEntry(entry); setError(""); setNotice(""); setLoading(false)
    if (operation.kind === "inspect") freshInspections.current.add(entry.requestId)
    if (operation.kind !== "inspect") { setInspection(null); setPreview(null); setConfirmText("") }
    try {
      const result = await submitDshGoal({ ...session }, { ...runtime }, entry.requestId, exact, entry.runtimeGeneration)
      if (gate.current.accepts(request)) receiveRef.current(result)
    } catch (reason) {
      if (!gate.current.accepts(request)) return
      gate.current.begin("request"); lock.current = false; savePending(null)
      saveUncertain({ entry, transport: true, message: `The dispatch receipt was not confirmed: ${failureText(reason)}. Check this exact saved request before submitting anything again.` })
    }
  }
  async function checkEntry(entry: Entry) {
    if (lock.current || previewing || !isDesktop) return
    const captured = structuredClone(entry), request = gate.current.begin("dispatch")
    gate.current.begin("request")
    lock.current = true; savePending(captured)
    try {
      const result = await getDshGoalRequest({ ...session }, captured)
      if (gate.current.accepts(request)) receiveRef.current(result)
    } catch (reason) {
      if (gate.current.accepts(request)) { lock.current = false; savePending(null); setNotice(`Saved outcome is still unavailable: ${failureText(reason)}. The original request was not replayed.`) }
    }
  }
  async function previewRecovery() {
    if (lock.current || previewing || !snapshot || !inspection || !isCurrentDshGoalInspection(inspection, session, runtime) || !run) { setError("Inspect this goal again before requesting recovery evidence."); return }
    const request = gate.current.begin("preview"), exactSnapshot = structuredClone(snapshot), exactInspection = structuredClone(inspection)
    setPreviewing(true); setError("")
    try {
      const result = await getDshGoalRecoveryPreview({ ...session }, runtime ? { ...runtime } : undefined, exactSnapshot, exactInspection)
      if (gate.current.accepts(request)) { setPreview(result); setPreviewExpired(false); setConfirmText("") }
    } catch (reason) { if (gate.current.accepts(request)) setError(`Recovery is not ready: ${failureText(reason)}`) }
    finally { if (gate.current.accepts(request)) setPreviewing(false) }
  }
  const editorChanged = editor?.kind === "edit" && (editor.goal.id !== goal?.id || editor.goal.revision !== goal?.revision)
  function openEdit(value: DshGoalView) {
    const saved = memory.edit?.goal.id === value.id ? memory.edit : { kind: "edit" as const, goal: structuredClone(value), draft: { objective: value.objective, cap: String(value.maxGoalRounds) } }
    memory.edit = structuredClone(saved); setConfirmation(null); setEditor(structuredClone(saved))
  }
  const confirmChanged = confirmation && (confirmation.goal.id !== goal?.id || confirmation.goal.revision !== goal?.revision)

  return <>
    <section className="dsh-team-board dsh-goal-board" aria-label="Harness goal" aria-busy={Boolean(pending) || previewing}>
      <header><div><Target size={15} aria-hidden="true" /><strong>Goal</strong><span className="dsh-team-state">{!live ? "Saved view" : trusted ? "Inspected runtime" : "Needs inspection"}</span></div><Button type="button" size="sm" variant="ghost" disabled={!isDesktop || Boolean(pending) || previewing} onClick={() => live ? void submit({ kind: "inspect" }) : void loadSnapshot()}><RefreshCw size={14} aria-hidden="true" />{live ? "Inspect goal" : "Read saved goal"}</Button></header>
      <p className="dsh-team-note">Give FRIDAY an outcome, see its real state, and control whether it may continue. Automatic rounds are counted separately from completed work.</p>
      {!isDesktop && <p className="dsh-team-note">Real goal controls require the Windows app.</p>}
      {error && <p className="dsh-error" role="alert">{error}</p>}{notice && <p className="dsh-team-note" role="status">{notice}</p>}
      {uncertain && <div className="dsh-team-reconcile" role="alert" data-goal-uncertain-id={uncertain.entry.requestId}><strong>Goal outcome needs checking</strong><p>{uncertain.message}</p><code>Request {uncertain.entry.requestId}</code><p>Inspection does not turn an uncertain mutation into a success. The original request remains recorded and is never replayed.</p><Button type="button" size="sm" variant="outline" disabled={Boolean(pending) || previewing} onClick={() => void checkEntry(uncertain.entry)}>Check original saved request</Button></div>}
      {pending && <div className="dsh-team-pending" role="status"><strong>{dshGoalOperationLabel(pending.operation)}</strong><span>{pending.record ? readable(pending.record.status) : "Waiting for dispatch receipt"}</span><small>Request {pending.requestId}. Acceptance is not completion.</small><p>For immediate cancellation while a request is pending, use the runtime Stop control above. It is separate from confirmation that cleanup finished.</p></div>}
      {goal ? <article className="dsh-team-task" aria-label="Current saved goal"><header><strong>{readable(goal.phase)} · {goal.activation === "armed" ? "May continue" : "Cannot continue automatically"}</strong><span className="dsh-team-state">Revision {goal.revision}{snapshot?.stale ? " · saved / stale" : ""}</span></header><p className="dsh-goal-objective">{goal.objective}</p><dl><dt>Automatic rounds started</dt><dd>{goal.roundsStarted.toLocaleString()} of {goal.maxGoalRounds.toLocaleString()}{goal.roundsStarted >= goal.maxGoalRounds ? " · limit reached" : ""}</dd><dt>Execution</dt><dd>{run ? readable(run.state) : "No occupied goal run"}</dd><dt>Native authority</dt><dd>{run?.revokedAt !== null && run?.revokedAt !== undefined ? "Revoked; inspect cleanup below" : goal.activation === "armed" ? "Armed for this goal" : "Disarmed"}</dd><dt>Cleanup</dt><dd>{occupied ? "Run is still owned; release is not confirmed" : "No occupied goal run is recorded"}</dd></dl>{goal.blockedReason && <p className="dsh-team-warning"><CircleAlert size={14} aria-hidden="true" />{goal.blockedReason.code}: {goal.blockedReason.message}</p>}<footer><Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => openEdit(goal)}>Edit goal</Button>{goal.phase === "active" && goal.activation === "armed" ? <Button type="button" size="sm" variant="outline" disabled={revokingDisabled} onClick={() => void submit({ kind: "pause", goalId: goal.id, revision: goal.revision })}>Pause goal</Button> : <Button type="button" size="sm" variant="outline" disabled={disabled || occupied || goal.phase === "complete" || goal.roundsStarted >= goal.maxGoalRounds} onClick={() => void submit({ kind: "resume", goalId: goal.id, revision: goal.revision })}>Resume goal</Button>}<Button type="button" size="sm" variant="outline" disabled={revokingDisabled || !occupied && goal.activation !== "armed"} onClick={() => { setEditor(null); setConfirmation({ kind: "stop", goal: structuredClone(goal) }) }}>Stop goal</Button><Button type="button" size="sm" variant="ghost" disabled={disabled || goal.phase === "complete"} onClick={() => { setEditor(null); setConfirmation({ kind: "complete", goal: structuredClone(goal) }) }}>Mark complete</Button><Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => { setEditor(null); setConfirmation({ kind: "clear", goal: structuredClone(goal) }) }}>Clear goal</Button></footer></article> : <div className="dsh-goal-empty"><p>{loading ? "Reading saved goal…" : occupied ? "An owned run has no confirmed goal view. Inspect or recover it before creating new work." : "No saved goal. Start with an outcome you can check."}</p><Button type="button" size="sm" variant="outline" disabled={disabled || occupied} onClick={() => setEditor({ kind: "create", draft: { ...memory.draft } })}>New goal</Button></div>}
      {live && (!memberActivity.loaded || memberActivity.blocking > 0) && <p className="dsh-team-note" role="status" data-testid="goal-member-barrier">{!memberActivity.loaded ? "Reading member request evidence before ordinary goal changes." : "Member actions need checking before creating, editing, resuming, completing or clearing a goal."} Pause, Stop and native-authorized recovery remain available with their own checks. Retained drafts are kept.</p>}
      {!trusted && live && !pending && <p className="dsh-team-note">Inspect the current runtime before changing the goal. Saved state alone does not grant control.</p>}
      {editor && <GoalEditor editor={editor} disabled={disabled || Boolean(editorChanged)} error={editorChanged ? "This goal revision changed. Inspect and compare the saved goal before applying your retained draft to its current revision." : ""} onDraft={draft => { const next = { ...editor, draft }; if (next.kind === "create") memory.draft = draft; else memory.edit = structuredClone(next); setEditor(next) }} onClose={() => setEditor(null)} canUseCurrent={!disabled && Boolean(goal) && Boolean(editorChanged)} onUseCurrent={() => { if (!disabled && goal && editor.kind === "edit") { const next = { ...editor, goal: structuredClone(goal) }; memory.edit = structuredClone(next); setEditor(next) } }} onSave={operation => void submit(operation)} />}
      {confirmation && <div className="dsh-team-editor" role="group" aria-label={`Confirm ${confirmation.kind} goal`}><strong>{dshGoalOperationLabel({ kind: confirmation.kind, goalId: confirmation.goal.id, revision: confirmation.goal.revision })}?</strong><p>{confirmation.kind === "stop" ? "Stop automatic continuation and revoke this run’s native authority. The run stays owned until cleanup is confirmed." : confirmation.kind === "clear" ? "Disarm this goal and clear its current saved view. Existing request evidence remains; this does not erase recorded work." : "Mark this objective complete. Use this only when you have checked the result; FRIDAY does not infer completion from a button click."}</p><p>Goal {confirmation.goal.id} · revision {confirmation.goal.revision}</p>{confirmChanged && <p className="dsh-error" role="alert">The goal changed. Inspect it and reopen this confirmation.</p>}<footer><Button type="button" size="sm" variant="ghost" onClick={() => setConfirmation(null)}>Keep goal</Button><Button type="button" size="sm" variant={confirmation.kind === "complete" ? "primary" : "danger"} disabled={(confirmation.kind === "stop" ? revokingDisabled : disabled) || Boolean(confirmChanged)} onClick={() => void submit({ kind: confirmation.kind, goalId: confirmation.goal.id, revision: confirmation.goal.revision })}>{dshGoalOperationLabel({ kind: confirmation.kind, goalId: confirmation.goal.id, revision: confirmation.goal.revision })}</Button></footer></div>}
      {(snapshot?.reconcileRequired || run?.state === "interrupted" || run?.state === "reconcile_required") && <div className="dsh-team-reconcile"><strong>Interrupted work needs recovery</strong><p>Reconnect the runtime and inspect first. Recovery is available only after FRIDAY has native proof that the old process generation ended.</p><Button type="button" size="sm" variant="outline" disabled={!live || Boolean(pending) || previewing || !isCurrentDshGoalInspection(inspection, session, runtime)} onClick={() => void previewRecovery()}>{previewing ? "Checking recovery evidence…" : "Review recovery evidence"}</Button></div>}
      {preview && <form className="dsh-team-editor dsh-goal-recovery" aria-label="Confirm interrupted goal recovery" onSubmit={event => { event.preventDefault(); void submit({ kind: "reconcile", ticketId: preview.ticketId }) }}><header><strong>Confirm recovery · Red review</strong><Button type="button" size="icon-sm" variant="ghost" aria-label="Close recovery preview" onClick={() => setPreview(null)}><X size={14} /></Button></header><p>Release only the interrupted run shown here. Its goal remains disarmed. Interrupted work is never replayed and this does not resume or create a goal.</p><pre tabIndex={0} aria-label="Full recovery evidence">{JSON.stringify(preview, null, 2)}</pre><label className="dsh-team-field">Type “confirm” to release this interrupted run<Input aria-label="Recovery confirmation" value={confirmText} onChange={event => setConfirmText(event.target.value)} autoComplete="off" disabled={Boolean(pending) || previewExpired} /></label>{previewExpired && <p className="dsh-error" role="alert">This recovery evidence expired. Inspect again for a new preview.</p>}<footer><Button type="button" size="sm" variant="ghost" onClick={() => setPreview(null)}>Cancel recovery</Button><Button type="submit" size="sm" variant="danger" disabled={Boolean(pending) || !live || previewExpired || confirmText.trim().toLowerCase() !== "confirm"}>Confirm recovery</Button></footer></form>}
      <details className="dsh-team-history"><summary><History size={14} aria-hidden="true" /><strong>Requests from this app session</strong><span>{entries.length}</span><ChevronDown size={14} aria-hidden="true" /></summary><p className="dsh-team-note">Only UUIDs submitted by this interface are shown. This is not complete goal history. Saved goal/run state and request completion are separate evidence.</p><ol>{entries.map(entry => <li key={entry.requestId} data-goal-request-id={entry.requestId}><div><strong>{dshGoalOperationLabel(entry.operation)}</strong><span>{entry.record ? readable(entry.record.status) : "Receipt unconfirmed"}</span></div><code>{entry.requestId}</code>{entry.record?.error && <p>{entry.record.error.code}: {entry.record.error.message}</p>}<Button type="button" size="sm" variant="ghost" disabled={!isDesktop || Boolean(pending) || previewing || Boolean(entry.record && isDshGoalRequestTerminal(entry.record))} onClick={() => void checkEntry(entry)}>Check saved request</Button><details><summary>Exact request evidence</summary><pre tabIndex={0}>{JSON.stringify(entry, null, 2)}</pre></details></li>)}</ol></details>
      <details className="dsh-team-history"><summary>Goal and run evidence<ChevronDown size={14} aria-hidden="true" /></summary><pre tabIndex={0} aria-label="Goal ownership evidence">{JSON.stringify(snapshot, null, 2)}</pre></details>
    </section>
    <HarnessMembers session={session} runtime={runtime} goalAccess={memberAccess} />
  </>
}
/** Switching owners invalidates all async channels; only exact saved UUIDs survive. */
export function HarnessGoalWorkspace(props: Props) {
  const identity = dshGoalViewIdentity(props.session, props.runtime)
  return <GoalWorkspace key={identity} {...props} identity={identity} />
}
