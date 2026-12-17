import { captureSchema, resumeSchema, routineSchema, useDailyWork, type ResumeRecord, type Routine } from "./daily-work"
import { invokeCommand, isDesktop } from "./ipc"
import { useProjects } from "./projects"
import { openWorkRecord } from "./work-navigation"
import { flushWorkspaceWrites } from "./workspace-native"

export type DshWorkKind = "task" | "capture" | "routine" | "resume"
export interface DshWorkOwner { id: string; projectId: string | null }
export interface DshWorkReference { kind: DshWorkKind; recordId: string }
export interface DshWorkCandidate extends DshWorkReference { title: string; recordVersion: string }
export interface DshWorkLink extends DshWorkReference {
  title: string | null
  available: boolean
  useAsContext: boolean
  linkedAt: number
}
export interface DshWorkContext { text: string; recordCount: number; truncatedCount: number }
interface OpenedWork extends DshWorkReference { projectId: string | null; record: unknown }
export type DshDailyInspection = { kind: "routine"; record: Routine } | { kind: "resume"; record: ResumeRecord }

export function dshWorkKindLabel(kind: DshWorkKind): string {
  switch (kind) {
    case "task": return "Task"
    case "capture": return "Saved source"
    case "routine": return "Routine"
    case "resume": return "Saved checkpoint"
  }
}

function args(owner: DshWorkOwner) {
  if (!isDesktop) throw new Error("Linked Harness work requires the Windows app.")
  return { sessionId: owner.id, projectId: owner.projectId }
}

/** Copy identity before awaiting: callers may switch sessions during native work. */
export function captureDshWorkOwner(owner: DshWorkOwner): DshWorkOwner {
  return { id: owner.id, projectId: owner.projectId }
}

export function sameDshWorkOwner(left: DshWorkOwner, right: DshWorkOwner): boolean {
  return left.id === right.id && left.projectId === right.projectId
}

export async function getDshWorkCandidates(owner: DshWorkOwner): Promise<DshWorkCandidate[]> {
  return invokeCommand("dsh_work_link_candidates", args(owner))
}

export async function getDshWorkLinks(owner: DshWorkOwner): Promise<DshWorkLink[]> {
  return invokeCommand("dsh_work_links_list", args(owner))
}

export async function attachDshWork(owner: DshWorkOwner, candidate: DshWorkCandidate): Promise<void> {
  return invokeCommand("dsh_work_link_attach", { ...args(owner), kind: candidate.kind, recordId: candidate.recordId, recordVersion: candidate.recordVersion })
}

export async function removeDshWork(owner: DshWorkOwner, link: DshWorkReference): Promise<void> {
  return invokeCommand("dsh_work_link_remove", { ...args(owner), kind: link.kind, recordId: link.recordId })
}

export async function selectDshWorkContext(owner: DshWorkOwner, link: DshWorkReference, selected: boolean): Promise<void> {
  return invokeCommand("dsh_work_link_set_context", { ...args(owner), kind: link.kind, recordId: link.recordId, selected })
}

export async function getDshWorkContext(owner: DshWorkOwner): Promise<DshWorkContext> {
  return invokeCommand("dsh_work_links_context", args(owner))
}

