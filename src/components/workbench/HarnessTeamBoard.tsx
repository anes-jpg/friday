import { useCallback, useEffect, useRef, useState } from "react"
import { Check, ChevronDown, CircleAlert, ClipboardList, History, RefreshCw, Users, WifiOff, X } from "lucide-react"
import { Button } from "../ui/button"
import { Input } from "../ui/input"
import { Textarea } from "../ui/textarea"
import { isDesktop } from "../../lib/ipc"
import type { DshSession, DshStatus } from "../../lib/dsh-harness"
import { DSH_TEAM_DESCRIPTION_LIMIT, DSH_TEAM_SUBJECT_LIMIT, DSH_TEAM_TASK_LIMIT, canAdvanceDshTeamControl, canChangeDshTeam, canControlDshTeam, cancelDshTeamControl, createDshTeamResponseGate, dshTeamLines, dshTeamOperationLabel, dshTeamViewIdentity, getDshTeamControl, getDshTeamSnapshot, isDshTeamControlTerminal, isDshTeamPersistenceUncertain, listDshTeamControls, submitDshTeamControl, type DshTeamControlRecord, type DshTeamOperation, type DshTeamSnapshot, type DshTeamTask } from "../../lib/dsh-team"
import "../../styles/dsh-team.css"

interface Props { session: DshSession; runtime: DshStatus | undefined }
type Editor = { kind: "create" } | { kind: "edit" | "dependencies" | "reassign" | "delete"; task: DshTeamTask }
interface Pending { requestId: string; operation: DshTeamOperation; record: DshTeamControlRecord | null }
interface Uncertain { requestId: string; operation: DshTeamOperation; text: string; transport: boolean }
const failureText = (failure: unknown) => failure instanceof Error ? failure.message : String(failure)
const statusText = (status: string) => status.replaceAll("_", " ")
const timeText = (value: number | null) => value !== null && Number.isFinite(value) && value > 0 ? new Date(value).toLocaleString() : "Not refreshed yet"
const taskStatus = (task: DshTeamTask) => task.status === "in_progress" ? "Claimed" : task.status === "completed" ? "Completed" : task.status === "deleted" ? "Deleted" : task.ready ? "Ready" : "Blocked"

function DependencyChoices({ tasks, taskId, selected, onChange, disabled }: { tasks: DshTeamTask[]; taskId?: string; selected: string[]; onChange: (value: string[]) => void; disabled: boolean }) {
  const choices = tasks.filter(task => task.status !== "deleted" && task.id !== taskId)
  return <fieldset className="dsh-team-dependencies" disabled={disabled}>
    <legend>Dependencies</legend><p>Wait for these board tasks to complete. The service checks for dependency cycles.</p>
    {choices.length ? <div className="dsh-team-dependency-list">{choices.map(task => <label key={task.id}><input type="checkbox" checked={selected.includes(task.id)} onChange={event => onChange(event.target.checked ? [...selected, task.id] : selected.filter(id => id !== task.id))} /><span>{task.subject}<small>{taskStatus(task)} · {task.id}</small></span></label>)}</div> : <p>No other saved tasks to depend on.</p>}
    {selected.filter(id => !choices.some(task => task.id === id)).map(id => <label key={id}><input type="checkbox" checked onChange={() => onChange(selected.filter(value => value !== id))} /><span>Unavailable dependency<small>{id}</small></span></label>)}
  </fieldset>
}

