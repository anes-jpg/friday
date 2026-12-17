import React, { useState } from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { DshSession, DshStatus } from "../../src/lib/dsh-harness"
import type { DshMemberControlRecord, DshMemberOperation, DshMemberView } from "../../src/lib/dsh-members"
import type { DshHostAction } from "../../src/lib/dsh-host-actions"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/deepseek-harness.css"
import "../../src/styles/frosted-shell.css"
import "./dsh-team.css"

// Production client/components; all native services below are synthetic.
const sessionA: DshSession = { id: "member-root-a", sdkSessionId: "sdk-root-a", projectId: "project-a", root: "C:/work/a", profile: "sdk", provider: "configured", model: "exact", name: "Root A", status: "running", createdAt: 1, updatedAt: 1, revision: 1 }
const sessionB: DshSession = { ...sessionA, id: "member-root-b", sdkSessionId: "sdk-root-b", projectId: "project-b", root: "C:/work/b", name: "Root B" }
let selected = "a", runtime: DshStatus = { runtimeId: "runtime", running: true, initialized: true, profile: "sdk", providerId: "configured", model: "exact", cwd: sessionA.root, pendingRequests: 0, diagnostics: [], eventCount: 0 }
let generation = "generation", actionUndone = false, admissionClosed = false
const bindingId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
const members: DshMemberView[] = [{ id: bindingId, sessionId: sessionA.id, projectId: sessionA.projectId, sdkSessionId: sessionA.sdkSessionId, memberSdkSessionId: "sdk-child", parentSdkSessionId: sessionA.sdkSessionId, runId: "run-child", name: "Research helper", provider: "spawn", messageId: "accepted-message", requestId: "11111111-2222-3333-4444-555555555555", runtimeId: "runtime", runtimeGeneration: "generation", root: sessionA.root || "", expectedProjectRoot: sessionA.root, providerProfileId: "configured", providerFingerprint: "fingerprint", threadId: `harness-member-${bindingId}`, status: "running", revokedAt: null, endedAt: null, cleanupConfirmed: false, output: "<script>window.untrustedMember=true</script>\nReal saved output", outputTruncated: true, error: null, createdAt: Date.now(), updatedAt: Date.now(), stale: false, goalScope: null }]
const childAction: DshHostAction = { id: "child-action", runtimeId: "runtime", sessionId: sessionA.id, projectId: sessionA.projectId, sdkSessionId: "sdk-child", memberBindingId: bindingId, rootSdkSessionId: sessionA.sdkSessionId, callId: "same-call", requestId: "same-request", threadId: `harness-member-${bindingId}`, root: sessionA.root || "", providerProfileId: "configured", providerFingerprint: "fingerprint", tool: "fs.write", args: { path: "reviewed.md", text: "Reviewed member write" }, status: "awaiting_review", runId: "native-run", plan: { id: "exact-plan", run_id: "native-run", expires_at: null, heard: "Write the reviewed note", steps: [{ description: "Write exact reviewed content", tier: "Red", completed: false }], current_step_index: 0, diff: "+Reviewed member write", filename: "reviewed.md", tier: "Red", status: "awaiting_confirm", result_summary: null, undoable: true, pending_tools: [] }, result: null, error: null, createdAt: Date.now(), updatedAt: Date.now() }
const records = new Map<string, DshMemberControlRecord>()
const calls: Array<{ command: string; args: Record<string, unknown> }> = []
const unexpected: string[] = []
let automatic = true, loseReceipt = false, reconcile = false, corruptReply = false, deferCommand: string | null = null
const deferred: Array<{ command: string; resolve: () => void }> = []
let redraw: () => void = () => {}
function apply(record: DshMemberControlRecord) {
  if (record.status !== "queued" && record.status !== "executing") return
  const operation = record.operation
  const owner = record.sessionId === sessionA.id ? sessionA : sessionB
  if (operation.kind === "member_start") {
    const id = crypto.randomUUID()
    const accepted = { ...members[0], id, sessionId: owner.id, projectId: owner.projectId, sdkSessionId: owner.sdkSessionId, memberSdkSessionId: record.requestId, parentSdkSessionId: owner.sdkSessionId, name: operation.name, provider: operation.mode, threadId: `harness-member-${id}`, runId: `run-${id}`, requestId: record.requestId, runtimeId: record.runtimeId, runtimeGeneration: record.runtimeGeneration, root: owner.root || "", expectedProjectRoot: owner.root, output: null, outputTruncated: false, status: "running" as const, stale: false, endedAt: null, revokedAt: null, cleanupConfirmed: false }
    members.unshift(accepted)
    record.result = { memberId: accepted.memberSdkSessionId, runId: accepted.runId, name: accepted.name, messageId: accepted.messageId, status: accepted.status }
  } else if (operation.kind === "member_stop" || operation.kind === "members_stop_all") {
    const targeted = members.filter(value => value.sessionId === owner.id && value.runtimeGeneration === record.runtimeGeneration && (operation.kind === "members_stop_all" || value.memberSdkSessionId === operation.memberId && value.runId === operation.runId))
    if (operation.kind === "members_stop_all") admissionClosed = true
    for (const member of targeted.filter(value => value.endedAt === null)) { member.status = "stopping"; member.revokedAt ??= Date.now() }
    if (targeted.some(value => value.endedAt === null || !value.cleanupConfirmed)) { record.status = "executing"; record.updatedAt = Date.now(); return }
    record.result = operation.kind === "member_stop" ? { memberId: operation.memberId, runId: operation.runId, status: targeted[0]?.status, cleanupConfirmed: true } : { epochs: targeted.map(value => ({ memberId: value.memberSdkSessionId, runId: value.runId })), memberCount: targeted.length, cleanupConfirmed: true, admissionClosed }
  } else if (operation.kind === "member_message") {
    const target = members.find(value => value.memberSdkSessionId === operation.memberId)
    record.result = { memberId: operation.memberId, messageId: "accepted-followup", runId: target?.runId, name: target?.name, status: target?.status }
  }
  const earlierUncertain = [...records.values()].some(value => value.requestId !== record.requestId && value.sessionId === record.sessionId && value.runtimeGeneration === record.runtimeGeneration && value.status === "reconcile_required")
  record.status = earlierUncertain && operation.kind === "members_inspect" || reconcile && operation.kind !== "members_inspect" ? "reconcile_required" : "succeeded"
  if (record.status === "reconcile_required") { reconcile = false; record.error = "Synthetic delivery is unconfirmed. Retire and reconnect this runtime before explicitly starting new work; no operation was replayed."; record.errorCode = "MEMBER_UNCONFIRMED" }
  record.updatedAt = Date.now()
}
function maybeDefer(command: string, value: unknown) {
  const captured = structuredClone(value)
  if (deferCommand !== command) return captured
  deferCommand = null
  return new Promise(resolve => deferred.push({ command, resolve: () => resolve(captured) }))
}
mockIPC((command, payload) => {
  const args = (payload || {}) as Record<string, unknown>
  calls.push({ command, args: structuredClone(args) })
  const owner = [sessionA, sessionB].find(value => value.id === args.sessionId && value.projectId === args.projectId)
  if (!owner) throw new Error("Synthetic owner refused")
  if (command === "dsh_members_list") return maybeDefer(command, members.filter(value => value.sessionId === owner.id).map(value => ({ ...value, stale: value.stale || !runtime.running || value.runtimeId !== runtime.runtimeId || value.status !== "running" || value.revokedAt !== null })))
  if (command === "dsh_member_controls_list") {
    const items = [...records.values()].filter(value => value.sessionId === owner.id).sort((a, b) => b.createdAt - a.createdAt)
    return { items: structuredClone(items.slice(0, 32)), offset: 0, limit: 32, total: items.length }
  }
  if (command === "dsh_host_actions_list") return structuredClone(owner.id === sessionA.id ? [childAction] : [])
  if (command === "dsh_host_action_confirm" || command === "dsh_host_action_cancel") {
    if (owner.id !== childAction.sessionId || args.actionId !== childAction.id || command === "dsh_host_action_confirm" && (args.planId !== "exact-plan" || args.explicitRed !== true)) throw new Error("Synthetic plan refused")
    const next = { ...childAction, status: command === "dsh_host_action_confirm" ? "running" : "cancelled", ...(corruptReply ? { sdkSessionId: "sibling" } : {}) }
    if (!corruptReply) Object.assign(childAction, next)
    corruptReply = false
    return maybeDefer(command, next)
  }
  if (command === "dsh_host_action_undo") {
    if (owner.id !== childAction.sessionId || args.actionId !== childAction.id || args.receiptId !== "child-receipt" || !childAction.result?.undoable || actionUndone) throw new Error("Synthetic receipt refused")
    actionUndone = true
    return "Synthetic exact member receipt undone"
  }
  if (command === "dsh_control_submit") {
    const requestId = String(args.requestId), operation = structuredClone(args.operation) as DshMemberOperation
    if (admissionClosed && operation.kind === "member_start") throw new Error("Synthetic runtime member admission is closed")
    if (operation.kind !== "members_inspect" && [...records.values()].some(value => value.sessionId === owner.id && value.runtimeGeneration === generation && value.status === "reconcile_required")) throw new Error("Synthetic runtime requires retirement and reconnect")
    const record: DshMemberControlRecord = { requestId, sessionId: owner.id, projectId: owner.projectId, sdkSessionId: owner.sdkSessionId, runtimeId: runtime.runtimeId || "", runtimeGeneration: generation, operation, status: "queued", createdAt: Date.now(), updatedAt: Date.now(), result: null, error: null, errorCode: null, goalScope: null }
    if (!records.has(requestId)) records.set(requestId, record)
    if (automatic) apply(record)
    if (loseReceipt) { loseReceipt = false; throw new Error("Synthetic lost receipt after admission") }
    return maybeDefer(command, record)
  }
  if (command === "dsh_control_get" || command === "dsh_control_cancel") {
    const record = records.get(String(args.requestId))
    if (!record || record.sessionId !== owner.id) throw new Error("Synthetic request not found")
    if (command === "dsh_control_cancel") { record.status = record.status === "executing" ? "reconcile_required" : "cancelled"; record.updatedAt = Date.now() }
    return maybeDefer(command, record)
  }
  unexpected.push(command)
  throw new Error(`Unexpected fixture command ${command}`)
})
const { HarnessMembers } = await import("../../src/components/workbench/HarnessMembers")
const { HarnessHostActions } = await import("../../src/components/workbench/HarnessHostActions")
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const fixture = {
  snapshot: () => ({ selected, runtime: structuredClone(runtime), members: structuredClone(members), records: structuredClone([...records.values()]), action: structuredClone(childAction), actionUndone, calls: structuredClone(calls), unexpected: [...unexpected], deferred: deferred.length }),
  select(value: "a" | "b") { selected = value; runtime.cwd = value === "a" ? sessionA.root : sessionB.root; redraw() },
  offline(value: boolean) { runtime = { ...runtime, running: !value, initialized: !value }; redraw() },
  replaceRuntime() { runtime = { ...runtime, runtimeId: `runtime-${crypto.randomUUID()}`, running: true, initialized: true }; generation = `generation-${crypto.randomUUID()}`; admissionClosed = false; redraw() },
  automatic(value: boolean) { automatic = value },
  loseReceipt() { loseReceipt = true },
  reconcile() { reconcile = true },
  corruptReply() { corruptReply = true },
  defer(command: string) { deferCommand = command },
  resolve() { for (const value of deferred.splice(0)) value.resolve() },
  stale(value = true) { members[0].stale = value },
  end(actor = "sdk-child", cleanupConfirmed = true) { const member = members.find(value => value.memberSdkSessionId === actor); if (member) { member.status = "completed"; member.endedAt = Date.now(); member.revokedAt = Date.now(); member.cleanupConfirmed = cleanupConfirmed } for (const record of records.values()) if (record.operation.kind === "member_stop" || record.operation.kind === "members_stop_all") apply(record) },
  completeAction() { childAction.status = "completed"; childAction.updatedAt = Date.now(); childAction.result = { receipt_id: "child-receipt", undoable: true, tool_name: childAction.tool, output: { summary: "Synthetic reviewed write complete" }, duration_ms: 4, tier: "Red", allowed: true, args: childAction.args } },
  settle() { for (const record of records.values()) apply(record) },
}
declare global { interface Window { dshMembersFixture: typeof fixture; untrustedMember?: boolean } }
window.dshMembersFixture = fixture
document.documentElement.classList.add("dark", "reduce-motion")
function Fixture() {
  const [, update] = useState(0)
  redraw = () => update(value => value + 1)
  const session = selected === "a" ? sessionA : sessionB
  return <QueryClientProvider client={queryClient}><main className="dsh-workspace dsh-team-fixture"><h1>Harness member fixture</h1><p>Production member controls and review attribution; synthetic native services.</p><HarnessHostActions session={{ ...session }} runtime={{ ...runtime }} /><HarnessMembers session={{ ...session }} runtime={{ ...runtime }} /></main></QueryClientProvider>
}
createRoot(document.getElementById("root")!).render(<Fixture />)
