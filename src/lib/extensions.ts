import { create } from "zustand"
import { z } from "zod"
import { invokeCommand, isDesktop } from "./ipc"

export const extensionCommandsSchema = z.array(z.object({ name: z.string().trim().min(1).max(160), tool: z.string().min(1), args: z.record(z.unknown()) }).strict()).max(24)
export function parseExtensionCommands(text: string) {
  if (text.length > 100_000) throw new Error("Plugin commands exceed 100 KB.")
  return extensionCommandsSchema.parse(JSON.parse(text) as unknown)
}

export const extensionSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/), name: z.string().trim().min(1).max(160),
  kind: z.enum(["skill", "plugin"]), version: z.string().min(1).max(60), description: z.string().max(4000),
  instructions: z.string().max(100_000), source: z.string().max(2000), enabled: z.boolean(),
  commands: extensionCommandsSchema.default([]),
}).strict().superRefine((value, ctx) => {
  if (!value.instructions.trim() && !value.commands.length) ctx.addIssue({ code: "custom", message: "Add instructions or reviewed commands." })
  if (value.kind === "skill" && value.commands.length) ctx.addIssue({ code: "custom", message: "Skills contain instructions. Use a plugin for commands." })
})
export type ExtensionPackage = z.infer<typeof extensionSchema>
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
export const useExtensions = create<ExtensionsStore>((set, get) => ({
  packages: [], revision: 0, ready: false, busy: false, error: null,
  hydrate: async () => {
    try {
      const value: unknown = isDesktop ? await invokeCommand("extension_list") : JSON.parse(localStorage.getItem(key) || '{"revision":0,"packages":[]}')
      set({ ...snapshotSchema.parse(value), ready: true, error: null })
    } catch (failure) { set({ error: String(failure), ready: false }) }
  },
  save: async packages => {
    if (!get().ready || get().busy) throw new Error("Wait for extensions to finish loading or saving.")
    const parsed = snapshotSchema.parse({ revision: get().revision, packages })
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