function TaskEditor({ editor, tasks, session, disabled, onClose, onSave }: { editor: Editor; tasks: DshTeamTask[]; session: DshSession; disabled: boolean; onClose: () => void; onSave: (operation: DshTeamOperation) => void }) {
  const task = editor.kind === "create" ? null : editor.task
  const [subject, setSubject] = useState(task?.subject || "")
  const [description, setDescription] = useState(task?.description || "")
  const [writeScopes, setWriteScopes] = useState(task?.writeScopes.join("\n") || "")
  const [blockedBy, setBlockedBy] = useState(task?.blockedBy || [])
  const [owner, setOwner] = useState(task?.ownerId || "")
  const latest = task && tasks.find(value => value.id === task.id)
  const changed = Boolean(task && (!latest || latest.revision !== task.revision || latest.status === "deleted"))
  const blocked = disabled || changed
  const title = editor.kind === "create" ? "Create a board task" : editor.kind === "edit" ? "Edit task" : editor.kind === "dependencies" ? "Change dependencies" : editor.kind === "reassign" ? "Reassign task" : "Delete board task"
  const validText = Boolean(subject.trim() && description.trim())
  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (blocked) return
    if (editor.kind === "create") onSave({ kind: "team_create_task", subject: subject.trim(), description: description.trim(), blockedBy, writeScopes: dshTeamLines(writeScopes) })
    else {
      const base = { kind: "team_update_task" as const, taskId: editor.task.id, expectedRevision: editor.task.revision }
      if (editor.kind === "edit") onSave({ ...base, action: "edit", subject: subject.trim(), description: description.trim(), writeScopes: dshTeamLines(writeScopes) })
      else if (editor.kind === "dependencies") onSave({ ...base, action: "set_dependencies", blockedBy })
      else if (editor.kind === "reassign") onSave({ ...base, action: "reassign", ...(owner.trim() ? { owner: owner.trim() } : {}) })
      else onSave({ ...base, action: "delete" })
    }
  }
  return <form className="dsh-team-editor" aria-label={title} onSubmit={save}>
    <header><strong>{title}</strong><Button type="button" variant="ghost" size="icon-sm" aria-label="Close task editor" onClick={onClose} disabled={disabled}><X size={14} /></Button></header>
    {task && <p className="dsh-team-note">{task.subject} · task revision {task.revision}</p>}
    {changed && <p className="dsh-error" role="alert">This task changed after the editor opened. Close this form and reopen the latest revision.</p>}
    {(editor.kind === "create" || editor.kind === "edit") && <>
      <label className="dsh-team-field">Subject<Input aria-label="Task subject" value={subject} onChange={event => setSubject(event.target.value)} maxLength={DSH_TEAM_SUBJECT_LIMIT} required disabled={blocked} /></label>
      <label className="dsh-team-field">Description<Textarea aria-label="Task description" value={description} onChange={event => setDescription(event.target.value)} maxLength={DSH_TEAM_DESCRIPTION_LIMIT} rows={3} required disabled={blocked} /></label>
      <label className="dsh-team-field">Advisory write scopes<Textarea aria-label="Task write scopes" value={writeScopes} onChange={event => setWriteScopes(event.target.value)} rows={2} disabled={blocked} placeholder={"src/components\ndocs"} /><small>One workspace-relative prefix per line. Scopes are coordination hints, not file locks or permission to write.</small></label>
    </>}
    {(editor.kind === "create" || editor.kind === "dependencies") && <DependencyChoices tasks={tasks} taskId={task?.id} selected={blockedBy} onChange={setBlockedBy} disabled={blocked} />}
    {editor.kind === "reassign" && <><label className="dsh-team-field">Agent session ID<Input aria-label="Agent session ID" value={owner} onChange={event => setOwner(event.target.value)} disabled={blocked} spellCheck={false} autoComplete="off" /><small>Use this lead’s SDK session ID or an existing continuable descendant’s exact ID. An empty value releases assignment.</small></label><Button type="button" size="sm" variant="outline" disabled={blocked} onClick={() => setOwner(session.sdkSessionId)}>Assign to this lead</Button><p className="dsh-team-note">Changing a task assignment does not launch or stop a teammate.</p></>}
    {editor.kind === "delete" && <p className="dsh-team-note">Delete this task from the board? Its saved operation history remains. This does not stop its assignee or delete files. Tasks with dependents must have those dependencies removed first.</p>}
    <footer><Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={disabled}>Cancel</Button><Button type="submit" variant={editor.kind === "delete" ? "danger" : "primary"} size="sm" disabled={blocked || (editor.kind === "create" || editor.kind === "edit") && !validText}>{editor.kind === "create" ? "Create task" : editor.kind === "delete" ? "Delete this board task" : "Save changes"}</Button></footer>
  </form>
}

