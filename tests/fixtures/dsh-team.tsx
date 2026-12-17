import React, { useState } from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { DshSession, DshStatus } from "../../src/lib/dsh-harness"
import type { DshTeamControlRecord, DshTeamOperation, DshTeamSnapshot, DshTeamTask } from "../../src/lib/dsh-team"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/deepseek-harness.css"
import "../../src/styles/frosted-shell.css"
import "./dsh-team.css"

// The production board/client are real; native operations in this fixture are synthetic.
const now = Date.now()
const sessionA: DshSession = { id: "team-session-a", sdkSessionId: "team-sdk-a", projectId: "team-project-a", root: "C:/fixture/team-a", profile: "sdk", provider: "fixture-provider", model: "exact-model", name: "Launch workspace", status: "running", createdAt: now, updatedAt: now, revision: 1 }
const sessionB: DshSession = { ...sessionA, id: "team-session-b", sdkSessionId: "team-sdk-b", projectId: "team-project-b", root: "C:/fixture/team-b", name: "Other workspace" }
let sessions = [structuredClone(sessionA), structuredClone(sessionB)]
let selected = sessionA.id
let runtime: DshStatus = { runtimeId: "team-runtime", providerId: "fixture-provider", model: "exact-model", running: true, initialized: true, profile: "sdk", cwd: sessionA.root, pendingRequests: 0, diagnostics: [], eventCount: 0 }
let generation = "team-generation-a"
const makeTask = (id: string, subject: string, overrides: Partial<DshTeamTask> = {}): DshTeamTask => ({ id, revision: 1, subject, description: "Read the existing project context and preserve the approved work.", status: "pending", blockedBy: [], writeScopes: ["docs"], ready: true, writeScopeWarnings: [], ...overrides })
const initialTasks = [
  makeTask("task-brief", "Outline launch brief", { description: "Keep <script>window.untrustedTeam=true</script> as plain task text.", writeScopeWarnings: ["Advisory scope overlaps task-notes; this is not a file lock."] }),
  makeTask("task-review", "Review the launch brief", { blockedBy: ["task-brief"], ready: false }),
  makeTask("task-notes", "Draft release notes", { status: "in_progress", ownerId: sessionA.sdkSessionId, ownerName: "This lead" }),
  makeTask("task-context", "Read the folder context", { status: "completed", ownerId: "team-child-a", ownerName: "Research helper" }),
]
const mirrors = new Map<string, DshTeamSnapshot>(sessions.map(session => [session.id, { sessionId: session.id, projectId: session.projectId, runtimeId: runtime.runtimeId, runtimeGeneration: generation, revision: 1, enabled: true, tasks: session.id === sessionA.id ? structuredClone(initialTasks) : [makeTask("other-task", "Other workspace task")], updatedAt: now, stale: false, reconcileRequired: false, offset: 0, limit: 32, total: session.id === sessionA.id ? initialTasks.length : 1 }]))
const records = new Map<string, DshTeamControlRecord>()
const calls: Array<{ command: string; args: Record<string, unknown> }> = []
const unexpected: string[] = []
let automatic = true, failPersistence = false, loseReceipt = false, deferCommand: string | null = null
const deferred: Array<{ command: string; sessionId: string; resolve: () => void }> = []
let holdNextDispatch = false
let heldDispatch: { sessionId: string; requestId: string; reject: (reason: Error) => void } | null = null
let redraw: () => void = () => {}
function context(args: Record<string, unknown>): { session: DshSession; board: DshTeamSnapshot } {
  const session = sessions.find(value => value.id === args.sessionId)
  const board = session && mirrors.get(session.id)
  if (!session || !board || session.projectId !== args.projectId) throw new Error("Synthetic exact-root ownership refusal")
  return { session, board }
}
function ready(board: DshTeamSnapshot) {
  for (const task of board.tasks) task.ready = task.status !== "deleted" && task.blockedBy.every(id => board.tasks.some(value => value.id === id && value.status === "completed"))
}
function apply(record: DshTeamControlRecord) {
  if (record.status !== "queued" && record.status !== "delivered" && record.status !== "executing") return
  const board = mirrors.get(record.sessionId)
  if (!board) throw new Error("Synthetic board missing")
  const operation = record.operation
  try {
    if (record.runtimeId !== runtime.runtimeId || record.runtimeGeneration !== generation) throw new Error("Synthetic generation changed")
    if (operation.kind === "team_inspect") { board.stale = false; board.reconcileRequired = false; board.runtimeId = runtime.runtimeId; board.runtimeGeneration = generation }
    else if (operation.kind === "team_set_enabled") board.enabled = operation.enabled
    else if (!board.enabled) throw new Error("Synthetic team board is disabled")
    else if (operation.kind === "team_create_task") board.tasks.push(makeTask(`task-created-${board.revision}`, operation.subject, { description: operation.description, blockedBy: [...operation.blockedBy], writeScopes: [...operation.writeScopes] }))
    else {
      const task = board.tasks.find(value => value.id === operation.taskId)
      if (!task || task.status === "deleted") throw new Error("Synthetic task not found")
      if (task.revision !== operation.expectedRevision) throw new Error("TEAM_TASK_REVISION_CONFLICT: task changed")
      if (operation.action === "claim") {
        if (task.status !== "pending" || !task.ready || task.ownerId && task.ownerId !== record.sdkSessionId) throw new Error("Synthetic task is not ready to claim")
        task.status = "in_progress"; task.ownerId = record.sdkSessionId; task.ownerName = "This lead"
      } else if (operation.action === "release" || operation.action === "reopen") {
        if (task.status !== (operation.action === "release" ? "in_progress" : "completed")) throw new Error("Synthetic invalid task transition")
        task.status = "pending"; delete task.ownerId; delete task.ownerName
      } else if (operation.action === "complete") {
        if (task.status !== "in_progress") throw new Error("Synthetic invalid completion")
        task.status = "completed"
      } else if (operation.action === "delete") {
        if (board.tasks.some(value => value.status !== "deleted" && value.blockedBy.includes(task.id))) throw new Error("Synthetic task still has dependents")
        task.status = "deleted"
      } else if (operation.action === "edit") {
        if (operation.subject !== undefined) task.subject = operation.subject
        if (operation.description !== undefined) task.description = operation.description
        if (operation.writeScopes !== undefined) task.writeScopes = [...operation.writeScopes]
      } else if (operation.action === "set_dependencies") {
        if (operation.blockedBy.includes(task.id)) throw new Error("Synthetic dependency cycle")
        task.blockedBy = [...operation.blockedBy]
      } else if (operation.action === "reassign") {
        if (operation.owner && operation.owner !== record.sdkSessionId && operation.owner !== "team-child-a") throw new Error("Synthetic agent is not a continuable descendant")
        if (operation.owner) { task.ownerId = operation.owner; task.ownerName = operation.owner === record.sdkSessionId ? "This lead" : "Research helper"; task.status = "in_progress" }
        else { delete task.ownerId; delete task.ownerName; task.status = "pending" }
      }
      task.revision += 1
    }
    ready(board); board.revision += 1; board.updatedAt = Date.now(); board.total = board.tasks.filter(task => task.status !== "deleted").length
    record.status = failPersistence && operation.kind !== "team_inspect" ? "reconcile_required" : "succeeded"
    if (record.status === "reconcile_required") { failPersistence = false; board.reconcileRequired = true; record.errorCode = "TEAM_TASK_PERSISTENCE_UNCONFIRMED"; record.error = "The change is visible, but flushing the authoritative log was unconfirmed. Inspect before retrying." }
    record.result = { boardRevision: board.revision }
  } catch (failure) { record.status = "failed"; record.error = failure instanceof Error ? failure.message : String(failure); record.errorCode = "SYNTHETIC_REFUSAL" }
  record.updatedAt = Date.now()
}
function maybeDefer(command: string, sessionId: string, value: unknown): unknown {
  const captured = structuredClone(value)
  if (deferCommand !== command) return captured
  deferCommand = null
  return new Promise(resolve => deferred.push({ command, sessionId, resolve: () => resolve(captured) }))
}
mockIPC((command, payload) => {
  const args = (payload || {}) as Record<string, unknown>
  calls.push({ command, args: structuredClone(args) })
  if (!["dsh_team_snapshot", "dsh_control_list", "dsh_control_submit", "dsh_control_get", "dsh_control_cancel"].includes(command)) { unexpected.push(command); throw new Error(`Unexpected team fixture IPC: ${command}`) }
  const { session, board } = context(args)
  if (command === "dsh_team_snapshot") {
    const offset = Number(args.offset), limit = Number(args.limit), tasks = board.tasks.filter(task => task.status !== "deleted")
    if (limit !== 32) throw new Error("Synthetic board requires bounded32 pages")
    return maybeDefer(command, session.id, { ...board, tasks: tasks.slice(offset, offset + limit), offset, limit, total: tasks.length })
  }
  if (command === "dsh_control_list") {
    const items = [...records.values()].filter(record => record.sessionId === session.id).sort((left, right) => right.createdAt - left.createdAt)
    return maybeDefer(command, session.id, { items: items.slice(Number(args.offset), Number(args.offset) + Number(args.limit)), offset: args.offset, limit: args.limit, total: items.length })
  }
  if (command === "dsh_control_submit") {
    if (!runtime.running || args.runtimeId !== runtime.runtimeId || runtime.cwd !== session.root) throw new Error("Synthetic runtime/root ownership refusal")
    const requestId = String(args.requestId), operation = args.operation as DshTeamOperation
    if (holdNextDispatch) {
      holdNextDispatch = false
      return new Promise((_resolve, reject) => { heldDispatch = { sessionId: session.id, requestId, reject } })
    }
    const previous = records.get(requestId)
    if (previous) {
      if (previous.sessionId !== session.id || JSON.stringify(previous.operation) !== JSON.stringify(operation)) throw new Error("Synthetic idempotency refusal")
      return maybeDefer(command, session.id, previous)
    }
    const record: DshTeamControlRecord = { requestId, sessionId: session.id, projectId: session.projectId, sdkSessionId: session.sdkSessionId, runtimeId: runtime.runtimeId || "", runtimeGeneration: generation, operation: structuredClone(operation), status: "queued", createdAt: Date.now(), updatedAt: Date.now(), result: null, error: null, errorCode: null }
    records.set(requestId, record)
    if (automatic) window.setTimeout(() => apply(record), 60)
    if (loseReceipt) { loseReceipt = false; throw new Error("Synthetic dispatch receipt was lost after admission") }
    return maybeDefer(command, session.id, record)
  }
  const record = records.get(String(args.requestId))
  if (!record || record.sessionId !== session.id || record.projectId !== session.projectId) throw new Error("Synthetic exact request not found")
  if (command === "dsh_control_cancel") {
    if (record.status === "executing") { record.status = "reconcile_required"; record.error = "An executing mutation cannot be proven stopped. Refresh the board."; board.reconcileRequired = true }
    else if (record.status === "queued" || record.status === "delivered") record.status = "cancelled"
    record.updatedAt = Date.now()
  }
  return maybeDefer(command, session.id, record)
})
const { HarnessTeamBoard } = await import("../../src/components/workbench/HarnessTeamBoard")
const fixture = {
  snapshot: () => ({ selected, runtime: structuredClone(runtime), generation, calls: structuredClone(calls), unexpected: [...unexpected], boards: [...mirrors.values()].map(value => structuredClone(value)), records: [...records.values()].map(value => structuredClone(value)), deferred: deferred.map(value => ({ command: value.command, sessionId: value.sessionId })), heldDispatch: heldDispatch ? { sessionId: heldDispatch.sessionId, requestId: heldDispatch.requestId } : null }),
  select(id: "a" | "b") { selected = id === "a" ? sessionA.id : sessionB.id; runtime.cwd = sessions.find(value => value.id === selected)?.root || null; redraw() },
  offline(value: boolean) { runtime = { ...runtime, running: !value, initialized: !value }; redraw() },
  stale(value = true) { const board = mirrors.get(selected); if (board) board.stale = value; redraw() },
  failPersistence() { failPersistence = true },
  loseReceipt() { loseReceipt = true },
  holdDispatch() { holdNextDispatch = true },
  rejectDispatch() { const held = heldDispatch; heldDispatch = null; held?.reject(new Error("Synthetic slow dispatch failed before admission")) },
  automatic(value: boolean) { automatic = value },
  settle() { for (const record of records.values()) apply(record) },
  executing() { const record = [...records.values()].find(value => value.sessionId === selected && value.status === "queued"); if (record) record.status = "executing" },
  defer(command: "dsh_team_snapshot" | "dsh_control_get" | "dsh_control_submit") { deferCommand = command },
  resolve() { for (const value of deferred.splice(0)) value.resolve() },
  changeRuntime(reuseId = false) { generation = `generation-${Date.now()}`; runtime = { ...runtime, runtimeId: reuseId ? runtime.runtimeId : `runtime-${Date.now()}` }; const board = mirrors.get(selected); if (board) { board.runtimeId = runtime.runtimeId; board.runtimeGeneration = generation; board.stale = true }; redraw() },
  changeRoot() { sessions = sessions.map(session => session.id === selected ? { ...session, root: `${session.root}-replacement` } : session); runtime = { ...runtime, cwd: sessions.find(value => value.id === selected)?.root || null }; redraw() },
  changeTask(id: string) { const board = mirrors.get(selected), task = board?.tasks.find(value => value.id === id); if (task && board) { task.revision += 1; task.subject += " updated elsewhere"; board.revision += 1 } },
  manyTasks() { const board = mirrors.get(selected); if (board) { board.tasks = Array.from({ length: 70 }, (_, index) => makeTask(`paged-${index}`, `Saved task ${index + 1}`)); board.total = board.tasks.length; board.revision += 1 } },
}
declare global { interface Window { dshTeamFixture: typeof fixture; untrustedTeam?: boolean } }
window.dshTeamFixture = fixture
document.documentElement.classList.add("dark", "reduce-motion")
function Fixture() {
  const [, update] = useState(0)
  redraw = () => update(value => value + 1)
  const session = sessions.find(value => value.id === selected) || sessions[0]
  return <main className="dsh-workspace dsh-team-fixture"><h1>Team task board fixture</h1><p>Production UI and client with synthetic native operations.</p><HarnessTeamBoard session={{ ...session }} runtime={{ ...runtime }} /></main>
}
createRoot(document.getElementById("root")!).render(<Fixture />)
