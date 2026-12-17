import { z } from "zod"
import { captureSchema, useDailyWork, type Capture } from "./daily-work"
import { itemSchema, useProjects, type ProjectItem } from "./projects"
import { invokeCommand, isDesktop } from "./ipc"
import type { DshSession, DshSessionMessage } from "./dsh-harness"
import { dshResultActionSchema, dshResultOriginSchema, dshResultSourceSchema } from "./dsh-result-origin"
import { durableWorkspaceWrite, flushWorkspaceWrites } from "./workspace-native"

const identity = z.string().min(1).max(200).refine(value => value.trim().length > 0 && !/[\u0000-\u001f\u007f]/.test(value))
const positive = z.number().int().positive().safe()
const timestamp = z.number().int().nonnegative().safe()
const version = z.string().regex(/^[a-f0-9]{64}$/)
const selectionSchema = z.object({
  sessionId: identity, sdkSessionId: identity, projectId: identity.nullable(),
  messageId: identity, sequence: positive, actionIds: z.array(identity).max(6),
}).strict()
const previewSchema = z.object({
  selection: selectionSchema,
  message: z.object({ sessionId: identity, sdkMessageId: identity, sequence: positive, role: z.literal("assistant"),
    text: z.string().min(1).max(65_536), occurredAt: timestamp, sdkOccurredAt: timestamp, truncated: z.boolean() }).strict(),
  origin: dshResultOriginSchema, sources: z.array(dshResultSourceSchema).max(6),
  candidates: z.array(z.object({ action: dshResultActionSchema, sourceCount: positive.max(6), sourcesLimited: z.boolean() }).strict()).max(20),
  candidatesLimited: z.boolean(), previewVersion: version, canLink: z.boolean(),
  draftContext: z.string().min(1).nullable(), draftContextIssue: z.string().min(1).max(1000).nullable(),
}).strict()
const savedSchema = z.object({
  selection: selectionSchema, previewVersion: version, operationId: z.string().uuid(),
  answer: captureSchema, sources: z.array(captureSchema).max(6), followUp: itemSchema.nullable(),
  alreadySaved: z.boolean(), linkedAnswer: z.boolean(), linkedFollowUp: z.boolean(),
}).strict()
const saveOptionsSchema = z.object({
  operationId: z.string().uuid().refine(value => value === value.toLowerCase()), title: z.string().trim().min(1).max(1000),
  followUp: z.object({ title: z.string().trim().min(1).max(1000), text: z.string().max(20_000) }).strict().nullable(),
  linkToSession: z.boolean(),
}).strict()
const workspaceSnapshotSchema = z.object({
  version: positive, projects: z.array(z.object({ id: identity })),
  captures: z.array(captureSchema), items: z.array(itemSchema),
})

export type DshAnswerSelection = z.infer<typeof selectionSchema>
export type DshAnswerPreview = z.infer<typeof previewSchema>
export type DshAnswerSaved = z.infer<typeof savedSchema>
export type DshAnswerSaveOptions = z.infer<typeof saveOptionsSchema>

function desktop() {
  if (!isDesktop) throw new Error("Saving recorded Harness answers requires the FRIDAY Windows app.")
}

function canonicalSelection(selection: DshAnswerSelection): DshAnswerSelection {
  const captured = selectionSchema.parse({ ...selection, actionIds: [...selection.actionIds].sort() })
  if (new Set(captured.actionIds).size !== captured.actionIds.length) throw new Error("Select each recorded research action once.")
  return captured
}

export function captureDshAnswer(session: Pick<DshSession, "id" | "sdkSessionId" | "projectId">, message: DshSessionMessage): DshAnswerSelection {
  if (message.role !== "assistant" || message.sessionId !== session.id) throw new Error("Select an actual assistant answer from this session.")
  return canonicalSelection({ sessionId: session.id, sdkSessionId: session.sdkSessionId, projectId: session.projectId,
    messageId: message.sdkMessageId, sequence: message.sequence, actionIds: [] })
}