function TaskCard({ task, tasks, session, disabled, open, update }: { task: DshTeamTask; tasks: DshTeamTask[]; session: DshSession; disabled: boolean; open: (kind: "edit" | "dependencies" | "reassign" | "delete", task: DshTeamTask) => void; update: (task: DshTeamTask, action: "claim" | "release" | "complete" | "reopen") => void }) {
  const label = taskStatus(task)
  const dependents = tasks.filter(value => value.status !== "deleted" && value.blockedBy.includes(task.id))
  return <article className="dsh-team-task" data-status={task.status} aria-label={`Task: ${task.subject}`}>
    <header><strong>{task.subject}</strong><span className="dsh-team-task-status" data-active={task.status === "in_progress"}>{task.status === "completed" ? <Check size={13} aria-hidden="true" /> : <ClipboardList size={13} aria-hidden="true" />}{label}</span></header>
    <p>{task.description}</p>
    <dl><dt>Assigned to</dt><dd>{task.ownerId ? <>{task.ownerName || (task.ownerId === session.sdkSessionId ? "This lead" : "Agent")}<code>{task.ownerId}</code></> : "Unassigned"}</dd>{task.blockedBy.length > 0 && <><dt>Depends on</dt><dd>{task.blockedBy.map(id => <span key={id}>{tasks.find(value => value.id === id)?.subject || id}</span>)}</dd></>}{task.writeScopes.length > 0 && <><dt>Advisory scopes</dt><dd>{task.writeScopes.map(scope => <code key={scope}>{scope}</code>)}</dd></>}</dl>
    {task.status === "in_progress" && <p className="dsh-team-note">Claimed is a board state. It does not confirm a teammate is running.</p>}
    {task.writeScopeWarnings.map((warning, index) => <p className="dsh-team-warning" key={`${index}:${warning}`}><CircleAlert size={13} aria-hidden="true" />{warning}</p>)}
    <footer>
      {task.status === "pending" && <Button type="button" variant="outline" size="sm" disabled={disabled || !task.ready || Boolean(task.ownerId && task.ownerId !== session.sdkSessionId)} onClick={() => update(task, "claim")}>Claim as lead</Button>}
      {task.status === "in_progress" && <><Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => update(task, "complete")}>Complete task</Button><Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => update(task, "release")}>Release</Button></>}
      {task.status === "completed" && <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => update(task, "reopen")}>Reopen</Button>}
      <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => open("edit", task)}>Edit</Button>
      <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => open("dependencies", task)}>Dependencies</Button>
      {task.status !== "completed" && <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => open("reassign", task)}>Reassign</Button>}
      <Button type="button" variant="ghost" size="sm" disabled={disabled || dependents.length > 0} title={dependents.length ? `Still blocks ${dependents.map(value => value.subject).join(", ")}` : undefined} onClick={() => open("delete", task)}>Delete</Button>
    </footer>
    <small className="dsh-team-task-id">{task.id} · revision {task.revision}</small>
  </article>
}

