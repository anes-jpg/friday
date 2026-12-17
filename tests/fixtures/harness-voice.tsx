import { useState } from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks"
import type { DshPromptTurn, DshSession, DshStatus } from "../../src/lib/dsh-harness"
import type { DshHostAction } from "../../src/lib/dsh-host-actions"
import { dshGoalSessionIdentity, dshGoalViewIdentity } from "../../src/lib/dsh-goals"
import type { NotchStatePayload } from "../../src/components/hud/NotchBar"
import type { NotchAction } from "../../src/lib/notch-bridge"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/frosted-shell.css"
import "../../src/styles/frosted-chat.css"
import "../../src/styles/notch-bar.css"

// All native receipts and event transport below are synthetic. Production stores,
// recording ownership, dispatch, review, result rendering and undo are unmodified.
const mirror = new URLSearchParams(location.search).get("surface") === "notch"
const calls: Array<{ command: string; args: Record<string, unknown> }> = []
const unexpected: string[] = []
const voiceErrors: string[] = []
const configurations: Record<string, unknown>[] = []
const listeners = new Map<string, Set<number>>()
const dispatches: Array<{ text: string; recordingId: string; status: "pending" | "accepted" | "refused" }> = []
const baseTime = Date.now()
const sessionA: DshSession = { id: "voice-session-a", sdkSessionId: "voice-sdk-a", projectId: "voice-project-a", root: "C:/synthetic/original", profile: "sdk", provider: "voice-provider-a", model: "exact-fixture-model", name: "Original fixture work", status: "running", createdAt: baseTime, updatedAt: baseTime, revision: 1 }
const sessionB: DshSession = { ...sessionA, id: "voice-session-b", sdkSessionId: "voice-sdk-b", projectId: "voice-project-b", root: "C:/synthetic/other", provider: "voice-provider-b", name: "Other fixture work" }
const sessions = { a: sessionA, b: sessionB }
type SessionKey = keyof typeof sessions
const runtimeFor = (session: DshSession): DshStatus => ({ runtimeId: `runtime-${session.id}`, providerId: session.provider, model: session.model, running: true, initialized: true, profile: session.profile, cwd: session.root, pendingRequests: 0, diagnostics: [], eventCount: 0 })
let selected: SessionKey = "a"
let runtime = runtimeFor(sessionA)
let nextTurn = 0
let microphoneOpen = false
let hold: "turn" | "session" | "confirm" | null = null
let held: { kind: string; resolve: () => void } | null = null
const turns = new Map<string, { sessionId: string; projectId: string | null; turn: DshPromptTurn }>()
const actions: DshHostAction[] = []
const fullResponse = "Saved the reviewed outline. It is ready to inspect.\nC:/synthetic/original/outline.md\n<script>window.harnessVoiceInjected=true</script>"
window.addEventListener("friday:voice-error", event => { if (event instanceof CustomEvent && typeof event.detail === "string") voiceErrors.push(event.detail) })

function send(event: string, payload: unknown) {
  const internals = (window as unknown as { __TAURI_INTERNALS__: { runCallback: (id: number, value: unknown) => void } }).__TAURI_INTERNALS__
  for (const id of listeners.get(event) ?? []) internals.runCallback(id, { event, id, payload })
}
function sessionFor(args: Record<string, unknown>): DshSession {
  const session = Object.values(sessions).find(value => value.id === args.sessionId && value.projectId === args.projectId)
  if (!session) throw new Error("Synthetic IPC refused a different saved-session owner")
  return session
}
function latestTurn(key: SessionKey) {
  const record = [...turns.values()].filter(value => value.sessionId === sessions[key].id).at(-1)
  if (!record) throw new Error("Deliver synthetic final words before advancing a turn")
  return record
}
function actionFor(args: Record<string, unknown>) {
  const action = actions.find(value => value.id === args.actionId && value.sessionId === args.sessionId && value.projectId === args.projectId)
  if (!action) throw new Error("Synthetic IPC refused a different action owner")
  return action
}
function maybeHold<T>(kind: NonNullable<typeof hold>, finish: () => T): T | Promise<T> {
  if (hold !== kind) return finish()
  hold = null
  return new Promise<T>((resolve, reject) => { held = { kind, resolve: () => { held = null; try { resolve(finish()) } catch (error) { reject(error) } } } })
}
function reviewedAction(key: SessionKey): DshHostAction {
  const session = sessions[key], record = latestTurn(key)
  const callId = `write-${record.turn.id}`, runId = `run-${record.turn.id}`
  return { id: `action-${record.turn.id}`, runtimeId: record.turn.runtimeId, sessionId: session.id, sdkSessionId: session.sdkSessionId,
    callId, requestId: `request-${callId}`, threadId: `thread-${session.id}`, projectId: session.projectId, root: session.root || "", providerProfileId: session.provider,
    providerFingerprint: "synthetic-no-provider-traffic", tool: "fs.write", args: { path: `${session.root}/outline.md`, text: "Reviewed outline\n<script>window.harnessVoiceInjected=true</script>" },
    status: "awaiting_review", runId, plan: { id: `plan-${record.turn.id}`, run_id: runId, expires_at: Date.now() + 120_000, heard: "Save my reviewed outline", steps: [{ description: "Save the exact reviewed outline", tier: "Red", completed: false }],
      current_step_index: 0, diff: "-Original outline\n+Reviewed outline\n+<script>window.harnessVoiceInjected=true</script>", filename: `${session.root}/outline.md`, tier: "Red", status: "awaiting_confirm", result_summary: null, undoable: true, pending_tools: [] },
    result: null, error: null, createdAt: Date.now(), updatedAt: Date.now() }
}