export function sameDshAnswerOwner(left: DshAnswerSelection, right: DshAnswerSelection): boolean {
  return left.sessionId === right.sessionId && left.sdkSessionId === right.sdkSessionId && left.projectId === right.projectId
    && left.messageId === right.messageId && left.sequence === right.sequence
}

function sameSelection(left: DshAnswerSelection, right: DshAnswerSelection): boolean {
  return sameDshAnswerOwner(left, right) && JSON.stringify(left.actionIds) === JSON.stringify(right.actionIds)
}

function readableWorkspace() {
  const daily = useDailyWork.getState(), projects = useProjects.getState()
  if (!daily.ready || daily.error || !projects.ready || projects.loadError) throw new Error(daily.error || projects.loadError || "Local workspace is still opening.")
  return { daily, projects }
}

function requireWorkspace(projectId: string | null) {
  const { projects } = readableWorkspace()
  if (projectId && !projects.projects.some(project => project.id === projectId)) throw new Error("The answer's project no longer exists.")
}

function validatePreview(raw: unknown, selection: DshAnswerSelection): DshAnswerPreview {
  const preview = previewSchema.parse(raw)
  const origin = preview.origin, message = preview.message
  if (!sameSelection(preview.selection, selection) || message.sessionId !== selection.sessionId
    || message.sdkMessageId !== selection.messageId || message.sequence !== selection.sequence
    || origin.sessionId !== selection.sessionId || origin.sdkSessionId !== selection.sdkSessionId
    || origin.projectId !== selection.projectId || origin.messageId !== selection.messageId || origin.sequence !== selection.sequence
    || origin.occurredAt !== message.occurredAt || origin.messageTruncated !== message.truncated || origin.source !== undefined
    || JSON.stringify(origin.actions.map(action => action.id)) !== JSON.stringify(selection.actionIds)
    || preview.sources.some(source => !selection.actionIds.includes(source.actionId))
    || (!origin.sourcesLimited && selection.actionIds.some(id => !preview.sources.some(source => source.actionId === id)))) {
    throw new Error("Recorded answer preview does not match the selected native identities.")
  }
  for (const action of [...origin.actions, ...preview.candidates.map(candidate => candidate.action)]) {
    if ((action.memberBindingId === null && (action.rootSdkSessionId !== null || action.sdkSessionId !== selection.sdkSessionId))
      || (action.memberBindingId !== null && action.rootSdkSessionId !== selection.sdkSessionId)) {
      throw new Error("Recorded research receipt belongs to another session actor.")
    }
  }
  if (new Set(preview.candidates.map(candidate => candidate.action.id)).size !== preview.candidates.length
    || (preview.draftContext === null) === (preview.draftContextIssue === null)
    || (preview.draftContext !== null && new TextEncoder().encode(preview.draftContext).length > 8000)) {
    throw new Error("Recorded answer preview exceeds its bounded native contract.")
  }
  return preview
}

/** Only exact identities leave the renderer; content and sources are rebuilt natively. */
export async function previewDshAnswer(selection: DshAnswerSelection, isCurrent: () => boolean): Promise<DshAnswerPreview | null> {
  desktop()
  const captured = canonicalSelection(selection)
  await flushWorkspaceWrites()
  if (!isCurrent()) return null
  requireWorkspace(captured.projectId)
  const raw = await invokeCommand<unknown>("dsh_answer_preview", { selection: captured })
  if (!isCurrent()) return null
  return validatePreview(raw, captured)
}

function sameOrigin(record: Capture | ProjectItem, preview: DshAnswerPreview, source?: DshAnswerPreview["sources"][number]): boolean {
  if (record.origin?.threadId !== `harness-${preview.selection.sessionId}` || record.origin.messageId !== preview.selection.messageId || !record.origin.harness) return false
  const expected = dshResultOriginSchema.parse({ ...preview.origin, ...(source ? { source } : {}) })
  return JSON.stringify(record.origin.harness) === JSON.stringify(expected)
}

