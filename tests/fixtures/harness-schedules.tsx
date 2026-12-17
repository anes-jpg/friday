import { useState } from "react"
import { createRoot } from "react-dom/client"
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks"
import type { DshSession } from "../../src/lib/dsh-harness"
import type { HarnessAttemptKey, HarnessCleanupState, HarnessDestination, HarnessHistoryCursor, HarnessHistoryPage, HarnessManualRequest, HarnessScheduleDefinition, HarnessSchedulePreview, HarnessScheduleRecord, HarnessScheduleRun, HarnessScheduleSaveRequest, HarnessSessionTarget, HarnessStopResult, HarnessTiming } from "../../src/lib/harness-schedules"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/frosted-shell.css"
import "./harness-schedules.css"

// Only IPC and persistence are synthetic. The list, editor, history, mutations,
// request retention, navigation checks and Radix dialogs are production code.
type Scene = "ready" | "loading" | "empty" | "error" | "corrupt-pending"
type Command = "harness_schedule_list" | "harness_schedule_preview" | "harness_schedule_save" | "harness_schedule_set_enabled" | "harness_schedule_run" | "harness_schedule_stop" | "harness_schedule_history" | "harness_schedule_delete" | "dsh_session_list" | "dsh_session_get"
interface Call { id: number; command: string; args: Record<string, unknown>; state: "pending" | "held" | "returned" | "failed"; error?: string }
interface ReplyPlan { kind: "hold" | "fail"; afterEffect: boolean; message: string }
interface HeldReply { call: Call; release: () => void; reject: (message: string) => void }
const pendingKey = "friday-harness-schedule-pending-v1"
const fixtureTime = Date.UTC(2026, 11, 2, 12)
const fingerprint = "a".repeat(64)
const calls: Call[] = [], unexpected: string[] = []
const plans = new Map<Command, ReplyPlan[]>(), held = new Map<number, HeldReply>()
const schedules = new Map<string, HarnessScheduleRecord>(), runs = new Map<string, HarnessScheduleRun>()
const manualReceipts = new Map<string, string>(), createdTargets = new Map<string, HarnessSessionTarget>()
let sessions: DshSession[] = [], nextCall = 0, nextAttempt = 0, generation = 0
let currentScene: Scene = "ready", listError = false

function memoryStorage(): Storage {
  const values = new Map<string, string>()
  return { get length() { return values.size }, clear: () => values.clear(), key: index => [...values.keys()][index] ?? null,
    getItem: key => values.get(key) ?? null, removeItem: key => { values.delete(key) }, setItem: (key, value) => { values.set(key, String(value)) } }
}
// A fixture on the normal Vite origin must never replace a real pending Run ID
// or persist the production navigation stores into the user's browser storage.
const storage = memoryStorage()
Object.defineProperty(window, "localStorage", { configurable: true, value: storage })
Object.defineProperty(window, "sessionStorage", { configurable: true, value: memoryStorage() })