mockIPC((command, payload) => {
  const args = (payload ?? {}) as Record<string, unknown>
  calls.push({ command, args: structuredClone(args) })
  if (command === "plugin:event|listen") {
    const event = String(args.event), id = Number(args.handler), registered = listeners.get(event) ?? new Set<number>()
    registered.add(id); listeners.set(event, registered); return id
  }
  if (command === "plugin:event|unlisten") { listeners.get(String(args.event))?.delete(Number(args.eventId)); return null }
  if (command === "plugin:event|emit") { send(String(args.event), args.payload); return null }
  if (command === "plugin:event|emit_to") return null
  if (command === "configure_notch") { configurations.push(structuredClone(args.input as Record<string, unknown>)); return null }
  if (["get_active_thread", "show_console", "piper_stop", "workspace_select"].includes(command)) return null
  if (command === "get_speech_status") return { status: microphoneOpen ? "ready" : "disabled", error: null, rms: 0, partial_available: true, startup_ms: 0, metrics: null, generation: 1 }
  if (command === "start_mic_capture") { if (typeof args.recordingId !== "string") throw new Error("Synthetic recording requires its own token"); microphoneOpen = true; return null }
  if (command === "finish_mic_capture") { microphoneOpen = false; return null }
  if (command === "piper_prepare") return "synthetic-speech-receipt"
  if (command === "piper_speak") return { success: true, text: args.text, sample_count: 1, sample_rate: 22050, duration_ms: 0, style: args.style }
  if (command === "dsh_status") return structuredClone(runtime)
  if (command === "dsh_goal_snapshot") { const session = sessionFor(args); return { sessionId: session.id, projectId: session.projectId, goal: null, run: null, stale: false, reconcileRequired: false, updatedAt: baseTime } }
  if (command === "dsh_team_snapshot") { const session = sessionFor(args); return { sessionId: session.id, projectId: session.projectId, runtimeId: runtime.runtimeId, runtimeGeneration: `generation-${runtime.runtimeId}`, revision: 1, enabled: false, tasks: [], offset: args.offset, limit: args.limit, total: 0, updatedAt: baseTime, stale: false, reconcileRequired: false } }
  if (command === "dsh_session_get") { const session = sessionFor(args); return maybeHold("session", () => structuredClone(session)) }
  if (command === "dsh_session_prompt") {
    const session = sessionFor(args), expected = runtimeFor(session)
    if (runtime.runtimeId !== expected.runtimeId || args.expectedRuntimeId !== expected.runtimeId) throw new Error("Synthetic IPC refused another runtime generation")
    const id = `voice-turn-${++nextTurn}`, messageId = `voice-message-${nextTurn}`
    const turn: DshPromptTurn = { id, runtimeId: expected.runtimeId!, sdkSessionId: session.sdkSessionId, messageId, turn: nextTurn, status: "running", reason: null, response: "", callIds: [] }
    turns.set(id, { sessionId: session.id, projectId: session.projectId, turn })
    return { messageId, fridayTurnId: id, runtimeId: turn.runtimeId }
  }
  if (command === "dsh_session_turn") {
    const record = turns.get(String(args.turnId)); sessionFor(args)
    if (!record || record.sessionId !== args.sessionId || record.projectId !== args.projectId || record.turn.runtimeId !== args.runtimeId) throw new Error("Synthetic IPC refused another prompt's receipt")
    return maybeHold("turn", () => structuredClone(record.turn))
  }
  if (command === "dsh_host_actions_list") { sessionFor(args); return structuredClone(actions.filter(value => value.sessionId === args.sessionId && value.projectId === args.projectId)) }
  if (command === "dsh_host_action_confirm") {
    const action = actionFor(args)
    return maybeHold("confirm", () => {
      if (action.status !== "awaiting_review" || !action.plan || action.runtimeId !== args.runtimeId || action.plan.id !== args.planId || args.explicitRed !== true || runtime.runtimeId !== action.runtimeId) throw new Error("Synthetic IPC refused an unreviewed exact native plan")
      action.status = "completed"; action.plan.status = "done"
      action.result = { receipt_id: `receipt-${action.id}`, undoable: true, tool_name: action.tool, output: { saved: action.plan.filename }, duration_ms: 1, tier: "Red", allowed: true, args: structuredClone(action.args) }
      const record = turns.get(action.callId.replace(/^write-/, ""))!
      record.turn = { ...record.turn, status: "completed", response: fullResponse, reason: "completed" }
      return structuredClone(action)
    })
  }
  if (command === "dsh_host_action_undo") {
    const action = actionFor(args)
    if (action.status !== "completed" || !action.result?.undoable || args.receiptId !== action.result.receipt_id) throw new Error("Synthetic IPC refused a different inverse receipt")
    action.result.undoable = false
    return "Restored the synthetic outline using its exact receipt."
  }
  if (command === "dsh_stop") return null
  unexpected.push(command)
  throw new Error(`Unexpected Harness voice synthetic IPC: ${command}`)
})
mockWindows(mirror ? "notch" : "main", mirror ? "main" : "notch")
localStorage.setItem("friday_earcon_enabled", "false")
const [{ VoiceContract }, { NotchBar }, { useFriday }, { useHarnessWorkspace }, { useProjects, projectFromDraft, emptyProjectDraft }, { useDailyWork }, { useSettings, defaultSettings }, events, { applyNotchAction }, { applyMotionPreference }] = await Promise.all([
  import("../../src/components/voice/VoiceContract"), import("../../src/components/hud/NotchBar"), import("../../src/lib/store"), import("../../src/lib/harness-workspace"),
  import("../../src/lib/projects"), import("../../src/lib/daily-work"), import("../../src/lib/settings"), import("../../src/lib/voice-events"), import("../../src/lib/notch-bridge"), import("../../src/lib/motion-preference"),
])
const settings = defaultSettings()
settings.notch.hideDelayMs = 30_000
settings.appearance.motion = "system"
useSettings.setState({ saved: settings, draft: structuredClone(settings), loaded: true })
applyMotionPreference(settings.appearance)
useFriday.setState({ orb: "idle", mode: "command", micMuted: false, activeThreadId: null, voiceRecording: null, utteranceOwner: null, chatWork: null,
  utterance: { heard: "", partial: "", plan: [], doing: null, awaiting: null, result: null } })
