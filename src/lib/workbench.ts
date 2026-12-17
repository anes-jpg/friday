import { create } from "zustand"
import { z } from "zod"

const documentSchema = z.object({
  id: z.string(), title: z.string(), path: z.string().optional(), projectId: z.string().optional(),
  kind: z.enum(["text", "markdown", "image", "pdf", "openui", "data"]),
  content: z.string().max(2_000_000), saved: z.string().max(2_000_000),
  pane: z.enum(["main", "side"]), pinned: z.boolean().default(false),
  readOnly: z.boolean().default(false), error: z.string().optional(),
})
export type WorkbenchDocument = z.infer<typeof documentSchema>
export type DockTab = "activity" | "context" | "changes" | "terminal" | "harness"
const layoutSchema = z.object({
  direction: z.enum(["horizontal", "vertical"]).default("horizontal"),
  ratio: z.number().int().min(3).max(7).default(5),
  explorer: z.boolean().default(false), dock: z.boolean().default(true),
  dockTab: z.enum(["activity", "context", "changes", "terminal", "harness"]).default("activity"),
  maximized: z.enum(["none", "main", "side"]).default("none"),
})
const sessionSchema = z.object({
  snapshots: z.array(z.object({
    id: z.string().min(1).max(100), name: z.string().trim().min(1).max(80), createdAt: z.string(),
    projectId: z.string().nullable(), projectRoot: z.string().nullable(), layout: layoutSchema,
    tabs: z.array(z.object({ id: z.string(), pane: z.enum(["main", "side"]) })).max(40),
    mainId: z.string().nullable(), sideId: z.string().nullable(), selectedSkills: z.array(z.string()).max(100),
  })).max(20).default([]),
  version: z.literal(1), documents: z.array(documentSchema).max(40), closed: z.array(documentSchema).max(10),
  mainId: z.string().nullable(), sideId: z.string().nullable(), layout: layoutSchema,
  savedLayout: layoutSchema.optional(), selectedSkills: z.array(z.string()).default([]),
})
type Session = z.infer<typeof sessionSchema>
export type WorkspaceSnapshot = Session["snapshots"][number]
const key = "friday-workbench-v1"
export const emptyWorkbench = (): Session => ({ version: 1, documents: [], closed: [], mainId: null, sideId: null, layout: layoutSchema.parse({}), selectedSkills: [], snapshots: [] })
export function restoreWorkbench(raw: string | null): Session {
  if (!raw) return emptyWorkbench()
  const parsed = sessionSchema.parse(JSON.parse(raw))
  return { ...parsed, mainId: parsed.documents.some(d => d.id === parsed.mainId && d.pane === "main") ? parsed.mainId : null, sideId: parsed.documents.some(d => d.id === parsed.sideId && d.pane === "side") ? parsed.sideId : parsed.documents.find(d => d.pane === "side")?.id || null }
}
export function documentKind(name: string): WorkbenchDocument["kind"] {
  if (/\.(png|jpe?g|gif|webp|bmp|ico)$/i.test(name)) return "image"
  if (/\.pdf$/i.test(name)) return "pdf"
  if (/\.(md|markdown)$/i.test(name)) return "markdown"
  if (/\.openui$/i.test(name)) return "openui"
  if (/\.(json|csv|tsv)$/i.test(name)) return "data"
  return "text"
}
interface WorkbenchStore extends Session {
  storageError: string | null
  open: (document: Omit<WorkbenchDocument, "pinned" | "saved"> & { saved?: string; pinned?: boolean }) => void
  update: (id: string, patch: Partial<Pick<WorkbenchDocument, "content" | "saved" | "error" | "pinned">>) => void
  select: (pane: "main" | "side", id: string | null) => void
  move: (id: string, pane: "main" | "side") => void
  close: (id: string, discard?: boolean) => boolean
  reopen: () => void
  configure: (patch: Partial<Session["layout"]>) => void
  saveLayout: () => void
  restoreLayout: () => void
  saveSnapshot: (name: string, projectId: string | null, projectRoot: string | null) => WorkspaceSnapshot
  restoreSnapshot: (id: string, projectId: string | null, projectRoot: string | null) => void
  removeSnapshot: (id: string) => void
  selectSkill: (id: string, selected: boolean) => void
}
function initial() {
  try { return { ...restoreWorkbench(typeof localStorage === "undefined" ? null : localStorage.getItem(key)), storageError: null } }
  catch { return { ...emptyWorkbench(), storageError: "Saved panes could not be read. The saved session has been kept; export it before resetting it." } }
}
export const useWorkbench = create<WorkbenchStore>((set, get) => {
  const durableCommit = (patch: Partial<Session>) => {
    if (get().storageError?.startsWith("Saved panes")) throw new Error(get().storageError || "Saved panes could not be read.")
    try { localStorage.setItem(key, JSON.stringify(sessionSchema.parse({ ...get(), ...patch }))) }
    catch (failure) {
      const message = "Workspace snapshot could not be saved. Existing snapshots and drafts have been kept."
      set({ storageError: message })
      throw new Error(message, { cause: failure })
    }
    set({ ...patch, storageError: null })
  }
  const commit = (patch: Partial<Session>) => {
    const next = { ...get(), ...patch }
    // Keep edits in memory even if storage is full; the error remains visible.
    set(patch)
    if (get().storageError?.startsWith("Saved panes")) return
    try { localStorage.setItem(key, JSON.stringify(sessionSchema.parse(next))); set({ storageError: null }) }
    catch { set({ storageError: "Session could not be saved. Keep this window open and download any unsaved drafts." }) }
  }
  return {
    ...initial(),
    open: document => {
      const existing = get().documents.find(d => d.id === document.id)
      if (existing) { get().select(existing.pane, existing.id); return }
      if (get().documents.length >= 40) throw new Error("Close a file before opening more than 40 tabs.")
      const parsed = documentSchema.parse({ ...document, saved: document.saved ?? document.content, pinned: document.pinned ?? false })
      commit({ documents: [...get().documents, parsed], [parsed.pane === "main" ? "mainId" : "sideId"]: parsed.id, layout: { ...get().layout, maximized: "none" } })
    },
    update: (id, patch) => commit({ documents: get().documents.map(d => d.id === id ? { ...d, ...patch } : d) }),
    select: (pane, id) => commit({ [pane === "main" ? "mainId" : "sideId"]: id, layout: { ...get().layout, maximized: "none" } }),
    move: (id, pane) => {
      const doc = get().documents.find(d => d.id === id)
      if (!doc || doc.pane === pane) return
      commit({ documents: get().documents.map(d => d.id === id ? { ...d, pane } : d), [pane === "main" ? "mainId" : "sideId"]: id, [pane === "main" ? "sideId" : "mainId"]: get().documents.find(d => d.id !== id && d.pane === doc.pane)?.id || null })
    },
    close: (id, discard = false) => {
      const doc = get().documents.find(d => d.id === id)
      if (!doc) return true
      if (doc.content !== doc.saved && !discard) return false
      const documents = get().documents.filter(d => d.id !== id)
      commit({ documents, closed: [...get().closed, doc].slice(-10), mainId: get().mainId === id ? documents.find(d => d.pane === "main")?.id || null : get().mainId, sideId: get().sideId === id ? documents.find(d => d.pane === "side")?.id || null : get().sideId })
      return true
    },
    reopen: () => { const doc = get().closed.at(-1); if (doc) { get().open(doc); commit({ closed: get().closed.slice(0, -1) }) } },
    configure: patch => commit({ layout: layoutSchema.parse({ ...get().layout, ...patch }) }),
    saveLayout: () => commit({ savedLayout: get().layout }),
    restoreLayout: () => commit({ layout: get().savedLayout || layoutSchema.parse({}) }),
    saveSnapshot: (name, projectId, projectRoot) => {
      if (get().snapshots.length >= 20) throw new Error("Remove a snapshot before saving more than 20.")
      const state = get(), tabs = state.documents.filter(document => (document.projectId || null) === projectId)
      const snapshot = sessionSchema.shape.snapshots.removeDefault().element.parse({ id: crypto.randomUUID(), name, projectId, projectRoot, createdAt: new Date().toISOString(),
        layout: structuredClone(state.layout), tabs: tabs.map(({ id, pane }) => ({ id, pane })),
        mainId: tabs.some(tab => tab.id === state.mainId) ? state.mainId : null, sideId: tabs.some(tab => tab.id === state.sideId) ? state.sideId : null,
        selectedSkills: [...state.selectedSkills] })
      durableCommit({ snapshots: [...state.snapshots, snapshot] })
      return snapshot
    },
    restoreSnapshot: (id, projectId, projectRoot) => {
      const state = get(), snapshot = state.snapshots.find(candidate => candidate.id === id)
      if (!snapshot) throw new Error("This snapshot no longer exists.")
      if (snapshot.projectId !== projectId || snapshot.projectRoot !== projectRoot) throw new Error("This snapshot belongs to a different project or folder.")
      const documents = state.documents.map(document => {
        const tab = snapshot.tabs.find(candidate => candidate.id === document.id)
        return tab && (document.projectId || null) === projectId ? { ...document, pane: tab.pane } : document
      })
      const selection = (selected: string | null, previous: string | null, pane: "main" | "side") =>
        documents.find(document => document.id === selected && document.pane === pane)?.id
          ?? documents.find(document => document.id === previous && document.pane === pane)?.id
          ?? documents.find(document => document.pane === pane)?.id ?? null
      durableCommit({ documents, layout: structuredClone(snapshot.layout), mainId: selection(snapshot.mainId, state.mainId, "main"),
        sideId: selection(snapshot.sideId, state.sideId, "side"), selectedSkills: [...snapshot.selectedSkills] })
    },
    removeSnapshot: id => durableCommit({ snapshots: get().snapshots.filter(snapshot => snapshot.id !== id) }),
    selectSkill: (id, selected) => commit({ selectedSkills: selected ? [...new Set([...get().selectedSkills, id])] : get().selectedSkills.filter(s => s !== id) }),
  }
})

export function openIntelligentSurface(code: string, title = "Intelligent UI") {
  // Reopening the same answer focuses its existing interactive surface.
  const existing = useWorkbench.getState().documents.find(d => d.kind === "openui" && d.saved === code)
  if (existing) { useWorkbench.getState().select(existing.pane, existing.id); return }
  useWorkbench.getState().open({ id: crypto.randomUUID(), title, kind: "openui", content: code, pane: "side", readOnly: false })
}
