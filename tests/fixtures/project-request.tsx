import React from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { WorkspaceProject, ProjectItem } from "../../src/lib/projects"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

const calls: Array<{ command: string; args: Record<string, unknown> }> = []
mockIPC((command, payload) => {
  const args = (payload || {}) as Record<string, unknown>
  calls.push({ command, args })
  if (command === "inspect_project_metadata") return { framework: "React", totalFilesCount: 8, gitBranch: "main" }
  if (command === "get_messages") return []
  if (["get_active_thread", "set_active_thread", "workspace_select", "workspace_save", "save_daily_preferences"].includes(command)) return null
  // Record the real UI → store → IPC payload, then stop before any response or speech.
  if (command === "submit_utterance") throw new Error("Fixture recorded this request without executing it.")
  throw new Error(`Unexpected request fixture command: ${command}`)
})
sessionStorage.setItem("friday-work-view", "overview")
localStorage.setItem("friday_earcon_enabled", "false")
const [{ ProjectWorkspace }, { useProjects }, { useDailyWork }, { useSettings, defaultSettings }, { useFriday }] = await Promise.all([
  import("../../src/surfaces/console/ProjectWorkspace"), import("../../src/lib/projects"), import("../../src/lib/daily-work"), import("../../src/lib/settings"), import("../../src/lib/store"),
])
const project: WorkspaceProject = { id: "reviewed-project", name: "Reviewed client", directive: "Prepare the launch film", rootPath: "C:/Projects/Reviewed", kind: "code", status: "active", tags: [], instructions: "", responseLanguage: "en", contextLinks: [], providerId: "", expanded: false, threadId: "reviewed-conversation", created_at: new Date().toISOString(), updated_at: new Date().toISOString() }
const other: WorkspaceProject = { ...project, id: "different-project", name: "Different client", rootPath: "C:/Projects/Different", threadId: "different-conversation" }
const items: ProjectItem[] = [
  { id: "reviewed-note", projectId: project.id, type: "note", title: "Approved brief", description: "Launch in Lagos", status: "todo" },
  { id: "reviewed-task", projectId: project.id, type: "task", title: "Write the film", status: "todo" },
  { id: "different-note", projectId: other.id, type: "note", title: "Other brief", status: "todo" },
  { id: "different-task", projectId: other.id, type: "task", title: "Other task", status: "todo" },
]
function seed(withTask = true) {
  useProjects.setState({ projects: [project, other], items, activeId: project.id, ready: true, loadError: null })
  useDailyWork.setState({ ready: true, error: null, launchReady: false, captures: [], routines: [], resumes: [], selectedSourceIds: withTask ? ["reviewed-note"] : [], selectedTaskId: withTask ? "reviewed-task" : undefined, contextProjectId: project.id })
  const settings = defaultSettings()
  settings.profiles[0].name = "Reviewed provider"
  settings.profiles.push({ ...settings.profiles[0], id: "different-provider", name: "Different provider", baseUrl: "https://different.example/v1" })
  useSettings.setState({ saved: settings, loaded: true })
  useFriday.setState({ activeThreadId: "reviewed-conversation", activeModelId: "primary", orb: "idle", threads: [
    { id: "reviewed-conversation", title: "Reviewed conversation", updated_at: new Date().toISOString(), messages: [] },
    { id: "different-conversation", title: "Different conversation", updated_at: new Date().toISOString(), messages: [] },
  ] })
}
seed()
const fixture = {
  calls, seed,
  changeSelection() {
    useProjects.setState({ activeId: other.id })
    useDailyWork.setState({ selectedSourceIds: ["different-note"], selectedTaskId: "different-task", contextProjectId: other.id })
    useSettings.setState(current => ({ saved: { ...current.saved, activeProfileId: "different-provider" } }))
  },
  selectTask() { useDailyWork.setState({ selectedSourceIds: ["reviewed-note"], selectedTaskId: "reviewed-task" }) },
  changeRoot() { useProjects.setState(current => ({ projects: current.projects.map(record => record.id === project.id ? { ...record, rootPath: "C:/Projects/Replacement" } : record) })) },
}
declare global { interface Window { projectRequestFixture: typeof fixture } }
window.projectRequestFixture = fixture
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><div className="h-screen w-full"><main className="wb-route-host"><div className="workspace-route"><ProjectWorkspace /></div></main></div></QueryClientProvider>)
