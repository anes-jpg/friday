import { create } from "zustand"
import { useCreative } from "./store"
import { parseCreative } from "./schema"
import { saveCreative } from "./storage"
import { WorkflowRunner, type WorkflowHost } from "./workflow"
import { nativeWorkflowEngine, requireWorkflowDesktop } from "./workflow-native"
import type { WorkflowPreview } from "./workflow-schema"
import { useProjects, flushProjects } from "../projects"
import { useFriday } from "../store"
import { registerBackgroundStop } from "../execution-stop"

export const useWorkflow = create<{ busy: boolean; preview: WorkflowPreview | null; error: string | null }>(() => ({ busy: false, preview: null, error: null }))

export const creativeWorkflowHost: WorkflowHost = {
  read() {
    const doc = useCreative.getState().document
    if (!doc) throw new Error("Open a Studio document first.")
    return doc
  },
  async commit(expected, next) {
    const state = useCreative.getState(), activation = state.activation
    if (state.temporary) throw new Error("Save this chat artifact into a workspace before running a Studio workflow.")
    if (!state.ready || state.busy || state.importing || state.reloading || state.document !== expected) throw new Error("Studio changed during workflow execution. Keep the saved checkpoint and reopen it.")
    const parsed = parseCreative(next)
    const outputChanged = parsed.graph.nodes.some(node => node.output !== expected.graph.nodes.find(prior => prior.id === node.id)?.output)
    useCreative.setState({ document: parsed, dirty: true, busy: true, error: null,
      ...(outputChanged ? { past: [...state.past.slice(-29), expected], future: [] } : {}) })
    try {
      const saved = await saveCreative(parsed, state.documents.some(doc => doc.id === parsed.id) ? expected.revision : null)
      const current = useCreative.getState()
      if (current.document !== parsed || current.activation !== activation) throw new Error("Studio changed while saving a workflow checkpoint.")
      useCreative.setState({ document: saved, documents: [saved, ...current.documents.filter(doc => doc.id !== saved.id)], dirty: false })
      return saved
    } catch (error) {
      useCreative.setState({ error: `Workflow checkpoint was not saved: ${String(error)}. Keep this draft and resolve storage before resuming.` })
      throw error
    } finally { useCreative.setState({ busy: false }) }
  },
  lock: workflowLocked => {
    if (workflowLocked && useCreative.getState().temporary) throw new Error("Save this chat artifact into a workspace before running a Studio workflow.")
    useCreative.setState({ workflowLocked })
  },
  activity: (busy, preview) => useWorkflow.setState({ busy, preview }),
}
export const studioWorkflow = new WorkflowRunner(creativeWorkflowHost, nativeWorkflowEngine)
let startGeneration = 0
registerBackgroundStop("Studio workflow", async () => {
  startGeneration += 1
  const status = useCreative.getState().document?.workflow?.status
  if (useWorkflow.getState().busy || status && ["running", "review", "approval"].includes(status)) await studioWorkflow.cancel()
})

export async function startStudioWorkflow() {
  requireWorkflowDesktop()
  const state = useCreative.getState(), doc = state.document
  if (state.temporary) throw new Error("Save this chat artifact into a workspace before running a Studio workflow.")
  if (!doc || !state.ready || state.busy || state.importing || state.reloading) throw new Error("Wait for the current Studio operation.")
  const project = useProjects.getState().projects.find(project => project.id === doc.projectId)
  if (doc.projectId && !project) throw new Error("The originating project is unavailable.")
  // A dedicated conversation avoids mixing workflow approvals with another active chat.
  const threadId = crypto.randomUUID(), providerProfileId = project?.providerId || useFriday.getState().activeModelId
  const generation = startGeneration
  await flushProjects()
  if (generation !== startGeneration) throw new Error("Workflow start was cancelled.")
  const current = useCreative.getState()
  if (current.document !== doc || current.activation !== state.activation || current.temporary || !current.ready || current.busy || current.importing || current.reloading) throw new Error("Studio changed before workflow execution.")
  await studioWorkflow.start({ projectId: doc.projectId, threadId, providerProfileId, expectedProjectRoot: project?.rootPath ?? "" })
}

export async function workflowAction(action: () => Promise<void>) {
  useWorkflow.setState({ error: null })
  try { await action() }
  catch (error) { useWorkflow.setState({ error: String(error) }) }
}

// Continue observing only workflows started/resumed in this app session. Loading
// a saved document after restart does not authorize execution of later steps.
let poll: ReturnType<typeof setTimeout> | undefined
useWorkflow.subscribe(state => {
  if (poll) clearTimeout(poll)
  poll = undefined
  const status = useCreative.getState().document?.workflow?.status
  if (!state.busy && !state.error && !useCreative.getState().temporary && (status === "running" || status === "approval")) {
    poll = setTimeout(() => { void workflowAction(() => studioWorkflow.resume()) }, 1500)
  }
})