function TeamBoard({ session, runtime, identity }: Props & { identity: string }) {
  const gate = useRef(createDshTeamResponseGate())
  gate.current.setOwner(identity)
  const [snapshot, setSnapshot] = useState<DshTeamSnapshot | null>(null)
  const [records, setRecords] = useState<DshTeamControlRecord[]>([])
  const [historyTotal, setHistoryTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [operationError, setOperationError] = useState("")
  const [notice, setNotice] = useState("")
  const [pollError, setPollError] = useState("")
  const [pending, setPending] = useState<Pending | null>(null)
  const pendingRef = useRef<Pending | null>(null)
  function setPendingControl(value: Pending | null) { pendingRef.current = value; setPending(value) }
  const [uncertain, setUncertain] = useState<Uncertain | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [filter, setFilter] = useState<"all" | "pending" | "in_progress" | "completed">("all")
  const [search, setSearch] = useState("")
  const lock = useRef(false)
  const observedGeneration = useRef<string | null>(null)
  const live = canControlDshTeam(session, runtime)
  const editable = canChangeDshTeam(snapshot, session, runtime) && !pending && !uncertain
  const recordControl = useCallback((record: DshTeamControlRecord) => setRecords(values => [record, ...values.filter(value => value.requestId !== record.requestId)].sort((left, right) => right.createdAt - left.createdAt).slice(0, 32)), [])

  const loadSaved = useCallback(async () => {
    if (!isDesktop) return
    const request = gate.current.begin("saved")
    setLoading(true)
    const results = await Promise.allSettled([getDshTeamSnapshot({ ...session }), listDshTeamControls({ ...session })])
    if (!gate.current.accepts(request)) return
    const [board, history] = results
    const failures: string[] = []
    if (board.status === "fulfilled") {
      if (observedGeneration.current && observedGeneration.current !== board.value.runtimeGeneration) {
        gate.current.begin("dispatch"); gate.current.begin("control"); lock.current = false; setPendingControl(null); setUncertain(null); setEditor(null); setCancelling(false); setPollError(""); setOperationError("")
        setNotice("The board’s runtime generation changed. Earlier requests remain in saved history.")
      }
      observedGeneration.current = board.value.runtimeGeneration
      setSnapshot(board.value)
    }
    else failures.push(`Saved board: ${failureText(board.reason)}`)
    if (history.status === "fulfilled") {
      setRecords(history.value.items); setHistoryTotal(history.value.total)
      const active = history.value.items.find(record => record.runtimeId === runtime?.runtimeId && record.runtimeGeneration === observedGeneration.current && !isDshTeamControlTerminal(record))
      if (active && !lock.current) { lock.current = true; setPendingControl({ requestId: active.requestId, operation: active.operation, record: active }) }
    } else failures.push(`Operation history: ${failureText(history.reason)}`)
    setError(failures.join(" ")); setLoading(false)
  }, [identity])
  useEffect(() => { void loadSaved(); return () => { gate.current.invalidate(); lock.current = false; pendingRef.current = null } }, [loadSaved])

  function receive(record: DshTeamControlRecord) {
    const current = pendingRef.current
    if (!current || current.requestId !== record.requestId || current.record && !canAdvanceDshTeamControl(current.record, record)) return
    setUncertain(value => value?.transport && value.requestId === record.requestId ? null : value)
    recordControl(record); setPollError("")
    if (!isDshTeamControlTerminal(record)) { setPendingControl({ requestId: record.requestId, operation: record.operation, record }); return }
    lock.current = false; setPendingControl(null)
    if (isDshTeamPersistenceUncertain(record)) {
      setUncertain({ requestId: record.requestId, operation: record.operation, transport: false, text: record.error || "This operation may already be visible, but durable persistence is unconfirmed. Refresh the board before making another change." })
      setNotice("")
    } else if (record.status === "succeeded") {
      setNotice(record.operation.kind === "team_inspect" ? "Board refreshed from this session’s live team service." : `${dshTeamOperationLabel(record.operation)} confirmed by the team service.`)
      if (record.operation.kind === "team_inspect") setUncertain(null)
      if (record.operation.kind === "team_create_task" || record.operation.kind === "team_update_task") setEditor(null)
    } else setOperationError(record.error || `${dshTeamOperationLabel(record.operation)}: ${statusText(record.status)}.`)
    void loadSaved()
  }

  useEffect(() => {
    if (!pending || cancelling || pending.record && isDshTeamControlTerminal(pending.record)) return
    let disposed = false, timer: number | undefined
    const requestId = pending.requestId
    async function poll() {
      if (disposed || pendingRef.current?.requestId !== requestId) return
      if (document.visibilityState === "hidden") { timer = window.setTimeout(() => void poll(), 1200); return }
      const request = gate.current.begin("control")
      try {
        const record = await getDshTeamControl({ ...session }, requestId, pendingRef.current?.requestId === requestId ? pendingRef.current.record : null)
        if (disposed || !gate.current.accepts(request) || pendingRef.current?.requestId !== requestId) return
        receive(record)
        if (!isDshTeamControlTerminal(record)) timer = window.setTimeout(() => void poll(), 800)
      } catch (failure) {
        if (disposed || !gate.current.accepts(request) || pendingRef.current?.requestId !== requestId) return
        setPollError(`The operation is still unconfirmed: ${failureText(failure)}`)
        timer = window.setTimeout(() => void poll(), 1600)
      }
    }
    timer = window.setTimeout(() => void poll(), 700)
    return () => { disposed = true; if (timer !== undefined) window.clearTimeout(timer) }
  }, [pending?.requestId, cancelling, identity])

  async function submit(operation: DshTeamOperation, requestId: string = crypto.randomUUID(), retryExact = false) {
    if (lock.current || !live) return
    if (operation.kind !== "team_inspect" && (!canChangeDshTeam(snapshot, session, runtime, operation.kind !== "team_set_enabled") || uncertain && !retryExact)) return
    lock.current = true
    const request = gate.current.begin("dispatch")
    gate.current.begin("control")
    gate.current.begin("saved")
    setLoading(false)
    const captured = { ...session }, capturedRuntime = runtime ? { ...runtime } : undefined
    const exactOperation = structuredClone(operation)
    setError(""); setOperationError(""); setNotice(""); setPollError(""); setPendingControl({ requestId, operation: exactOperation, record: null })
    try {
      const record = await submitDshTeamControl(captured, capturedRuntime, requestId, exactOperation, operation.kind === "team_inspect" ? undefined : snapshot?.runtimeGeneration)
      if (gate.current.accepts(request) && pendingRef.current?.requestId === requestId) { setUncertain(null); receive(record) }
    } catch (failure) {
      if (!gate.current.accepts(request) || pendingRef.current?.requestId !== requestId) return
      gate.current.begin("control")
      lock.current = false; setPendingControl(null)
      setUncertain({ requestId, operation: exactOperation, transport: true, text: `The dispatch result is unknown: ${failureText(failure)}. Check this exact request before trying again.` })
    }
  }

  async function checkUncertain() {
    if (!uncertain || lock.current) return
    const captured = uncertain
    const request = gate.current.begin("dispatch")
    gate.current.begin("control")
    lock.current = true; setPollError(""); setPendingControl({ requestId: captured.requestId, operation: captured.operation, record: null })
    try {
      const record = await getDshTeamControl({ ...session }, captured.requestId)
      if (gate.current.accepts(request) && pendingRef.current?.requestId === captured.requestId) { setUncertain(null); receive(record) }
    } catch (failure) {
      if (gate.current.accepts(request) && pendingRef.current?.requestId === captured.requestId) { gate.current.begin("control"); lock.current = false; setPendingControl(null); setPollError(`Saved status could not be confirmed: ${failureText(failure)}. The original request ID is retained for an explicit idempotent retry.`) }
    }
  }
  async function cancelRequest(record: DshTeamControlRecord) {
    if (cancelling || !live || record.runtimeId !== runtime?.runtimeId || pendingRef.current?.requestId !== record.requestId || isDshTeamControlTerminal(record)) return
    gate.current.begin("dispatch")
    const request = gate.current.begin("control")
    setCancelling(true)
    try { const result = await cancelDshTeamControl({ ...session }, record.requestId, record); if (gate.current.accepts(request)) receive(result) }
    catch (failure) { if (gate.current.accepts(request)) setPollError(`Cancellation is unconfirmed: ${failureText(failure)}`) }
    finally { if (gate.current.accepts(request)) setCancelling(false) }
  }
  function refresh() {
    if (pending) { void loadSaved(); return }
    if (uncertain?.transport) { void checkUncertain(); return }
    if (live) void submit({ kind: "team_inspect" })
    else void loadSaved()
  }
  function update(task: DshTeamTask, action: "claim" | "release" | "complete" | "reopen") { void submit({ kind: "team_update_task", taskId: task.id, expectedRevision: task.revision, action }) }
  const tasks = (snapshot?.tasks || []).filter(task => task.status !== "deleted")
  const visibleTasks = tasks.filter(task => (filter === "all" || task.status === filter) && `${task.subject} ${task.description} ${task.ownerName || ""} ${task.ownerId || ""}`.toLocaleLowerCase().includes(search.toLocaleLowerCase().trim()))
  const reconciled = Boolean(snapshot?.reconcileRequired || uncertain)
  const state = reconciled ? "Needs reconciliation" : !live ? "Offline snapshot" : !snapshot || snapshot.stale || snapshot.runtimeId !== runtime?.runtimeId ? "Stale snapshot" : "Current runtime snapshot"
  const open = (kind: "edit" | "dependencies" | "reassign" | "delete", task: DshTeamTask) => setEditor({ kind, task: structuredClone(task) })
  return <section className="dsh-team-board" aria-label="Team task board" aria-busy={loading || Boolean(pending)}>
    <header><div><Users size={15} aria-hidden="true" /><strong>Team task board</strong><span className="dsh-team-state" data-warning={reconciled}>{!live && <WifiOff size={13} aria-hidden="true" />}{state}</span></div><Button type="button" size="sm" variant="ghost" disabled={!isDesktop || loading || cancelling} onClick={refresh}><RefreshCw size={14} aria-hidden="true" />{pending ? "Refresh saved status" : uncertain?.transport ? "Check operation" : "Refresh board"}</Button></header>
    <p className="dsh-team-note">Saved task coordination for this session. A board task or assignment does not launch a teammate or prove one is running. Disabling the board does not stop teammates.</p>
    {!isDesktop && <p className="dsh-team-note">Real team boards are available in the Windows app.</p>}
    {snapshot && <div className="dsh-team-summary"><span>Board {snapshot.enabled ? "enabled" : "disabled"} · {tasks.length} saved {tasks.length === 1 ? "task" : "tasks"}</span><span>Last refresh: {timeText(snapshot.updatedAt)}</span><Button type="button" size="sm" variant="outline" disabled={!canChangeDshTeam(snapshot, session, runtime, false) || Boolean(pending) || Boolean(uncertain)} onClick={() => void submit({ kind: "team_set_enabled", enabled: !snapshot.enabled })}>{snapshot.enabled ? "Disable board" : "Enable board"}</Button></div>}
    {live && (!snapshot || snapshot.stale || snapshot.runtimeId !== runtime?.runtimeId) && <p className="dsh-team-note">Refresh the board from this runtime before changing tasks. Saved tasks remain readable.</p>}
    {error && <p className="dsh-error" role="alert">{error}</p>}
    {operationError && <p className="dsh-error" role="alert">{operationError}</p>}
    {pollError && <p className="dsh-team-warning" role="alert"><CircleAlert size={14} aria-hidden="true" />{pollError}</p>}
    {notice && <p className="dsh-team-note" role="status">{notice}</p>}
    {reconciled && <div className="dsh-team-reconcile" role="alert"><strong>Persistence or execution is unconfirmed</strong><p>{uncertain?.text || "A previous change may already be visible but its durable outcome is uncertain. Refresh the live board to reconcile before changing it again."}</p>{uncertain && <code>Request: {uncertain.requestId}</code>}{uncertain?.transport ? <div><Button type="button" size="sm" variant="outline" disabled={!live || Boolean(pending)} onClick={() => void checkUncertain()}>Check saved request</Button><Button type="button" size="sm" variant="ghost" disabled={!live || Boolean(pending)} onClick={() => void submit(uncertain.operation, uncertain.requestId, true)}>Retry this exact request</Button></div> : <Button type="button" size="sm" variant="outline" disabled={!live || Boolean(pending)} onClick={() => void submit({ kind: "team_inspect" })}>Reconcile with live board</Button>}</div>}
    {pending && <div className="dsh-team-pending" role="status"><div><strong>{dshTeamOperationLabel(pending.operation)}</strong><span>{pending.record ? statusText(pending.record.status) : "Awaiting dispatch receipt"}</span><small>Acceptance is not completion. Request {pending.requestId}</small></div>{pending.record && <Button type="button" size="sm" variant="outline" disabled={cancelling || !live} onClick={() => void cancelRequest(pending.record!)}>{cancelling ? "Cancelling request…" : "Cancel request"}</Button>}<p>Request cancellation does not stop a teammate. An executing mutation may require reconciliation.</p></div>}
    <div className="dsh-team-toolbar"><label className="dsh-team-search">Find tasks<Input aria-label="Find team tasks" value={search} onChange={event => setSearch(event.target.value)} placeholder="Subject, description or assignee" /></label><label className="dsh-team-filter">Show<select aria-label="Filter team tasks" value={filter} onChange={event => setFilter(event.target.value as typeof filter)}><option value="all">All tasks ({tasks.length})</option><option value="pending">Pending ({tasks.filter(task => task.status === "pending").length})</option><option value="in_progress">Claimed ({tasks.filter(task => task.status === "in_progress").length})</option><option value="completed">Completed ({tasks.filter(task => task.status === "completed").length})</option></select></label><Button type="button" variant="outline" size="sm" disabled={!editable || tasks.length >= DSH_TEAM_TASK_LIMIT} onClick={() => setEditor({ kind: "create" })}>New task</Button></div>
    {editor && <TaskEditor key={editor.kind === "create" ? "create" : `${editor.kind}:${editor.task.id}:${editor.task.revision}`} editor={editor} tasks={tasks} session={session} disabled={!editable || Boolean(pending)} onClose={() => setEditor(null)} onSave={operation => void submit(operation)} />}
    {loading && !snapshot && <p className="dsh-team-note">Loading the saved board…</p>}
    {visibleTasks.length > 0 ? <div className="dsh-team-task-list" role="region" aria-label="Saved team tasks" tabIndex={0}>{visibleTasks.map(task => <TaskCard key={task.id} task={task} tasks={tasks} session={session} disabled={!editable} open={open} update={update} />)}</div> : snapshot && <p className="dsh-team-note">{tasks.length ? "No tasks match this view." : snapshot.enabled ? "No saved board tasks yet. Create one to coordinate the work." : "The board is disabled. Enable it to create tasks; existing teammate work is separate."}</p>}
    <details className="dsh-team-history"><summary><History size={14} aria-hidden="true" /><strong>Board operation history</strong><span>{Math.max(historyTotal, records.length)}</span><ChevronDown size={14} aria-hidden="true" /></summary><p className="dsh-team-note">Most recent 32 saved requests. Task completion does not verify a deliverable or stop its assignee. Earlier runtime records are retained for history.</p>{records.length ? <ol>{records.map(record => <li key={record.requestId}><div><strong>{dshTeamOperationLabel(record.operation)}</strong><span>{statusText(record.status)}{record.runtimeId !== runtime?.runtimeId || record.runtimeGeneration !== snapshot?.runtimeGeneration ? " · earlier runtime" : ""}</span><time dateTime={new Date(record.updatedAt).toISOString()}>{timeText(record.updatedAt)}</time></div>{record.error && <p className="dsh-team-note">{record.errorCode ? `${record.errorCode}: ` : ""}{record.error}</p>}<details><summary>Request evidence</summary><dl><dt>Request</dt><dd>{record.requestId}</dd><dt>Runtime generation</dt><dd>{record.runtimeGeneration}</dd>{record.operation.kind === "team_update_task" && <><dt>Expected task revision</dt><dd>{record.operation.expectedRevision}</dd></>}</dl><pre tabIndex={0}>{JSON.stringify({ operation: record.operation, result: record.result }, null, 2)}</pre></details></li>)}</ol> : <p className="dsh-team-note">No saved team operations yet.</p>}</details>
  </section>
}

/** Remount on exact owner/root/runtime changes; late promises also cross an invalidated gate. */
export function HarnessTeamBoard(props: Props) {
  const identity = dshTeamViewIdentity(props.session, props.runtime)
  return <TeamBoard key={identity} {...props} identity={identity} />
}
