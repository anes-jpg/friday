import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { RunRecovery } from "../../src/lib/run-recovery"
import "../../src/styles/theme.css"
import "../../src/styles/frosted-shell.css"
import "../../src/styles/run-recovery.css"

const calls: Array<{ command: string; args: Record<string, unknown> }> = []
let revision = 0
const snapshot: RunRecovery = {
  run: { id: "original-run", request_id: "original-request", thread_id: "original-thread", project_id: "original-project", provider_profile_id: "original-provider", utterance: "Finish the client launch notes and retain the files already written.", status: "interrupted", created_at: Date.now() - 600_000, updated_at: Date.now() - 300_000 },
  actions: [{ id: "written-action", tool: "fs.write", args: { path: "C:/Projects/Original/launch-notes.md", content: "Original saved notes" }, tier: "Red", status: "interrupted", outcome: null, reconcileRequired: true, startedAt: Date.now() - 500_000,
    verification: { state: "matches_after", message: "The current file exactly matches the recorded result. This write will not be replayed.", receiptId: "original-receipt", path: "C:/Projects/Original/launch-notes.md" } }],
  events: [], fingerprint: "a".repeat(64), canContinue: false, blockedReason: "Reconcile the recorded in-flight outcomes before continuing.", continuationRunId: null,
}
let finish: ((value: unknown) => void) | null = null
let store: typeof import("../../src/lib/store") | undefined
let projects: unknown[] = []
mockIPC((command, raw) => {
  const args = (raw || {}) as Record<string, unknown>
  calls.push({ command, args })
  if (command === "inspect_run_recovery") return structuredClone(snapshot)
  if (command === "reconcile_run_action") {
    if (args.expectedFingerprint !== snapshot.fingerprint) throw new Error("The progress or file changed. Inspect it again before reconciliation.")
    if (args.runId !== snapshot.run.id || args.actionId !== snapshot.actions[0].id) throw new Error("Wrong recovery ownership")
    snapshot.actions[0].reconcileRequired = false; snapshot.actions[0].status = "completed"; snapshot.canContinue = true; snapshot.blockedReason = null
    snapshot.fingerprint = "b".repeat(64)
    return structuredClone(snapshot)
  }
  if (command === "continue_recovered_run") {
    if (args.runId !== snapshot.run.id || args.expectedFingerprint !== snapshot.fingerprint || !snapshot.canContinue || snapshot.continuationRunId) throw new Error("Progress changed or a continuation already exists")
    snapshot.canContinue = false; snapshot.continuationRunId = "fresh-run"; snapshot.blockedReason = "A continuation was already created. Open that run instead of starting it twice."
    store?.acceptRunEvent({ run_id: "fresh-run", sequence: 1, timestamp: Date.now(), step: null, status: "queued", detail: { request_id: args.requestId } })
    return new Promise(resolve => { finish = resolve })
  }
  if (command === "workspace_snapshot") return { version: 1, projects, items: [], activeId: "original-project", places: [], collections: [], captures: [], routines: [], resumes: [] }
  if (command === "get_active_thread") return null
  if (command === "get_messages" || command === "get_thread_tool_history" || command === "get_run_history") return []
  if (["set_active_thread", "workspace_import_daily", "get_daily_preferences", "barge_in", "cancel_run", "cancel_request", "piper_stop"].includes(command)) return null
  throw new Error(`Unexpected recovery fixture command: ${command}`)
})
localStorage.setItem("friday_earcon_enabled", "false")
const [{ RunRecoveryPanel }, loadedStore, { useProjects, projectFromDraft, emptyProjectDraft }, { useDailyWork }] = await Promise.all([
  import("../../src/components/work/RunRecoveryPanel"), import("../../src/lib/store"), import("../../src/lib/projects"), import("../../src/lib/daily-work"),
])
store = loadedStore
projects = [{ ...projectFromDraft({ ...emptyProjectDraft, name: "Original client" }), id: "original-project" }]
useProjects.setState({ projects: projects as ReturnType<typeof projectFromDraft>[], items: [], ready: true, loadError: null, activeId: "original-project" })
useDailyWork.setState({ ready: true, error: null, captures: [], routines: [], resumes: [], selectedSourceIds: [], selectedTaskId: undefined })
store.useFriday.setState({ activeThreadId: "other-thread", orb: "idle", threads: [{ id: "original-thread", title: "Original client", messages: [] }, { id: "other-thread", title: "Other conversation", messages: [] }] })
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const fixture = {
  calls,
  stale() { snapshot.fingerprint = "c".repeat(64) },
  async unsupported() { snapshot.actions[0].tool = "mcp.call"; snapshot.actions[0].verification = { state: "unknown", message: "This external action has no supported independent outcome verifier.", receiptId: null, path: null }; await client.invalidateQueries({ queryKey: ["run-recovery"] }) },
  changeThread() { store?.useFriday.setState({ activeThreadId: "other-thread" }) },
  finish() { finish?.({ run_id: "fresh-run", say: "The remaining notes are ready for review.", show: "Remaining work prepared in the original client project.", tokens: 0, tool_calls: [] }); finish = null },
  cancel() { return store?.cancelActiveExecution() },
  state() { const current = store?.useFriday.getState(); return { activeThreadId: current?.activeThreadId, owner: current?.utteranceOwner, utterance: current?.utterance, threads: current?.threads, revision } },
}
declare global { interface Window { runRecoveryFixture: typeof fixture } }
window.runRecoveryFixture = fixture
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}><main className="min-h-screen p-4 bg-background"><RunRecoveryPanel runId="original-run" /></main></QueryClientProvider>)