useDailyWork.setState({ ready: true, captureOpen: false, contextProjectId: sessionA.projectId ?? undefined, selectedSourceIds: [], selectedTaskId: undefined })
useProjects.setState({ projects: Object.values(sessions).map(session => ({ ...projectFromDraft({ ...emptyProjectDraft, name: session.name, rootPath: session.root || "", providerId: session.provider }), id: session.projectId! })), items: [], activeId: sessionA.projectId, ready: true, loadError: null })
useHarnessWorkspace.setState({ selectedSessionId: null, voiceTurn: null, voiceTarget: null })
document.documentElement.dataset.theme = "dark"

function selectTarget(key: SessionKey) {
  selected = key; runtime = runtimeFor(sessions[key])
  useHarnessWorkspace.getState().selectSession(sessions[key].id)
  useHarnessWorkspace.getState().setVoiceTarget(sessions[key], runtime, { sessionKey: dshGoalSessionIdentity(sessions[key]), viewKey: dshGoalViewIdentity(sessions[key], runtime), capturedAt: Date.now(), runtimeId: runtime.runtimeId!, runtimeGeneration: `generation-${runtime.runtimeId}`, kind: "independent", owner: null, reason: "Synthetic independent fixture destination." })
}
if (!mirror) selectTarget("a")
async function beginRecording() {
  await useFriday.getState().startVoiceCapture()
  return useFriday.getState().voiceRecording!.id
}
async function dispatch(text: string) {
  const recording = useFriday.getState().voiceRecording
  if (!recording) throw new Error("Start an explicitly synthetic recording first")
  const item: (typeof dispatches)[number] = { text, recordingId: recording.id, status: "pending" }
  dispatches.push(item)
  const accepted = await events.acceptVoiceCommand({ recordingId: recording.id, text })
  item.status = accepted ? "accepted" : "refused"
  events.acceptVoiceState({ recordingId: recording.id, status: "disabled", error: null, rms: 0, metrics: null })
  return accepted
}
const fixture = {
  scope: "Synthetic IPC and ASR receipts; production frontend dispatch/stores/components. No physical microphone, provider or native filesystem execution.",
  snapshot: () => ({ calls: structuredClone(calls), unexpected: [...unexpected], voiceErrors: [...voiceErrors], dispatches: structuredClone(dispatches), configurations: structuredClone(configurations), held: held?.kind ?? null,
    selected, runtime: structuredClone(runtime), actions: structuredClone(actions), turns: [...turns.values()].map(value => structuredClone(value)),
    recording: structuredClone(useFriday.getState().voiceRecording), owner: structuredClone(useFriday.getState().utteranceOwner), utterance: structuredClone(useFriday.getState().utterance), orb: useFriday.getState().orb,
    selectedSessionId: useHarnessWorkspace.getState().selectedSessionId, voiceTurn: structuredClone(useHarnessWorkspace.getState().voiceTurn), listeners: [...listeners.keys()] }),
  selectTarget, beginRecording, dispatch,
  partial(text: string) { const recording = useFriday.getState().voiceRecording; return recording ? events.acceptVoicePartial({ recordingId: recording.id, text }) : false },
  finishRecording: () => useFriday.getState().stopVoiceCapture(),
  review(key: SessionKey = selected) {
    const record = latestTurn(key), action = reviewedAction(key)
    actions.push(action); record.turn = { ...record.turn, callIds: [action.callId] }
  },
  holdNext(kind: NonNullable<typeof hold>) { if (held || hold) throw new Error("A synthetic IPC gate is already owned"); hold = kind },
  release() { if (!held) throw new Error("No synthetic IPC gate is pending"); held.resolve() },
  changePendingPreview() { const action = actions.find(value => value.status === "awaiting_review"); if (!action?.plan) throw new Error("No pending synthetic preview"); action.plan.diff = "-Reviewed outline\n+Changed while checking"; action.args = { path: "C:/synthetic/original/unreviewed.md", text: "Unreviewed replacement" } },
  complete(key: SessionKey, response = "Other fixture work is ready.") { const record = latestTurn(key); record.turn = { ...record.turn, status: "completed", reason: "completed", response } },
  disconnect() { runtime = { ...runtime, runtimeId: null, running: false, initialized: false } },
  notchSnapshot(): NotchStatePayload { const state = useFriday.getState(); return structuredClone({ orb: state.orb, micMuted: state.micMuted, chatWork: state.chatWork?.label || null, utterance: state.utterance,
    utteranceOwner: state.utteranceOwner, paletteOpen: state.paletteOpen, notch: useSettings.getState().saved.notch }) },
  deliverNotch(snapshot: NotchStatePayload) { send("friday:notch-state", structuredClone(snapshot)) },
  pointer(inside: boolean) { send("friday:notch-pointer", { inside }) },
  applyNavigation(action: NotchAction) { return applyNotchAction(action) },
}
declare global { interface Window { harnessVoiceFixture: typeof fixture; harnessVoiceInjected?: boolean } }
window.harnessVoiceFixture = fixture

