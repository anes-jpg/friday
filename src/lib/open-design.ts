import { z } from "zod"
import type { McpConfig } from "./mcp"

export const OPEN_DESIGN_UPSTREAM = "de4359c6ee6b4f36f9585b7d6c146e26ccb7f2bf"
export const OPEN_DESIGN_ARTIFACT_BYTE_LIMIT = 500_000
const identity = z.string().min(1).max(200)
const externalProjectId = z.string().regex(/^[A-Za-z0-9._-]{1,128}$/)
const loopbackHosts = new Set(["127.0.0.1", "localhost", "[::1]"])
function isExactOrigin(value: string, localHttpOnly = false) {
  try {
    const url = new URL(value)
    const isOrigin = url.origin === value && !url.username && !url.password && !url.search && !url.hash && url.pathname === "/"
    return isOrigin && (localHttpOnly
      ? url.protocol === "http:" && loopbackHosts.has(url.hostname)
      : url.protocol === "https:" || (url.protocol === "http:" && loopbackHosts.has(url.hostname)))
  } catch { return false }
}
const daemonOriginSchema = z.string().url().refine(value => isExactOrigin(value, true), "Expected an exact local Open Design daemon origin.")
const webOriginSchema = z.string().url().refine(value => isExactOrigin(value), "Expected an exact HTTPS or loopback Open Design web origin.")
const linkOriginsSchema = z.object({ daemonOrigin: daemonOriginSchema, webOrigin: webOriginSchema.optional() }).strict()
export type OpenDesignLinkOrigins = z.infer<typeof linkOriginsSchema>
export const openDesignBindingSchema = z.object({
  version: z.literal(1), projectId: identity, expectedProjectRoot: z.string().max(32768).optional(),
  connectionId: z.string().regex(/^[A-Za-z0-9-]{1,100}$/), externalProjectId,
  daemonOrigin: daemonOriginSchema, webOrigin: webOriginSchema.optional(),
  externalWorkspaceId: identity.optional(),
}).strict()
export type OpenDesignBinding = z.infer<typeof openDesignBindingSchema>

