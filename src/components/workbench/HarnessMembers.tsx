import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import { ChevronDown, History, RefreshCw, Users, X } from "lucide-react"
import { Button } from "../ui/button"
import { Input } from "../ui/input"
import { Textarea } from "../ui/textarea"
import { isDesktop } from "../../lib/ipc"
import type { DshSession, DshStatus } from "../../lib/dsh-harness"
import { DSH_MEMBER_NAME_LIMIT, DSH_MEMBER_PROMPT_LIMIT, canControlDshMembers, canMessageDshMember, canStartDshMember, canStopAllDshMembers, canStopDshMember, cancelDshMemberControl, createDshMemberResponseGate, dshMemberBindingEqual, dshMemberOperationLabel, getDshMemberControl, isDshMemberControlTerminal, listDshMemberControls, listDshMembers, submitDshMemberControl, validateDshMemberOperation, type DshMemberControlRecord, type DshMemberOperation, type DshMemberView } from "../../lib/dsh-members"
import { dshGoalScopeEqual, type DshGoalMemberAccess } from "../../lib/dsh-goals"
import { canAdmitDshMemberOperation, dshMemberRequestActivity, dshMemberRequestViewIdentity, findDshMemberRevocation, getDshMemberRequestJournal, isDshMemberRequestUnresolved, type DshMemberRequestEntry } from "../../lib/dsh-member-requests"
import "../../styles/dsh-team.css"

interface Props { session: DshSession; runtime: DshStatus | undefined; goalAccess?: DshGoalMemberAccess }
type Editor = { kind: "start" } | { kind: "message" | "stop"; member: DshMemberView } | { kind: "stop_all" }
const failureText = (failure: unknown) => failure instanceof Error ? failure.message : String(failure)
const readable = (text: string) => text.replaceAll("_", " ")