function target(session: DshSession): HarnessSessionTarget {
  return { sessionId: session.id, sdkSessionId: session.sdkSessionId, context: { projectId: session.projectId, root: session.root, profile: session.profile, provider: session.provider, model: session.model, providerFingerprint: session.providerFingerprint ?? "" } }
}
function definition(title: string, timing: HarnessTiming, destination: HarnessDestination): HarnessScheduleDefinition {
  return { schemaVersion: 1, title, prompt: "  Inspect the saved work.\nKeep this exact spacing and report what needs attention.  ", timing, destination, plannerIdentity: "synthetic-browser-fixture-v1", normalizedRule: { synthetic: true, timing: structuredClone(timing), referenceTimeMs: fixtureTime }, startWhenIdle: true, latePolicy: "coalesce" }
}
function schedule(id: string, title: string, enabled: boolean, timing: HarnessTiming): HarnessScheduleRecord {
  return { id, revision: 4, definition: definition(title, timing, { kind: "session", target: target(sessions[0]) }), destinationGeneration: 1, enabled, nextDueMs: fixtureTime + 3_600_000, lastAttemptId: null, activeAttemptId: null, floorEndMs: null, blockedCode: null }
}
function occurrence(saved: HarnessScheduleRecord, suffix: string, acceptedAtMs: number, overrides: Partial<HarnessScheduleRun> = {}): HarnessScheduleRun {
  return { key: { attemptId: `attempt-${suffix}`, automationId: saved.id, definitionRevision: saved.revision, snapshotSha256: "b".repeat(64) }, definition: structuredClone(saved.definition), destinationGeneration: saved.destinationGeneration,
    trigger: { kind: "scheduled", decision: { originalDueMs: acceptedAtMs - 180_000, occurrenceAtMs: acceptedAtMs, nextDueMs: acceptedAtMs + 3_600_000, coalescedCount: null } },
    acceptedAtMs, target: target(sessions[0]), deliveryGroupId: `group-${suffix}`, leaseId: `lease-${suffix}`, delivery: "acknowledged", turn: "completed", cleanup: "not_requested", notification: "delivered",
    runtimeOwner: { runtimeId: "synthetic-shared-runtime", hostGeneration: "synthetic-generation-1" }, fridayTurnId: `turn-${suffix}`, sdkMessageId: `message-${suffix}`, sdkTurn: 1,
    stopRequestedAtMs: null, finishedAtMs: acceptedAtMs + 500, code: null, ...overrides }
}
function seed(scene: Scene) {
  currentScene = scene; listError = scene === "error"
  plans.clear(); schedules.clear(); runs.clear(); manualReceipts.clear(); createdTargets.clear(); storage.clear(); nextAttempt = 0
  sessions = [{ id: "schedule-session-original", sdkSessionId: "schedule-sdk-original", projectId: "schedule-project-original", root: "C:/synthetic/schedule-original", profile: "sdk", provider: "synthetic-provider", providerFingerprint: fingerprint, model: "exact-synthetic-model", name: "Saved synthetic work", status: "running", createdAt: fixtureTime, updatedAt: fixtureTime, revision: 1 },
    { id: "schedule-session-other", sdkSessionId: "schedule-sdk-other", projectId: null, root: null, profile: "sdk", provider: "synthetic-provider", providerFingerprint: "c".repeat(64), model: "other-synthetic-model", name: "Personal synthetic work", status: "idle", createdAt: fixtureTime, updatedAt: fixtureTime, revision: 1 }]
  if (scene === "empty") return
  const paused = schedule("schedule-paused", "Paused daily review", false, { kind: "daily", time: "09:00", time_zone: "Africa/Lagos" })
  const shared = schedule("schedule-shared", "Shared runtime checks", true, { kind: "every", every_seconds: 3_600 })
  const ended = schedule("schedule-ended", "Ended one-time check", false, { kind: "after", after_seconds: 60 })
  ended.nextDueMs = null
  for (const saved of [paused, shared, ended]) schedules.set(saved.id, saved)
  for (let index = 0; index < 35; index++) {
    const run = occurrence(paused, `paused-${index}`, fixtureTime - index * 3_600_000, index === 1 ? { trigger: { kind: "scheduled", decision: { originalDueMs: fixtureTime - 3_600_000, occurrenceAtMs: fixtureTime - 3_600_000, nextDueMs: fixtureTime, coalescedCount: null } } } : {})
    runs.set(run.key.attemptId, run)
  }
  const active = occurrence(shared, "shared-current", fixtureTime + 1_000, { turn: "running", finishedAtMs: null, notification: "pending" })
  const unresolved = occurrence(shared, "shared-prior", fixtureTime - 1_000, { turn: "interrupted", cleanup: "unconfirmed", code: "synthetic_cleanup_unconfirmed" })
  runs.set(active.key.attemptId, active); runs.set(unresolved.key.attemptId, unresolved)
  for (let index = 0; index < 33; index++) {
    const previous = occurrence(shared, `shared-terminal-${index}`, fixtureTime - (index + 1) * 3_600_000)
    runs.set(previous.key.attemptId, previous)
  }
  shared.activeAttemptId = active.key.attemptId; shared.lastAttemptId = active.key.attemptId
  paused.lastAttemptId = "attempt-paused-0"
  if (scene === "loading") enqueue("harness_schedule_list", { kind: "hold", afterEffect: true, message: "Synthetic list is held" })
  if (scene === "corrupt-pending") storage.setItem(pendingKey, "{intentionally invalid fixture storage")
}
function enqueue(command: Command, plan: ReplyPlan) { const queue = plans.get(command) ?? []; queue.push(plan); plans.set(command, queue) }
function exactSchedule(args: Record<string, unknown>): HarnessScheduleRecord {
  const saved = schedules.get(String(args.id))
  if (!saved || saved.revision !== args.expectedRevision) throw new Error("Synthetic schedule revision conflict. Reload the saved revision.")
  return saved
}
function exactRun(value: unknown): HarnessScheduleRun {
  const key = value as HarnessAttemptKey, run = runs.get(key.attemptId)
  if (!run || run.key.automationId !== key.automationId || run.key.definitionRevision !== key.definitionRevision || run.key.snapshotSha256 !== key.snapshotSha256) throw new Error("Synthetic IPC refused a different immutable attempt key")
  return run
}
function preview(timing: HarnessTiming, referenceTimeMs: number, count: number): HarnessSchedulePreview {
  const step = timing.kind === "every" ? timing.every_seconds * 1_000 : timing.kind === "after" ? timing.after_seconds * 1_000 : 86_400_000
  const oneShot = timing.kind === "after" || timing.kind === "at"
  return { referenceTimeMs, plannerIdentity: "synthetic-browser-fixture-v1", normalizedRule: { synthetic: true, timing: structuredClone(timing), referenceTimeMs }, timeZone: "time_zone" in timing ? timing.time_zone : null,
    occurrences: Array.from({ length: oneShot ? 1 : count }, (_, index) => { const atMs = referenceTimeMs + (index + 1) * step; return { atMs, local: `${new Date(atMs).toLocaleString()} (synthetic planner)`, utc: new Date(atMs).toISOString() } }), exhausted: oneShot }
}
function resolveTarget(saved: HarnessScheduleRecord): HarnessSessionTarget {
  const destination = saved.definition.destination
  if (destination.kind === "session") return structuredClone(destination.target)
  const cacheKey = `${saved.id}:${saved.destinationGeneration}`
  const reused = destination.kind === "new_once" ? createdTargets.get(cacheKey) : null
  if (reused) return structuredClone(reused)
  const context = destination.create.context, suffix = `${nextAttempt + 1}`
  const session: DshSession = { id: `synthetic-created-${suffix}`, sdkSessionId: `synthetic-created-sdk-${suffix}`, ...context, name: saved.definition.title, status: "running", createdAt: Date.now(), updatedAt: Date.now(), revision: 1 }
  sessions.push(session)
  const captured = target(session)
  if (destination.kind === "new_once") createdTargets.set(cacheKey, captured)
  return captured
}
function dispatch(command: Command, args: Record<string, unknown>): unknown {
  if (command === "harness_schedule_list") { if (listError) throw new Error("Synthetic native list unavailable. Try reloading."); return [...schedules.values()] }
  if (command === "dsh_session_list") return sessions
  if (command === "dsh_session_get") {
    const session = sessions.find(item => item.id === args.sessionId && item.projectId === args.projectId)
    if (!session) throw new Error("Synthetic saved conversation was deleted")
    return session
  }
  if (command === "harness_schedule_preview") {
    const request = args.request as { timing: HarnessTiming; referenceTimeMs: number; count: number }
    return preview(request.timing, request.referenceTimeMs, request.count)
  }
  if (command === "harness_schedule_save") {
    const request = args.request as unknown as HarnessScheduleSaveRequest, previous = schedules.get(request.id)
    if (previous ? previous.revision !== request.expectedRevision : request.expectedRevision !== null) throw new Error("Synthetic schedule changed before saving")
    const unchanged = previous && JSON.stringify(previous.definition.timing) === JSON.stringify(request.timing)
    const planned = preview(request.timing, request.referenceTimeMs, 1)
    const saved: HarnessScheduleRecord = { id: request.id, revision: previous ? previous.revision + 1 : 1, definition: { ...definition(request.title, request.timing, request.destination), prompt: request.prompt, normalizedRule: unchanged ? previous.definition.normalizedRule : planned.normalizedRule, startWhenIdle: request.startWhenIdle },
      destinationGeneration: previous ? previous.destinationGeneration + Number(JSON.stringify(previous.definition.destination) !== JSON.stringify(request.destination)) : 1, enabled: request.enabled, nextDueMs: unchanged ? previous.nextDueMs : planned.occurrences[0]?.atMs ?? null,
      lastAttemptId: previous?.lastAttemptId ?? null, activeAttemptId: previous?.activeAttemptId ?? null, floorEndMs: previous?.floorEndMs ?? null, blockedCode: null }
    schedules.set(saved.id, saved); return saved
  }
  if (command === "harness_schedule_set_enabled") { const saved = exactSchedule(args); saved.enabled = args.enabled === true; saved.revision++; return saved }
  if (command === "harness_schedule_delete") { const saved = exactSchedule(args); schedules.delete(saved.id); return { deleted: true } }
  if (command === "harness_schedule_run") {
    const request = args as unknown as HarnessManualRequest, receiptKey = `${request.id}:${request.requestId}`, duplicateId = manualReceipts.get(receiptKey)
    if (duplicateId) return { duplicate: true, runs: [runs.get(duplicateId)] }
    const saved = exactSchedule(args), captured = resolveTarget(saved), suffix = `manual-${++nextAttempt}`
    const run = occurrence(saved, suffix, Date.now(), { target: captured, trigger: { kind: "manual", request_id: request.requestId }, turn: "running", finishedAtMs: null, notification: "pending" })
    runs.set(run.key.attemptId, run); manualReceipts.set(receiptKey, run.key.attemptId); saved.lastAttemptId = run.key.attemptId; saved.activeAttemptId = run.key.attemptId
    return { duplicate: false, runs: [run] }
  }
  if (command === "harness_schedule_history") {
    const query = args.query as { automationId: string; limit: number; before: HarnessHistoryCursor | null }
    const available = [...runs.values()].filter(run => run.key.automationId === query.automationId).sort((a, b) => b.acceptedAtMs - a.acceptedAtMs || b.key.attemptId.localeCompare(a.key.attemptId))
    const filtered = query.before ? available.filter(run => run.acceptedAtMs < query.before!.acceptedAtMs || run.acceptedAtMs === query.before!.acceptedAtMs && run.key.attemptId.localeCompare(query.before!.attemptId) < 0) : available
    const items = filtered.slice(0, query.limit), last = items.at(-1)
    const page: HarnessHistoryPage = { items, next: filtered.length > items.length && last ? { acceptedAtMs: last.acceptedAtMs, attemptId: last.key.attemptId } : null, earlierRecordsUnavailable: false, earlierRecordsPruned: query.before !== null }
    return page
  }
  if (command === "harness_schedule_stop") {
    const captured = exactRun(args.key), affected = [...runs.values()].filter(run => run.runtimeOwner?.runtimeId === captured.runtimeOwner?.runtimeId && run.runtimeOwner?.hostGeneration === captured.runtimeOwner?.hostGeneration && (run.finishedAtMs === null || run.cleanup === "unconfirmed"))
    if (!affected.some(run => run.key.attemptId === captured.key.attemptId)) affected.push(captured)
    for (const run of affected) { run.cleanup = "joining"; run.stopRequestedAtMs = Date.now(); if (run.finishedAtMs === null) { run.turn = "interrupted"; run.finishedAtMs = Date.now() } }
    const result: HarnessStopResult = { attempts: affected.map(run => run.key), runtimeWide: true, cleanup: "joining", code: "synthetic_join_pending" }
    return result
  }
  throw new Error(`Unhandled synthetic command: ${command}`)
}
async function controlled(call: Call, command: Command): Promise<unknown> {
  const plan = plans.get(command)?.shift()
  try {
    const result = plan?.afterEffect ? structuredClone(dispatch(command, call.args)) : undefined
    const finish = () => plan?.afterEffect ? result : structuredClone(dispatch(command, call.args))
    if (plan?.kind === "fail") throw new Error(plan.message)
    const response = plan?.kind === "hold" ? await new Promise<unknown>((resolve, reject) => {
      call.state = "held"
      held.set(call.id, { call, release: () => { held.delete(call.id); try { resolve(finish()) } catch (error) { reject(error) } }, reject: message => { held.delete(call.id); reject(new Error(message)) } })
    }) : finish()
    call.state = "returned"; return response
  } catch (error) { call.state = "failed"; call.error = error instanceof Error ? error.message : String(error); throw error }
}
mockIPC((command, payload) => {
  const call: Call = { id: ++nextCall, command, args: structuredClone((payload ?? {}) as Record<string, unknown>), state: "pending" }
  calls.push(call)
  // The imported production navigation store reads its active chat at startup.
  // Keep that bootstrap read synthetic instead of recording a fixture error.
  if (command === "get_active_thread") { call.state = "returned"; return "synthetic-schedule-chat-thread" }
  if (["plugin:event|listen", "plugin:event|unlisten", "plugin:event|emit", "plugin:event|emit_to", "show_console", "workspace_select"].includes(command)) { call.state = "returned"; return command === "plugin:event|listen" ? 1 : null }
  const supported: Command[] = ["harness_schedule_list", "harness_schedule_preview", "harness_schedule_save", "harness_schedule_set_enabled", "harness_schedule_run", "harness_schedule_stop", "harness_schedule_history", "harness_schedule_delete", "dsh_session_list", "dsh_session_get"]
  if (!supported.includes(command as Command)) { unexpected.push(command); call.state = "failed"; throw new Error(`Unexpected Harness schedules synthetic IPC: ${command}`) }
  return controlled(call, command as Command)
})
mockWindows("main", "notch")
const requestedScene = new URLSearchParams(location.search).get("scene")
const scenes: Scene[] = ["ready", "loading", "empty", "error", "corrupt-pending"]
seed(scenes.includes(requestedScene as Scene) ? requestedScene as Scene : "ready")
const [{ HarnessSchedules }, { useHarnessWorkspace }, { useFriday }, { useWorkbench }, { useDailyWork }] = await Promise.all([
  import("../../src/surfaces/console/HarnessSchedules"), import("../../src/lib/harness-workspace"), import("../../src/lib/store"), import("../../src/lib/workbench"), import("../../src/lib/daily-work"),
])
document.documentElement.dataset.theme = "dark"
useDailyWork.setState(state => ({ preferences: { ...state.preferences, timezone: "Africa/Lagos" } }))
const rootElement = document.getElementById("root")
if (!rootElement) throw new Error("Harness schedules fixture root is missing")
const root = createRoot(rootElement)
function render() { root.render(<WorkspaceFixture key={generation} />) }
const fixture = {
  scope: "Synthetic native receipts and memory-only browser storage; production schedule components and client state. No native scheduler, provider, microphone, desktop execution or real action acceptance.",
  snapshot: () => ({ scene: currentScene, generation, calls: structuredClone(calls), unexpected: [...unexpected], held: [...held.values()].map(item => ({ id: item.call.id, command: item.call.command, args: structuredClone(item.call.args) })), schedules: structuredClone([...schedules.values()]), runs: structuredClone([...runs.values()]), sessions: structuredClone(sessions), pendingRaw: storage.getItem(pendingKey), selectedSessionId: useHarnessWorkspace.getState().selectedSessionId, tab: useFriday.getState().tab, workbench: structuredClone(useWorkbench.getState().layout) }),
  reset(scene: Scene = "ready") { for (const item of [...held.values()]) item.reject("Synthetic scene reset"); seed(scene); calls.length = 0; unexpected.length = 0; useHarnessWorkspace.getState().selectSession(null); generation++; render() },
  remount() { generation++; render() },
  holdNext(command: Command, afterEffect = false) { enqueue(command, { kind: "hold", afterEffect, message: "Synthetic response held" }) },
  failNext(command: Command, afterEffect = false, message = "Synthetic transport timeout after an uncertain response") { enqueue(command, { kind: "fail", afterEffect, message }) },
  release(id: number) { const reply = held.get(id); if (!reply) throw new Error("No held synthetic reply with this ID"); reply.release() },
  reject(id: number, message = "Synthetic transport timeout") { const reply = held.get(id); if (!reply) throw new Error("No held synthetic reply with this ID"); reply.reject(message) },
  setListError(value: boolean) { listError = value },
  changeCapturedSession() { const original = sessions.find(item => item.id === "schedule-session-original"); if (!original) throw new Error("Synthetic original session missing"); original.model = "changed-synthetic-model"; original.revision++ },
  deleteCapturedSession() { sessions = sessions.filter(item => item.id !== "schedule-session-original") },
  removeSavedSchedule(id: string) { schedules.delete(id) },
  setCleanup(attemptId: string, cleanup: HarnessCleanupState) { const run = runs.get(attemptId); if (!run) throw new Error("Synthetic attempt missing"); run.cleanup = cleanup; if (cleanup === "joined") { const saved = schedules.get(run.key.automationId); if (saved?.activeAttemptId === attemptId) saved.activeAttemptId = null } },
  setPendingRaw(value: string | null) { if (value === null) storage.removeItem(pendingKey); else storage.setItem(pendingKey, value) },
}
declare global { interface Window { harnessSchedulesFixture: typeof fixture } }
window.harnessSchedulesFixture = fixture

