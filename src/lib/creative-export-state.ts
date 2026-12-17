import { z } from "zod"
import { creativeMcpConnectionSchema, creativeMcpOperationSchema, sameCreativeMcpValue, type CreativeMcpObservation } from "./creative-mcp-contract"
import { assertOpenMotionBinding, captureOpenMotionConnection, captureOpenMotionExport, observeOpenMotionExport, openMotionBindingSchema, openMotionExportArtifact, parseOpenMotionResult, type OpenMotionBinding, type OpenMotionConnection, type OpenMotionExportCheckpoint, type OpenMotionExportJob } from "./open-motion"
import type { CreativeServiceEntry, CreativeServiceLink } from "./creative-services"

type MotionLink = Extract<CreativeServiceLink, { service: "motion" }>
type ExportArtifact = ReturnType<typeof openMotionExportArtifact>

export interface CreativeExportStateInput {
  owner: { projectId: string; expectedProjectRoot: string }
  link?: MotionLink | null
  /** The current discovered server; a reconnected session may have a new ID. */
  server: unknown
  exportEntry?: CreativeServiceEntry | null
  /** Full retained history, not the truncated list used to display recent work. */
  entries: readonly CreativeServiceEntry[]
  observations: Readonly<Record<string, CreativeMcpObservation | undefined>>
}

export interface CreativeExportTracking {
  /** Export-owned identity and guards, never the current folder-link binding. */
  binding: OpenMotionBinding
  connection: OpenMotionConnection
  checkpoint: OpenMotionExportCheckpoint
  replayed: boolean
}

interface ExportStateContext {
  exportEntry: CreativeServiceEntry | null
  latestStatusEntry: CreativeServiceEntry | null
  recoverRequestIds: string[]
}

export type CreativeExportState = ExportStateContext & (
  | { status: "none"; tracking: null; job: null; artifact: null; error: null }
  | { status: "ready"; tracking: CreativeExportTracking; job: OpenMotionExportJob; artifact: ExportArtifact; error: null }
  | { status: "unavailable"; tracking: CreativeExportTracking | null; job: null; artifact: null; error: string }
)

const exportArgumentsSchema = z.object({
  action: z.literal("request"),
  projectId: z.string().min(1).max(200),
  requestId: z.string().min(1).max(100),
  expectedRevision: z.string().regex(/^[a-f0-9]{64}$/),
  versionId: z.string().min(1).max(100),
}).strict()
const statusArgumentsSchema = z.object({
  projectId: z.string().min(1).max(200), exportJobId: z.string().min(1).max(100),
}).strict()
const liveServerSchema = z.object({ config: creativeMcpConnectionSchema }).passthrough()

function completedOutput(entry: CreativeServiceEntry, observation: CreativeMcpObservation | undefined): Record<string, unknown> {
  if (entry.status !== "completed" || observation?.status !== "completed" || observation.requestId !== entry.operation.requestId) {
    throw new Error(`The exact completed receipt for request ${entry.operation.requestId} is unavailable. Refresh that saved request; do not replay it.`)
  }
  const parsed = parseOpenMotionResult(observation.output)
  if (parsed.state !== "result") throw new Error(parsed.message)
  return parsed.data
}

/**
 * Resolve one retained export without borrowing the folder's mutable edit guards.
 * Status receipts are folded by immutable serviceGeneration (request order), not
 * by array position or response/observation time. Every retained predecessor is
 * required: a missing completed receipt could contain a terminal state.
 *
 * Only job/artifact represent current validated state. On any newer invalid or
 * missing receipt they are null, even when a prior receipt had a valid URL. A
 * retained tracking value is solely for explicit poll/cancel and receipt recovery.
 * A known-invalid payload never advances the accepted predecessor, but a later
 * valid receipt can recover. Unknown receipts and request ownership violations
 * cannot be skipped, because they may conceal an accepted terminal outcome.
 */