function absoluteWindowsFile(value: string, suffix: RegExp) {
  if (value.length > 2000 || /[\u0000-\u001f"<>|]/.test(value) || !/^(?:[A-Za-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+[\\/])/.test(value) || !suffix.test(value)) throw new Error("Choose the absolute installed executable and Open Design CLI entrypoint paths.")
  return value
}
export function openDesignDaemonOrigin(daemonUrl = "http://127.0.0.1:7456") {
  const endpoint = new URL(daemonUrl)
  if (endpoint.protocol !== "http:" || !loopbackHosts.has(endpoint.hostname) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== "/") throw new Error("Use the local Open Design daemon's HTTP origin without credentials or a path.")
  return endpoint.origin
}
export function openDesignDaemonOriginFromConfig(config: Pick<McpConfig, "transport" | "program" | "args">): string {
  if (config.transport !== "stdio" || !/[\\/]node\.exe$/i.test(config.program) ||
    !/[\\/]od\.mjs$/i.test(config.args[0] || "") || config.args[1] !== "mcp" || config.args[2] !== "--daemon-url") {
    throw new Error("Reconnect the official Open Design MCP entry before linking this project.")
  }
  return openDesignDaemonOrigin(config.args[3])
}
/** Capture the exact URL origins exposed by this project inspection receipt. */
export function openDesignLinkOrigins(raw: unknown, daemonOrigin: string): OpenDesignLinkOrigins {
  const payload = openDesignPayload(raw)
  const studioUrl = typeof payload.studioUrl === "string" ? payload.studioUrl : undefined
  const webOrigin = studioUrl ? new URL(studioUrl).origin : undefined
  return linkOriginsSchema.parse({ daemonOrigin, ...(webOrigin ? { webOrigin } : {}) })
}
export function openDesignInspectionBinding(connection: Pick<McpConfig, "id" | "transport" | "program" | "args">, owner: { projectId: string; expectedProjectRoot?: string }, expectedProjectId: string): OpenDesignBinding {
  return openDesignBindingSchema.parse({ version: 1, ...owner, connectionId: connection.id,
    externalProjectId: externalProjectId.parse(expectedProjectId), daemonOrigin: openDesignDaemonOriginFromConfig(connection) })
}
/** Syntax only: saving/launching must still use the existing native MCP host. */
export function openDesignConfig(id: string, nodeExecutable: string, cliEntrypoint: string, daemonUrl = "http://127.0.0.1:7456"): McpConfig {
  z.string().regex(/^[A-Za-z0-9-]{1,100}$/).parse(id)
  const daemonOrigin = openDesignDaemonOrigin(daemonUrl)
  return { id, name: "Open Design", transport: "stdio", url: "", program: absoluteWindowsFile(nodeExecutable, /[\\/]node\.exe$/i), args: [absoluteWindowsFile(cliEntrypoint, /[\\/]od\.mjs$/i), "mcp", "--daemon-url", daemonOrigin], source: `Open Design official MCP · https://open-design.ai/help/mcp/ · source ${OPEN_DESIGN_UPSTREAM}`, version: "" }
}
export function openDesignProjectArguments(binding: OpenDesignBinding, args: Record<string, unknown> = {}) {
  const owner = openDesignBindingSchema.parse(binding)
  if (Object.hasOwn(args, "project") && args.project !== owner.externalProjectId) throw new Error("The Open Design project changed.")
  return { ...args, project: owner.externalProjectId }
}
export function openDesignStartArguments(binding: OpenDesignBinding, requestId: string, prompt: string, recipe: { skill?: string; skills?: string[]; plugin?: string; inputs?: Record<string, unknown>; agent?: string; model?: string; serviceTier?: string } = {}) {
  z.string().uuid().parse(requestId)
  z.string().trim().min(1).max(64_000).parse(prompt)
  return openDesignProjectArguments(binding, { ...recipe, prompt, requestId })
}
export function openDesignArtifactArguments(binding: OpenDesignBinding, entry: string) {
  return openDesignProjectArguments(binding, { entry: safeOpenDesignPath(entry), include: "auto", maxBytes: OPEN_DESIGN_ARTIFACT_BYTE_LIMIT })
}
export function openDesignRunArguments(binding: OpenDesignBinding, run: { projectId: string; connectionId: string; externalProjectId: string; runId: string }) {
  const owner = openDesignBindingSchema.parse(binding)
  if (run.projectId !== owner.projectId || run.connectionId !== owner.connectionId || run.externalProjectId !== owner.externalProjectId) throw new Error("The Open Design run belongs to another folder or connection.")
  return { runId: identity.parse(run.runId) }
}
export function safeOpenDesignPath(value: string) {
  if (!value || value.length > 1000 || /[\\\u0000-\u001f<>:"|?*%]/.test(value) || value.startsWith("/") || value.split("/").some(segment => !segment || segment === "." || segment === ".." || /[. ]$/.test(segment) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment))) throw new Error("Use a safe project-relative artifact path.")
  return value
}
const mcpResultSchema = z.object({ isError: z.boolean().optional(), structuredContent: z.record(z.unknown()).optional(), content: z.array(z.object({ type: z.string(), text: z.string().optional() }).passthrough()).optional() }).passthrough()
export function openDesignPayload(raw: unknown): Record<string, unknown> {
  if (new TextEncoder().encode(JSON.stringify(raw)).byteLength > 1_500_000) throw new Error("Open Design returned an oversized result.")
  const result = mcpResultSchema.parse(raw)
  if (result.isError) throw new Error("Open Design reported an error. Inspect its retained receipt.")
  if (result.structuredContent) return result.structuredContent
  const texts = (result.content ?? []).filter(block => block.type === "text")
  if (texts.length !== 1 || typeof texts[0].text !== "string" || new TextEncoder().encode(texts[0].text).byteLength > 1_500_000) throw new Error("Open Design returned an unsupported or oversized result.")
  return z.record(z.unknown()).parse(JSON.parse(texts[0].text))
}
const artifactReferenceSchema = z.object({ projectId: externalProjectId, entryFile: z.string().min(1).max(1000) })
const resultLinks = { previewUrl: z.string().max(4000).optional(), studioUrl: z.string().max(4000).optional(), artifactRef: artifactReferenceSchema.optional() }
function verifiedLinks<T extends { previewUrl?: string; studioUrl?: string; artifactRef?: z.infer<typeof artifactReferenceSchema> }>(result: T, owner: { externalProjectId: string; daemonOrigin?: string; webOrigin?: string }): T {
  if (result.artifactRef) {
    if (result.artifactRef.projectId !== owner.externalProjectId) throw new Error("The design artifact belongs to another project.")
    safeOpenDesignPath(result.artifactRef.entryFile)
  }
  if (result.previewUrl) {
    const value = result.previewUrl
    const url = new URL(value)
    if (!owner.daemonOrigin || url.origin !== owner.daemonOrigin || url.username || url.password || url.hash) throw new Error("Open Design returned a preview link outside the captured daemon origin.")
  }
  if (result.studioUrl) {
    const url = new URL(result.studioUrl)
    if (!owner.webOrigin || url.origin !== owner.webOrigin || url.username || url.password || url.hash) throw new Error("Open Design returned a studio link outside the captured web origin.")
  }
  return result
}
const projectResultSchema = z.object({
  id: externalProjectId, name: z.string().min(1).max(1000), entryFile: z.string().max(1000).nullable().optional(),
  kind: z.string().max(100).nullable().optional(), resolvedDir: z.string().max(32768).nullable().optional(), workspaceId: identity.optional(),
  ...resultLinks,
}).passthrough()
export function openDesignProjectResult(raw: unknown, expectedProjectId: string, expectedOrigins?: OpenDesignLinkOrigins) {
  const projectId = externalProjectId.parse(expectedProjectId)
  const origins = expectedOrigins === undefined ? undefined : linkOriginsSchema.parse(expectedOrigins)
  const result = projectResultSchema.parse(openDesignPayload(raw))
  if (result.id !== projectId) throw new Error("Open Design returned a different project.")
  if (result.entryFile) safeOpenDesignPath(result.entryFile)
  return verifiedLinks(result, { externalProjectId: projectId, ...origins })
}
export function captureOpenDesignProjectBinding(raw: unknown, connection: Pick<McpConfig, "id" | "transport" | "program" | "args">, owner: { projectId: string; expectedProjectRoot?: string }, expectedProjectId: string) {
  const inspection = openDesignInspectionBinding(connection, owner, expectedProjectId)
  const origins = openDesignLinkOrigins(raw, inspection.daemonOrigin)
  const result = openDesignProjectResult(raw, expectedProjectId, origins)
  const binding = openDesignBindingSchema.parse({ version: 1, ...owner, connectionId: connection.id,
    externalProjectId: result.id, ...origins, ...(result.workspaceId ? { externalWorkspaceId: result.workspaceId } : {}) })
  return { binding, result }
}
const createProjectResultSchema = z.object({
  project: z.object({ id: externalProjectId, name: z.string().min(1).max(1000) }).passthrough(),
  conversationId: identity,
}).passthrough()
/** Pinned upstream returns `{ project: { id, name }, conversationId }` for create_project. */
export function openDesignCreateProjectResult(raw: unknown, expectedProjectId?: string) {
  const result = createProjectResultSchema.parse(openDesignPayload(raw))
  if (expectedProjectId !== undefined && result.project.id !== externalProjectId.parse(expectedProjectId)) throw new Error("Open Design created a different project.")
  return { id: result.project.id, name: result.project.name, conversationId: result.conversationId }
}
const startResultSchema = z.object({ runId: identity, projectId: externalProjectId, requestId: z.string().uuid(), studioUrl: z.string().max(4000).optional() }).passthrough()
export function openDesignStartResult(raw: unknown, binding: OpenDesignBinding, expectedRequestId: string) {
  const owner = openDesignBindingSchema.parse(binding), result = startResultSchema.parse(openDesignPayload(raw))
  if (result.projectId !== owner.externalProjectId || result.requestId !== z.string().uuid().parse(expectedRequestId)) throw new Error("The design enqueue receipt belongs to a different project or request.")
  return verifiedLinks(result, owner)
}
const runResultSchema = z.object({
  id: identity, projectId: externalProjectId, status: z.enum(["queued", "running", "succeeded", "failed", "canceled"]),
  clientRequestId: z.string().nullable().optional(), deliverableValid: z.boolean().optional(), deliverableValidation: z.string().max(100).optional(),
  deliverableEntryFile: z.string().max(1000).optional(), entryFile: z.string().max(1000).nullable().optional(),
  agentMessage: z.string().max(200_000).optional(), ...resultLinks,
}).passthrough()
export function openDesignRunResult(raw: unknown, binding: OpenDesignBinding, expectedRunId: string, expectedRequestId: string) {
  const owner = openDesignBindingSchema.parse(binding), result = runResultSchema.parse(openDesignPayload(raw))
  if (result.id !== identity.parse(expectedRunId) || result.projectId !== owner.externalProjectId) throw new Error("The design status belongs to another run or project.")
  const requestId = z.string().uuid().parse(expectedRequestId)
  if (result.clientRequestId !== undefined && result.clientRequestId !== null && result.clientRequestId !== requestId) throw new Error("The design status belongs to another request.")
  verifiedLinks(result, owner)
  const deliverableEntryFile = result.deliverableEntryFile
  const artifactRef = result.artifactRef
  const deliverableReady = result.status === "succeeded" && result.deliverableValid === true && result.deliverableValidation === "valid" &&
    typeof deliverableEntryFile === "string" && typeof result.entryFile === "string" && result.entryFile === deliverableEntryFile &&
    Boolean(artifactRef) && artifactRef?.projectId === owner.externalProjectId && artifactRef.entryFile === deliverableEntryFile
  if (deliverableReady) safeOpenDesignPath(deliverableEntryFile)
  return { ...result, deliverableReady }
}
const artifactSchema = z.object({
  projectId: externalProjectId, projectName: z.string().optional(), entryFile: z.string(), truncated: z.boolean(), skippedFileCount: z.number().int().nonnegative(),
  files: z.array(z.object({ name: z.string(), mime: z.string().max(200), size: z.number().nonnegative().nullable(), binary: z.boolean(), content: z.string().nullable() })).max(200),
}).passthrough()
/** A text bundle is source data. This function never writes or executes it. */
export function openDesignArtifact(raw: unknown, binding: OpenDesignBinding) {
  const owner = openDesignBindingSchema.parse(binding), artifact = artifactSchema.parse(openDesignPayload(raw))
  if (artifact.projectId !== owner.externalProjectId) throw new Error("Open Design returned a different project.")
  safeOpenDesignPath(artifact.entryFile)
  const names = new Set<string>(); let bytes = 0
  for (const file of artifact.files) {
    const name = safeOpenDesignPath(file.name), canonical = name.toLowerCase()
    if (names.has(canonical)) throw new Error("Artifact paths collide on Windows.")
    names.add(canonical)
    if (typeof file.content === "string") bytes += new TextEncoder().encode(file.content).byteLength
  }
  if (bytes > OPEN_DESIGN_ARTIFACT_BYTE_LIMIT) throw new Error("The artifact exceeds FRIDAY's source-import limit.")
  return { ...artifact, completeTextImport: !artifact.truncated && artifact.skippedFileCount === 0 && artifact.files.length > 0 && artifact.files.some(file => file.name === artifact.entryFile) && artifact.files.every(file => !file.binary && typeof file.content === "string") }
}