function validateSaved(raw: unknown, preview: DshAnswerPreview, options: DshAnswerSaveOptions): DshAnswerSaved {
  const saved = savedSchema.parse(raw), owner = preview.selection
  const answerId = `harness-answer-${options.operationId}`
  const sourceIds = preview.sources.map((_, index) => `harness-source-${options.operationId}-${index}`)
  if (!sameSelection(saved.selection, owner) || saved.previewVersion !== preview.previewVersion || saved.operationId !== options.operationId
    || saved.answer.id !== answerId || saved.answer.title !== options.title || saved.answer.text !== preview.message.text
    || saved.answer.sourceKind !== "idea" || (saved.answer.projectId ?? null) !== owner.projectId || !saved.answer.inbox
    || saved.answer.url !== undefined || saved.answer.path !== undefined || saved.answer.extractionError !== undefined
    || JSON.stringify(saved.answer.sourceIds) !== JSON.stringify(sourceIds) || !sameOrigin(saved.answer, preview)
    || saved.sources.length !== preview.sources.length) throw new Error("Saved answer acknowledgement has inconsistent native provenance.")
  saved.sources.forEach((record, index) => {
    const source = preview.sources[index]
    if (record.id !== sourceIds[index] || record.title !== source.title || record.text !== source.excerpt || record.url !== source.url
      || record.sourceKind !== "url" || (record.projectId ?? null) !== owner.projectId || record.capturedAt !== saved.answer.capturedAt
      || !record.inbox || record.path !== undefined || record.extractionError !== undefined || record.sourceIds !== undefined
      || !sameOrigin(record, preview, source)) throw new Error("Saved source acknowledgement does not match its recorded research receipt.")
  })
  const task = saved.followUp, wanted = options.followUp
  if (Boolean(task) !== Boolean(wanted)) throw new Error("Saved follow-up acknowledgement does not match the reviewed request.")
  if (task && wanted && (task.id !== `harness-followup-${options.operationId}` || task.projectId !== (owner.projectId ?? "")
    || task.type !== "task" || task.status !== "todo" || task.title !== wanted.title || task.description !== wanted.text.trim()
    || JSON.stringify(task.sourceIds) !== JSON.stringify([answerId, ...sourceIds])
    || JSON.stringify(task.sourceLinks) !== JSON.stringify([...new Set(preview.sources.map(source => source.url))])
    || !sameOrigin(task, preview))) throw new Error("Saved follow-up lost its captured project, answer or source identities.")
  if ((!task && saved.linkedFollowUp) || (!saved.alreadySaved && (saved.linkedAnswer !== options.linkToSession
    || saved.linkedFollowUp !== (options.linkToSession && Boolean(wanted))))) throw new Error("Saved conversation links do not match the reviewed request.")
  return saved
}

interface PublicationScope {
  projectId: string | null
  captureIds: string[]
  taskId: string | null
}

function publicationFingerprint(scope: PublicationScope): string {
  const { daily, projects } = readableWorkspace()
  return JSON.stringify([
    scope.projectId === null || projects.projects.some(project => project.id === scope.projectId),
    scope.captureIds.map(id => daily.captures.find(record => record.id === id) ?? null),
    scope.taskId ? projects.items.find(record => record.id === scope.taskId) ?? null : null,
  ])
}

function publishRecords(scope: PublicationScope, captures: Capture[], task: ProjectItem | null) {
  const ids = new Set(scope.captureIds)
  useDailyWork.setState(state => ({ captures: [...state.captures.filter(record => !ids.has(record.id)), ...captures] }))
  if (scope.taskId) {
    const taskId = scope.taskId
    useProjects.setState(state => ({ items: [...state.items.filter(record => record.id !== taskId), ...(task ? [task] : [])] }))
  }
}

