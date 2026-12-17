import type { ProjectItem, WorkspaceProject } from "./projects"
import type { Message, Thread } from "./types"
import type { RunRecord } from "./workspace-native"
import { serviceRecordView } from "./service-catalog"

export const COMMAND_WORKFLOWS = [
  { id: "brand", title: "Brand presentation", description: "Original artwork, identity boards and real mockups.", action: "Open Brand Studio", view: "brand" },
  { id: "website", title: "Business website", description: "Agreed pages, a working preview and review checks.", action: "Open website Builder", view: "builder" },
  { id: "email", title: "Client email", description: "A reviewed draft with a portable email export.", action: "Open email composer", view: "email" },
  { id: "delivery", title: "Prepare a handoff", description: "Gather finished files, feedback and delivery notes.", action: "Open delivery workspace", view: "delivery" },
] as const
export type CommandWorkflow = typeof COMMAND_WORKFLOWS[number]
export const workflowNames = { brand: "Brand Studio", website: "Website builder", email: "Email composer", delivery: "Delivery" } as const
export const folderTones = { code: "blue", research: "amber", design: "coral", general: "slate" } as const

export interface CommandResult {
  id: string
  title: string
  detail: string
  kind: "Completed request" | "Answer" | "Saved work"
  at: number
  threadId?: string
  messageId?: string
  projectId?: string
  itemId?: string
  view?: string
}

export function commandPreview(value: string, maximum = 180): string {
  const plain = value.replace(/```[\s\S]*?```/g, " [code] ").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*_#>`]/g, "").replace(/\s+/g, " ").trim()
  return plain.length > maximum ? plain.slice(0, maximum - 1).trimEnd() + "…" : plain
}

function finalAnswer(message: Message): boolean {
  const pending = message.pendingPlan || message.pending_plan
  return message.role === "assistant" && Boolean(message.show || message.content || message.say)
    && (!pending || ["done", "completed"].includes(pending.status))
    && !(message.toolCalls || message.tool_calls || []).some(call => ["pending", "running", "failed", "refused", "cancelled", "interrupted"].includes(call.status))
    && !/^\s*### Request stopped\b/.test(message.show || message.content)
}

/** Completed runs and existing answers are evidence; an unfinished task is not an output. */
export function commandResults(runs: RunRecord[], threads: Thread[], items: ProjectItem[], maximum = 6): CommandResult[] {
  const completed = runs.filter(run => run.status === "completed")
  const runIds = new Set(runs.map(run => run.id))
  const results: CommandResult[] = completed.map(run => {
    const thread = threads.find(record => record.id === run.thread_id)
    const message = thread?.messages.slice().reverse().find(record => record.runId === run.id && finalAnswer(record))
    return { id: `run:${run.id}`, title: commandPreview(run.utterance, 100) || "Completed request", detail: message ? commandPreview(message.show || message.content || message.say || "") : "Open execution history for the recorded details.", kind: "Completed request", at: run.updated_at, threadId: thread?.id, messageId: message?.id, projectId: run.project_id || undefined }
  })
  for (const thread of threads) for (const message of thread.messages) {
    if (!finalAnswer(message) || (message.runId && runIds.has(message.runId))) continue
    results.push({ id: `message:${message.id}`, title: commandPreview(message.say || message.show || message.content, 100), detail: commandPreview(message.show || message.content || message.say || ""), kind: "Answer", at: Date.parse(message.created_at) || 0, threadId: thread.id, messageId: message.id, projectId: message.projectId })
  }
  for (const item of items) {
    if (item.status !== "done" || !item.description?.trim() || !["note", "task"].includes(item.type)) continue
    const workflow = serviceRecordView(item)
    // Structured workflow records belong in their actual editor, not a JSON excerpt.
    results.push({ id: `item:${item.id}`, title: item.title, detail: workflow ? workflow === "brand" ? "Saved brand work · open its original artwork and board." : "Completed service steps · open the delivery and review evidence." : commandPreview(item.description), kind: "Saved work", at: 0, projectId: item.projectId || undefined, itemId: item.id, view: workflow === "services" ? "delivery" : workflow || (item.type === "note" ? "notes" : "tasks") })
  }
  return results.sort((left, right) => right.at - left.at || left.id.localeCompare(right.id)).slice(0, maximum)
}

export function activeCommandRuns(runs: RunRecord[]): RunRecord[] {
  return runs.filter(run => ["queued", "running", "awaiting_confirmation"].includes(run.status)).sort((left, right) => right.updated_at - left.updated_at)
}

/** Home never inherits an editor's selected task or sources. Scope is captured at submission. */
export function commandRequestContext(project: WorkspaceProject | undefined, threadId: string | null, providerProfileId: string) {
  return { projectId: project?.id, threadId: threadId || undefined, providerProfileId: project?.providerId || providerProfileId, sourceIds: [] as string[], taskId: undefined, expectedProjectRoot: project?.rootPath }
}