function WorkspaceFixture() {
  const [feedback, setFeedback] = useState("Ready for synthetic schedule checks")
  return <main className="friday-workspace harness-schedules-fixture">
    <header><h1>Harness schedules verification</h1><p>Production components with synthetic IPC and isolated memory storage. Preview dates are a fixture response, not native planner evidence.</p></header>
    <section className="harness-schedules-fixture-controls" aria-label="Synthetic fixture controls">
      {scenes.map(scene => <button type="button" className="quiet-action" key={scene} onClick={() => fixture.reset(scene)}>{scene} scene</button>)}
      <button type="button" className="quiet-action" onClick={() => { fixture.failNext("harness_schedule_run", true); setFeedback("Next manual Run will be admitted, then its response will time out") }}>Lose next Run response</button>
      <button type="button" className="quiet-action" onClick={() => { fixture.holdNext("harness_schedule_list", true); setFeedback("Next list response will keep its captured snapshot until released") }}>Hold next stale list</button>
      <button type="button" className="quiet-action" onClick={() => { fixture.failNext("harness_schedule_stop", true); setFeedback("Next Stop will affect the shared synthetic runtime, then time out") }}>Lose next Stop response</button>
      <button type="button" className="quiet-action" onClick={() => { const pending = [...held.values()][0]; if (pending) { pending.release(); setFeedback(`Released ${pending.call.command}`) } else setFeedback("No synthetic response is held") }}>Release oldest held response</button>
      <output aria-label="Synthetic fixture status">{feedback}</output>
    </section>
    <HarnessSchedules />
  </main>
}
render()
