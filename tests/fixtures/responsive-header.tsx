import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

// Native header geometry without access to Windows, providers or saved user data.
mockIPC(command => {
  if (command === "app_is_maximized") return false
  if (command === "get_now_playing") return null
  if (command === "plugin:event|listen") return 1
  if (command === "plugin:window|is_fullscreen") return false
  return []
}, { shouldMockEvents: true })
mockWindows("main")

const [{ Console }, { useFriday }, { useSettings, defaultSettings, profilesToModels }, { useProjects, emptyProjectDraft, projectFromDraft }, { useDailyWork }, { useWorkbench }] = await Promise.all([
  import("../../src/surfaces/console/Console"),
  import("../../src/lib/store"),
  import("../../src/lib/settings"),
  import("../../src/lib/projects"),
  import("../../src/lib/daily-work"),
  import("../../src/lib/workbench"),
])
const parameters = new URLSearchParams(location.search)
const theme = parameters.get("theme") === "dark" ? "dark" : "bright"
document.documentElement.dataset.theme = theme
const settings = defaultSettings()
settings.appearance = { theme, reducedMotion: false, motion: "full" }
settings.profiles[0] = { ...settings.profiles[0], name: "Local provider", model: "local-model", baseUrl: "http://127.0.0.1:11434/v1" }
useSettings.setState({ saved: settings, draft: structuredClone(settings), loaded: true })
useFriday.setState({ tab: "projects", activeThreadId: "header-check", threads: [{ id: "header-check", title: "Header check", messages: [], updated_at: new Date().toISOString() }], aiModels: profilesToModels(settings), activeModelId: settings.activeProfileId, orb: "idle", chatHistoryOpen: false })
const project = { ...projectFromDraft({ ...emptyProjectDraft, name: "FRIDAY Desktop Operator v1.0" }), id: "header-project" }
useProjects.setState({ ready: true, projects: [project], activeId: null, items: [] })
useDailyWork.setState({ ready: true, launchReady: true })
useWorkbench.getState().configure({ dock: false, explorer: false })
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Console /></QueryClientProvider>)
