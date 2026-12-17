import { create } from "zustand"
import { z } from "zod"
import { canCommitCreativeMcpObservation, creativeMcpConnectionSchema, creativeMcpOperationSchema, sameCreativeMcpValue, type CreativeMcpOperation, type CreativeMcpObservation, type CreativeMcpPreview, type CreativeMcpServiceStateSnapshot } from "./creative-mcp-contract"
import { inspectCreativeMcpOperation, submitCreativeMcpOperation, confirmCreativeMcpOperation, cancelCreativeMcpOperation } from "./creative-mcp-reviewed"
import { captureOpenDesignProjectBinding, openDesignBindingSchema } from "./open-design"
import { captureOpenMotionConnection, observeOpenMotionProject, openMotionBindingSchema, parseOpenMotionResult } from "./open-motion"
import { useProjects, flushProjects } from "./projects"
import { useSettings } from "./settings"
import { useMcp } from "./mcp"
import { parseMcpArguments } from "./mcp-tool-form"
import { isDesktop } from "./ipc"
import { registerBackgroundStop } from "./execution-stop"
import { creativeChatOriginSchema, type CreativeChatOrigin } from "./creative-chat-contract"

const service = z.enum(["design", "motion"])
export type CreativeService = z.infer<typeof service>
const kind = z.enum(["inspect", "create", "generate", "observe", "cancel", "artifact", "export", "restore", "advanced"])
const status = z.enum(["prepared", "dispatching", "running", "approval", "cancel_requested", "completed", "failed", "cancelled", "interrupted", "uncertain"])
export const creativeServiceLinkSchema = z.discriminatedUnion("service", [
  z.object({ service: z.literal("design"), connection: creativeMcpConnectionSchema, binding: openDesignBindingSchema }),
  z.object({ service: z.literal("motion"), connection: creativeMcpConnectionSchema, binding: openMotionBindingSchema }),
])
export type CreativeServiceLink = z.infer<typeof creativeServiceLinkSchema>
/** Pure ownership check shared by preparation guards and studio affordances. */
export function creativeServiceLinkIssue(
  link: CreativeServiceLink | null | undefined,
  project: { id: string; rootPath?: string } | null | undefined,
  connection: CreativeMcpOperation["connection"] | null | undefined,
): string | null {
  if (!link) return "Inspect and link this studio project before preparing linked work."
  if (!project || project.id !== link.binding.projectId || (project.rootPath || "") !== (link.binding.expectedProjectRoot || "")) return "The owning folder changed. Inspect and link this studio project again."
  const connectionId = link.service === "design" ? link.binding.connectionId : link.binding.serverId
  if (!connection || connection.id !== connectionId || !sameCreativeMcpValue(connection, link.connection)) return "The linked studio connection changed. Inspect and link this studio project again."
  return null
}
const entrySchema = z.object({ service, kind, externalProjectId: z.string().max(200), operation: creativeMcpOperationSchema,
  origin: creativeChatOriginSchema.optional(),
  attempted: z.boolean(), status, acknowledged: z.boolean().default(false), createdAt: z.number().finite(),
  observedAt: z.number().finite().optional(), error: z.string().max(8000).optional() })
