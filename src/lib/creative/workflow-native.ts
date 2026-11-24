import { executeAiTurn } from "../ai"
import { invokeCommand, isDesktop } from "../ipc"
import type { RunEvent, RunRecord } from "../workspace-native"
import { workflowPreviewSchema, type Workflow } from "./workflow-schema"
import type { WorkflowEngine, WorkflowObservation } from "./workflow"

export function requireWorkflowDesktop() {
  if (!isDesktop) throw new Error("Workflow execution requires the Windows app. Browser preview can edit the graph.")
}
export interface RequestRun { run: RunRecord; events: RunEvent[] }
export async function inspectWorkflowRequest(context: Workflow["context"], requestId: string): Promise<WorkflowObservation | null> {
  requireWorkflowDesktop()
  const saved = await invokeCommand<RequestRun | null>("get_request_run", { requestId })
  if (!saved) return null
  const { run, events } = saved
  if (run.request_id !== requestId || run.thread_id !== context.threadId || (run.project_id ?? undefined) !== context.projectId || run.provider_profile_id !== context.providerProfileId) throw new Error("Native run ownership does not match this workflow.")
  const latest = events.filter(event => event.run_id === run.id).sort((a, b) => a.sequence - b.sequence).at(-1)
  if (run.status === "completed") {
    if (latest?.status !== "completed" || typeof latest.detail.show !== "string") throw new Error("The native completion receipt is unavailable. Check run history.")
    return { status: "completed", runId: run.id, output: latest.detail.show || String(latest.detail.say ?? "") }
  }
  if (run.status === "awaiting_confirmation") {
    const preview = workflowPreviewSchema.parse(latest?.detail.plan)
    if (preview.run_id !== run.id) throw new Error("The approval belongs to another run.")
    return { status: "approval", runId: run.id, preview }
  }
  if (run.status === "queued" || run.status === "running") return { status: "running", runId: run.id }
  if (!["failed", "cancelled", "interrupted"].includes(run.status)) throw new Error("Unrecognized native run state.")
  return { status: run.status as "failed" | "cancelled" | "interrupted", runId: run.id, error: String(latest?.detail.error ?? latest?.detail.message ?? "Execution stopped. Check the affected resources before retrying.") }
}
export const nativeWorkflowEngine: WorkflowEngine = {
  async execute(prompt, context, requestId) {
    requireWorkflowDesktop()
    await executeAiTurn(prompt, [], "command", { ...context, requestId, sourceIds: [] })
    const result = await inspectWorkflowRequest(context, requestId)
    if (!result) throw new Error("The native request has no execution record.")
    return result
  },
  inspect: inspectWorkflowRequest,
  async confirm(context, requestId, preview) {
    requireWorkflowDesktop()
    const current = await inspectWorkflowRequest(context, requestId)
    if (current?.status !== "approval" || JSON.stringify(current.preview) !== JSON.stringify(preview)) throw new Error("The preview changed. Refresh it before confirming.")
    await invokeCommand("confirm_plan", { planId: preview.id, confirmation: "confirm" })
    const result = await inspectWorkflowRequest(context, requestId)
    if (!result) throw new Error("The confirmed request has no execution record.")
    return result
  },
  async cancel(requestId) {
    requireWorkflowDesktop()
    await invokeCommand("cancel_request", { requestId })
  },
}
