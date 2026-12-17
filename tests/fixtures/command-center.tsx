import React from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { WorkspaceProject, ProjectItem } from "../../src/lib/projects"
import type { RunRecord } from "../../src/lib/workspace-native"
import { AtmosphericField } from "../../src/components/layout/AtmosphericField"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/frosted-shell.css"
import "../../src/styles/frosted-chat.css"
import "../../src/styles/frosted-workspaces.css"

const calls: Array<{ command: string; args: Record<string, unknown> }> = []
let runs: RunRecord[] = []
let holdResponse = false, releaseResponse: (() => void) | undefined, responsePending = false
let holdReceipt = false, releaseReceipt: (() => void) | undefined, receiptPending = false
let receipt: string | null = "receipt-owned"
let createCount = 0, historyFailure = false
mockIPC(async (command, payload) => {
  const args = (payload || {}) as Record<string, unknown>
  calls.push({ command, args })
  if (command === "workspace_snapshot") {
    const { projects, items, activeId } = useProjects.getState()
    return { version: 4, projects, items, activeId, places: [], collections: [], captures: [], routines: [], resumes: [] }
  }
  if (["workspace_import", "workspace_import_daily", "workspace_save", "get_daily_preferences", "create_thread"].includes(command)) return null
  if (command === "get_run_history") { if (historyFailure) throw new Error("Fixture run history unavailable"); return runs }
  if (command === "get_run_receipt") {
    if (holdReceipt) { holdReceipt = false; receiptPending = true; await new Promise<void>(resolve => { releaseReceipt = resolve }); receiptPending = false }
    return args.runId === "run-owned" ? receipt : null
  }
  if (command === "undo_action") { if (args.receiptId !== receipt) throw new Error("Wrong fixture receipt"); receipt = null; return "File action undone" }
  if (command === "submit_utterance") {
    if (holdResponse) { holdResponse = false; responsePending = true; await new Promise<void>(resolve => { releaseResponse = resolve }); responsePending = false }
    return { run_id: "run-new", say: "The draft is ready for your review.", show: "## Client summary\n\nThe supplied details are organized and ready for review. No message was sent.", model: "fixture-model", tokens: 0, tool_calls: [] }
  }
  if (command === "get_speech_status") return { status: "stopped", error: null, rms: 0, partial_available: true, startup_ms: null, metrics: null, generation: 1 }
  if (command === "piper_prepare") return "fixture-speech-ticket"
  if (command === "piper_speak") return { success: true, text: args.text, sample_count: 20, sample_rate: 22050, duration_ms: 1, style: "calm" }
  if (command === "get_facts" || command === "get_messages" || command === "get_thread_tool_history" || command === "get_threads") return []
  if (["get_active_thread", "set_active_thread", "workspace_select", "add_message", "rename_thread", "piper_stop", "barge_in", "cancel_run", "start_mic_capture", "finish_mic_capture"].includes(command)) return null
  throw new Error(`Unexpected command center fixture command: ${command}`)
})
localStorage.setItem("friday_earcon_enabled", "false")
const [{ CommandCenter }, { useProjects }, { useDailyWork }, { useFriday }, { useSettings, defaultSettings }, { useWorkbench, emptyWorkbench }] = await Promise.all([
  import("../../src/surfaces/console/CommandCenter"), import("../../src/lib/projects"), import("../../src/lib/daily-work"), import("../../src/lib/store"), import("../../src/lib/settings"), import("../../src/lib/workbench"),
])
const stamp = "2026-11-16T12:00:00Z"
const project: WorkspaceProject = { id: "home-project-a", name: "Atelier Atlas · أطلس", directive: "Prepare a useful Arabic and French client handoff from the owner's supplied brand and business facts.", rootPath: "C:/Projects/Atlas", kind: "design", status: "active", tags: [], instructions: "", responseLanguage: "auto", contextLinks: [], providerId: "", expanded: false, threadId: "home-thread-a", created_at: stamp, updated_at: stamp }
const other: WorkspaceProject = { ...project, id: "home-project-b", name: "Maison Noura", threadId: "home-thread-b", rootPath: "C:/Projects/Noura" }
const items: ProjectItem[] = [{ id: "home-source-other", projectId: other.id, title: "Other client source", type: "note", status: "todo", description: "These facts belong to the other workspace." }, { id: "home-task-other", projectId: other.id, title: "Other client task", type: "task", status: "todo" }, { id: "home-done-note", projectId: project.id, title: "Approved client contact notes", description: "The owner confirmed the supplied contact details and requested French and Arabic copy.", type: "note", status: "done" }]
const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } })
function seed(empty = false) {
  receipt = "receipt-owned"; historyFailure = false
  useWorkbench.setState({ ...emptyWorkbench(), storageError: null })
  useProjects.setState({ projects: empty ? [] : [project, other], items: empty ? [] : items, activeId: empty ? null : project.id, ready: true, loadError: null })
  useDailyWork.setState({ ready: true, error: null, captures: [], routines: [], resumes: [], selectedSourceIds: ["home-source-other"], selectedTaskId: "home-task-other", contextProjectId: other.id })
  const settings = defaultSettings(); useSettings.setState({ saved: settings, draft: settings, loaded: true })
  useFriday.setState({ tab: "home", theme: "dark", activeThreadId: "home-thread-a", activeModelId: "primary", orb: "idle", utteranceOwner: null, chatWork: null, utterance: { heard: "", partial: "", plan: [], doing: null, result: null, awaiting: null }, threads: [
    { id: "home-thread-a", title: "Atlas client handoff", messages: empty ? [] : [{ id: "msg-run-owned-assistant", role: "assistant", content: "The supplied brief is ready for review.", say: "The brief is ready for review.", show: "## Reviewed client brief\n\nThe supplied services and original artwork are grouped for the next step.", created_at: stamp, runId: "run-owned", projectId: project.id }] },
    { id: "home-thread-b", title: "Noura project notes", messages: [] },
  ] })
  runs = empty ? [] : [
    { id: "run-live", request_id: "request-live", thread_id: "home-thread-a", project_id: project.id, provider_profile_id: "primary", utterance: "Compare the owner's supplied website requirements", status: "running", created_at: Date.now() - 10_000, updated_at: Date.now() },
    { id: "run-waiting", request_id: "request-waiting", thread_id: "home-thread-b", project_id: other.id, provider_profile_id: "primary", utterance: "Save the revised project file after reviewing the exact diff", status: "awaiting_confirmation", created_at: Date.now() - 20_000, updated_at: Date.now() - 5_000 },
    { id: "run-owned", request_id: "request-owned", thread_id: "home-thread-a", project_id: project.id, provider_profile_id: "primary", utterance: "Prepare the client brief from verified facts", status: "completed", created_at: Date.now() - 30_000, updated_at: Date.now() - 25_000 },
    { id: "run-failed", request_id: "request-failed", thread_id: "home-thread-a", project_id: project.id, provider_profile_id: "primary", utterance: "An unfinished request must not appear as a completed output", status: "failed", created_at: Date.now() - 40_000, updated_at: Date.now() - 35_000 },
  ]
  void client.invalidateQueries({ queryKey: ["run-history", "command-center"] })
}
function completedTurn() {
  useFriday.setState({ activeThreadId: "home-thread-a", orb: "idle", utteranceOwner: { threadId: "home-thread-a", projectId: project.id, runId: "run-owned", messageId: "msg-run-owned-assistant", requestId: "request-owned", sourceIds: [] }, utterance: { heard: "Prepare the client brief from verified facts", partial: "", plan: [{ id: "plan-owned", label: "Organize supplied client facts", status: "done", tier: "green" }], doing: null, result: { say: "The brief is ready for review.", show: "The supplied facts are grouped.", delivery: { emotion: "focused", pace: 1, energy: .5, pause_before_ms: 0, emphasis: [] } }, awaiting: null } })
}
function runningTurn() {
  useFriday.setState({ activeThreadId: "home-thread-a", orb: "thinking", chatWork: { threadId: "home-thread-a", label: "Preparing the reviewed client handoff" }, utteranceOwner: { threadId: "home-thread-a", projectId: project.id, runId: "run-live", requestId: "request-live", sourceIds: [] }, utterance: { heard: "Prepare the client handoff from the supplied facts", partial: "", plan: [{ id: "read-facts", label: "Read the supplied business facts", status: "done", tier: "green" }, { id: "organize-facts", label: "Organize the client handoff", status: "active", tier: "green" }, { id: "review-output", label: "Review the prepared output", status: "waiting", tier: "amber" }], doing: 1, result: null, awaiting: null } })
}
function populateWorkspace() {
  useWorkbench.getState().open({ id: "home-file-a", title: "Atlas reviewed brief.md", projectId: project.id, path: "C:/Projects/Atlas/brief.md", kind: "markdown", content: "Reviewed brief", pane: "main", readOnly: false })
  useWorkbench.getState().open({ id: "home-file-b", title: "Noura delivery notes.md", projectId: other.id, path: "C:/Projects/Noura/notes.md", kind: "markdown", content: "Draft delivery notes", saved: "Original delivery notes", pane: "side", readOnly: false })
  useWorkbench.getState().open({ id: "home-file-personal", title: "Personal work plan.md", kind: "markdown", content: "Personal plan", pane: "main", readOnly: false })
  useWorkbench.getState().saveSnapshot("Atlas review layout", project.id, project.rootPath || null)
}
seed()
const fixture = { calls, seed, completedTurn, get owner() { return useFriday.getState().utteranceOwner }, setTheme(theme: "dark" | "bright") { useFriday.getState().setTheme(theme) }, get createCount() { return createCount }, get responsePending() { return responsePending }, get receiptPending() { return receiptPending }, holdResponse() { holdResponse = true }, releaseResponse() { releaseResponse?.() }, holdReceipt() { holdReceipt = true }, releaseReceipt() { releaseReceipt?.() }, changeSelection() { useProjects.setState({ activeId: other.id }); useFriday.setState({ activeThreadId: "home-thread-b", activeModelId: "different-provider" }); useDailyWork.setState({ contextProjectId: other.id, selectedSourceIds: ["home-source-other"], selectedTaskId: "home-task-other" }) }, changeOwner() { useFriday.setState({ utteranceOwner: { threadId: "home-thread-b", projectId: other.id, runId: "different-run", messageId: "different-message", sourceIds: [] } }) }, listeningText() { useFriday.getState().setPartial("Prepare the original brand artwork") }, finishListening() { useFriday.setState({ orb: "idle" }) }, async unavailableHistory() { historyFailure = true; await client.invalidateQueries({ queryKey: ["run-history", "command-center"] }) }, waitingTurn() {
  useFriday.setState(state => ({ activeThreadId: "home-thread-a", orb: "idle", utteranceOwner: { threadId: "home-thread-a", projectId: project.id, messageId: "pending-owned", runId: "pending-run", sourceIds: [] }, utterance: { heard: "Write the revised file", partial: "", plan: [{ id: "pending-step", label: "Review the exact file change", tier: "red", status: "waiting" }], doing: null, awaiting: { tier: "red", preview: "Review and confirm the change." }, result: { say: "Review and confirm the change.", delivery: { emotion: "focused", pace: 1, energy: .5, pause_before_ms: 0, emphasis: [] } } }, threads: state.threads.map(record => record.id === "home-thread-a" ? { ...record, messages: [...record.messages, { id: "pending-owned", role: "assistant", content: "Review the exact diff", show: "Review the exact diff", created_at: stamp, pendingPlan: { id: "pending-plan", run_id: "pending-run", heard: "Write the revised file", steps: [{ description: "Write the reviewed file", tier: "red", completed: false }], current_step_index: 0, tier: "red", status: "awaiting_confirm", undoable: false } }] } : record) }))
} }
const commandCenterFixture = Object.assign(fixture, { runningTurn, populateWorkspace,
  startShortcut: () => useFriday.getState().startVoiceCapture(),
  orphanWorkspace: () => useProjects.setState({ activeId: "removed-project" }),
  archiveWorkspace: () => useProjects.setState({ projects: [{ ...project, status: "archived" }, other], activeId: project.id }),
  openFreshProject: () => useProjects.setState({ projects: [project, other, { ...project, name: "Fresh project", id: "home-fresh", threadId: undefined }], activeId: "home-fresh" }),
  workspaceSelection: () => ({ mainId: useWorkbench.getState().mainId, sideId: useWorkbench.getState().sideId, projectId: useProjects.getState().activeId, tab: useFriday.getState().tab }) })
declare global { interface Window { commandCenterFixture: typeof commandCenterFixture } }
window.commandCenterFixture = commandCenterFixture
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}><main className="friday-workspace"><AtmosphericField className="workspace-atmosphere" /><div className="workspace-body"><CommandCenter onCreateProject={() => { createCount++ }} /></div></main></QueryClientProvider>)
