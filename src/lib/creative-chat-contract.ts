import { z } from "zod"
import type { CreativeServiceEntry } from "./creative-services"
import type { WorkspaceProject } from "./projects"

/** An origin identifies the conversation, never a mutable selected folder. */
export const creativeChatOriginSchema = z.object({
  kind: z.enum(["chat", "harness"]),
  conversationId: z.string().min(1).max(200),
  sourceMessageId: z.string().min(1).max(300).optional(),
}).strict()
export type CreativeChatOrigin = z.infer<typeof creativeChatOriginSchema>
export type CreativeChatConversation =
  | { kind: "chat"; id: string }
  | { kind: "harness"; id: string; projectId: string | null; root: string | null; archived?: boolean }
export interface CreativeChatSelection { projectId: string; expectedProjectRoot: string }
export interface CreativeChatBrief { id: string; conversationId: string; text: string; sourceMessageId?: string }
export interface CreativeChatDestination {
  project: WorkspaceProject | null
  canChoose: boolean
  issue: string | null
}

/** A command opens a reviewed brief; ordinary chat text keeps its normal route. */
export function openMotionChatCommand(value: string): string | null {
  const match = /^\/openmotion(?:\s+([\s\S]*))?$/i.exec(value.trim())
  return match ? (match[1] || "").trim() : null
}

export function harnessVideoDraftIssue(inputKind: string | null | undefined): string | null {
  if (inputKind === "independent") return null
  if (inputKind === "goal") return "This session is working on a goal. Its follow-ups use the Goal inputs form; the video brief stays here until you choose that destination."
  return "The session’s prompt destination is not ready. Refresh its input destination before adding a video follow-up."
}

function comparableRoot(value: string): string {
  const path = value.replace(/\\/g, "/").replace(/^\/\/\?\//, "").replace(/\/+$/, "")
  return /^[a-z]:\//i.test(path) || path.startsWith("//") ? path.toLowerCase() : path
}

export function sameCreativeChatConversation(origin: CreativeChatOrigin | undefined, conversation: CreativeChatConversation): boolean {
  return origin?.kind === conversation.kind && origin.conversationId === conversation.id
}

/** Resolve only durable ownership or an explicit destination chosen in this chat. */
export function resolveCreativeChatDestination(
  conversation: CreativeChatConversation,
  projects: readonly WorkspaceProject[],
  selection: CreativeChatSelection | null,
): CreativeChatDestination {
  const blocked = (issue: string): CreativeChatDestination => ({ project: null, canChoose: false, issue })
  if (!conversation.id) return blocked("Open a saved conversation before preparing video work.")
  if (conversation.kind === "harness" && conversation.archived) return blocked("This session is archived. Open an active conversation to prepare video work.")
  const bound = conversation.kind === "harness"
    ? projects.filter(project => project.id === conversation.projectId)
    : projects.filter(project => project.threadId === conversation.id)
  if (bound.length > 1) return blocked("This conversation has conflicting folder owners. Repair its folder links before preparing video work.")
  if (conversation.kind === "harness" && conversation.projectId && !bound.length) return blocked("The session’s saved folder is unavailable. Restore that folder before preparing video work.")
  const project = bound[0] || (selection ? projects.find(candidate => candidate.id === selection.projectId) : undefined)
  const canChoose = !bound.length
  if (!project) return { project: null, canChoose, issue: selection ? "The chosen folder is unavailable. Choose its current destination again." : null }
  if (project.status === "archived") return blocked("The video’s destination folder is archived. Restore it before preparing work.")
  if (conversation.kind === "harness" && conversation.projectId && comparableRoot(conversation.root || "") !== comparableRoot(project.rootPath || "")) {
    return blocked("The session’s saved folder root differs from this workspace. Restore the matching root before preparing video work.")
  }
  if (canChoose && selection && selection.expectedProjectRoot !== (project.rootPath || "")) {
    return { project: null, canChoose, issue: "The chosen folder root changed. Choose that destination again before preparing video work." }
  }
  return { project, canChoose, issue: null }
}

export function creativeChatEntries(
  entries: readonly CreativeServiceEntry[], conversation: CreativeChatConversation, project: WorkspaceProject | null,
): CreativeServiceEntry[] {
  if (!project) return []
  return entries.filter(entry => entry.service === "motion" && sameCreativeChatConversation(entry.origin, conversation) &&
    entry.operation.projectId === project.id && (entry.operation.expectedProjectRoot || "") === (project.rootPath || ""))
    .sort((left, right) => right.operation.serviceGeneration - left.operation.serviceGeneration)
}

export function creativeChatRequestStatus(status: CreativeServiceEntry["status"]): string {
  const labels: Record<CreativeServiceEntry["status"], string> = {
    prepared: "Prepared", dispatching: "Submitting to FRIDAY", running: "FRIDAY call running", approval: "Review required",
    cancel_requested: "FRIDAY cancellation requested", completed: "FRIDAY call completed — inspect the studio result",
    failed: "Call failed — check remote effects", cancelled: "FRIDAY call cancelled", interrupted: "FRIDAY call interrupted",
    uncertain: "Outcome unknown — restore its saved receipt",
  }
  return labels[status]
}
