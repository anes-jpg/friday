import { useFriday, type ConsoleTab } from "./store"
import { useWorkbench } from "./workbench"
import { useProjects } from "./projects"
import { useDailyWork, type ResumeRecord } from "./daily-work"
import { useHarnessWorkspace } from "./harness-workspace"
import { BRAND_TAG } from "./service-catalog"
import type { CommandWorkflow } from "./command-center"

/** Select the exact saved Harness conversation before opening its existing work dock. */
export function openHarnessSession(sessionId: string) {
  useHarnessWorkspace.getState().selectSession(sessionId)
  openConsoleApp("chat")
  useWorkbench.getState().configure({ dock: true, dockTab: "harness" })
}

export function createWorkProject(workflowId?: CommandWorkflow["id"]) {
  navigateToRecord({ view: "overview", create: true, workflowId })
}

/** Bring the requested app forward while retaining every open file and draft. */
export function openConsoleApp(tab: ConsoleTab) {
  if (tab !== "home") useWorkbench.getState().select("main", null)
  useFriday.getState().setTab(tab)
}

/** Open the exact recovery section without closing files or losing their drafts. */
export function openDailyPreferences() {
  useDailyWork.setState({ shortcutRecording: undefined, settingsRequest: { id: crypto.randomUUID(), section: "daily" } })
  openConsoleApp("settings")
}

export type BrandStudioLaunch = { projectId: string; recordId: string | null }
export type WorkRecordRequest = {
  projectId?: string; view?: string; itemId?: string; request?: string; create?: boolean; clientId?: string
  brandStudio?: BrandStudioLaunch
  workflowId?: CommandWorkflow["id"]
}

function navigateToRecord(record: WorkRecordRequest) {
  if (record.projectId) useProjects.getState().select(record.projectId)
  sessionStorage.setItem("friday-open-work-record", JSON.stringify(record))
  openConsoleApp("projects")
  window.dispatchEvent(new CustomEvent("friday:open-work-record", { detail: record }))
}

export function openWorkRecord(projectId: string, view = "overview", itemId?: string, request?: string, clientId?: string) {
  navigateToRecord({ projectId, view, itemId, request, clientId })
}

/** Null identifies a fresh kit. Keep brand content and drafts out of navigation storage. */
export function brandStudioTarget(projectId: string): BrandStudioLaunch | undefined {
  const workspace = useProjects.getState()
  if (!projectId || !workspace.ready || workspace.loadError || !workspace.projects.some(project => project.id === projectId)) return
  const brands = workspace.items.filter(item => item.projectId === projectId && item.tag === BRAND_TAG)
  if (brands.length > 1 || (brands[0] && brands[0].type !== "note")) return
  return { projectId, recordId: brands[0]?.id ?? null }
}

export function openBrandStudio(projectId: string) {
  const brandStudio = brandStudioTarget(projectId)
  if (!brandStudio) return false
  navigateToRecord({ projectId, view: "brand", brandStudio })
  return true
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