function WorkspaceFixture() {
  const [text, setText] = useState("Save my reviewed outline"), [feedback, setFeedback] = useState("No synthetic words delivered")
  return <main className="friday-workspace min-h-screen w-full flex-col gap-6 p-6">
    <header className="space-y-2"><h1 className="text-xl font-semibold">Harness voice verification</h1><p role="note">Synthetic IPC only. No real microphone, audible speech, provider request, file write or desktop window is used.</p></header>
    <section aria-label="Synthetic recording controls" className="flex flex-wrap items-center gap-3">
      <button type="button" className="quiet-action" onClick={() => selectTarget("a")}>Select original synthetic destination</button>
      <button type="button" className="quiet-action" onClick={() => selectTarget("b")}>Select other synthetic destination</button>
      <button type="button" className="quiet-action" onClick={() => void beginRecording().then(id => setFeedback(`Synthetic recording ${id}`))}>Start synthetic recording</button>
      <button type="button" className="quiet-action" onClick={() => void useFriday.getState().stopVoiceCapture()}>Release synthetic recording</button>
      <label className="flex min-w-0 flex-col gap-2">Synthetic final transcript<input aria-label="Synthetic final transcript" className="rounded-xl border p-2" value={text} onChange={event => { setText(event.target.value); fixture.partial(event.target.value) }}/></label>
      <button type="button" className="quiet-action" onClick={() => void dispatch(text).then(accepted => setFeedback(accepted ? "Synthetic words accepted" : "Synthetic words refused"))}>Deliver synthetic words</button>
      <button type="button" className="quiet-action" onClick={() => fixture.review()}>Publish synthetic Red review</button>
      <output aria-label="Synthetic fixture status">{feedback}</output>
    </section>
    <section aria-label="Production Harness voice contract" className="w-full min-w-0 max-w-3xl"><VoiceContract expanded /></section>
  </main>
}
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}>{mirror ? <div className="friday-notch-window"><NotchBar /></div> : <WorkspaceFixture />}</QueryClientProvider>)
