import { z } from "zod"

// Protocol adapter only. The host submits descriptors through FRIDAY's existing
// Red-reviewed mcp.call path. Nothing in this module opens a socket or runs code.
export const OPEN_MOTION_UPSTREAM = "69f15883f73694b7506282e4662cc071b6923b45"
export const OPEN_MOTION_CLOUD_ORIGIN = "https://apps.open-design.ai"
export const OPEN_MOTION_CLOUD_ENDPOINT = `${OPEN_MOTION_CLOUD_ORIGIN}/mcp`
const identity = z.string().min(1).max(200)
const serverIdentity = z.string().regex(/^[a-zA-Z0-9-]{1,100}$/)
const requestId = z.string().min(1).max(100)
const revision = z.string().regex(/^[a-f0-9]{64}$/)
const externalProjectId = z.string().regex(/^(project|[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12})$/)
const remoteVersion = z.string().min(1).max(100)
const object = z.record(z.unknown())
const tool = z.object({ name: z.string().min(1).max(256), inputSchema: object, annotations: object.optional() }).passthrough()
const connectionSchema = z.object({
  config: z.object({ id: serverIdentity, name: z.string(), transport: z.enum(["http", "stdio"]),
    url: z.string(), program: z.string(), args: z.array(z.string()) }).passthrough(),
  status: z.object({ state: z.literal("connected"), sessionId: identity,
    tools: z.array(tool) }).passthrough(),
}).passthrough()
export type OpenMotionServer = z.input<typeof connectionSchema>
export interface OpenMotionConnection {
  serverId: string
  sessionId: string
  name: string
  transport: "http" | "stdio"
  destination: string
  origin: string | null
  tools: Array<z.infer<typeof tool>>
}
export const openMotionBindingSchema = z.object({
  version: z.literal(1), engine: z.literal("openmotion"), id: z.string().uuid(),
  projectId: identity, expectedProjectRoot: z.string().max(32768),
  serverId: serverIdentity, destination: z.string().min(1).max(150000),
  externalProjectId, externalSessionId: remoteVersion.optional(),
  revision, currentVersionId: remoteVersion, title: z.string().min(1).max(500),
  currentVersionNumber: z.number().int().nonnegative().optional(), boundAt: z.string().datetime(),
}).strict()
export type OpenMotionBinding = z.infer<typeof openMotionBindingSchema>
export interface OpenMotionCall {
  label: string
  tool: "mcp.call"
  args: { serverId: string; sessionId: string; tool: string; arguments: Record<string, unknown> }
  /** Kept with the checkpoint; checked against discovery again before dispatch. */
  destination: string
  inputSchema: Record<string, unknown>
}