/** Queue after optimistic edits/deletion; read actual saved records rather than replaying the old acknowledgement. */
async function reconcileCommittedRecords(scope: PublicationScope): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let changed = false
    await durableWorkspaceWrite(async () => {
      const expected = publicationFingerprint(scope)
      const snapshot = workspaceSnapshotSchema.parse(await invokeCommand<unknown>("workspace_snapshot"))
      if (publicationFingerprint(scope) !== expected) { changed = true; return }
      const { projects } = readableWorkspace()
      const projectIds = new Set(snapshot.projects.map(project => project.id))
      if (scope.projectId && projectIds.has(scope.projectId) !== projects.projects.some(project => project.id === scope.projectId)) {
        throw new Error("The saved answer is durable, but the workspace owner could not be reconciled. Reopen saved work after local changes finish.")
      }
      const ids = new Set(scope.captureIds)
      const captures = snapshot.captures.filter(record => ids.has(record.id))
      const tasks = scope.taskId ? snapshot.items.filter(record => record.id === scope.taskId) : []
      if (new Set(captures.map(record => record.id)).size !== captures.length || tasks.length > 1
        || captures.some(record => record.projectId && !projectIds.has(record.projectId))
        || tasks.some(record => record.projectId && !projectIds.has(record.projectId))) {
        throw new Error("The saved answer's current workspace records have inconsistent ownership. Existing local work was retained.")
      }
      publishRecords(scope, captures, tasks[0] ?? null)
    })
    if (!changed) return
  }
  throw new Error("The answer was saved, but local work kept changing during reconciliation. Reopen saved work to read its current records.")
}

/** The queue serializes one native atomic save; it does not call generic saves again. */
export async function saveDshAnswer(preview: DshAnswerPreview, options: DshAnswerSaveOptions, isCurrent: () => boolean): Promise<DshAnswerSaved | null> {
  desktop()
  const captured = validatePreview(preview, canonicalSelection(preview.selection))
  const reviewed = saveOptionsSchema.parse({ ...options, followUp: options.followUp ? { ...options.followUp } : null })
  if (reviewed.linkToSession && !captured.canLink) throw new Error("Archived sessions cannot receive new linked work.")
  await flushWorkspaceWrites()
  if (!isCurrent()) return null
  requireWorkspace(captured.selection.projectId)
  let result: DshAnswerSaved | null = null
  let reconcile = false
  const scope: PublicationScope = {
    projectId: captured.selection.projectId,
    captureIds: [`harness-answer-${reviewed.operationId}`, ...captured.sources.map((_, index) => `harness-source-${reviewed.operationId}-${index}`)],
    taskId: reviewed.followUp ? `harness-followup-${reviewed.operationId}` : null,
  }
  await durableWorkspaceWrite(async () => {
    if (!isCurrent()) return
    requireWorkspace(captured.selection.projectId)
    const expected = publicationFingerprint(scope)
    const raw = await invokeCommand<unknown>("dsh_answer_save", { request: {
      selection: captured.selection, previewVersion: captured.previewVersion, ...reviewed,
    } })
    const saved = validateSaved(raw, captured, reviewed)
    // Selection-only switches still publish under the captured owner. A newer
    // optimistic edit/removal owns the UI until a later queued native read.
    reconcile = publicationFingerprint(scope) !== expected
    if (!reconcile) publishRecords(scope, [saved.answer, ...saved.sources], saved.followUp)
    result = saved
  })
  if (reconcile) await reconcileCommittedRecords(scope)
  return isCurrent() ? result : null
}

/** Re-read persisted identities before an explicit append; this never sends. */
export async function addDshAnswerToDraft(preview: DshAnswerPreview, isCurrent: () => boolean,
  apply: (sessionId: string, projectId: string | null, text: string) => boolean | Promise<boolean>): Promise<boolean> {
  const captured = canonicalSelection(preview.selection), expected = preview.previewVersion
  const current = await previewDshAnswer(captured, isCurrent)
  if (!current || !isCurrent()) return false
  if (current.previewVersion !== expected) throw new Error("The recorded answer or selected research changed. Review it again before adding it to the draft.")
  if (!current.canLink) throw new Error("Archived conversations cannot receive draft context.")
  if (!current.draftContext) throw new Error(current.draftContextIssue || "Recorded answer context is unavailable.")
  const accepted = await apply(captured.sessionId, captured.projectId, current.draftContext)
  return isCurrent() && accepted
}
