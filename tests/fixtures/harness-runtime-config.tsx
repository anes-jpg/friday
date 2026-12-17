import { useEffect } from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { DshSession, DshSessionCreateParams, DshStatus } from "../../src/lib/dsh-harness"
import { HARNESS_RUNTIME_DEFAULTS, type HarnessRuntimeConfig } from "../../src/lib/harness-runtime-config"
import { defaultWorkContextPolicy, workContextScopeSchema } from "../../src/lib/work-context-contract"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/workbench.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/frosted-shell.css"
import "./harness-runtime-config.css"

// Real Settings/Panel components with synthetic native data only. Creating a
// fixture record never starts a process, reaches a provider, or writes a file.
const calls: Array<{ command: string; args: Record<string, unknown> }> = [], unexpected: string[] = []
const initialSession: DshSession = { id: "limits-session", sdkSessionId: "limits-sdk", projectId: "limits-folder", root: "C:/Fixture/Limits", profile: "sdk", provider: "limits-provider", model: "exact-limits-model", providerFingerprint: "a".repeat(64), runtimeConfig: { ...HARNESS_RUNTIME_DEFAULTS, contextWindowTokens: 65_536 }, name: "Saved working limits", status: "idle", createdAt: 1, updatedAt: 1, revision: 1 }
let savedSessions = [initialSession], rejectCreate = false, storageFailure = false, ready = false
const runtime: DshStatus = { runtimeId: "limits-runtime", providerId: initialSession.provider, model: initialSession.model, running: true, initialized: true, profile: "sdk", cwd: initialSession.root, providerFingerprint: initialSession.providerFingerprint, runtimeConfig: structuredClone(initialSession.runtimeConfig), pendingRequests: 0, diagnostics: [], eventCount: 0 }
const originalSetItem = Storage.prototype.setItem
Storage.prototype.setItem = function (key: string, value: string) {
  if (storageFailure && key === "friday-harness-preferences-v1") throw new Error("Synthetic preference storage failure")
  originalSetItem.call(this, key, value)
}
mockIPC((command, payload) => {
  const args = (payload || {}) as Record<string, unknown>
  calls.push({ command, args: structuredClone(args) })
  switch (command) {
    case "dsh_status": return structuredClone(runtime)
    case "dsh_session_list": return structuredClone(savedSessions)
    case "dsh_runtime_status": return { phase: "installed", version: "0.2.2rc2", installed: true, integrityVerified: true, downloadedBytes: 0, totalBytes: 0, message: "Synthetic runtime; no executable started." }
    case "dsh_office_status": return { phase: "notInstalled", operationId: null, installed: false, version: "0.2.3", nodeVersion: "22.23.5", progress: null, message: "Synthetic optional resource status." }
    case "dsh_events": case "dsh_session_events": case "dsh_pending_requests": case "dsh_user_questions":
    case "dsh_session_messages": case "dsh_work_links_list": case "dsh_host_actions_list": case "dsh_members_list":
    case "work_context_get_receipts": case "dsh_context_receipts": return []
    case "dsh_goal_snapshot": return { sessionId: args.sessionId, projectId: args.projectId, goal: null, run: null, stale: false, reconcileRequired: false, updatedAt: null }
    case "dsh_team_snapshot": return { sessionId: args.sessionId, projectId: args.projectId, runtimeId: runtime.runtimeId, runtimeGeneration: "limits-generation", revision: 0, enabled: false, tasks: [], updatedAt: null, stale: false, reconcileRequired: false, offset: 0, limit: 32, total: 0 }
    case "dsh_control_list": case "dsh_member_controls_list": case "dsh_jobs_list": return { items: [], offset: 0, limit: 32, total: 0 }
    case "dsh_goal_input_list": return { tickets: [], nextBeforeSequence: null }
    case "work_context_get_policy": return defaultWorkContextPolicy(workContextScopeSchema.parse(args.scope))
    case "work_memory_snapshot": return { version: 1, scope: args.scope, nodes: [], edges: [], warnings: [], truncated: false, knownNodeCount: 0, capturedAt: 1 }
    case "workspace_select": case "get_active_thread": return null
    case "dsh_session_create": {
      if (rejectCreate) { rejectCreate = false; throw new Error("Synthetic creation refused; draft retained.") }
      const params = args.params as unknown as DshSessionCreateParams
      const created: DshSession = { ...initialSession, id: `created-${savedSessions.length}`, sdkSessionId: `created-sdk-${savedSessions.length}`, projectId: params.projectId || null, root: params.projectId ? initialSession.root : null, name: params.name, provider: params.provider, model: params.model, runtimeConfig: params.runtimeConfig ? structuredClone(params.runtimeConfig) : undefined }
      savedSessions = [...savedSessions, created]
      return structuredClone(created)
    }
    default: unexpected.push(command); throw new Error(`Unexpected working-limits fixture IPC: ${command}`)
  }
})
const [{ HarnessPanel }, { HarnessSettings }, { useProjects }, { useSettings }, { useExtensions }, { useHarnessWorkspace }, preferences] = await Promise.all([
  import("../../src/components/workbench/HarnessPanel"), import("../../src/components/workbench/HarnessSettings"), import("../../src/lib/projects"), import("../../src/lib/settings"),
  import("../../src/lib/extensions"), import("../../src/lib/harness-workspace"), import("../../src/lib/harness-preferences"),
])
useProjects.setState({ projects: [{ id: initialSession.projectId!, rootPath: initialSession.root!, name: "Limits folder", providerId: initialSession.provider, threadId: "limits-thread", directive: "", kind: "general", status: "active", tags: [], instructions: "", responseLanguage: "en", contextLinks: [], expanded: true, created_at: "2026-12-05", updated_at: "2026-12-05" }], items: [], activeId: initialSession.projectId, ready: true, loadError: null })
useSettings.setState(state => ({ loaded: true, saved: { ...state.saved, activeProfileId: initialSession.provider, profiles: [{ ...state.saved.profiles[0], id: initialSession.provider, name: "Synthetic provider", model: initialSession.model }], appearance: { ...state.saved.appearance, motion: "reduced" } } }))
useExtensions.setState({ packages: [], revision: 0, ready: true, error: null, busy: false })
useHarnessWorkspace.setState({ selectedSessionId: initialSession.id, voiceTarget: null, voiceTurn: null })
const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnMount: false, refetchOnWindowFocus: false } } })
client.setQueryData(["dsh-status"], runtime)
client.setQueryData(["dsh-sessions"], savedSessions)
const fixture = {
  snapshot: () => ({ ready, calls: structuredClone(calls), unexpected: [...unexpected], preferences: structuredClone(preferences.useHarnessPreferences.getState().preferences), recovery: structuredClone(preferences.useHarnessPreferences.getState().runtimeConfigRecovery), persistenceIssue: preferences.useHarnessPreferences.getState().persistenceIssue, stored: localStorage.getItem("friday-harness-preferences-v1"), sessions: structuredClone(savedSessions) }),
  updateDefaults: (config: HarnessRuntimeConfig | null) => preferences.useHarnessPreferences.getState().update({ defaultRuntimeConfig: config }),
  updateDisplayPreference: () => preferences.useHarnessPreferences.getState().update({ showArchivedSessions: true }),
  injectInvalidPreference: () => {
    const value = { ...preferences.useHarnessPreferences.getState().preferences, defaultRuntimeConfig: { contextWindowTokens: 65_536 } }
    originalSetItem.call(localStorage, "friday-harness-preferences-v1", JSON.stringify(value))
    const parsed = preferences.parseHarnessPreferences(value)
    preferences.useHarnessPreferences.setState({ preferences: parsed.preferences, runtimeConfigRecovery: parsed.recovery })
  },
  failStorage: (enabled: boolean) => { storageFailure = enabled },
  refuseNextCreate: () => { rejectCreate = true },
  selectSaved: () => useHarnessWorkspace.getState().selectSession(initialSession.id),
  replaceSavedPolicy: (value: unknown) => {
    savedSessions = savedSessions.map(session => session.id === initialSession.id ? { ...session, runtimeConfig: value as HarnessRuntimeConfig } : session)
    client.setQueryData(["dsh-sessions"], structuredClone(savedSessions))
  },
}
declare global { interface Window { harnessRuntimeConfigFixture: typeof fixture } }
window.harnessRuntimeConfigFixture = fixture
document.documentElement.classList.add("dark", "reduce-motion")
document.documentElement.dataset.theme = "dark"
function Fixture() {
  useEffect(() => { ready = true }, [])
  return <main className="friday-workspace runtime-config-fixture">
    <section data-testid="runtime-config-settings"><HarnessSettings onOpenProviderSettings={() => undefined} /></section>
    <section data-testid="runtime-config-panel"><HarnessPanel /></section>
  </main>
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}><Fixture /></QueryClientProvider>)