export type CreativeServiceEntry = z.infer<typeof entrySchema>
const savedSchema = z.object({ version: z.literal(1), links: z.array(creativeServiceLinkSchema).max(200), entries: z.array(entrySchema).max(500) })
export const CREATIVE_SERVICES_STORAGE_KEY = "friday-creative-services-v1"
type Saved = z.infer<typeof savedSchema>
export function parseCreativeServices(value: unknown): Saved {
  const parsed = savedSchema.parse(value)
  if (new Set(parsed.entries.map(entry => entry.operation.requestId)).size !== parsed.entries.length) throw new Error("Duplicate creative request identity.")
  if (new Set(parsed.links.map(link => `${link.binding.projectId}:${link.service}`)).size !== parsed.links.length) throw new Error("Duplicate creative project link.")
  for (const link of parsed.links) {
    const id = link.service === "design" ? link.binding.connectionId : link.binding.serverId
    if (id !== link.connection.id) throw new Error("Creative project connection changed.")
  }
  return parsed
}
function initial() {
  try {
    const raw = localStorage.getItem(CREATIVE_SERVICES_STORAGE_KEY)
    return { ...(raw ? parseCreativeServices(JSON.parse(raw)) : { version: 1 as const, links: [], entries: [] }), storageError: null }
  } catch {
    return { version: 1 as const, links: [] as CreativeServiceLink[], entries: [] as CreativeServiceEntry[], storageError: "Saved creative service progress could not be read. Original data is retained; repair it before starting another request." }
  }
}
const reads = new Set<CreativeServiceEntry["kind"]>(["inspect", "observe", "artifact"])
const terminalStatuses = new Set<CreativeServiceEntry["status"]>(["completed", "failed", "cancelled", "interrupted", "uncertain"])
export function creativeServiceNeedsReview(entry: CreativeServiceEntry): boolean {
  return !entry.acknowledged && (["prepared", "dispatching", "running", "approval", "cancel_requested"].includes(entry.status) || entry.attempted && ["uncertain", "failed", "interrupted"].includes(entry.status))
}
export function retainCreativeServiceEntry(entries: CreativeServiceEntry[], entry: CreativeServiceEntry): CreativeServiceEntry[] {
  if (entries.length > 500) throw new Error("Creative request history is full. Export or repair its saved checkpoints before continuing.")
  const previous = entries.find(row => row.operation.requestId === entry.operation.requestId)
  if (previous && !sameCreativeMcpValue(previous.operation, entry.operation)) throw new Error("A saved request cannot identify different creative work.")
  const next = previous ? entries.map(row => row === previous ? entry : row) : [entry, ...entries]
  for (let excess = next.length - 500; excess > 0; excess -= 1) {
    let index = -1
    for (let candidate = next.length - 1; candidate >= 0; candidate -= 1) {
      const row = next[candidate]
      if (row.operation.requestId !== entry.operation.requestId && !creativeServiceNeedsReview(row)) { index = candidate; break }
    }
    if (index < 0) throw new Error("Resolve existing creative requests before starting more work.")
    next.splice(index, 1)
  }
  return next
}
interface ServiceIntent {
  service: CreativeService; kind: CreativeServiceEntry["kind"]; projectId: string; connectionId: string
  externalProjectId: string; tool: string; arguments: Record<string, unknown>; label: string
  origin?: CreativeChatOrigin
}
function isStudioSetup(intent: ServiceIntent): boolean {
  if (intent.kind === "create") return intent.externalProjectId === "unlinked" && intent.tool === (intent.service === "design" ? "create_project" : "openmotion_create_project")
  if (intent.kind !== "inspect" || intent.tool !== (intent.service === "design" ? "get_project" : "openmotion_get_project")) return false
  return sameCreativeMcpValue(intent.arguments, intent.service === "design" ? { project: intent.externalProjectId } : { projectId: intent.externalProjectId })
}
interface ServicesStore extends Saved {
  storageError: string | null; saveError: string | null; busy: string[]; error: string | null
  observations: Record<string, CreativeMcpObservation>
  start: (intent: ServiceIntent) => Promise<void>
  refresh: (requestId: string) => Promise<void>
  confirm: (requestId: string, preview: CreativeMcpPreview, confirmation: "confirm") => Promise<void>
  cancel: (requestId: string) => Promise<void>
  saveLink: (link: CreativeServiceLink, requestId: string) => void
  acknowledge: (requestId: string) => void
}
function key(projectId: string, engine: CreativeService) { return `${projectId}:${engine}` }
export const useCreativeServices = create<ServicesStore>((set, get) => {
  let latestGeneration = 0
  const nextGeneration = () => {
    for (const entry of get().entries) latestGeneration = Math.max(latestGeneration, entry.operation.serviceGeneration)
    latestGeneration = Math.max(latestGeneration + 1, Date.now())
    return latestGeneration
  }
  const commit = (entries: CreativeServiceEntry[], links = get().links) => {
    if (get().storageError) throw new Error(get().storageError || "Creative service storage unavailable.")
    const saved = parseCreativeServices({ version: 1, entries, links })
    if (JSON.stringify(saved).length > 3_000_000) throw new Error("Creative request history is full. Export or repair its saved checkpoints before continuing.")
    try { localStorage.setItem(CREATIVE_SERVICES_STORAGE_KEY, JSON.stringify(saved)) }
    catch { const saveError = "Creative progress could not be saved. No new request will be submitted until storage recovers."; set({ saveError }); throw new Error(saveError) }
    set({ entries: saved.entries, links: saved.links, saveError: null })
  }
  const current = (requestId: string) => {
    const saved = get().entries.find(row => row.operation.requestId === requestId)
    if (!saved) throw new Error("This saved creative request is unavailable.")
    return saved
  }
  const save = (entry: CreativeServiceEntry) => commit(retainCreativeServiceEntry(get().entries, entrySchema.parse(entry)))
  const assertLinkedOwner = (intent: ServiceIntent, captured: CreativeServiceLink) => {
    const linked = get().links.find(row => row.service === intent.service && row.binding.projectId === intent.projectId)
    if (!linked || !sameCreativeMcpValue(linked, captured) || intent.externalProjectId !== captured.binding.externalProjectId) throw new Error("The linked studio project changed. Inspect and link it again before preparing work.")
    const workspace = useProjects.getState(), project = workspace.projects.find(row => row.id === intent.projectId)
    if (!workspace.ready || workspace.loadError) throw new Error("The owning folder changed. Inspect and link this studio project again.")
    const server = useMcp.getState().servers.find(row => row.config.id === intent.connectionId)
    const issue = creativeServiceLinkIssue(captured, project, server?.config)
    if (issue) throw new Error(issue)
  }
  const snapshot = (entry: CreativeServiceEntry): CreativeMcpServiceStateSnapshot => ({ requestId: entry.operation.requestId, generation: entry.operation.serviceGeneration, status: entry.status })
  const saveObservation = (latest: CreativeServiceEntry, observation: CreativeMcpObservation) => {
    save({ ...latest, status: observation.status === "missing" ? "uncertain" : observation.status, observedAt: Date.now(),
      error: observation.status === "missing" ? "No native receipt is available. The attempted request will not be sent again. Refresh or inspect the external project before starting new work." : "error" in observation ? observation.error : undefined })
    set(state => ({ observations: { ...state.observations, [latest.operation.requestId]: observation } }))
  }
  const observeIfCurrent = async (captured: CreativeMcpOperation, observation: CreativeMcpObservation, canCommit: (current: CreativeMcpServiceStateSnapshot) => boolean) => {
    const latest = current(captured.requestId)
    if (!sameCreativeMcpValue(latest.operation, captured) || !canCommit(snapshot(latest))) return
    saveObservation(latest, observation)
  }
  const observeUnchangedEntry = async (entry: CreativeServiceEntry, observation: CreativeMcpObservation) => {
    const latest = current(entry.operation.requestId)
    if (!sameCreativeMcpValue(latest.operation, entry.operation) || latest.status !== entry.status) return
    if (latest.status === "cancel_requested" && observation.status !== "cancelled") return
    saveObservation(latest, observation)
  }
  const serviceState = {
    requestCancellation: async (captured: CreativeMcpOperation) => {
      const latest = current(captured.requestId)
      if (!sameCreativeMcpValue(latest.operation, captured)) throw new Error("The saved creative operation changed.")
      if (!terminalStatuses.has(latest.status) && latest.status !== "cancel_requested") save({ ...latest, status: "cancel_requested", error: undefined })
    },
    observeIfCurrent,
  }
  const perform = async (entry: CreativeServiceEntry, action: () => Promise<CreativeMcpObservation>, actionObserves = false) => {
    const owner = key(entry.operation.projectId, entry.service)
    if (get().busy.includes(owner)) throw new Error("Wait for this studio's current request.")
    set(state => ({ busy: [...state.busy, owner], error: null }))
    try {
      const observation = await action()
      if (!actionObserves) await observeUnchangedEntry(entry, observation)
    }
    catch (failure) {
      const message = String(failure).slice(0, 8000)
      // Failed transport is never an invitation to replay a dispatch. A later
      // explicit refresh can recover a native result using the original UUID.
      const latest = current(entry.operation.requestId)
      try { if (!terminalStatuses.has(latest.status) && latest.status !== "cancel_requested") save({ ...latest, status: latest.attempted ? "uncertain" : "failed", error: message }) }
      catch { /* Preserve the original checkpoint and expose storage failure. */ }
      set({ error: message }); throw failure
    } finally { set(state => ({ busy: state.busy.filter(value => value !== owner) })) }
  }
  return { ...initial(), saveError: null, busy: [], error: null, observations: {},
    start: async intent => {
      if (!isDesktop) throw new Error("Use connected studios in the Windows app.")
      const owner = key(intent.projectId, intent.service)
      if (get().busy.includes(owner)) throw new Error("Wait for this studio's current request.")
      const unresolved = get().entries.some(entry => entry.operation.projectId === intent.projectId && entry.service === intent.service && creativeServiceNeedsReview(entry))
      if (unresolved && !reads.has(intent.kind) && intent.kind !== "cancel") throw new Error("Refresh or review the existing request and external project before starting another change.")
      const project = useProjects.getState().projects.find(row => row.id === intent.projectId)
      if (!project || !useProjects.getState().ready || useProjects.getState().loadError) throw new Error("The owning folder is unavailable.")
      const server = useMcp.getState().servers.find(row => row.config.id === intent.connectionId)
      const definition = server?.status.tools.find(row => row.name === intent.tool)
      if (!server || server.status.state !== "connected" || !server.status.sessionId || !definition) throw new Error("Connect the creative service and discover its tools first.")
      const setup = isStudioSetup(intent)
      const linked = setup ? null : get().links.find(row => row.service === intent.service && row.binding.projectId === intent.projectId)
      if (!setup && !linked) throw new Error("Inspect and link this studio project before preparing linked work.")
      const capturedLink = linked ? creativeServiceLinkSchema.parse(structuredClone(linked)) : null
      if (capturedLink) assertLinkedOwner(intent, capturedLink)
      const operation = creativeMcpOperationSchema.parse({ requestId: crypto.randomUUID(), threadId: crypto.randomUUID(), projectId: project.id,
        expectedProjectRoot: project.rootPath, providerProfileId: project.providerId || useSettings.getState().saved.activeProfileId, serviceGeneration: nextGeneration(),
        connection: server.config, sessionId: server.status.sessionId, label: intent.label, tool: intent.tool,
        arguments: parseMcpArguments(JSON.stringify(intent.arguments), definition.inputSchema) })
      const entry = entrySchema.parse({ ...intent, operation, attempted: false, status: "prepared", createdAt: Date.now() })
      save(entry)
      await perform(entry, async () => {
        await flushProjects()
        if (capturedLink) assertLinkedOwner(intent, capturedLink)
        return submitCreativeMcpOperation(operation, {
          beginDispatch: async captured => {
            const latest = current(operation.requestId)
            if (latest.attempted || latest.status !== "prepared" || !sameCreativeMcpValue(captured, latest.operation)) throw new Error("This operation has already been claimed or changed. Refresh its original request.")
            if (capturedLink) assertLinkedOwner(intent, capturedLink)
            save({ ...latest, attempted: true, status: "dispatching" })
          },
          assertStillDispatchable: captured => {
            const latest = current(captured.requestId)
            if (!sameCreativeMcpValue(latest.operation, captured) || latest.status !== "dispatching" || !latest.attempted) throw new Error("This operation was cancelled or changed before dispatch. Refresh its original request.")
            if (capturedLink) assertLinkedOwner(intent, capturedLink)
          },
        }, serviceState)
      }, true)
    },
    refresh: async requestId => { const entry = current(requestId); await perform(entry, () => inspectCreativeMcpOperation(entry.operation)) },
    confirm: async (requestId, preview, confirmation) => { const entry = current(requestId); await perform(entry, () => confirmCreativeMcpOperation(entry.operation, preview, confirmation)) },
    cancel: async requestId => {
      const entry = current(requestId)
      set({ error: null })
      try { await cancelCreativeMcpOperation(entry.operation, serviceState) }
      catch (failure) {
        const message = String(failure).slice(0, 8000)
        set({ error: message })
        throw failure
      }
    },
    saveLink: (link, requestId) => {
      const parsed = creativeServiceLinkSchema.parse(link), entry = current(requestId), observation = get().observations[requestId]
      const inspectionTool = parsed.service === "design" ? "get_project" : "openmotion_get_project"
      const inspectionArguments = parsed.service === "design" ? { project: entry.externalProjectId } : { projectId: entry.externalProjectId }
      if (entry.status !== "completed" || !entry.attempted || observation?.status !== "completed" || observation.requestId !== requestId ||
        entry.kind !== "inspect" || entry.service !== parsed.service || entry.operation.tool !== inspectionTool ||
        !sameCreativeMcpValue(entry.operation.arguments, inspectionArguments) || entry.operation.projectId !== parsed.binding.projectId ||
        entry.externalProjectId !== parsed.binding.externalProjectId || !sameCreativeMcpValue(entry.operation.connection, parsed.connection)) {
        throw new Error("Link this project from its completed, matching inspection receipt.")
      }
      const project = useProjects.getState().projects.find(row => row.id === parsed.binding.projectId)
      if (!project || !useProjects.getState().ready || useProjects.getState().loadError ||
        (project.rootPath || "") !== (entry.operation.expectedProjectRoot || "") ||
        (parsed.binding.expectedProjectRoot || "") !== (entry.operation.expectedProjectRoot || "")) {
        throw new Error("The owning folder changed. Inspect the project again.")
      }
      if (parsed.service === "design") {
        const { binding } = captureOpenDesignProjectBinding(observation.output, entry.operation.connection,
          { projectId: entry.operation.projectId, expectedProjectRoot: entry.operation.expectedProjectRoot || undefined }, entry.externalProjectId)
        if (!sameCreativeMcpValue(parsed.binding, binding)) throw new Error("The project link differs from its completed inspection receipt. Inspect the project again.")
      } else {
        const result = parseOpenMotionResult(observation.output)
        if (result.state !== "result") throw new Error(result.message)
        const server = useMcp.getState().servers.find(row => row.config.id === entry.operation.connection.id)
        if (!server || !sameCreativeMcpValue(server.config, entry.operation.connection)) throw new Error("The OpenMotion connection changed. Inspect the project again.")
        const binding = observeOpenMotionProject(captureOpenMotionConnection(server), result.data,
          { projectId: entry.operation.projectId, expectedProjectRoot: entry.operation.expectedProjectRoot || "" }, entry.externalProjectId)
        // Local link identity and creation time are not remote project claims.
        // Every project, connection and edit-guard field must come from this receipt.
        if (!sameCreativeMcpValue(parsed.binding, { ...binding, id: parsed.binding.id, boundAt: parsed.binding.boundAt })) throw new Error("The project link differs from its completed inspection receipt. Inspect the project again.")
      }
      commit(get().entries, [...get().links.filter(row => row.service !== parsed.service || row.binding.projectId !== parsed.binding.projectId), parsed])
    },
    acknowledge: requestId => {
      const entry = current(requestId)
      if (!["uncertain", "failed", "interrupted", "cancelled"].includes(entry.status)) throw new Error("Refresh or cancel the active request first.")
      save({ ...entry, acknowledged: true })
    },
  }
})
registerBackgroundStop("Connected studios", async () => {
  const entries = useCreativeServices.getState().entries.filter(entry => ["prepared", "dispatching", "running", "approval", "cancel_requested"].includes(entry.status))
  const failures = await Promise.allSettled(entries.map(entry => useCreativeServices.getState().cancel(entry.operation.requestId)))
  const errors = failures.flatMap(result => result.status === "rejected" ? [String(result.reason)] : [])
  if (errors.length) throw new Error(errors.join("; "))
})
