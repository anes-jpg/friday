import { useFriday, type ConsoleTab } from "./store"
import { useWorkbench } from "./workbench"
import { useProjects } from "./projects"
import { useDailyWork, type ResumeRecord } from "./daily-work"

export function createWorkProject() {
  const record = { view: "overview", create: true }
  sessionStorage.setItem("friday-open-work-record", JSON.stringify(record))
  openConsoleApp("projects")
  window.dispatchEvent(new CustomEvent("friday:open-work-record", { detail: record }))
}

/** Bring the requested app forward while retaining every open file and draft. */
export function openConsoleApp(tab: ConsoleTab) {
  if (tab !== "home") useWorkbench.getState().select("main", null)
  useFriday.getState().setTab(tab)
}

export function openWorkRecord(projectId: string, view = "overview", itemId?: string, request?: string, clientId?: string) {
  if (projectId) useProjects.getState().select(projectId)
  const record = { projectId, view, itemId, request, clientId }
  sessionStorage.setItem("friday-open-work-record", JSON.stringify(record))
  openConsoleApp("projects")
  window.dispatchEvent(new CustomEvent("friday:open-work-record", { detail: record }))
}

/** Client IDs belong to the client store, not the generic project-item store. */
export function openClientWorkRecord(projectId: string, clientId: string) {
  const workspace = useProjects.getState()
  if (!workspace.ready || workspace.loadError || !workspace.projects.some(project => project.id === projectId)) return
  openWorkRecord(projectId, "clients", undefined, undefined, clientId)
}

export function prepareWorkRequest(projectId: string, request: string, sourceIds: string[] = [], taskId?: string) {
  useDailyWork.setState({ contextProjectId: projectId, selectedSourceIds: [...sourceIds], selectedTaskId: taskId })
  openWorkRecord(projectId, "overview", undefined, request)
}
export function resumeProject(record: ResumeRecord) {
  useProjects.getState().select(record.projectId)
  useDailyWork.setState({ contextProjectId: record.projectId, selectedSourceIds: [...record.sourceIds], selectedTaskId: record.taskId })
  if (record.threadId) { useFriday.getState().setActiveThread(record.threadId); openConsoleApp("chat") }
  else openWorkRecord(record.projectId, record.taskId ? "tasks" : "overview", record.taskId)
}

export function openSavedSource(id: string) {
  const capture = useDailyWork.getState().captures.find(record => record.id === id)
  if (capture) { useDailyWork.getState().openCapture(capture); return }
  const item = useProjects.getState().items.find(record => record.id === id)
  if (item) openWorkRecord(item.projectId, item.type === "note" ? "notes" : "tasks", id)
  else useDailyWork.setState({ searchOpen: true })
}

export function openOrigin(origin: { threadId: string; messageId: string }) {
  sessionStorage.setItem("friday-open-message", origin.messageId)
  useFriday.getState().setActiveThread(origin.threadId)
  openConsoleApp("chat")
}
