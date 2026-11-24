import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { RequestRun } from "../../src/lib/creative/workflow-native"
import type { WebsiteAction } from "../../src/lib/website-actions"
import type { Message } from "../../src/lib/types"
import { workflowPreviewSchema } from "../../src/lib/creative/workflow-schema"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

// All execution is mocked: this fixture never starts a real website or touches user data.
const requestId = "00000000-0000-4000-8000-000000000001", runId = "chat-fixture-run", threadId = "chat-fixture-thread", projectId = "chat-fixture-project"
const raw = '[{"tool":"project.website_preview","arguments":{}}]'
const calls: { command: string; args: Record<string, unknown> }[] = []
let failLaunch = false
let record: RequestRun
const action = (): WebsiteAction => ({ requestId, runId, threadId, projectId, providerProfileId: "fixture-provider", root: "C:/Fixture website", kind: "preview", status: "approval", preview: workflowPreviewSchema.parse({ id: "chat-plan-1", run_id: runId, tier: "Red", status: "awaiting_confirm", heard: "Start website preview", diff: raw, steps: [{ description: "Start this website on this PC. Stop preview ends the server.", tier: "Red", completed: false }] }) })
const message = (): Message => ({ id: `msg-${runId}-assistant`, role: "assistant", say: "Review the full details and say confirm to continue.", show: raw, content: raw, created_at: new Date().toISOString() })
const initialRecord = (): RequestRun => ({ run: { id: runId, request_id: requestId, thread_id: threadId, project_id: projectId, provider_profile_id: "fixture-provider", utterance: "Start website preview", status: "awaiting_confirmation", created_at: Date.now(), updated_at: Date.now() }, events: [{ run_id: runId, sequence: 1, timestamp: Date.now(), step: null, status: "awaiting_confirmation", detail: { plan: action().preview } }] })
record = initialRecord()
mockIPC((command, payload) => {
  const args = (payload || {}) as Record<string, unknown>
  calls.push({ command, args })
  if (command === "get_threads") return [{ id: threadId, title: "Start website preview", updated_at: Math.floor(Date.now() / 1000) }]
  if (command === "get_active_thread") return threadId
  if (command === "get_messages") return []
  if (command === "get_run_receipt" || command === "get_daily_preferences") return null
  if (command === "workspace_snapshot") return { version: 2, projects: [], items: [], places: [], collections: [], captures: [], routines: [], resumes: [], activeId: null }
  if (command === "get_request_run") return args.requestId === requestId ? structuredClone(record) : null
  if (command === "confirm_plan") {
    const current = record.events.at(-1)?.detail.plan as { id: string } | undefined
    if (args.confirmation !== "confirm" || args.planId !== current?.id) throw new Error("Fixture refuses mismatched approval")
    record.run.status = failLaunch ? "failed" : "completed"
    record.run.updated_at += 1
    record.events.push({ run_id: runId, sequence: record.events.length + 1, timestamp: Date.now(), step: null, status: failLaunch ? "failed" : "completed", detail: failLaunch ? { error: "Install this website’s dependencies first." } : { result: { tool: "project.website_preview", state: "ready", request_id: requestId, run_id: runId, project_id: projectId, project_root: "C:/Fixture website", preview_id: "fixture-preview", url: "http://127.0.0.1:4567" } } })
    return null
  }
  if (command === "cancel_request") {
    if (args.requestId !== requestId) throw new Error("Fixture refuses mismatched cancellation")
    record.run.status = "cancelled"; record.run.updated_at += 1
    record.events.push({ run_id: runId, sequence: record.events.length + 1, timestamp: Date.now(), step: null, status: "cancelled", detail: { message: "The preview request was cancelled." } })
    return null
  }
  if (["workspace_import", "workspace_import_daily", "set_active_thread", "create_thread"].includes(command)) return null
  throw new Error(`Unexpected chat approval fixture IPC: ${command}`)
}, { shouldMockEvents: true })
const [{ ChatTab }, { useFriday }, { useDailyWork }, { useProjects }, { useWebsiteActions }] = await Promise.all([
  import("../../src/surfaces/console/ChatTab"), import("../../src/lib/store"), import("../../src/lib/daily-work"), import("../../src/lib/projects"), import("../../src/lib/website-actions"),
])
function setMessages(messages: Message[]) {
  useFriday.setState({ activeThreadId: threadId, threads: [{ id: threadId, title: "Start website preview", messages, updated_at: new Date().toISOString() }], orb: "idle", chatHistoryOpen: false })
}
function reset() {
  calls.length = 0; failLaunch = false; record = initialRecord()
  useWebsiteActions.setState({ actions: [action()], busy: [], storageError: null, saveError: null })
  setMessages([message()])
}
useDailyWork.setState({ ready: true, launchReady: true, error: null })
useProjects.setState({ ready: true })
reset()
const fixture = {
  reset, get calls() { return calls }, get action() { return useWebsiteActions.getState().actions[0] },
  failNextLaunch() { failLaunch = true },
  changeSelectedProject() { useProjects.setState({ activeId: "other-project" }) },
  replaceNativePlan() { record.events[0].detail.plan = { ...action().preview, id: "chat-plan-2", diff: '[{"tool":"project.website_preview","arguments":{"updated":true}}]' } },
  removeSavedAction() { useWebsiteActions.setState({ actions: [] }); setMessages([message()]) },
  showOrdinaryJson() { useWebsiteActions.setState({ actions: [] }); setMessages([{ ...message(), id: "ordinary-example", say: "Here is the JSON example.", show: '{"tool":"project.website_preview","arguments":{},"example":true}' }]) },
  showFileDiff() { useWebsiteActions.setState({ actions: [] }); setMessages([{ ...message(), pendingPlan: { ...action().preview!, steps: [{ description: "Update the selected file.", completed: false, tier: "Red" }], current_step_index: 0, undoable: true, diff: "--- before\n+++ after\n-old\n+new" }, show: "--- before\n+++ after\n-old\n+new" }]) },
}
declare global { interface Window { chatApprovalFixture: typeof fixture } }
window.chatApprovalFixture = fixture
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><div className="friday-workspace h-screen flex flex-col"><ChatTab /></div></QueryClientProvider>)