/** Use normal record navigation only after a fresh native ownership check. */
export async function openDshWork(owner: DshWorkOwner, link: DshWorkReference, isCurrent: () => boolean): Promise<boolean> {
  if (link.kind === "routine" || link.kind === "resume") throw new Error("Saved routines and checkpoints use read-only inspection.")
  const captured = captureDshWorkOwner(owner)
  const reference = { kind: link.kind, recordId: link.recordId }
  const commandArgs = { ...args(captured), ...reference }
  await flushWorkspaceWrites()
  if (!isCurrent()) return false
  const result = await invokeCommand<OpenedWork>("dsh_work_link_open", commandArgs)
  if (!isCurrent()) return false
  if (result.kind !== reference.kind || result.recordId !== reference.recordId || result.projectId !== captured.projectId) {
    throw new Error("Linked work returned a different workspace record.")
  }
  if (result.kind === "capture") {
    const capture = captureSchema.parse(result.record)
    if (capture.id !== reference.recordId || (capture.projectId || null) !== captured.projectId) throw new Error("This source moved to another workspace.")
    const current = useDailyWork.getState()
    if (!current.ready || current.error) throw new Error(current.error || "Saved sources are still opening.")
    const local = current.captures.find(record => record.id === capture.id)
    if (!local || (local.projectId || null) !== captured.projectId) throw new Error("This source is no longer available in this workspace.")
    // Quick Capture deliberately retains dismissed drafts; saved writes do not include them.
    const draft = current.draft
    const hasDraft = Boolean(draft.id || draft.title || draft.text || draft.url || draft.path || draft.extractionError || draft.origin)
    if (hasDraft) {
      const savedDraft = current.captures.find(record => record.id === draft.id)
      const parsedDraft = captureSchema.safeParse(draft)
      const parsedSaved = captureSchema.safeParse(savedDraft)
      const unsaved = !parsedDraft.success || !parsedSaved.success || JSON.stringify(parsedDraft.data) !== JSON.stringify(parsedSaved.data)
      if (unsaved) {
        if (draft.id !== capture.id) throw new Error("Save your current capture draft before opening another source. Your text is still available in Quick capture.")
        current.openCapture()
        return true
      }
    }
    current.openCapture(capture)
  } else {
    const current = useProjects.getState()
    if (!current.ready || current.loadError) throw new Error(current.loadError || "Saved tasks are still opening.")
    const task = current.items.find(item => item.id === reference.recordId && item.type === "task" && (item.projectId || null) === captured.projectId)
    if (!task) throw new Error("This task is no longer available in this workspace.")
    openWorkRecord(captured.projectId || "", "tasks", task.id)
  }
  return true
}

/** Inspect saved daily work without running steps, replacing a draft or resuming a legacy thread. */
export async function inspectDshDailyWork(owner: DshWorkOwner, link: DshWorkReference, isCurrent: () => boolean): Promise<DshDailyInspection | null> {
  if (link.kind !== "routine" && link.kind !== "resume") throw new Error("Only routines and saved checkpoints use this inspector.")
  const captured = captureDshWorkOwner(owner)
  const reference = { kind: link.kind, recordId: link.recordId }
  const commandArgs = { ...args(captured), ...reference }
  await flushWorkspaceWrites()
  if (!isCurrent()) return null
  const result = await invokeCommand<OpenedWork>("dsh_work_link_open", commandArgs)
  if (!isCurrent()) return null
  if (result.kind !== reference.kind || result.recordId !== reference.recordId || result.projectId !== captured.projectId) {
    throw new Error("Linked work returned a different workspace record.")
  }
  const current = useDailyWork.getState()
  if (!current.ready || current.error) throw new Error(current.error || "Saved daily work is still opening.")
  if (reference.kind === "routine") {
    const routine = routineSchema.parse(result.record)
    if (routine.id !== reference.recordId || (routine.projectId || null) !== captured.projectId) throw new Error("This routine moved to another workspace.")
    const local = current.routines.find(record => record.id === routine.id)
    if (!local || (local.projectId || null) !== captured.projectId) throw new Error("This routine is no longer available in this workspace.")
    return { kind: "routine", record: routine }
  }
  const checkpoint = resumeSchema.parse(result.record)
  if (checkpoint.id !== reference.recordId || checkpoint.projectId !== captured.projectId) throw new Error("This checkpoint moved to another workspace.")
  const local = current.resumes.find(record => record.id === checkpoint.id)
  if (!local || local.projectId !== captured.projectId) throw new Error("This checkpoint is no longer available in this workspace.")
  return { kind: "resume", record: checkpoint }
}

/** A late context response cannot append to another session's draft. */
export async function addDshWorkContextToDraft(
  owner: DshWorkOwner,
  isCurrent: () => boolean,
  onUseContext: (sessionId: string, projectId: string | null, text: string) => boolean | Promise<boolean>,
): Promise<DshWorkContext | null> {
  const captured = captureDshWorkOwner(owner)
  const result = await getDshWorkContext(captured)
  if (!isCurrent()) return null
  const accepted = await onUseContext(captured.id, captured.projectId, result.text)
  return accepted && isCurrent() ? result : null
}