function safeEndpoint(value: string): URL {
  const url = new URL(value)
  const loopback = url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]"
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) || url.username || url.password || url.hash) {
    throw new Error("Use HTTPS, or an explicit local loopback endpoint, without URL credentials.")
  }
  return url
}
function destination(config: z.infer<typeof connectionSchema>["config"]): string {
  return JSON.stringify(config.transport === "http"
    ? ["http", safeEndpoint(config.url).href]
    : ["stdio", config.program, config.args])
}
export function captureOpenMotionConnection(value: unknown): OpenMotionConnection {
  const server = connectionSchema.parse(value)
  if (!server.status.tools.some(entry => entry.name === "openmotion_get_project")) {
    throw new Error("This connection has not discovered OpenMotion project tools.")
  }
  return {
    serverId: server.config.id, sessionId: server.status.sessionId, name: server.config.name,
    transport: server.config.transport, destination: destination(server.config),
    origin: server.config.transport === "http" ? safeEndpoint(server.config.url).origin : null,
    tools: structuredClone(server.status.tools),
  }
}
export function assertOpenMotionConnection(expected: OpenMotionConnection, live: unknown): OpenMotionConnection {
  const actual = captureOpenMotionConnection(live)
  if (actual.serverId !== expected.serverId || actual.sessionId !== expected.sessionId || actual.destination !== expected.destination) {
    throw new Error("The OpenMotion connection changed. Inspect it and prepare a new review.")
  }
  return actual
}
export function assertOpenMotionBinding(binding: OpenMotionBinding, connection: OpenMotionConnection, owner?: { projectId: string; expectedProjectRoot: string }): void {
  openMotionBindingSchema.parse(binding)
  if (binding.serverId !== connection.serverId || binding.destination !== connection.destination) {
    throw new Error("This saved project belongs to another OpenMotion connection.")
  }
  if (owner && (binding.projectId !== owner.projectId || binding.expectedProjectRoot !== owner.expectedProjectRoot)) {
    throw new Error("This OpenMotion project belongs to another FRIDAY folder.")
  }
}
export function openMotionProjectPath(value: string): string {
  if (!value || value.length > 240 || value.includes("\\") || /[:\u0000-\u001f\u007f]/.test(value) || value.startsWith("/") || value.split("/").some(segment => !segment || segment === "." || segment === "..")) {
    throw new Error("Use a project-relative file path without traversal or a drive prefix.")
  }
  return value
}
function boundedJson(value: unknown, limit = 250000): string {
  const json = JSON.stringify(value)
  if (new TextEncoder().encode(json).byteLength > limit) throw new Error("The OpenMotion call exceeds FRIDAY's 250 KB review limit.")
  return json
}
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`
  }
  return JSON.stringify(value)
}
export function prepareOpenMotionCall(connection: OpenMotionConnection, name: string, arguments_: Record<string, unknown>, label: string): OpenMotionCall {
  if (!name.startsWith("openmotion_") && name !== "opendesign_catalog") throw new Error("Choose an OpenMotion tool from this connection.")
  const definition = connection.tools.find(entry => entry.name === name)
  if (!definition) throw new Error("This tool was not discovered in the captured OpenMotion session.")
  const args = object.parse(JSON.parse(boundedJson(arguments_)) as unknown)
  return { label, tool: "mcp.call", args: { serverId: connection.serverId, sessionId: connection.sessionId, tool: name, arguments: args },
    destination: connection.destination, inputSchema: structuredClone(definition.inputSchema) }
}
export function assertOpenMotionCall(call: OpenMotionCall, live: unknown): void {
  const current = captureOpenMotionConnection(live)
  const definition = current.tools.find(entry => entry.name === call.args.tool)
  if (current.serverId !== call.args.serverId || current.sessionId !== call.args.sessionId || current.destination !== call.destination || !definition || canonicalJson(definition.inputSchema) !== canonicalJson(call.inputSchema)) {
    throw new Error("OpenMotion discovery or its input schema changed. Prepare this call again.")
  }
  boundedJson(call.args.arguments)
}
function boundCall(connection: OpenMotionConnection, binding: OpenMotionBinding, name: string, args: Record<string, unknown>, label: string): OpenMotionCall {
  assertOpenMotionBinding(binding, connection)
  if (args.projectId !== undefined && args.projectId !== binding.externalProjectId) throw new Error("The tool targets another external project.")
  // Always supply explicit projectId. Never fall back to OpenMotion's globally
  // active project or the last project selected in its Studio.
  return prepareOpenMotionCall(connection, name, { ...args, projectId: binding.externalProjectId }, label)
}
export function listOpenMotionProjects(connection: OpenMotionConnection, cursor?: string): OpenMotionCall {
  return prepareOpenMotionCall(connection, "openmotion_get_project", cursor ? { cursor: z.string().max(2000).parse(cursor) } : {}, "List OpenMotion projects")
}
export function inspectOpenMotionProject(connection: OpenMotionConnection, projectId: string): OpenMotionCall {
  return prepareOpenMotionCall(connection, "openmotion_get_project", { projectId: externalProjectId.parse(projectId) }, "Inspect this OpenMotion project")
}
export function refreshOpenMotionProject(connection: OpenMotionConnection, binding: OpenMotionBinding): OpenMotionCall {
  return boundCall(connection, binding, "openmotion_get_project", {}, "Refresh the linked OpenMotion project")
}
export function createOpenMotionProject(connection: OpenMotionConnection, input: unknown): OpenMotionCall {
  const parsed = z.object({ requestId, projectType: z.enum(["natural_language", "template", "reference_video"]),
    title: z.string().trim().min(1).max(100), requirements: z.string().min(1).max(8000),
    namingLanguage: z.string().min(2).max(50).optional(), templateId: remoteVersion.optional(),
    referenceVideoId: remoteVersion.optional(), referenceUrl: z.string().url().max(2000).optional(),
  }).strict().parse(input)
  if (parsed.projectType === "template" && !parsed.templateId) throw new Error("Select a real editable template before creation.")
  if (parsed.projectType === "reference_video" && !parsed.referenceVideoId && !parsed.referenceUrl) throw new Error("Choose the reference for this project.")
  if (parsed.referenceUrl) safeEndpoint(parsed.referenceUrl)
  return prepareOpenMotionCall(connection, "openmotion_create_project", parsed, "Create an editable OpenMotion project")
}
export function editOpenMotionProject(connection: OpenMotionConnection, binding: OpenMotionBinding, input: unknown): OpenMotionCall {
  const parsed = z.object({ requestId, files: z.array(z.object({ path: z.string().transform(openMotionProjectPath), content: z.string() }).strict()).min(1).max(100),
    requirements: z.string().min(1).max(8000).optional(), summary: z.string().max(300).optional() }).strict().parse(input)
  if (new Set(parsed.files.map(file => file.path)).size !== parsed.files.length) throw new Error("Each edited path must appear once.")
  return boundCall(connection, binding, "openmotion_edit_project", { ...parsed, expectedRevision: binding.revision,
    expectedVersionId: binding.currentVersionId, presentation: "background" }, "Review changes to the linked OpenMotion project")
}
export function exportOpenMotionProject(connection: OpenMotionConnection, binding: OpenMotionBinding, id: string): OpenMotionCall {
  return boundCall(connection, binding, "openmotion_export_request", { action: "request", requestId: requestId.parse(id),
    expectedRevision: binding.revision, versionId: binding.currentVersionId }, "Render the reviewed OpenMotion version to MP4")
}
export function inspectOpenMotionExport(connection: OpenMotionConnection, binding: OpenMotionBinding, jobId: string): OpenMotionCall {
  return boundCall(connection, binding, "openmotion_get_project", { exportJobId: remoteVersion.parse(jobId) }, "Check the original OpenMotion export")
}
export function cancelOpenMotionExport(connection: OpenMotionConnection, binding: OpenMotionBinding, jobId: string, id: string): OpenMotionCall {
  return boundCall(connection, binding, "openmotion_export_cancel", { jobId: remoteVersion.parse(jobId), requestId: requestId.parse(id) }, "Request cancellation of this OpenMotion export")
}
export function restoreOpenMotionVersion(connection: OpenMotionConnection, binding: OpenMotionBinding, versionId: string, id: string): OpenMotionCall {
  return boundCall(connection, binding, "openmotion_restore_version", { versionId: remoteVersion.parse(versionId), requestId: requestId.parse(id),
    expectedRevision: binding.revision, expectedVersionId: binding.currentVersionId, presentation: "background" }, "Restore the selected OpenMotion snapshot as a new version")
}
export function previewOpenMotionProject(connection: OpenMotionConnection, binding: OpenMotionBinding): OpenMotionCall {
  return boundCall(connection, binding, "openmotion_open_preview", { expectedRevision: binding.revision,
    expectedVersionId: binding.currentVersionId, presentation: "foreground" }, "Prepare the linked OpenMotion Studio preview")
}
/** Retain all discovered capabilities in the advanced tool form. The native
 * mcp.call validator checks the actual JSON Schema again before dispatch. */
export function advancedOpenMotionCall(connection: OpenMotionConnection, binding: OpenMotionBinding, name: string, args: Record<string, unknown>, id: string): OpenMotionCall {
  const next = structuredClone(args)
  // A generic form cannot silently replace the captured revision guard.
  for (const [key, expected] of Object.entries({ projectId: binding.externalProjectId, expectedRevision: binding.revision, expectedVersionId: binding.currentVersionId })) {
    if (next[key] !== undefined && next[key] !== expected) throw new Error(`The ${key} guard differs from the linked project.`)
  }
  const definition = connection.tools.find(entry => entry.name === name)
  if (!definition) throw new Error("Rediscover this OpenMotion tool before review.")
  if (definition.annotations?.readOnlyHint !== true) throw new Error("Advanced calls are limited to tools explicitly marked read-only in the current MCP discovery.")
  const properties = object.safeParse(definition.inputSchema.properties)
  if (properties.success) {
    if (Object.hasOwn(properties.data, "requestId")) next.requestId = requestId.parse(id)
    if (Object.hasOwn(properties.data, "expectedRevision")) next.expectedRevision = binding.revision
    if (Object.hasOwn(properties.data, "expectedVersionId")) next.expectedVersionId = binding.currentVersionId
    if (Object.hasOwn(properties.data, "projectId")) next.projectId = binding.externalProjectId
  }
  // Explicit per-job controls must be used, so a generic export form cannot
  // accidentally generate a new job while claiming to check or stop one.
  if (["openmotion_create_project", "openmotion_export_request", "openmotion_export_cancel", "openmotion_restore_version"].includes(name)) throw new Error("Use this project's dedicated reviewed action.")
  assertOpenMotionBinding(binding, connection)
  return prepareOpenMotionCall(connection, name, next, `Review OpenMotion: ${name}`)
}

export type OpenMotionResult =
  | { state: "result"; data: Record<string, unknown> }
  | { state: "failed" | "uncertain"; message: string; code?: string; applied: false | true | "unknown" }
export function parseOpenMotionResult(raw: unknown): OpenMotionResult {
  let value = raw
  if (typeof value === "string") { try { value = JSON.parse(value) as unknown } catch { return { state: "uncertain", applied: "unknown", message: "The MCP result is not a structured receipt. Inspect the original request before retrying." } } }
  const envelope = object.safeParse(value)
  if (!envelope.success) return { state: "uncertain", applied: "unknown", message: "The OpenMotion result is missing or malformed." }
  let payload = object.safeParse(envelope.data.structuredContent)
  if (!payload.success && Array.isArray(envelope.data.content)) {
    const texts = envelope.data.content.filter((block: unknown): block is { type: "text"; text: string } => {
      const parsed = object.safeParse(block)
      return parsed.success && parsed.data.type === "text" && typeof parsed.data.text === "string"
    })
    // The upstream tool returns one JSON text block. Never infer success from
    // free prose or concatenate unrelated text/resource blocks into JSON.
    if (texts.length === 1) { try { payload = object.safeParse(JSON.parse(texts[0].text) as unknown) } catch { /* Keep uncertain. */ } }
  }
  const error = object.safeParse(payload.success ? payload.data.error : envelope.data.error)
  if (envelope.data.isError === true || error.success) {
    const details = error.success ? error.data : {}
    const applied = details.applied === false ? false : details.applied === true ? true : "unknown"
    return { state: applied === false ? "failed" : "uncertain", applied,
      message: typeof details.message === "string" ? details.message : "OpenMotion rejected the call or did not confirm its outcome.",
      ...(typeof details.code === "string" ? { code: details.code } : {}) }
  }
  if (!payload.success) return { state: "uncertain", applied: "unknown", message: "No authoritative OpenMotion structured result was returned." }
  return { state: "result", data: payload.data }
}
export function parseOpenMotionCreatedProject(raw: unknown) {
  const parsed = parseOpenMotionResult(raw)
  if (parsed.state !== "result") throw new Error(parsed.message)
  return z.object({ projectId: externalProjectId, title: z.string().min(1).max(500) }).passthrough().parse(parsed.data)
}
export function observeOpenMotionProject(connection: OpenMotionConnection, data: unknown, owner: { projectId: string; expectedProjectRoot: string }, expectedExternalProjectId: string, previous?: OpenMotionBinding): OpenMotionBinding {
  const observed = z.object({ projectId: externalProjectId, revision, currentVersionId: remoteVersion.nullish(),
    currentVersionNumber: z.number().int().nonnegative().optional(), sessionId: remoteVersion.optional(),
    version: z.object({ versionId: remoteVersion.nullable(), versionNumber: z.number().int().nonnegative() }).optional(),
    project: z.object({ id: externalProjectId, title: z.string(), revision,
      currentVersionId: remoteVersion.nullable(), currentVersionNumber: z.number().int().nonnegative() }).passthrough().optional(),
    title: z.string().optional() }).passthrough().parse(data)
  if (observed.projectId !== externalProjectId.parse(expectedExternalProjectId)) throw new Error("OpenMotion returned another project. The folder link was not changed.")
  const currentVersionId = observed.currentVersionId ?? observed.version?.versionId
  if (!currentVersionId) throw new Error("This project has no saved version to bind. Refresh it after its first save.")
  if (observed.currentVersionId && observed.version?.versionId && observed.currentVersionId !== observed.version.versionId) throw new Error("OpenMotion returned conflicting saved version identities.")
  if (observed.project && (observed.project.id !== observed.projectId || observed.project.revision !== observed.revision || observed.project.currentVersionId !== currentVersionId)) throw new Error("The project detail and its edit guards do not match.")
  if (previous) {
    assertOpenMotionBinding(previous, connection, owner)
    if (previous.externalProjectId !== observed.projectId) throw new Error("Refresh cannot replace a bound external project.")
  }
  const title = observed.title || observed.project?.title || previous?.title || "OpenMotion project"
  return openMotionBindingSchema.parse({ version: 1, engine: "openmotion", id: previous?.id ?? crypto.randomUUID(), ...owner,
    serverId: connection.serverId, destination: connection.destination, externalProjectId: observed.projectId,
    externalSessionId: observed.sessionId, revision: observed.revision, currentVersionId,
    currentVersionNumber: observed.currentVersionNumber ?? observed.version?.versionNumber ?? observed.project?.currentVersionNumber,
    title, boundAt: previous?.boundAt ?? new Date().toISOString() })
}

export function parseOpenMotionCatalog(data: unknown) {
  return z.object({ projects: z.array(z.object({ id: externalProjectId, title: z.string().min(1).max(500),
    templateId: remoteVersion.optional(), createdAt: z.number(), openedAt: z.number() }).passthrough()).max(100),
    nextCursor: z.string().max(2000).nullable(), total: z.number().int().nonnegative(),
    activeId: externalProjectId.nullable().optional(), workspaceId: identity.optional(), trashed: z.boolean().optional(),
  }).passthrough().parse(data)
}

export function observeOpenMotionPreview(connection: OpenMotionConnection, binding: OpenMotionBinding, data: unknown) {
  assertOpenMotionBinding(binding, connection)
  const value = z.object({ previewHandoff: z.object({
    target: z.literal("project"), projectId: externalProjectId, sessionId: remoteVersion,
    revision, versionId: remoteVersion, previewUrl: z.string().url().max(16000),
    sessionUrl: z.string().url().max(16000), state: z.string(), openedByHost: z.boolean(),
  }).passthrough() }).passthrough().parse(data).previewHandoff
  if (value.projectId !== binding.externalProjectId || value.revision !== binding.revision || value.versionId !== binding.currentVersionId || (binding.externalSessionId && value.sessionId !== binding.externalSessionId)) throw new Error("The preview is for another project version.")
  const previewUrl = safeEndpoint(value.previewUrl), sessionUrl = safeEndpoint(value.sessionUrl)
  if (previewUrl.origin !== sessionUrl.origin || (connection.origin && previewUrl.origin !== connection.origin)) throw new Error("The preview points outside this OpenMotion connection.")
  // Upstream cannot prove host rendering. Only FRIDAY's own browser result may
  // advance a host display receipt; never trust openedByHost from source data.
  return { projectId: value.projectId, versionId: value.versionId, revision: value.revision,
    url: previewUrl.href, sessionUrl: sessionUrl.href, state: "ready_to_open" as const, openedByHost: false as const }
}

export const openMotionExportCheckpointSchema = z.object({
  version: z.literal(1), engine: z.literal("openmotion"),
  bindingId: z.string().uuid(), projectId: identity, expectedProjectRoot: z.string().max(32768),
  serverId: identity, destination: z.string().min(1).max(150000),
  externalProjectId, sourceRevision: revision, requestedVersionId: remoteVersion,
  exportedVersionId: remoteVersion, jobId: remoteVersion, requestId,
}).strict()
export type OpenMotionExportCheckpoint = z.infer<typeof openMotionExportCheckpointSchema>
const exportJobSchema = z.object({
  id: remoteVersion, jobId: remoteVersion, projectId: externalProjectId,
  versionId: remoteVersion, revision,
  state: z.enum(["queued", "running", "cancelling", "completed", "failed", "cancelled"]),
  stage: z.string().nullable(), progress: z.number().finite().nonnegative(), requestId: requestId.nullable(),
  outputName: z.string().min(1).max(255), format: z.enum(["mp4", "mov", "webm", "gif"]),
  sizeBytes: z.number().int().positive().optional(), sha256: revision.optional(),
  mimeType: z.string().max(200).optional(), durationMs: z.number().finite().nonnegative().optional(),
  verification: object.optional(), downloadUrl: z.string().url().max(16000).optional(),
  errorCode: z.string().nullable(), errorMessage: z.string().nullable(),
}).passthrough()
export type OpenMotionExportJob = z.infer<typeof exportJobSchema>

function assertExportOwner(checkpoint: OpenMotionExportCheckpoint, connection: OpenMotionConnection, binding: OpenMotionBinding): void {
  openMotionExportCheckpointSchema.parse(checkpoint)
  assertOpenMotionBinding(binding, connection)
  if (checkpoint.bindingId !== binding.id || checkpoint.projectId !== binding.projectId || checkpoint.expectedProjectRoot !== binding.expectedProjectRoot || checkpoint.serverId !== connection.serverId || checkpoint.destination !== connection.destination || checkpoint.externalProjectId !== binding.externalProjectId) {
    throw new Error("This export belongs to another linked project or connection.")
  }
}
export function captureOpenMotionExport(connection: OpenMotionConnection, binding: OpenMotionBinding, id: string, data: unknown): { checkpoint: OpenMotionExportCheckpoint; job: OpenMotionExportJob; replayed: boolean } {
  assertOpenMotionBinding(binding, connection)
  const result = z.object({ job: exportJobSchema, replayed: z.boolean(), snapshotVersionId: remoteVersion }).passthrough().parse(data)
  const job = result.job
  if (job.id !== job.jobId || job.projectId !== binding.externalProjectId || job.revision !== binding.revision || job.versionId !== result.snapshotVersionId || job.requestId !== requestId.parse(id)) throw new Error("The export receipt does not match the reviewed project, source or request.")
  // Export can freeze a new immutable version containing the same source bytes.
  // Retain both version identities instead of rewriting the current folder link.
  const checkpoint = openMotionExportCheckpointSchema.parse({ version: 1, engine: "openmotion", bindingId: binding.id,
    projectId: binding.projectId, expectedProjectRoot: binding.expectedProjectRoot,
    serverId: connection.serverId, destination: connection.destination, externalProjectId: binding.externalProjectId,
    sourceRevision: binding.revision, requestedVersionId: binding.currentVersionId,
    exportedVersionId: result.snapshotVersionId, jobId: job.id, requestId: id })
  return { checkpoint, job, replayed: result.replayed }
}
export function observeOpenMotionExport(checkpoint: OpenMotionExportCheckpoint, data: unknown, previous?: OpenMotionExportJob): OpenMotionExportJob {
  openMotionExportCheckpointSchema.parse(checkpoint)
  const payload = object.parse(data)
  if (payload.projectId !== undefined && payload.projectId !== checkpoint.externalProjectId) throw new Error("The export response belongs to another project.")
  const job = exportJobSchema.parse(payload.exportJob ?? payload.job)
  if (job.id !== checkpoint.jobId || job.jobId !== checkpoint.jobId || job.projectId !== checkpoint.externalProjectId || job.versionId !== checkpoint.exportedVersionId || job.revision !== checkpoint.sourceRevision || job.requestId !== checkpoint.requestId) throw new Error("OpenMotion returned another export; the original job was retained.")
  if (previous && (previous.id !== job.id || (["completed", "failed", "cancelled"].includes(previous.state) && previous.state !== job.state))) throw new Error("A terminal export receipt cannot change its identity or outcome.")
  if (job.downloadUrl) {
    if (job.state !== "completed") throw new Error("A pending export cannot supply a completed media link.")
    safeEndpoint(job.downloadUrl)
  }
  return job
}
export function inspectTrackedOpenMotionExport(connection: OpenMotionConnection, binding: OpenMotionBinding, checkpoint: OpenMotionExportCheckpoint): OpenMotionCall {
  assertExportOwner(checkpoint, connection, binding)
  return inspectOpenMotionExport(connection, binding, checkpoint.jobId)
}
export function cancelTrackedOpenMotionExport(connection: OpenMotionConnection, binding: OpenMotionBinding, checkpoint: OpenMotionExportCheckpoint, id: string): OpenMotionCall {
  assertExportOwner(checkpoint, connection, binding)
  return cancelOpenMotionExport(connection, binding, checkpoint.jobId, id)
}

/** A completed remote export is not a downloaded file, playable host preview,
 * visual review, or audio review. Preserve its technical report for inspection. */
export function openMotionExportArtifact(job: OpenMotionExportJob) {
  const value = exportJobSchema.parse(job)
  if (value.state !== "completed" || !value.downloadUrl || !value.sizeBytes || !value.sha256 || !value.mimeType) return null
  const url = safeEndpoint(value.downloadUrl)
  return { jobId: value.jobId, versionId: value.versionId, url: url.href, filename: value.outputName,
    sizeBytes: value.sizeBytes, sha256: value.sha256, mimeType: value.mimeType,
    durationMs: value.durationMs, verification: value.verification ?? null, savedLocally: false as const }
}

/** Consume the installer's verified agentRegistration, never a shell command
 * string, npx .cmd shim, guessed mcp.ts, or another Agent's registration. */
export function openMotionWindowsLocalConfig(registration: unknown, id: string, name = "OpenMotion · Local") {
  const parsed = z.object({ serverName: z.literal("openmotion"), transport: z.object({ type: z.literal("stdio"), command: z.string(), args: z.array(z.string()).min(1).max(64) }).passthrough() }).passthrough().parse(registration)
  const absolute = /^[A-Za-z]:[\\/]/
  if (!absolute.test(parsed.transport.command) || !/[\\/]node\.exe$/i.test(parsed.transport.command) || !absolute.test(parsed.transport.args[0]) || !/[\\/]run-mcp\.mjs$/i.test(parsed.transport.args[0])) {
    throw new Error("Use the installer-returned absolute node.exe and run-mcp.mjs paths.")
  }
  return { id: serverIdentity.parse(id), name, transport: "stdio" as const, url: "", program: parsed.transport.command,
    args: parsed.transport.args, source: "OpenMotion explicit local setup · installer agentRegistration", version: "" }
}
export function openMotionCloudConfig(id: string, endpoint = OPEN_MOTION_CLOUD_ENDPOINT) {
  const url = safeEndpoint(endpoint)
  return { id: serverIdentity.parse(id), name: "OpenMotion", transport: "http" as const, url: url.href, program: "", args: [] as string[],
    source: `OpenMotion official Cloud MCP · ${OPEN_MOTION_UPSTREAM}`, version: "" }
}
