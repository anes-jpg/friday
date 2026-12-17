import { useEffect } from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { DshSession, DshStatus } from "../../src/lib/dsh-harness"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/workbench.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/frosted-shell.css"

// Actual HarnessPanel and destination checks, synthetic native reads only.
// Every model/execution boundary rejects before any provider or process runs.
const calls: Array<{ command: string; args: Record<string, unknown> }> = [], unexpected: string[] = []
const navigations: unknown[] = []
const session: DshSession = { id: "slash-session", sdkSessionId: "slash-sdk-session", projectId: "slash-folder", root: "C:/Fixture/Slash", profile: "sdk", provider: "slash-provider", model: "exact-slash-model", name: "Slash action acceptance", status: "idle", createdAt: 1, updatedAt: 1, revision: 1 }
const runtime: DshStatus = { runtimeId: "slash-runtime", providerId: session.provider, model: session.model, running: true, initialized: true, profile: "sdk", cwd: session.root, pendingRequests: 0, diagnostics: [], eventCount: 0 }
const snapshot = () => ({ sessionId: session.id, projectId: session.projectId, goal: null, run: null, stale: false, reconcileRequired: false, updatedAt: null })
mockIPC((command, payload) => {
  const args = (payload || {}) as Record<string, unknown>
  calls.push({ command, args: structuredClone(args) })
  switch (command) {
    case "dsh_status": return structuredClone(runtime)
    case "dsh_session_list": return [structuredClone(session)]
    case "dsh_runtime_status": return { phase: "installed", version: "0.2.2rc2", installed: true, integrityVerified: true, downloadedBytes: 0, totalBytes: 0, message: "Synthetic runtime, no executable started." }
    case "dsh_office_status": return { phase: "notInstalled", operationId: null, installed: false, version: "0.2.3", nodeVersion: "22.23.5", progress: null, message: "Synthetic optional resource status." }
    case "dsh_events": case "dsh_session_events": case "dsh_pending_requests": case "dsh_user_questions":
    case "dsh_session_messages": case "dsh_work_links_list": case "dsh_host_actions_list": case "dsh_members_list": return []
    case "dsh_goal_snapshot": return snapshot()
    case "dsh_team_snapshot": return { sessionId: session.id, projectId: session.projectId, runtimeId: runtime.runtimeId, runtimeGeneration: "slash-generation", revision: 0, enabled: false, tasks: [], updatedAt: null, stale: false, reconcileRequired: false, offset: 0, limit: 32, total: 0 }
    case "dsh_control_list": case "dsh_member_controls_list": case "dsh_jobs_list": return { items: [], offset: 0, limit: 32, total: 0 }
    case "dsh_goal_input_list": return { tickets: [], nextBeforeSequence: null }
    case "workspace_select": case "get_active_thread": return null
    case "dsh_session_prompt": throw new Error("Synthetic prompt boundary reached. No provider request or process ran; your draft is kept.")
    default: unexpected.push(command); throw new Error(`Unexpected Harness slash fixture command: ${command}`)
  }
})
window.addEventListener("friday:open-work-record", event => navigations.push(structuredClone((event as CustomEvent<unknown>).detail)))
const [{ HarnessPanel }, { useProjects }, { useSettings }, { useExtensions }, { useHarnessWorkspace }, artifacts] = await Promise.all([
  import("../../src/components/workbench/HarnessPanel"), import("../../src/lib/projects"), import("../../src/lib/settings"),
  import("../../src/lib/extensions"), import("../../src/lib/harness-workspace"), import("../../src/lib/chat-artifacts"),
])
useProjects.setState({ projects: [{ id: session.projectId!, rootPath: session.root!, name: "Slash folder", threadId: "slash-thread", directive: "", kind: "general", status: "active", tags: [], instructions: "", responseLanguage: "en", contextLinks: [], expanded: true, created_at: "2026-12-05", updated_at: "2026-12-05" }], items: [], activeId: session.projectId, ready: true, loadError: null })
useSettings.setState(state => ({ loaded: true, saved: { ...state.saved, activeProfileId: session.provider, profiles: [{ ...state.saved.profiles[0], id: session.provider, name: "Synthetic provider", model: session.model }], appearance: { ...state.saved.appearance, motion: "reduced" } } }))
useExtensions.setState({ packages: [], revision: 0, ready: true, error: null, busy: false })
useHarnessWorkspace.setState({ selectedSessionId: session.id, voiceTarget: null, voiceTurn: null })
artifacts.useChatArtifacts.setState({ artifacts: [], activeId: null, error: null, unreadable: false })
const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnMount: false, refetchOnWindowFocus: false } } })
client.setQueryData(["dsh-status"], runtime)
client.setQueryData(["dsh-sessions"], [session])
let ready = false
const fixture = {
  snapshot: () => ({ ready, calls: structuredClone(calls), unexpected: [...unexpected], navigations: structuredClone(navigations), savedNavigation: sessionStorage.getItem("friday-open-work-record"), artifacts: structuredClone(artifacts.useChatArtifacts.getState().artifacts) }),
}
declare global { interface Window { harnessSlashFixture: typeof fixture } }
window.harnessSlashFixture = fixture
document.documentElement.classList.add("dark", "reduce-motion")
function Fixture() {
  useEffect(() => { ready = true }, [])
  return <main className="friday-workspace"><HarnessPanel /></main>
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}><Fixture /></QueryClientProvider>)
