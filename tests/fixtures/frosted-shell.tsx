import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks"
import type { Message } from "../../src/lib/types"
import type { NowPlaying, MediaAction } from "../../src/lib/live-activities"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/frosted-shell.css"
import "../../src/styles/frosted-chat.css"
import "../../src/styles/frosted-workspaces.css"

// Isolated browser storage and mocked IPC. No provider, microphone or user-file access.
localStorage.clear()
sessionStorage.clear()
localStorage.setItem("friday_onboarded_v1_0", "true")
const calls: Array<{ command: string; args: Record<string, unknown> }> = []
const unexpected: string[] = []
mockIPC((command, payload) => {
  calls.push({ command, args: (payload || {}) as Record<string, unknown> })
  if (["app_is_maximized", "app_toggle_maximize"].includes(command)) return false
  if (["app_minimize", "app_close", "app_start_dragging", "workspace_save"].includes(command)) return null
  if (command === "get_speech_runtime_status") return { available: true, source: "bundled", error: null }
  if (command === "get_speech_service_status") return { ready: true, error: null }
  if (command === "get_active_thread") return null
  if (command === "get_speech_status") return { status: "stopped", error: null, rms: 0, partial_available: false, startup_ms: null, metrics: null, generation: 1 }
  if (command === "dsh_runtime_status") return { phase: "notInstalled", version: "0.2.2rc2", installed: false, integrityVerified: false, downloadedBytes: 0, totalBytes: 0, message: "Isolated shell fixture" }
  if (command === "dsh_office_status") return { phase: "notInstalled", operationId: null, installed: false, version: "0.2.3", nodeVersion: "22.23.5", progress: null, message: "Isolated shell fixture" }
  if (command === "dsh_status") return { runtimeId: null, providerId: null, model: null, running: false, initialized: false, profile: null, cwd: null, pendingRequests: 0, diagnostics: [], eventCount: 0 }
  if (command === "dsh_session_list") return []
  if (["get_run_history", "get_reconcile_actions"].includes(command)) return []
  unexpected.push(command)
  throw new Error(`Unexpected Frosted Shell fixture command: ${command}`)
}, { shouldMockEvents: true })
mockWindows("main")

const [{ Console }, { useFriday }, { useSettings, defaultSettings }, { useWorkbench, emptyWorkbench }, { useProjects }, { useDailyWork }, { useExtensions }, { useLiveActivities }, { applyMotionPreference }] = await Promise.all([
  import("../../src/surfaces/console/Console"), import("../../src/lib/store"),
  import("../../src/lib/settings"), import("../../src/lib/workbench"),
  import("../../src/lib/projects"), import("../../src/lib/daily-work"),
  import("../../src/lib/extensions"), import("../../src/lib/live-activities"),
  import("../../src/lib/motion-preference"),
])
const theme = new URLSearchParams(location.search).get("theme") === "bright" ? "bright" : "dark"
const settings = defaultSettings()
settings.appearance = { theme, motion: "system", reducedMotion: false }
useSettings.setState({ loaded: true, saved: settings, draft: structuredClone(settings), hydrate: async () => {} })
useFriday.getState().setTheme(theme)
document.documentElement.classList.toggle("dark", theme === "dark")
document.documentElement.classList.toggle("light", theme === "bright")
applyMotionPreference(settings.appearance)
useFriday.setState({ tab: "chat", orb: "idle", micMuted: true, activeThreadId: "frosted-fixture", hydrateThreadsFromBackend: async () => {}, threads: [{ id: "frosted-fixture", title: "Frosted Shell review", messages: [], updated_at: new Date().toISOString() }] })
useWorkbench.setState({ ...emptyWorkbench(), storageError: null })
useDailyWork.setState({ ready: true, launchReady: true, error: null, hydrate: async () => {}, savePreferences: async () => {} })
useExtensions.setState({ ready: true, hydrate: async () => {} })
const timestamp = new Date().toISOString()
useProjects.setState({ ready: true, loadError: null, activeId: "frosted-project", hydrate: async () => {}, projects: [{
  id: "frosted-project", name: "Friday workspace", directive: "Review the new shell and keep the work clear.", kind: "design", status: "active", tags: ["Design"], instructions: "", responseLanguage: "auto", contextLinks: [], providerId: "", expanded: true, created_at: timestamp, updated_at: timestamp,
}], items: [
  { id: "fixture-task-1", projectId: "frosted-project", type: "task", title: "Review the Frosted Shell interface", status: "in-progress", priority: "high" },
  { id: "fixture-task-2", projectId: "frosted-project", type: "task", title: "Verify compact Music and readable work surfaces", status: "todo", priority: "medium" },
  { id: "fixture-note", projectId: "frosted-project", type: "note", title: "Design review", description: "Glass frames the work. Text, controls and reviewed changes remain precise.", status: "done" },
] })