function MemberEditor({ editor, disabled, onClose, onSubmit }: { editor: Editor; disabled: boolean; onClose: () => void; onSubmit: (operation: DshMemberOperation) => void }) {
  const [mode, setMode] = useState<"spawn" | "fork">("spawn")
  const [name, setName] = useState("")
  const [label, setLabel] = useState("")
  const [prompt, setPrompt] = useState("")
  const title = editor.kind === "start" ? "Start a real member" : editor.kind === "message" ? `Message ${editor.member.name}` : editor.kind === "stop" ? `Stop ${editor.member.name}` : "Stop all members"
  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (disabled) return
    if (editor.kind === "start") onSubmit({ kind: "member_start", mode, name: name.trim(), label: label.trim(), prompt })
    else if (editor.kind === "message") onSubmit({ kind: "member_message", memberId: editor.member.memberSdkSessionId, prompt })
    else if (editor.kind === "stop") onSubmit({ kind: "member_stop", memberId: editor.member.memberSdkSessionId, runId: editor.member.runId })
    else onSubmit({ kind: "members_stop_all" })
  }
  return <form className="dsh-team-editor" aria-label={title} onSubmit={save}>
    <header><strong>{title}</strong><Button type="button" size="icon-sm" variant="ghost" onClick={onClose} aria-label="Close member editor"><X size={14} /></Button></header>
    {editor.kind === "start" && <><label className="dsh-team-field">Start mode<select aria-label="Member start mode" value={mode} onChange={event => setMode(event.target.value as typeof mode)} disabled={disabled}><option value="spawn">Spawn a fresh member</option><option value="fork">Fork this lead’s context</option></select></label><label className="dsh-team-field">Local name<Input aria-label="Member name" value={name} onChange={event => setName(event.target.value)} maxLength={DSH_MEMBER_NAME_LIMIT} pattern="[a-z](?:[a-z0-9]|-){0,31}" placeholder="research-helper" required disabled={disabled} /><small>Lowercase letters, numbers and hyphens; start with a letter. “lead” is reserved.</small></label><label className="dsh-team-field">Task label<Input aria-label="Member task label" value={label} onChange={event => setLabel(event.target.value)} maxLength={200} required disabled={disabled} /></label><p className="dsh-team-note">Starts actual upstream work in this session’s folder and configured provider. Every native action keeps its own FRIDAY review and receipt.</p></>}
    {(editor.kind === "start" || editor.kind === "message") && <label className="dsh-team-field">{editor.kind === "start" ? "Instructions" : "Message"}<Textarea aria-label="Member instructions" value={prompt} onChange={event => setPrompt(event.target.value)} maxLength={DSH_MEMBER_PROMPT_LIMIT} rows={4} required disabled={disabled} /></label>}
    {(editor.kind === "message" || editor.kind === "stop") && <p className="dsh-team-note">Actor {editor.member.memberSdkSessionId} · run {editor.member.runId}</p>}
    {editor.kind === "stop" && <p className="dsh-team-note">Stop this exact member run and revoke its native execution authority. A stop request is not a confirmed join; saved end and cleanup evidence appear separately.</p>}
    {editor.kind === "stop_all" && <p className="dsh-team-note">Revoke and stop all members of this lead. This closes member admission for this runtime; check saved lifecycle and cleanup evidence before starting more work.</p>}
    <footer><Button type="button" size="sm" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" size="sm" variant={editor.kind === "stop" || editor.kind === "stop_all" ? "danger" : "primary"} disabled={disabled || (editor.kind === "start" || editor.kind === "message") && !prompt.trim() || editor.kind === "start" && (!name.trim() || !label.trim())}>{editor.kind === "start" ? "Start member" : editor.kind === "message" ? "Send message" : editor.kind === "stop" ? "Stop this member run" : "Stop every member"}</Button></footer>
  </form>
}
function MemberCard({ member, session, runtime, goalAccess, inputDisabled, stopDisabled, edit }: Props & { member: DshMemberView; inputDisabled: boolean; stopDisabled: boolean; edit: (editor: Editor) => void }) {
  return <article className="dsh-team-task" aria-label={`Member: ${member.name}`}>
    <header><strong>{member.name}</strong><span className="dsh-team-task-status" data-active={!member.stale && member.status === "running"}>{readable(member.status)}{member.stale ? " · saved / stale" : ""}</span></header>
    <dl><dt>Actor</dt><dd><code>{member.memberSdkSessionId}</code></dd><dt>Binding</dt><dd><code>{member.id}</code></dd><dt>Run</dt><dd><code>{member.runId}</code></dd><dt>Goal association</dt><dd>{member.goalScope ? `Goal ${member.goalScope.goalId} · revision ${member.goalScope.revision} · run ${member.goalScope.runId}` : "Independent member"}</dd><dt>Started by</dt><dd>{member.provider} · parent <code>{member.parentSdkSessionId}</code></dd><dt>Native authority</dt><dd>{member.revokedAt === null ? member.stale ? "Saved authority; reconnect and inspect" : "Admitted for this runtime" : "Revoked"}</dd><dt>End / cleanup</dt><dd>{member.endedAt === null ? "No matching upstream end confirmed" : "Matching upstream end confirmed"} · {member.cleanupConfirmed ? "Cleanup confirmed" : "Cleanup unconfirmed"}</dd></dl>
    {member.error && <p className="dsh-error" role="alert">{member.error}</p>}
    <details className="dsh-team-history"><summary>Member output and evidence<ChevronDown size={13} aria-hidden="true" /></summary><pre tabIndex={0} aria-label={`Output from ${member.name}`}>{member.output ?? "No saved output yet."}</pre>{member.outputTruncated && <p className="dsh-team-note">Output was truncated by the native service at its saved output limit.</p>}<dl><dt>Request</dt><dd>{member.requestId}</dd><dt>Accepted message</dt><dd>{member.messageId}</dd><dt>Runtime generation</dt><dd>{member.runtimeGeneration}</dd><dt>Thread</dt><dd>{member.threadId}</dd><dt>Workspace</dt><dd>{member.root}</dd></dl></details>
    <footer><Button type="button" size="sm" variant="outline" disabled={inputDisabled || !canMessageDshMember(member, session, runtime, goalAccess)} onClick={() => edit({ kind: "message", member: structuredClone(member) })}>Message</Button><Button type="button" size="sm" variant="outline" disabled={stopDisabled || !canStopDshMember(member, session, runtime, goalAccess)} onClick={() => edit({ kind: "stop", member: structuredClone(member) })}>{member.endedAt !== null && !member.cleanupConfirmed ? "Check cleanup" : member.status === "stopping" ? "Confirm exact stop" : "Stop member"}</Button></footer>
  </article>
}

