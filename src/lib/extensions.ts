import { create } from "zustand"
import { z } from "zod"
import { invokeCommand, isDesktop } from "./ipc"

export const extensionCommandsSchema = z.array(z.object({ name: z.string().trim().min(1).max(160), tool: z.string().min(1), args: z.record(z.unknown()) }).strict()).max(24)
export function parseExtensionCommands(text: string) {
  if (text.length > 100_000) throw new Error("Plugin commands exceed 100 KB.")
  return extensionCommandsSchema.parse(JSON.parse(text) as unknown)
}

/**
 * Declarative UI contributions are intentionally small and inert. They can be
 * authored inside FRIDAY and rendered by approved surfaces, but they cannot
 * execute code or reach the native bridge. Actions continue to live in the
 * reviewed command list above.
 */
export const extensionSurfaceSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  slot: z.enum(["workbench", "notch"]),
  kind: z.enum(["status", "note", "metric"]),
  title: z.string().trim().min(1).max(80),
  body: z.string().trim().max(600),
  tone: z.enum(["neutral", "cyan", "amber", "coral"]).default("neutral"),
}).strict()
export type ExtensionSurface = z.infer<typeof extensionSurfaceSchema>

export const extensionSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/), name: z.string().trim().min(1).max(160),
  kind: z.enum(["skill", "plugin"]), version: z.string().min(1).max(60), description: z.string().max(4000),
  instructions: z.string().max(100_000), source: z.string().max(2000), enabled: z.boolean(),
  commands: extensionCommandsSchema.default([]), surfaces: z.array(extensionSurfaceSchema).max(8).optional(),
}).strict().superRefine((value, ctx) => {
  if (!value.instructions.trim() && !value.commands.length) ctx.addIssue({ code: "custom", message: "Add instructions or reviewed commands." })
  if (value.kind === "skill" && value.commands.length) ctx.addIssue({ code: "custom", message: "Skills contain instructions. Use a plugin for commands." })
  const surfaceIds = (value.surfaces ?? []).map(surface => surface.id)
  if (new Set(surfaceIds).size !== surfaceIds.length) ctx.addIssue({ code: "custom", path: ["surfaces"], message: "UI surface IDs must be unique." })
})
export type ExtensionPackage = z.infer<typeof extensionSchema>
export function enabledExtensionSurfaces(packages: ExtensionPackage[], slot: ExtensionSurface["slot"]): Array<{ packageId: string; packageName: string; surface: ExtensionSurface }> {
  return packages.flatMap(extension => extension.enabled
    ? (extension.surfaces ?? []).filter(surface => surface.slot === slot).map(surface => ({ packageId: extension.id, packageName: extension.name, surface }))
    : [])
}
const snapshotSchema = z.object({ revision: z.number().int().nonnegative(), packages: z.array(extensionSchema).max(100) })
const key = "friday-extensions-v1"

export function parseExtension(sourceText: string, source: string): ExtensionPackage {
  if (sourceText.length > 1_000_000) throw new Error("Extension source exceeds 1 MB.")
  if (sourceText.trimStart().startsWith("{")) {
    const value: unknown = JSON.parse(sourceText)
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a plugin or skill manifest.")
    return extensionSchema.parse({ ...value, source, enabled: false })
  }
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(sourceText)
  const field = (name: string) => new RegExp(`^${name}:\\s*["']?(.+?)["']?\\s*$`, "m").exec(frontmatter?.[1] || "")?.[1]
  const title = field("name") || /^#\s+(.+)$/m.exec(sourceText)?.[1]
  if (!title) throw new Error("SKILL.md needs a name in its frontmatter or a Markdown heading.")
  const id = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 100)
  return extensionSchema.parse({ id, name: title, kind: "skill", version: "1.0.0", description: field("description") || "Imported skill instructions", instructions: sourceText.replace(frontmatter?.[0] || /^$/, "").trim(), source, enabled: false, commands: [] })
}

export function parseCatalog(sourceText: string, source: string): ExtensionPackage[] {
  const raw: unknown = JSON.parse(sourceText)
  if (!Array.isArray(raw) || raw.length > 100) throw new Error("A catalog must contain an array of at most 100 manifests.")
  const packages = raw.map(value => parseExtension(JSON.stringify(value), source))
  if (new Set(packages.map(p => p.id)).size !== packages.length) throw new Error("Catalog contains duplicate extension IDs.")
  return packages
}

interface ExtensionsStore {
  packages: ExtensionPackage[]; revision: number; ready: boolean; error: string | null; busy: boolean
  hydrate: () => Promise<void>
  save: (packages: ExtensionPackage[]) => Promise<void>
}
let hydrationSequence = 0
export const useExtensions = create<ExtensionsStore>((set, get) => ({
  packages: [], revision: 0, ready: false, busy: false, error: null,
  hydrate: async () => {
    if (get().busy) return
    const request = ++hydrationSequence
    try {
      const value: unknown = isDesktop ? await invokeCommand("extension_list") : JSON.parse(localStorage.getItem(key) || '{"revision":0,"packages":[]}')
      if (request !== hydrationSequence || get().busy) return
      const next = snapshotSchema.parse(value)
      if (next.revision < get().revision) return
      set({ ...next, ready: true, error: null })
    } catch (failure) {
      if (request === hydrationSequence && !get().busy) set({ error: String(failure), ready: false })
    }
  },
  save: async packages => {
    if (!get().ready || get().busy) throw new Error("Wait for extensions to finish loading or saving.")
    const parsed = snapshotSchema.parse({ revision: get().revision, packages })
    // A committed save owns the library over every read started before it.
    ++hydrationSequence
    set({ busy: true, error: null })
    try {
      const next = isDesktop ? snapshotSchema.parse(await invokeCommand("extension_save", parsed)) : { ...parsed, revision: parsed.revision + 1 }
      if (!isDesktop) localStorage.setItem(key, JSON.stringify(next))
      set({ ...next })
    } catch (failure) { set({ error: String(failure) }); throw failure }
    finally { set({ busy: false }) }
  },
}))

export function selectedExtensionInstructions(ids: string[]): string {
  if (ids.length > 8) throw new Error("Select at most eight extensions per request.")
  const text = ids.map(id => {
    const extension = useExtensions.getState().packages.find(p => p.id === id && p.enabled)
    if (!extension) throw new Error(`Selected extension ${id} is disabled or no longer installed.`)
    return `Selected skill: ${extension.name}\n${extension.instructions}`
  }).join("\n\n")
  if (text.length > 100_000) throw new Error("Selected skill instructions exceed the request limit.")
  return text
}
