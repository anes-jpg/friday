import { useDailyWork } from "./daily-work"
import { flushProjects, useProjects, type WorkspaceProject } from "./projects"
import { useSettings, type ProviderProfile } from "./settings"
import { sendChatMessage, useFriday } from "./store"
import type { PreparedBrandGeneration } from "./brand-generation"
import { acceptBrandGenerationUpdate, assertPreparedBrandStudyDispatch, createBrandGenerationReceipt } from "./brand-produced-study"

export interface PreparedProjectRequest {
  id: string
  text: string
  projectId: string
  projectName: string
  expectedProjectRoot: string
  projectProviderId: string
  provider: ProviderProfile
  projectThreadId?: string
  threadId?: string
  expanded: boolean
  sourceIds: string[]
  taskId?: string
  brandGeneration?: PreparedBrandGeneration
}

function providerDestination(profile: ProviderProfile): string {
  return JSON.stringify([profile.id, profile.baseUrl, profile.model, profile.lightModel, profile.apiMode])
}

/** Capture review ownership before any capture save or conversation write can yield. */
export function captureProjectRequest(projectId: string, text: string, expectedProjectRoot?: string): PreparedProjectRequest {
  const project = useProjects.getState().projects.find(record => record.id === projectId)
  if (!project) throw new Error("This project no longer exists. Prepare a request in an existing project.")
  const settings = useSettings.getState().saved
  const provider = settings.profiles.find(profile => profile.id === (project.providerId || settings.activeProfileId))
  if (!provider) throw new Error("Choose a provider in Settings before preparing this request.")
  const daily = useDailyWork.getState()
  const task = useProjects.getState().items.find(item => item.id === daily.selectedTaskId && item.type === "task" && item.projectId === projectId)
  const request: PreparedProjectRequest = {
    id: crypto.randomUUID(), text, projectId, projectName: project.name,
    expectedProjectRoot: expectedProjectRoot ?? project.rootPath ?? "", projectProviderId: project.providerId,
    provider: { ...provider }, projectThreadId: project.threadId,
    threadId: useFriday.getState().threads.some(thread => thread.id === project.threadId) ? project.threadId : undefined,
    expanded: project.expanded, sourceIds: [...new Set(daily.selectedSourceIds)], taskId: task?.id,
  }
  assertPreparedProject(request)
  return request
}

export function assertPreparedProject(request: PreparedProjectRequest): WorkspaceProject {
  const workspace = useProjects.getState()
  if (!workspace.ready || workspace.loadError) throw new Error(workspace.loadError || "Local workspace is still opening.")
  const project = workspace.projects.find(record => record.id === request.projectId)
  if (!project) throw new Error("The reviewed project was removed. Prepare a new request.")
  if ((project.rootPath || "") !== request.expectedProjectRoot) throw new Error("The reviewed project folder changed. Prepare a new request for the current folder.")
  if (project.providerId !== request.projectProviderId) throw new Error("The project's provider changed. Prepare a new request to review it.")
  if (project.threadId !== request.projectThreadId) throw new Error("The project conversation changed. Prepare a new request to review it.")
  const provider = useSettings.getState().saved.profiles.find(profile => profile.id === request.provider.id)
  if (!provider || providerDestination(provider) !== providerDestination(request.provider)) throw new Error("The reviewed provider changed or was removed. Prepare a new request.")
  if (request.threadId && !useFriday.getState().threads.some(thread => thread.id === request.threadId)) throw new Error("The reviewed conversation was removed. Prepare a new request.")
  if (request.taskId && !workspace.items.some(item => item.id === request.taskId && item.type === "task" && item.projectId === request.projectId)) throw new Error("The reviewed task was removed or moved to another project. Prepare a new request.")
  for (const id of request.sourceIds) {
    const capture = useDailyWork.getState().captures.find(record => record.id === id)
    if (capture?.extractionError) throw new Error(capture.extractionError)
    if (!capture && !workspace.items.some(item => item.id === id)) throw new Error("A reviewed source was removed. Prepare a new request with the remaining sources.")
  }
  return project
}

/** Validate on both sides of storage waits; never re-read the selected project or sources. */
export async function sendPreparedProjectRequest(request: PreparedProjectRequest, isCurrent: () => boolean = () => true, onDispatch?: () => void): Promise<void> {
  let owned = request
  const check = () => {
    if (!isCurrent()) throw new Error("This prepared request was closed or replaced.")
    return assertPreparedProject(owned)
  }
  check()
  if (owned.brandGeneration) assertPreparedBrandStudyDispatch(owned.brandGeneration)
  await flushProjects()
  let project = check()
  if (owned.brandGeneration) assertPreparedBrandStudyDispatch(owned.brandGeneration)
  let threadId = owned.threadId
  if (!threadId) {
    threadId = useFriday.getState().createThread(owned.projectName)
    project = check()
    useProjects.getState().saveProject({ ...project, threadId })
    owned = { ...owned, threadId, projectThreadId: threadId }
    await flushProjects()
    check()
  }
  const receipt = owned.brandGeneration ? createBrandGenerationReceipt(owned.brandGeneration, owned) : undefined
  const context = {
    projectId: owned.projectId, expectedProjectRoot: owned.expectedProjectRoot,
    providerProfileId: owned.provider.id, threadId,
    sourceIds: [...owned.sourceIds], taskId: owned.taskId,
    ...(receipt ? { onTurnUpdate: (update: import("./chat-turn-lifecycle").ChatTurnUpdate) => acceptBrandGenerationUpdate(receipt.id, update) } : {}),
  }
  useFriday.getState().setActiveThread(threadId)
  onDispatch?.()
  useFriday.getState().setTab("chat")
  await sendChatMessage(owned.text, owned.expanded, context)
}
