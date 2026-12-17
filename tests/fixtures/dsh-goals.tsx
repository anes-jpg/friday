import React, { useState } from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { DshSession, DshStatus } from "../../src/lib/dsh-harness"
import type { DshGoalMemberScope, DshGoalOperation, DshGoalRecoveryPreview, DshGoalRequest, DshGoalSnapshot, DshGoalView } from "../../src/lib/dsh-goals"
import type { DshMemberControlRecord, DshMemberOperation, DshMemberView } from "../../src/lib/dsh-members"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/deepseek-harness.css"
import "../../src/styles/frosted-shell.css"
import "./dsh-team.css"

// Real candidate components/clients, synthetic native authority. No provider,
// process, filesystem effect, remote request or native desktop action runs.
const sessionA: DshSession = { id: "goal-a", sdkSessionId: "sdk-goal-a", projectId: "project-a", root: "C:/work/a", profile: "sdk", provider: "configured", model: "exact", name: "Goal A", status: "running", createdAt: 1, updatedAt: 1, revision: 1 }
const sessionB: DshSession = { ...sessionA, id: "goal-b", sdkSessionId: "sdk-goal-b", projectId: "project-b", root: "C:/work/b", name: "Goal B" }
const sessions = [sessionA, sessionB]
let selected = "a", generation = "generation", automatic = true, loseReceipt = false, reconcileNext = false, corruptReply = false, proofReady = false, previewTtl = 60_000
let runtime: DshStatus = { runtimeId: "runtime", running: true, initialized: true, profile: "sdk", providerId: "configured", model: "exact", cwd: sessionA.root, pendingRequests: 0, diagnostics: [], eventCount: 0 }
const stores = new Map(sessions.map(session => [session.id, { sessionId: session.id, projectId: session.projectId, goal: null, run: null, stale: false, reconcileRequired: false, updatedAt: null } as DshGoalSnapshot]))
const goals = new Map<string, DshGoalRequest>(), controls = new Map<string, DshMemberControlRecord>(), tickets = new Map<string, DshGoalRecoveryPreview>()
const members: DshMemberView[] = []
const hiddenControls = new Set<string>(), interruptedGenerations = new Map<string, { runtimeId: string; generation: string }>()
let withholdNextMember = false
const calls: Array<{ command: string; args: Record<string, unknown> }> = [], unexpected: string[] = []
let deferCommand: string | null = null
const deferred: Array<() => void> = []
let redraw: () => void = () => {}
const now = () => Date.now()
function storeFor(session: DshSession) { const value = stores.get(session.id); if (!value) throw new Error("Fixture owner missing"); return value }
function snapshotOf(session: DshSession) { return structuredClone(storeFor(session)) }
function maybeDefer(command: string, value: unknown) {
  const captured = structuredClone(value)
  if (deferCommand !== command) return captured
  deferCommand = null
  return new Promise(resolve => deferred.push(() => resolve(captured)))
}
function runFor(id: string, goal: DshGoalView) {
  return { id, state: "active" as const, revokedAt: null, goalId: goal.id, goalRevision: goal.revision, lastRound: goal.roundsStarted, turn: null, step: null, admissionId: null, updatedAt: now() }
}
function applyGoal(record: DshGoalRequest) {
  if (record.status !== "queued" && record.status !== "executing") return
  const owner = sessions.find(value => value.id === record.sessionId)
  if (!owner) throw new Error("Fixture goal owner missing")
  const saved = storeFor(owner), operation = record.operation
  if (reconcileNext && operation.kind !== "inspect") {
    reconcileNext = false; record.status = "reconcile_required"; record.error = { code: "FIXTURE_UNCERTAIN", message: "Synthetic delivery became uncertain. Inspect; do not replay it." }; record.updatedAt = now(); saved.reconcileRequired = true
    if (saved.run) { saved.run.state = "reconcile_required"; saved.run.revokedAt = now() }
    return
  }
  if (operation.kind === "create") {
    saved.goal = { id: `goal-${record.requestId}`, revision: 1, objective: operation.objective, phase: "active", activation: "armed", maxGoalRounds: operation.maxGoalRounds ?? 256, roundsStarted: 0, createdAt: now(), updatedAt: now() }
    saved.run = runFor(record.runId || `run-${record.requestId}`, saved.goal)
  } else if (operation.kind === "reconcile") {
    const ticket = tickets.get(operation.ticketId)
    if (!ticket || ticket.expiresAt <= now() || ticket.runId !== saved.run?.id) throw new Error("Synthetic recovery ticket expired or changed")
    if (JSON.stringify(ticket.goal) !== JSON.stringify(saved.goal) || saved.goal?.activation === "armed") throw new Error("Synthetic recovery goal changed")
    tickets.delete(operation.ticketId); saved.run = null; saved.reconcileRequired = false
  } else if (operation.kind !== "inspect") {
    const current = saved.goal
    if (!current || current.id !== operation.goalId || current.revision !== operation.revision) throw new Error("Synthetic stale goal revision")
    if (operation.kind === "edit") { if (operation.objective !== undefined) current.objective = operation.objective; if (operation.maxGoalRounds !== undefined) current.maxGoalRounds = operation.maxGoalRounds }
    else if (operation.kind === "resume") { if (saved.run) throw new Error("Synthetic cleanup is unfinished"); current.phase = "active"; current.activation = "armed"; saved.run = runFor(record.runId || `run-${record.requestId}`, current) }
    else { current.phase = operation.kind === "complete" ? "complete" : operation.kind === "block" ? "blocked" : "paused"; current.activation = "disarmed"; if (operation.kind === "block") current.blockedReason = { code: operation.code, message: operation.message }; if (saved.run) { saved.run.state = operation.kind === "stop" ? "stopping" : "closing"; saved.run.revokedAt = now() } }
    current.revision += 1; current.updatedAt = now()
    if (saved.run) { saved.run.goalRevision = current.revision; saved.run.updatedAt = now() }
    if (operation.kind === "clear") saved.goal = null
  }
  saved.stale = false; saved.updatedAt = now(); record.status = "succeeded"; record.updatedAt = now()
}
function applyMember(record: DshMemberControlRecord) {
  if (record.status !== "queued" && record.status !== "executing") return
  const owner = sessions.find(value => value.id === record.sessionId)
  if (!owner) throw new Error("Fixture member owner missing")
  const operation = record.operation
  if (operation.kind === "member_start") {
    const id = crypto.randomUUID()
    members.unshift({ id, sessionId: owner.id, projectId: owner.projectId, sdkSessionId: owner.sdkSessionId, memberSdkSessionId: `sdk-${id}`, parentSdkSessionId: owner.sdkSessionId, runId: `member-run-${id}`, name: operation.name, provider: operation.mode, messageId: `message-${id}`, requestId: record.requestId, runtimeId: record.runtimeId, runtimeGeneration: record.runtimeGeneration, root: owner.root || "", expectedProjectRoot: owner.root, providerProfileId: owner.provider, providerFingerprint: "fingerprint", threadId: `harness-member-${id}`, status: "running", revokedAt: null, endedAt: null, cleanupConfirmed: false, output: "Synthetic accepted upstream work; not completed.", outputTruncated: false, error: null, createdAt: now(), updatedAt: now(), stale: false, goalScope: structuredClone(record.goalScope) })
  } else if (operation.kind === "member_stop") {
    const member = members.find(value => value.sessionId === owner.id && value.memberSdkSessionId === operation.memberId && value.runId === operation.runId)
    if (!member) throw new Error("Synthetic exact member binding missing")
    if (!member.cleanupConfirmed) { member.status = "stopping"; member.revokedAt = now(); record.status = "executing"; record.updatedAt = now(); return }
  }
  record.status = "succeeded"; record.updatedAt = now(); record.result = { accepted: true }
}
mockIPC((command, payload) => {
  const args = (payload || {}) as Record<string, unknown>
  calls.push({ command, args: structuredClone(args) })
  const owner = sessions.find(value => value.id === args.sessionId && value.projectId === args.projectId)
  if (!owner) throw new Error("Synthetic session/workspace owner refused")
  const saved = storeFor(owner)
  if (command === "dsh_goal_snapshot") return maybeDefer(command, snapshotOf(owner))
  if (command === "dsh_goal_submit") {
    if (args.runtimeId !== runtime.runtimeId || !runtime.running || !runtime.initialized) throw new Error("Synthetic runtime not connected")
    const requestId = String(args.requestId), operation = structuredClone(args.operation) as DshGoalOperation
    if (goals.has(requestId)) throw new Error("Fixture refuses mutation replay")
    if (operation.kind === "create" && (saved.goal || saved.run)) throw new Error("Synthetic goal already owns session")
    const record: DshGoalRequest = { requestId, sessionId: owner.id, sdkSessionId: owner.sdkSessionId, runtimeId: runtime.runtimeId || "", runtimeGeneration: generation, operation, status: "queued", runId: operation.kind === "reconcile" ? null : operation.kind === "create" || operation.kind === "resume" ? `run-${requestId}` : saved.run?.id ?? null, createdAt: now(), updatedAt: now(), error: null }
    goals.set(requestId, record)
    if (automatic) applyGoal(record)
    if (loseReceipt) { loseReceipt = false; throw new Error("Synthetic receipt lost after admission") }
    const response = corruptReply ? { ...record, sdkSessionId: "sibling" } : record
    corruptReply = false
    return maybeDefer(command, response)
  }
  if (command === "dsh_goal_request") { const record = goals.get(String(args.requestId)); if (!record || record.sessionId !== owner.id) throw new Error("Synthetic original request unavailable"); return maybeDefer(command, record) }
  if (command === "dsh_goal_recovery_preview") {
    const inspect = goals.get(String(args.inspectionRequestId))
    if (!proofReady || !inspect || inspect.status !== "succeeded" || inspect.operation.kind !== "inspect" || inspect.runtimeId !== runtime.runtimeId || inspect.runtimeGeneration !== generation || now() - inspect.updatedAt > 60_000 || !saved.run || saved.run.id !== args.runId || saved.goal?.activation === "armed") throw new Error("Synthetic native dead-generation proof or current inspection unavailable")
    const dead = interruptedGenerations.get(owner.id)
    if (!dead) throw new Error("Synthetic exact dead-generation proof unavailable")
    const preview: DshGoalRecoveryPreview = { ticketId: crypto.randomUUID(), runId: saved.run.id, goal: structuredClone(saved.goal), deadGeneration: { ...dead, epochId: "native-epoch", proofId: "joined-process-tree", basis: "guardian_process_tree_join" }, expiresAt: now() + previewTtl }
    tickets.set(preview.ticketId, preview)
    return maybeDefer(command, preview)
  }
  if (command === "dsh_members_list") return maybeDefer(command, members.filter(value => value.sessionId === owner.id).map(member => ({ ...member, stale: member.stale || !runtime.running || member.runtimeId !== runtime.runtimeId || member.status !== "running" || member.revokedAt !== null || member.endedAt !== null, goalScope: member.goalScope && saved.run?.id === member.goalScope.runId && saved.goal ? { ...member.goalScope, revision: saved.goal.revision } : null })))
  if (command === "dsh_member_controls_list") { const history = [...controls.values()].filter(value => value.sessionId === owner.id && !hiddenControls.has(value.requestId)).sort((a, b) => b.createdAt - a.createdAt); return { items: structuredClone(history.slice(0, 32)), offset: 0, limit: 32, total: history.length } }
  if (command === "dsh_control_submit" || command === "dsh_goal_member_control_submit") {
    const operation = structuredClone(args.operation) as DshMemberOperation, goalScope = command === "dsh_goal_member_control_submit" ? structuredClone(args.goalScope) as DshGoalMemberScope : null
    if (goalScope) {
      if (!saved.run || !saved.goal || saved.run.id !== goalScope.runId || saved.goal.id !== goalScope.goalId || saved.goal.revision !== goalScope.revision || !["member_start", "member_message", "member_stop"].includes(operation.kind)) throw new Error("Synthetic exact goal scope refused")
      if (operation.kind !== "member_stop" && (saved.run.state !== "active" || saved.goal.activation !== "armed")) throw new Error("Synthetic closing goal denies input")
    } else if (saved.run && operation.kind !== "members_inspect") throw new Error("Synthetic goal excludes independent mutation")
    if (operation.kind === "member_message" || operation.kind === "member_stop") {
      const member = members.find(value => value.sessionId === owner.id && value.memberSdkSessionId === operation.memberId && (operation.kind !== "member_stop" || value.runId === operation.runId))
      if (!member || goalScope && member.goalScope?.runId !== goalScope.runId) throw new Error("Synthetic exact member activation refused")
    }
    const requestId = String(args.requestId), record: DshMemberControlRecord = { requestId, sessionId: owner.id, projectId: owner.projectId, sdkSessionId: owner.sdkSessionId, runtimeId: runtime.runtimeId || "", runtimeGeneration: generation, operation, status: "queued", createdAt: now(), updatedAt: now(), result: null, error: null, errorCode: null, goalScope }
    if (controls.has(requestId)) throw new Error("Fixture refuses member mutation replay")
    controls.set(requestId, record)
    if (withholdNextMember && operation.kind !== "members_inspect") { hiddenControls.add(requestId); withholdNextMember = false }
    if (automatic) applyMember(record)
    if (loseReceipt) { loseReceipt = false; throw new Error("Synthetic member receipt lost after admission") }
    return maybeDefer(command, record)
  }
  if (command === "dsh_control_get" || command === "dsh_control_cancel") { const record = controls.get(String(args.requestId)); if (!record || record.sessionId !== owner.id || hiddenControls.has(record.requestId)) throw new Error("Synthetic exact control unavailable"); if (command === "dsh_control_cancel") { record.status = record.status === "executing" ? "reconcile_required" : "cancelled"; record.updatedAt = now() }; return maybeDefer(command, record) }
  unexpected.push(command)
  throw new Error(`Unexpected synthetic command ${command}`)
})
const { HarnessGoalWorkspace } = await import("../../src/components/workbench/HarnessGoalWorkspace")
const fixture = {
  fixtureVersion: "dsh-goals-v3-inspect-uncertainty",
  snapshot: () => ({ selected, runtime: structuredClone(runtime), generation, stores: structuredClone([...stores.values()]), goals: structuredClone([...goals.values()]), members: structuredClone(members), controls: structuredClone([...controls.values()]), tickets: structuredClone([...tickets.values()]), calls: structuredClone(calls), unexpected: [...unexpected], deferred: deferred.length, hiddenControls: [...hiddenControls], interruptedGenerations: structuredClone([...interruptedGenerations]) }),
  select(value: "a" | "b") { selected = value; runtime = { ...runtime, cwd: value === "a" ? sessionA.root : sessionB.root }; redraw() },
  offline(value: boolean) { runtime = { ...runtime, running: !value, initialized: !value }; redraw() },
  replaceRuntime() { runtime = { ...runtime, runtimeId: `runtime-${crypto.randomUUID()}` }; generation = `generation-${crypto.randomUUID()}`; redraw() },
  automatic(value: boolean) { automatic = value },
  settle() { for (const record of goals.values()) applyGoal(record); for (const record of controls.values()) applyMember(record); redraw() },
  loseReceipt() { loseReceipt = true },
  withholdNextMemberEvidence() { withholdNextMember = true },
  releaseMemberEvidence(requestId?: string) { if (requestId) hiddenControls.delete(requestId); else hiddenControls.clear(); redraw() },
  stoppingMember(actor: string) { const member = members.find(value => value.memberSdkSessionId === actor); if (!member) throw new Error("Synthetic member not found"); member.status = "stopping"; member.revokedAt = now(); member.endedAt = null; member.cleanupConfirmed = false; redraw() },
  reconcileNext() { reconcileNext = true },
  corruptReply() { corruptReply = true },
  defer(command: string) { deferCommand = command },
  resolve() { for (const resolve of deferred.splice(0)) resolve() },
  changeGoal(objective: string, owner = selected) { const saved = storeFor(owner === "a" ? sessionA : sessionB); if (saved.goal) { saved.goal.objective = objective; saved.goal.revision += 1; saved.goal.updatedAt = now(); if (saved.run) saved.run.goalRevision = saved.goal.revision }; redraw() },
  cleanup(owner = selected) { const saved = storeFor(owner === "a" ? sessionA : sessionB); if (saved.goal?.activation === "armed") throw new Error("Cannot fake cleanup of armed synthetic goal"); saved.run = null; saved.updatedAt = now(); redraw() },
  endMember(actor: string) { const member = members.find(value => value.memberSdkSessionId === actor); if (member) { member.status = "completed"; member.endedAt = now(); member.revokedAt ??= now(); member.cleanupConfirmed = true }; for (const record of controls.values()) applyMember(record); redraw() },
  interrupt() { const saved = storeFor(selected === "a" ? sessionA : sessionB); if (!saved.goal || !saved.run) throw new Error("Create a synthetic goal first"); if (!runtime.runtimeId) throw new Error("Synthetic runtime missing"); interruptedGenerations.set(saved.sessionId, { runtimeId: runtime.runtimeId, generation }); saved.goal = { ...saved.goal, activation: "disarmed", phase: "paused", updatedAt: now() }; saved.run = { ...saved.run, state: "interrupted", revokedAt: now(), updatedAt: now() }; saved.reconcileRequired = true; runtime = { ...runtime, runtimeId: `runtime-${crypto.randomUUID()}` }; generation = `generation-${crypto.randomUUID()}`; proofReady = false; redraw() },
  proof(value: boolean) { proofReady = value },
  previewTtl(milliseconds: number) { previewTtl = milliseconds },
  addIndependentMember() { const owner = selected === "a" ? sessionA : sessionB; const id = crypto.randomUUID(); members.push({ id, sessionId: owner.id, projectId: owner.projectId, sdkSessionId: owner.sdkSessionId, memberSdkSessionId: `historical-${id}`, parentSdkSessionId: owner.sdkSessionId, runId: `old-${id}`, name: "researcher", provider: "spawn", messageId: "old-message", requestId: crypto.randomUUID(), runtimeId: runtime.runtimeId || "", runtimeGeneration: generation, root: owner.root || "", expectedProjectRoot: owner.root, providerProfileId: owner.provider, providerFingerprint: "fingerprint", threadId: `harness-member-${id}`, status: "running", revokedAt: null, endedAt: null, cleanupConfirmed: false, output: "Historical independent member. Never adopted by goal.", outputTruncated: false, error: null, createdAt: now(), updatedAt: now(), stale: false, goalScope: null }); redraw() },
}
declare global { interface Window { dshGoalsFixture: typeof fixture } }
window.dshGoalsFixture = fixture
function App() {
  const [, update] = useState(0)
  redraw = () => update(value => value + 1)
  return <main className="dsh-team-fixture"><h1>Goal workspace · synthetic browser fixture</h1><p>Native authority is mocked. This fixture cannot establish real execution, runtime recovery, approval or cleanup correctness.</p><nav aria-label="Fixture session"><button type="button" onClick={() => fixture.select("a")}>Session A</button><button type="button" onClick={() => fixture.select("b")}>Session B</button></nav><HarnessGoalWorkspace session={selected === "a" ? sessionA : sessionB} runtime={{ ...runtime }} /></main>
}
document.documentElement.classList.add("dark")
const root = document.getElementById("root")
if (!root) throw new Error("Fixture root missing")
createRoot(root).render(<App />)