export function resolveCreativeExportState(input: CreativeExportStateInput): CreativeExportState {
  const exportEntry = input.exportEntry ?? null
  let latestStatusEntry: CreativeServiceEntry | null = null
  let tracking: CreativeExportTracking | null = null
  let recoverRequestIds: string[] = []
  if (!exportEntry) return { status: "none", exportEntry, latestStatusEntry, tracking: null, job: null, artifact: null, error: null, recoverRequestIds }

  const unavailable = (error: string): CreativeExportState => ({
    status: "unavailable", exportEntry, latestStatusEntry, tracking, job: null, artifact: null, error, recoverRequestIds,
  })
  try {
    const operation = creativeMcpOperationSchema.parse(exportEntry.operation)
    const args = exportArgumentsSchema.parse(operation.arguments)
    if (exportEntry.service !== "motion" || exportEntry.kind !== "export" || operation.tool !== "openmotion_export_request" || !exportEntry.attempted) {
      throw new Error("This saved request is not an attempted OpenMotion export.")
    }
    if (!input.link || input.link.service !== "motion") throw new Error("Restore the matching folder's OpenMotion link before tracking this export.")
    const linkedBinding = openMotionBindingSchema.parse(input.link.binding)
    const linkedConfig = creativeMcpConnectionSchema.parse(input.link.connection)
    const liveConfig = liveServerSchema.parse(input.server).config
    const connection = captureOpenMotionConnection(input.server)
    const expectedRoot = operation.expectedProjectRoot ?? ""
    if (operation.projectId !== input.owner.projectId || expectedRoot !== input.owner.expectedProjectRoot ||
      exportEntry.externalProjectId !== args.projectId || linkedBinding.externalProjectId !== args.projectId) {
      throw new Error("The export's original folder, root or external project no longer matches this workspace.")
    }
    if (!sameCreativeMcpValue(operation.connection, linkedConfig) || !sameCreativeMcpValue(operation.connection, liveConfig)) {
      throw new Error("The export's captured connection configuration changed. Restore that exact connection before tracking its job.")
    }
    assertOpenMotionBinding(linkedBinding, connection, input.owner)

    // This deterministic ID belongs to the immutable export operation. It is
    // deliberately not the original (or a later replacement) folder-link ID.
    const binding = openMotionBindingSchema.parse({
      version: 1, engine: "openmotion", id: operation.requestId,
      projectId: operation.projectId, expectedProjectRoot: expectedRoot,
      serverId: operation.connection.id, destination: connection.destination,
      externalProjectId: args.projectId, revision: args.expectedRevision,
      currentVersionId: args.versionId, title: "OpenMotion export",
      boundAt: new Date(exportEntry.createdAt).toISOString(),
    })
    const initialObservation = input.observations[operation.requestId]
    if (!initialObservation || initialObservation.status === "missing") {
      recoverRequestIds = [operation.requestId]
      return unavailable("Restore the original export receipt before tracking its remote job.")
    }
    const initial = captureOpenMotionExport(connection, binding, args.requestId, completedOutput(exportEntry, initialObservation))
    tracking = { binding, connection, checkpoint: initial.checkpoint, replayed: initial.replayed }
    const statuses = input.entries.filter(entry => entry.service === "motion" && entry.kind === "observe" &&
      entry.operation.tool === "openmotion_get_project" && entry.operation.projectId === operation.projectId &&
      entry.operation.connection.id === operation.connection.id && entry.operation.arguments.exportJobId === initial.checkpoint.jobId &&
      entry.operation.serviceGeneration >= operation.serviceGeneration)
      .sort((left, right) => left.operation.serviceGeneration - right.operation.serviceGeneration)
    latestStatusEntry = statuses.at(-1) ?? null
    const seenRequests = new Set([operation.requestId])
    const seenGenerations = new Set([operation.serviceGeneration])
    for (const entry of statuses) {
      const statusOperation = creativeMcpOperationSchema.parse(entry.operation)
      const statusArgs = statusArgumentsSchema.parse(statusOperation.arguments)
      if (seenRequests.has(statusOperation.requestId) || seenGenerations.has(statusOperation.serviceGeneration)) {
        throw new Error("The saved export status request order is ambiguous. Repair its retained history before using an artifact.")
      }
      seenRequests.add(statusOperation.requestId)
      seenGenerations.add(statusOperation.serviceGeneration)
      if (!entry.attempted || (statusOperation.expectedProjectRoot ?? "") !== expectedRoot ||
        entry.externalProjectId !== args.projectId || statusArgs.projectId !== args.projectId ||
        !sameCreativeMcpValue(statusOperation.connection, operation.connection)) {
        throw new Error(`Export status request ${statusOperation.requestId} belongs to another root, external project or captured connection.`)
      }
      const observation = input.observations[statusOperation.requestId]
      if (observation?.status === "completed" && observation.requestId !== statusOperation.requestId) {
        throw new Error(`The completed export status receipt belongs to another native request than ${statusOperation.requestId}.`)
      }
    }
    recoverRequestIds = statuses.filter(entry => {
      const observation = input.observations[entry.operation.requestId]
      return entry.status !== "completed" || observation?.status !== "completed"
    }).map(entry => entry.operation.requestId)
    if (recoverRequestIds.length) return unavailable("Restore every missing or unresolved export status receipt in request order before using the current job or artifact.")

    // The start receipt is also a predecessor; it may already be terminal.
    let job = observeOpenMotionExport(initial.checkpoint, { job: initial.job }, initial.job)
    let latestReceiptError: string | null = null
    for (const entry of statuses) {
      try {
        // Commit only a validated successor. A rejected running receipt must
        // never erase a terminal predecessor used by the next fresh check.
        const next = observeOpenMotionExport(initial.checkpoint, completedOutput(entry, input.observations[entry.operation.requestId]), job)
        job = next
        latestReceiptError = null
      } catch (failure) {
        latestReceiptError = failure instanceof Error ? failure.message : String(failure)
      }
    }
    if (latestReceiptError) return unavailable(latestReceiptError)
    const artifact = openMotionExportArtifact(job)
    return { status: "ready", exportEntry, latestStatusEntry, tracking, job, artifact, error: null, recoverRequestIds }
  } catch (failure) {
    return unavailable(failure instanceof Error ? failure.message : String(failure))
  }
}
