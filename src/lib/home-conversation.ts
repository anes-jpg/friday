import { useEffect, useState } from "react"
import { moveDraftToNewThread, useChatDraft } from "./chat-draft"
import { isDesktop } from "./ipc"
import { commandRequestContext } from "./command-center"
import { useDailyWork } from "./daily-work"
import { useProjects, type WorkspaceProject } from "./projects"
import { useFriday } from "./store"
import type { Thread } from "./types"

const personalKey = "friday-hq-personal-thread-v1"
let lastPersonal: string | null = null

function rememberPersonal(id: string) {
  lastPersonal = id
  try { localStorage.setItem(personalKey, id) } catch { /* Keep this session's selection. */ }
}

function previousPersonal() {
  try { return lastPersonal || localStorage.getItem(personalKey) } catch { return lastPersonal }
}

/** A folder can hold a draft before it has a conversation. Browsing never creates one. */
export function homeConversation(projectId: string | null, projects: WorkspaceProject[], threads: Thread[], activeThreadId: string | null) {
  const project = projects.find(record => record.id === projectId)
  if (projectId !== null) {
    const unavailable = !project ? "This project is unavailable. Choose another workspace."
      : project.status === "archived" ? "This project is archived. Choose another workspace to send a request." : undefined
    const threadId = threads.find(thread => thread.id === project?.threadId)?.id
    return { project, unavailable, threadId, draftId: project?.threadId || "hq-project:" + projectId }
  }
  const threadId = [activeThreadId, previousPersonal()].find(id => id && !projects.some(record => record.threadId === id)
    && threads.some(thread => thread.id === id && !thread.messages.some(message => message.projectId))) || undefined
  return { project, unavailable: undefined, threadId, draftId: threadId || "hq-personal" }
}

export function selectHomeWorkspace(id: string | null) {
  const workspace = useProjects.getState()
  const chat = useFriday.getState()
  const { project, unavailable, threadId } = homeConversation(id, workspace.projects, chat.threads, chat.activeThreadId)
  if (unavailable) throw new Error(unavailable)
  workspace.select(id)
  useDailyWork.setState({ contextProjectId: project?.id, selectedSourceIds: [], selectedTaskId: undefined })
  if (threadId && threadId !== chat.activeThreadId) chat.setActiveThread(threadId)
}

/** Resolve the owner once, before either the microphone or a typed turn can yield. */
export function beginHomeRequest(expectedDraftId?: string) {
  const workspace = useProjects.getState()
  if (!workspace.ready || workspace.loadError) throw new Error(workspace.loadError || "Your workspace is still opening.")
  const chat = useFriday.getState()
  const scope = homeConversation(workspace.activeId, workspace.projects, chat.threads, chat.activeThreadId)
  if (scope.unavailable) throw new Error(scope.unavailable)
  const { project } = scope
  if (expectedDraftId && expectedDraftId !== scope.draftId) throw new Error("The workspace changed. Review your draft before sending.")
  let threadId = scope.threadId
  if (!threadId) {
    threadId = chat.createThread(project?.name)
    if (project) workspace.saveProject({ ...project, threadId })
    moveDraftToNewThread(scope.draftId, threadId)
  } else if (chat.activeThreadId !== threadId) chat.setActiveThread(threadId)
  if (!project) rememberPersonal(threadId)
  useDailyWork.setState({ contextProjectId: project?.id, selectedSourceIds: [], selectedTaskId: undefined })
  return { ...commandRequestContext(project, threadId, chat.activeModelId), threadId }
}

export function useHomeConversation(projectId: string | null, projects: WorkspaceProject[], threads: Thread[]) {
  const activeThreadId = useFriday(state => state.activeThreadId)
  const workspaceReady = useProjects(state => state.ready && !state.loadError)
  const { project, unavailable, draftId, threadId } = homeConversation(projectId, projects, threads, activeThreadId)
  const [draft, setDraft] = useChatDraft(draftId)
  const [conversationsReady, setConversationsReady] = useState(!isDesktop || threads.length > 0)
  useEffect(() => {
    if (conversationsReady) return
    let mounted = true
    void useFriday.getState().hydrateThreadsFromBackend().then(() => {
      if (mounted) setConversationsReady(true)
    })
    return () => { mounted = false }
  }, [conversationsReady])
  useEffect(() => {
    if (workspaceReady && projectId === null && threadId) rememberPersonal(threadId)
  }, [projectId, threadId, workspaceReady])
  useEffect(() => {
    useFriday.setState({ homeVoiceContext: () => {
      if (!conversationsReady) throw new Error("Your conversations are still opening.")
      return beginHomeRequest()
    } })
    return () => useFriday.setState({ homeVoiceContext: undefined })
  }, [conversationsReady])
  return { project, unavailable, draft, setDraft, beginRequest: () => beginHomeRequest(draftId), conversationsReady }
}
