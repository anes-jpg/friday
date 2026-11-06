import { create } from "zustand"
import { z } from "zod"
import { invokeCommand, isDesktop } from "./ipc"

export const mcpConfigSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9-]{1,100}$/), name: z.string().trim().min(1).max(160),
  transport: z.enum(["http", "stdio"]), url: z.string().max(2000), program: z.string().max(2000),
  args: z.array(z.string().max(4000)).max(64), source: z.string().max(2000), version: z.string().max(100),
})
export type McpConfig = z.infer<typeof mcpConfigSchema>
export interface McpSecrets { bearer: string | null; env: Record<string, string> }
const toolSchema = z.object({ name: z.string(), description: z.string().optional(), inputSchema: z.record(z.unknown()) })
const serverSchema = z.object({ config: mcpConfigSchema, hasCredentials: z.boolean(), status: z.object({
  state: z.enum(["disconnected", "connecting", "connected", "error"]), sessionId: z.string().nullable(),
  tools: z.array(toolSchema), error: z.string().nullable(), serverVersion: z.string().nullable(),
}) })
export type McpServer = z.infer<typeof serverSchema>
const snapshotSchema = z.object({ revision: z.number().int().nonnegative(), servers: z.array(serverSchema) })

interface McpStore {
  revision: number; servers: McpServer[]; ready: boolean; busy: boolean; error: string | null
  hydrate: () => Promise<void>
  save: (config: McpConfig, secrets: McpSecrets | null) => Promise<void>
  remove: (id: string) => Promise<void>
  connection: (id: string, connect: boolean) => Promise<void>
}
function requireDesktop() { if (!isDesktop) throw new Error("Connect MCP servers in the Windows app. This preview can browse the registry.") }
let readVersion = 0
export const useMcp = create<McpStore>((set, get) => ({
  revision: 0, servers: [], ready: false, busy: false, error: null,
  hydrate: async () => {
    if (get().busy) return
    if (!isDesktop) { set({ ready: true }); return }
    const request = ++readVersion
    try { const next = snapshotSchema.parse(await invokeCommand("mcp_list")); if (request === readVersion && !get().busy && next.revision >= get().revision) set({ ...next, ready: true, error: null }) }
    catch (e) { if (request === readVersion) set({ error: String(e) }) }
  },
  save: async (config, secrets) => {
    requireDesktop(); if (get().busy || !get().ready) throw new Error("Wait for connections to finish loading")
    readVersion++
    set({ busy: true, error: null })
    try { set({ ...snapshotSchema.parse(await invokeCommand("mcp_save", { config: mcpConfigSchema.parse(config), secrets, revision: get().revision })) }) }
    catch (e) { set({ error: String(e) }); throw e } finally { set({ busy: false }) }
  },
  remove: async id => {
    requireDesktop(); if (get().busy) return
    readVersion++
    set({ busy: true, error: null })
    try { set({ ...snapshotSchema.parse(await invokeCommand("mcp_remove", { id, revision: get().revision })) }) }
    catch (e) { set({ error: String(e) }); throw e } finally { set({ busy: false }) }
  },
  connection: async (id, connect) => {
    requireDesktop(); if (get().busy) return
    readVersion++
    set({ busy: true, error: null })
    try { await invokeCommand(connect ? "mcp_connect" : "mcp_disconnect", { id }) }
    catch (e) { set({ error: String(e) }); throw e } finally { set({ busy: false }); await get().hydrate() }
  },
}))

const registryServerSchema = z.object({ name: z.string(), title: z.string().optional(), description: z.string(), version: z.string(),
  repository: z.object({ url: z.string() }).passthrough().optional(),
  remotes: z.array(z.object({ type: z.string(), url: z.string() }).passthrough()).optional(),
  packages: z.array(z.object({ registryType: z.string(), identifier: z.string(), version: z.string().optional() }).passthrough()).optional(),
}).passthrough()
export type RegistryServer = z.infer<typeof registryServerSchema>
const registrySchema = z.object({ servers: z.array(z.object({ server: registryServerSchema, _meta: z.record(z.unknown()).optional() })), metadata: z.object({ nextCursor: z.string().nullish() }) })
export function parseRegistry(value: unknown) {
  const page = registrySchema.parse(value)
  return { servers: page.servers.filter(item => {
    const official = item._meta?.["io.modelcontextprotocol.registry/official"]
    return !official || typeof official !== "object" || !("status" in official) || official.status === "active"
  }).map(item => item.server), cursor: page.metadata.nextCursor || null }
}
export async function readRegistry(search: string, cursor: string | null, signal?: AbortSignal) {
  if (isDesktop) return parseRegistry(await invokeCommand("mcp_registry", { search, cursor }))
  const url = new URL("https://registry.modelcontextprotocol.io/v0.1/servers")
  url.searchParams.set("limit", "24"); url.searchParams.set("version", "latest"); url.searchParams.set("search", search)
  if (cursor) url.searchParams.set("cursor", cursor)
  const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000) })
  if (!response.ok) throw new Error(`Registry unavailable (${response.status}). Try again.`)
  const reader = response.body?.getReader(); if (!reader) throw new Error("Empty registry response")
  const decoder = new TextDecoder(); let text = "", bytes = 0
  try { while (true) { const chunk = await reader.read(); if (chunk.done) break; bytes += chunk.value.byteLength; if (bytes > 2_000_000) throw new Error("Registry response exceeds 2 MB"); text += decoder.decode(chunk.value, { stream: true }) } }
  finally { await reader.cancel() }
  return parseRegistry(JSON.parse(text + decoder.decode()))
}
export function registryConfig(server?: RegistryServer): McpConfig {
  const remote = server?.remotes?.find(r => r.type === "streamable-http")
  return { id: crypto.randomUUID(), name: server?.title || server?.name || "", transport: remote || !server ? "http" : "stdio", url: remote?.url || "", program: "", args: [], source: server ? `MCP Registry · ${server.name}` : "Custom connection", version: server?.version || "" }
}
export function parseArgumentList(text: string): string[] { return z.array(z.string().max(4000)).max(64).parse(JSON.parse(text)) }
export function parseEnvironment(text: string): Record<string, string> { return z.record(z.string().regex(/^[A-Za-z0-9_]{1,100}$/), z.string().max(16000)).parse(JSON.parse(text)) }