const canvas = document.createElement("canvas")
canvas.width = canvas.height = 96
const paint = canvas.getContext("2d")
if (paint) { paint.fillStyle = "#D5A16C"; paint.fillRect(0, 0, 96, 96); paint.fillStyle = "#263B47"; paint.fillRect(16, 16, 64, 64); paint.fillStyle = "#D5A16C"; paint.fillRect(40, 30, 16, 36) }
let media: NowPlaying = { sessionId: "frosted-fixture-player", title: "Night drive", artist: "Isolated visual fixture", source: "Fixture player", artwork: canvas.toDataURL("image/png"), playing: true, positionMs: 62000, durationMs: 240000, canPlay: true, canPause: true, canNext: true, canPrevious: true }
const controls: Array<{ id: string; action: MediaAction }> = []
useLiveActivities.setState({ timers: [], media, refreshTimers: async () => {}, refreshMedia: async () => {}, controlMedia: async (id, action) => { controls.push({ id, action }); media = { ...media, playing: action === "play" ? true : action === "pause" ? false : media.playing }; useLiveActivities.setState({ media }) } })

const conversation: Message[] = [
  { id: "frosted-question", role: "user", content: "Show me the plan for the new Friday shell.", created_at: timestamp },
  { id: "frosted-answer", role: "assistant", content: "", say: "The new shell keeps the work clear and the tools close.", show: "The glass shares one atmosphere, with warm light where it helps the hierarchy.\n\n| Surface | Treatment |\n| --- | --- |\n| Shell | Smoked glass |\n| Reading and editing | Sharp content plate |\n\n```text\nHeard  →  Plan  →  Doing  →  Result\nReview the change before writing.\n```", created_at: timestamp },
]
const fixture = {
  calls, controls, unexpected,
  route(tab: "chat" | "projects" | "settings" | "review") { useFriday.getState().setTab(tab) },
  conversation(value = true) { useFriday.setState(state => ({ threads: state.threads.map(thread => thread.id === "frosted-fixture" ? { ...thread, messages: value ? conversation : [] } : thread) })) },
  openEditor() { useWorkbench.getState().open({ id: "frosted-editor", title: "Design review.md", projectId: "frosted-project", kind: "markdown", content: "# Design review\n\nThe editor stays sharp inside its frosted frame.\n\n- Preserve the captured draft\n- Review before writing\n", pane: "side", readOnly: false }); useWorkbench.getState().configure({ direction: "horizontal", ratio: 5, dock: false, explorer: false }) },
  closeEditor() { useWorkbench.getState().close("frosted-editor", true) },
  draft() { return useWorkbench.getState().documents.find(item => item.id === "frosted-editor")?.content },
  settings() { return { saved: useSettings.getState().saved, draft: useSettings.getState().draft } },
  updateMedia(patch: Partial<NowPlaying>) { media = { ...media, ...patch }; useLiveActivities.setState({ media }) },
}
declare global { interface Window { frostedShellFixture: typeof fixture } }
window.frostedShellFixture = fixture
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Console /></QueryClientProvider>)