function Members({ session, runtime, goalAccess, identity }: Props & { identity: string }) {
  const journal = getDshMemberRequestJournal(session)
  const requests = useSyncExternalStore(journal.subscribe, journal.getSnapshot, journal.getSnapshot)
  const activity = dshMemberRequestActivity(requests, identity)
  const token = useRef(crypto.randomUUID()).current
  const gate = useRef(createDshMemberResponseGate())
  gate.current.setOwner(identity)
  const [members, setMembers] = useState<DshMemberView[]>([])
  const [records, setRecords] = useState<DshMemberControlRecord[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [editor, setEditor] = useState<Editor | null>(null)
  const [search, setSearch] = useState("")
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set())
  const busyRef = useRef(new Set<string>())
  const inspectedGeneration = useRef<string | null>(null)
  const freshInspections = useRef(new Set<string>())
  const live = canControlDshMembers(session, runtime)
  useEffect(() => {
    journal.activate(identity, token)
    return () => { gate.current.invalidate(); journal.release(token) }
  }, [journal, identity, token])
  const loadSaved = useCallback(async () => {
    if (!isDesktop) return
    const request = gate.current.begin("saved")
    setLoading(true)
    const [roster, history] = await Promise.allSettled([listDshMembers({ ...session }), listDshMemberControls({ ...session })])
    if (!gate.current.accepts(request)) return
    const failures: string[] = []
    if (roster.status === "fulfilled") setMembers(roster.value)
    else failures.push(`Saved members: ${failureText(roster.reason)}`)
    if (history.status === "fulfilled") {
      setRecords(history.value.items); setTotal(history.value.total)
      journal.adopt(history.value.items, runtime?.runtimeId, goalAccess?.runtimeGeneration ?? inspectedGeneration.current)
    } else failures.push(`Member operations: ${failureText(history.reason)}`)
    journal.setLoaded(token, roster.status === "fulfilled" && history.status === "fulfilled" && Boolean(goalAccess || inspectedGeneration.current))
    setError(failures.join(" ")); setLoading(false)
  }, [identity, journal, token])
  useEffect(() => {
    let disposed = false, timer: number | undefined
    async function refresh() {
      if (disposed) return
      if (document.visibilityState !== "hidden") await loadSaved()
      if (!disposed && live) timer = window.setTimeout(() => void refresh(), 1600)
    }
    void refresh()
    return () => { disposed = true; if (timer !== undefined) window.clearTimeout(timer) }
  }, [loadSaved, live])
  function receive(entry: DshMemberRequestEntry, record: DshMemberControlRecord) {
    if (!journal.observe(entry.requestId, record)) return
    if (record.operation.kind === "members_inspect" && record.status === "succeeded" && record.runtimeId === runtime?.runtimeId && freshInspections.current.has(record.requestId)) inspectedGeneration.current = record.runtimeGeneration
    setRecords(values => [record, ...values.filter(value => value.requestId !== record.requestId)].sort((a, b) => b.createdAt - a.createdAt).slice(0, 32))
    if (!isDshMemberControlTerminal(record)) return
    const priorScope = record.runtimeId !== runtime?.runtimeId || !dshGoalScopeEqual(record.goalScope, record.operation.kind === "members_inspect" ? null : goalAccess?.scope ?? null)
    setNotice(record.status === "reconcile_required" ? "This exact outcome remains unconfirmed. Its original UUID is retained below."
      : priorScope ? "Original request evidence updated. It grants no control over the current goal or member binding."
      : record.status === "succeeded" ? `${dshMemberOperationLabel(record.operation)} confirmed. Member end and cleanup remain separate evidence.`
      : record.error || `${dshMemberOperationLabel(record.operation)}: ${readable(record.status)}.`)
  }
  async function checkEntry(entry: DshMemberRequestEntry, cancel = false) {
    if (!isDesktop || busyRef.current.has(entry.requestId)) return
    if (cancel && (!live || !entry.record || isDshMemberControlTerminal(entry.record) || entry.runtimeId !== runtime?.runtimeId
      || goalAccess?.runtimeGeneration && entry.runtimeGeneration !== goalAccess.runtimeGeneration)) return
    const captured = structuredClone(entry), request = gate.current.begin(`control:${entry.requestId}`)
    busyRef.current.add(entry.requestId); setBusy(new Set(busyRef.current))
    try {
      const expected = captured.record ?? { runtimeId: captured.runtimeId, runtimeGeneration: captured.runtimeGeneration, operation: captured.operation, goalScope: captured.goalScope }
      const record = cancel ? await cancelDshMemberControl({ ...session }, captured.requestId, expected) : await getDshMemberControl({ ...session }, captured.requestId, expected)
      if (gate.current.accepts(request)) { receive(captured, record); void loadSaved() }
    } catch (failure) {
      if (gate.current.accepts(request)) { journal.readFailed(captured.requestId, `${cancel ? "Cancellation" : "Exact saved outcome"} remains unconfirmed: ${failureText(failure)}`); setNotice("The original request was checked, never replayed.") }
    } finally {
      busyRef.current.delete(entry.requestId)
      if (gate.current.accepts(request)) setBusy(new Set(busyRef.current))
    }
  }
  // Each UUID has a separate channel; remounts invalidate UI callbacks, not evidence.
  const pollingKey = requests.entries.filter(entry => !entry.retiredBy && !entry.transportError && !entry.evidenceConflict && (!entry.record || !isDshMemberControlTerminal(entry.record)))
    .map(entry => entry.requestId).join("|")
  useEffect(() => {
    if (!pollingKey) return
    let disposed = false, timer: number | undefined
    async function poll() {
      if (disposed) return
      if (document.visibilityState !== "hidden") {
        for (const id of pollingKey.split("|")) {
          if (disposed) return
          const entry = journal.getSnapshot().entries.find(value => value.requestId === id)
          if (entry && isDshMemberRequestUnresolved(entry) && !busyRef.current.has(id)) await checkEntry(entry)
        }
      }
      if (!disposed) timer = window.setTimeout(() => void poll(), 1100)
    }
    timer = window.setTimeout(() => void poll(), 650)
    return () => { disposed = true; if (timer !== undefined) window.clearTimeout(timer) }
  }, [pollingKey, identity, journal])
  async function submit(operation: DshMemberOperation, capturedMember?: DshMemberView) {
    const currentActivity = dshMemberRequestActivity(journal.getSnapshot(), identity)
    if (!live || !runtime?.runtimeId || !canAdmitDshMemberOperation(operation, currentActivity)) return
    try { validateDshMemberOperation(operation) } catch (failure) { setError(failureText(failure)); return }
    if (operation.kind === "member_start" && !canStartDshMember(goalAccess) || operation.kind === "members_stop_all" && !canStopAllDshMembers(goalAccess)) { setError(goalAccess?.reason || "Inspect this goal before starting or stopping its members."); return }
    const exactBinding = capturedMember && members.find(value => dshMemberBindingEqual(value, capturedMember))
    const member = operation.kind === "member_message" ? exactBinding && exactBinding.memberSdkSessionId === operation.memberId && canMessageDshMember(exactBinding, session, runtime, goalAccess) ? exactBinding : undefined
      : operation.kind === "member_stop" ? exactBinding && exactBinding.memberSdkSessionId === operation.memberId && exactBinding.runId === operation.runId && canStopDshMember(exactBinding, session, runtime, goalAccess) ? exactBinding : undefined : undefined
    if ((operation.kind === "member_message" || operation.kind === "member_stop") && !member) { setError("This exact member binding, run or goal scope changed. Close the form and inspect its current evidence."); return }
    const goalScope = structuredClone(member?.goalScope ?? (operation.kind === "member_start" && goalAccess?.ownsSession ? goalAccess.scope : null))
    const runtimeGeneration = member?.runtimeGeneration ?? goalAccess?.runtimeGeneration ?? undefined
    if (goalScope && !runtimeGeneration) { setError("Inspect the current goal runtime generation before controlling a scoped member."); return }
    const duplicate = findDshMemberRevocation(journal.getSnapshot(), operation, runtime.runtimeId, runtimeGeneration, goalScope, member)
      ?? (operation.kind === "members_inspect" ? journal.getSnapshot().entries.find(entry => entry.operation.kind === "members_inspect" && entry.runtimeId === runtime.runtimeId && isDshMemberRequestUnresolved(entry) && !entry.retiredBy) : undefined)
    if (duplicate) { setNotice(duplicate.source === "history" && !duplicate.binding ? "A saved stop for this exact runtime, scope, actor and run is unresolved. Check it before another cleanup attempt; it grants no new binding authority." : "Checking the original matching request. No duplicate control was submitted."); void checkEntry(duplicate); return }
    const entry = { requestId: crypto.randomUUID(), runtimeId: runtime.runtimeId, runtimeGeneration, operation: structuredClone(operation), goalScope, ...(member ? { binding: structuredClone(member) } : {}) }
    journal.begin(entry)
    if (operation.kind === "members_inspect") freshInspections.current.add(entry.requestId)
    const request = gate.current.begin(`control:${entry.requestId}`)
    setError(""); setNotice(""); setEditor(null)
    try {
      const record = await submitDshMemberControl({ ...session }, { ...runtime }, entry.requestId, entry.operation, runtimeGeneration, goalScope)
      if (gate.current.accepts(request)) { receive({ ...entry, source: "local" }, record); void loadSaved() }
    } catch (failure) {
      if (gate.current.accepts(request)) journal.transportFailed(entry.requestId, `Dispatch outcome is unknown: ${failureText(failure)}. Check the original request; do not launch or message again.`)
    }
  }
  const inputDisabled = !live || !activity.loaded || activity.blocking > 0 || activity.goalPending
  const stopDisabled = !live || !activity.loaded
  const editorMember = editor && (editor.kind === "message" || editor.kind === "stop") ? editor.member : null
  const latestMember = editorMember && members.find(value => dshMemberBindingEqual(value, editorMember))
  const editorChanged = Boolean(editorMember && (!latestMember || (editor?.kind === "message" ? !canMessageDshMember(latestMember, session, runtime, goalAccess) : !canStopDshMember(latestMember, session, runtime, goalAccess))))
  const visible = members.filter(member => `${member.name} ${member.memberSdkSessionId} ${member.status}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  return <section className="dsh-team-board" aria-label="Harness members" aria-busy={activity.pending > 0}>
    <header><div><Users size={15} aria-hidden="true" /><strong>Harness members</strong><span className="dsh-team-state">{live ? "Connected runtime" : "Offline saved history"}</span></div><Button type="button" variant="ghost" size="sm" disabled={!isDesktop || loading} onClick={() => live ? void submit({ kind: "members_inspect" }) : void loadSaved()}><RefreshCw size={14} aria-hidden="true" />Inspect members</Button></header>
    <p className="dsh-team-note">Actual upstream subagents of this lead, separate from board assignments. Child native actions keep their exact actor, binding and original request.</p>
    {!isDesktop && <p className="dsh-team-note">Real member controls require the Windows app.</p>}
    {error && <p className="dsh-error" role="alert">{error}</p>}{notice && <p className="dsh-team-note" role="status">{notice}</p>}
    {activity.blocking > 0 && <p className="dsh-team-reconcile" role="alert">{activity.blocking} member {activity.blocking === 1 ? "action needs" : "actions need"} checking. New input and ordinary goal changes wait. Inspect, Pause, Stop and exact cleanup remain separate controls.</p>}
    {requests.entries.length > 0 && <section aria-label="Retained member requests" className="dsh-team-history"><h3>Retained member requests</h3><p className="dsh-team-note">Original UUIDs survive goal changes and reconnects in this app session. Checking is read-only. A confirmed request does not prove member end or cleanup.</p><ol>{requests.entries.map(entry => {
      const unresolved = isDshMemberRequestUnresolved(entry)
      const prior = entry.runtimeId !== runtime?.runtimeId || entry.runtimeGeneration !== goalAccess?.runtimeGeneration || !dshGoalScopeEqual(entry.goalScope, entry.operation.kind === "members_inspect" ? null : goalAccess?.scope ?? null)
      return <li key={entry.requestId} data-member-request-id={entry.requestId} data-unresolved={unresolved} data-retired={Boolean(entry.retiredBy)}><div><strong>{dshMemberOperationLabel(entry.operation)}</strong><span>{entry.record ? readable(entry.record.status) : entry.transportError ? "Receipt unconfirmed" : "Waiting for dispatch receipt"}</span></div><code>{entry.requestId}</code><p>{prior ? "Prior context · evidence only. " : ""}Runtime {entry.runtimeId} · generation {entry.runtimeGeneration ?? "not yet confirmed"} · {entry.goalScope ? `goal ${entry.goalScope.goalId}, revision ${entry.goalScope.revision}, run ${entry.goalScope.runId}` : "independent request"}</p>{entry.transportError && <p>{entry.transportError}</p>}{entry.evidenceConflict && <p role="alert">{entry.evidenceConflict}</p>}{entry.lastReadError && <p>{entry.lastReadError}</p>}{entry.record?.error && <p>{entry.record.errorCode}: {entry.record.error}</p>}{entry.retiredBy && <p>Native recovery confirmed this old run ended. Original action outcome remains unconfirmed; it was never replayed.</p>}<Button type="button" size="sm" variant="outline" disabled={!isDesktop || busy.has(entry.requestId)} onClick={() => void checkEntry(entry)}>Check original member request</Button>{entry.record && !isDshMemberControlTerminal(entry.record) && <Button type="button" size="sm" variant="ghost" disabled={!live || busy.has(entry.requestId) || entry.runtimeId !== runtime?.runtimeId || Boolean(goalAccess?.runtimeGeneration && entry.runtimeGeneration !== goalAccess.runtimeGeneration)} onClick={() => void checkEntry(entry, true)}>Cancel original request</Button>}<details><summary>Exact retained request evidence</summary><pre tabIndex={0}>{JSON.stringify(entry, null, 2)}</pre></details></li>
    })}</ol></section>}
    <div className="dsh-team-toolbar"><label className="dsh-team-search">Find members<Input aria-label="Find members" value={search} onChange={event => setSearch(event.target.value)} placeholder="Name, actor or status" /></label><Button type="button" variant="outline" size="sm" disabled={inputDisabled || !canStartDshMember(goalAccess)} onClick={() => setEditor({ kind: "start" })}>New member</Button>{(!goalAccess || goalAccess.loaded && !goalAccess.ownsSession) && <Button type="button" variant="outline" size="sm" disabled={stopDisabled || !canStopAllDshMembers(goalAccess)} onClick={() => setEditor({ kind: "stop_all" })}>Stop all members</Button>}</div>
    {goalAccess && <p className="dsh-team-note">{goalAccess.reason}{goalAccess.ownsSession ? " Use Goal Stop above for owned cleanup; stopping every member would permanently close this runtime’s delegation." : ""}</p>}
    {editorChanged && <p className="dsh-error" role="alert">This member run changed or lost live authority. Close this form and inspect its latest binding.</p>}
    {editor && <MemberEditor key={editor.kind + (editorMember?.id || "")} editor={editor} disabled={(editor.kind === "stop" || editor.kind === "stop_all" ? stopDisabled : inputDisabled) || editorChanged || editor.kind === "start" && !canStartDshMember(goalAccess) || editor.kind === "stop_all" && !canStopAllDshMembers(goalAccess)} onClose={() => setEditor(null)} onSubmit={operation => void submit(operation, editorMember ?? undefined)} />}
    {visible.length ? <div className="dsh-team-task-list" role="region" aria-label="Saved member bindings" tabIndex={0}>{visible.map(member => <MemberCard key={member.id} member={member} session={session} runtime={runtime} goalAccess={goalAccess} inputDisabled={inputDisabled} stopDisabled={stopDisabled} edit={setEditor} />)}</div> : <p className="dsh-team-note">{loading && !activity.loaded ? "Loading saved members…" : members.length ? "No members match this view." : "No accepted members recorded. Starting a member creates real upstream work."}</p>}
    <details className="dsh-team-history"><summary><History size={14} aria-hidden="true" /><strong>Member operation history</strong><span>{Math.max(total, records.length)}</span><ChevronDown size={14} aria-hidden="true" /></summary><p className="dsh-team-note">Most recent 32 saved requests. Up to 200 member bindings are retained. Every unresolved retained UUID remains above even when it falls outside this page.</p><ol>{records.map(record => <li key={record.requestId}><div><strong>{dshMemberOperationLabel(record.operation)}</strong><span>{readable(record.status)}</span></div>{record.error && <p>{record.errorCode}: {record.error}</p>}<details><summary>Request evidence</summary><pre tabIndex={0}>{JSON.stringify(record, null, 2)}</pre></details></li>)}</ol></details>
  </section>
}
/** Remount UI authority on context changes; the exact per-session journal survives. */
export function HarnessMembers(props: Props) {
  const identity = dshMemberRequestViewIdentity(props.session, props.runtime, props.goalAccess)
  return <Members key={identity} {...props} identity={identity} />
}
