import { create } from "zustand"
import { newCreative, parseCreative, type CreativeDocument, type CreativeView } from "./schema"
import { listCreative, saveCreative, putAsset, readCreativeDraft, writeCreativeDraft } from "./storage"
import { importCreativeArchive } from "./archive"
export interface CreativeOwner { document: CreativeDocument; activation: number }
export interface CreativeTemporaryOwner { document: CreativeDocument | null; activation: number }
export interface CreativeTemporaryOptions {
  artifactId: string
  document: CreativeDocument
  view: CreativeView
  onSave: (document: CreativeDocument) => void | Promise<void>
}
interface CreativeState {
  documents: CreativeDocument[]; document: CreativeDocument | null; view: CreativeView; ready: boolean; dirty: boolean; busy: boolean; importing: boolean; reloading: boolean; activation: number; error: string | null
  past: CreativeDocument[]; future: CreativeDocument[]; workflowLocked: boolean
  temporary: { id: string; artifactId: string } | null
  hydrate: () => Promise<void>; open: (id: string) => void; create: (name?: string, projectId?: string) => void
  openTemporary: (options: CreativeTemporaryOptions, expectedOwner: CreativeTemporaryOwner) => string
  closeTemporary: (sessionId: string) => Promise<CreativeDocument>
  edit: (update: (doc: CreativeDocument) => CreativeDocument) => void; undo: () => void; redo: () => void; save: () => Promise<void>
  addAsset: (file: File) => Promise<string>
  importProject: (file: File) => Promise<void>
  reloadProject: (owner: CreativeOwner) => Promise<void>
}
let activeImport: symbol | null = null
let activeReload: symbol | null = null
const activeHydrations = new Set<symbol>()
interface CreativeTemporarySession {
  id: string
  activation: number
  origin: Pick<CreativeState, "document" | "dirty" | "past" | "future" | "view" | "error">
  onSave: CreativeTemporaryOptions["onSave"]
}
let activeTemporary: CreativeTemporarySession | null = null
export const useCreative = create<CreativeState>((set, get, store) => ({
  documents: [], document: null, view: "nodes", ready: false, dirty: false, busy: false, importing: false, reloading: false, activation: 0, error: null, past: [], future: [], workflowLocked: false, temporary: null,
  hydrate: async () => {
    if (get().temporary) throw new Error("Close the temporary editor before loading Studio projects.")
    const token = Symbol("creative-hydrate"); activeHydrations.add(token)
    try { const documents = await listCreative(), draft=await readCreativeDraft(); set({ documents, ready: true, error: null }); if (!get().document) set({ document: draft ?? documents[0] ?? null,dirty:Boolean(draft),activation:get().activation+1 }) }
    catch (e) { set({ ready:false,error: String(e) }) }
    finally { activeHydrations.delete(token) }
  },
  open: id => { if (get().temporary) throw new Error("Close the temporary editor before opening a Studio project."); if (get().workflowLocked) throw new Error("Cancel the workflow before changing Studio projects."); if (get().busy || get().dirty) throw new Error("Save your draft before opening another project. To discard it, use Reload saved."); const document = get().documents.find(d => d.id === id); if (!document) throw new Error("Project is unavailable"); set({ document, dirty:false,past: [], future: [], error: null, activation:get().activation+1 }) },
  create: (name, projectId) => { if (get().temporary) throw new Error("Close the temporary editor before creating a Studio project."); if (get().workflowLocked) throw new Error("Cancel the workflow before creating another Studio project."); if (get().busy || get().dirty) throw new Error("Save your current draft first."); set({ document: newCreative(name, projectId), dirty: true, past: [], future: [], error: null, activation:get().activation+1 }) },
  openTemporary: (options, expectedOwner) => {
    const origin = get()
    if (!origin.ready || origin.busy || origin.workflowLocked || origin.importing || origin.reloading || activeImport || activeReload || activeHydrations.size || origin.temporary || activeTemporary) throw new Error("Wait for the current Studio operation before opening a temporary editor.")
    if (origin.document !== expectedOwner.document || origin.activation !== expectedOwner.activation) throw new Error("The Studio draft changed. Open the artifact again when ready.")
    if (!options.artifactId.trim() || options.artifactId.length > 200) throw new Error("The chat artifact is unavailable.")
    if (!["nodes", "web", "scene", "motion", "video"].includes(options.view)) throw new Error("The temporary editor view is unavailable.")
    const document = parseCreative(options.document), id = crypto.randomUUID(), activation = origin.activation + 1
    activeTemporary = { id, activation, onSave: options.onSave, origin: { document: origin.document, dirty: origin.dirty, past: origin.past, future: origin.future, view: origin.view, error: origin.error } }
    set({ temporary: { id, artifactId: options.artifactId }, document, view: options.view, dirty: false, past: [], future: [], error: null, activation })
    return id
  },
  closeTemporary: async sessionId => {
    const state = get(), session = activeTemporary, snapshot = state.document
    if (!session || session.id !== sessionId || state.temporary?.id !== sessionId || state.activation !== session.activation || !snapshot) throw new Error("This temporary editor is no longer active.")
    if (state.busy || state.workflowLocked || state.importing || state.reloading) throw new Error("Wait for the current temporary editor operation before closing.")
    set({ busy: true, error: null })
    try {
      await session.onSave(parseCreative(snapshot))
      const current = get()
      if (activeTemporary !== session || current.temporary?.id !== sessionId || current.activation !== session.activation) throw new Error("The temporary editor changed while saving. Your current work was kept.")
      if (current.document !== snapshot) throw new Error("The artifact was edited while closing. Your newer edits were kept; save and close again.")
      activeTemporary = null
      set({ ...session.origin, temporary: null, busy: false, activation: current.activation + 1 })
      return snapshot
    } catch (error) {
      if (activeTemporary === session && get().temporary?.id === sessionId && get().activation === session.activation) set({ error: String(error) })
      throw error
    } finally {
      if (activeTemporary === session && get().temporary?.id === sessionId && get().activation === session.activation) set({ busy: false })
    }
  },
  edit: update => { if (get().workflowLocked) { set({error:"Cancel the workflow before editing its inputs."}); return } const current = get().document; if (!current) return; try { const document = parseCreative(update(current)); set({ document, dirty: true, past: [...get().past.slice(-29), current], future: [], error: null }) } catch (e) { set({ error: String(e) }) } },
  undo: () => { const s = get(), prior = s.past.at(-1); if (!s.workflowLocked && prior && s.document) set({ document: { ...prior, workflow:s.document.workflow, revision: s.document.revision }, past: s.past.slice(0, -1), future: [s.document, ...s.future], dirty: true }) },
  redo: () => { const s = get(), next = s.future[0]; if (!s.workflowLocked && next && s.document) set({ document: { ...next, workflow:s.document.workflow, revision: s.document.revision }, future: s.future.slice(1), past: [...s.past, s.document], dirty: true }) },
  save: async () => {
    const s = get(); if (!s.document || s.busy || !s.ready || s.workflowLocked) return
    if (s.temporary) {
      const session = activeTemporary, snapshot = s.document
      if (!session || session.id !== s.temporary.id || session.activation !== s.activation) throw new Error("This temporary editor is no longer active.")
      set({ busy: true, error: null })
      try {
        await session.onSave(parseCreative(snapshot))
        const current = get()
        if (activeTemporary !== session || current.temporary?.id !== session.id || current.activation !== session.activation) throw new Error("The temporary editor changed while saving. Your current work was kept.")
        set({ dirty: current.document !== snapshot })
      } catch (error) {
        if (activeTemporary === session && get().temporary?.id === session.id && get().activation === session.activation) set({ error: String(error) })
        throw error
      } finally {
        if (activeTemporary === session && get().temporary?.id === session.id && get().activation === session.activation) set({ busy: false })
      }
      return
    }
    const snapshot = s.document; set({ busy: true, error: null })
    try { const saved = await saveCreative(snapshot, s.documents.some(d => d.id === snapshot.id) ? snapshot.revision : null)
      set(current => ({ documents: [saved, ...current.documents.filter(d => d.id !== saved.id)],
        document: current.document?.id === saved.id ? { ...current.document, revision: saved.revision, updatedAt: saved.updatedAt } : current.document,
        dirty: current.document?.id === snapshot.id && current.document !== snapshot }))
    } catch (e) { set({ error: String(e) }); throw e } finally { set({ busy: false }) }
  },
  importProject: async file => {
    const origin = get()
    if (!origin.ready || origin.busy || origin.workflowLocked || origin.temporary || activeImport || activeReload) throw new Error("Wait for the current Studio operation before importing.")
    if (origin.dirty) throw new Error("Save your draft before importing another project.")
    const token = Symbol("creative-import")
    activeImport = token
    let changed = false
    // Saved revisions do not change on edits or undo. Also catch switching away
    // and back to the same saved object while the package is being read.
    const unsubscribe = store.subscribe((current, previous) => {
      if (current.document !== previous.document || current.activation !== previous.activation || current.dirty !== previous.dirty || current.past !== previous.past || current.future !== previous.future) changed = true
    })
    set({ importing: true, error: null })
    try {
      const document = await importCreativeArchive(file)
      const current = get()
      if (activeImport !== token || changed || current.document !== origin.document || current.activation !== origin.activation || current.dirty || current.busy || !current.ready) throw new Error("The draft changed during import. Your current work was kept; import the package again when ready.")
      set({ document, dirty: true, past: [], future: [], error: null, activation:current.activation+1 })
      await get().save()
    } catch (e) { if (activeImport === token) set({ error: String(e) }); throw e }
    finally { unsubscribe(); if (activeImport === token) { activeImport = null; set({ importing: false }) } }
  },
  reloadProject: async owner => {
    const origin = get()
    if (!origin.ready || origin.busy || origin.workflowLocked || origin.temporary || activeImport || activeReload) throw new Error("Wait for the current Studio operation before reloading.")
    if (origin.document !== owner.document || origin.activation !== owner.activation) throw new Error("The draft changed. Review Reload saved again before discarding it.")
    if (!origin.documents.some(document => document.id === owner.document.id)) throw new Error("This project has no saved version to reload.")
    const token = Symbol("creative-reload")
    activeReload = token
    set({ reloading: true, error: null })
    try {
      const documents = await listCreative()
      const document = documents.find(item => item.id === owner.document.id)
      if (!document) throw new Error("The saved project is unavailable. Your draft was kept.")
      const current = get()
      if (activeReload !== token || current.document !== owner.document || current.activation !== owner.activation || current.busy || !current.ready) throw new Error("The draft changed while reloading. Your current work was kept; review Reload saved again.")
      // A new activation invalidates pending media work even when the ID stays
      // the same. Recovery is cleared only after the fresh document is accepted.
      set({ documents, document, dirty: false, past: [], future: [], error: null, activation:current.activation+1 })
    } catch (e) { if (activeReload === token) set({ error: String(e) }); throw e }
    finally { if (activeReload === token) { activeReload = null; set({ reloading: false }) } }
  },
  addAsset: async file => {
    if (get().workflowLocked) throw new Error("Cancel the workflow before importing media.")
    const {document:snapshot,activation} = get(); if (!snapshot) throw new Error("Create a project first"); if (snapshot.assets.length >= 128) throw new Error("Asset limit reached")
    const id = crypto.randomUUID(); await putAsset(snapshot.id, id, file)
    if (get().document?.id !== snapshot.id || get().activation !== activation) throw new Error("Project changed during import; reopen the originating project")
    get().edit(d => ({ ...d, assets: [...d.assets, { id, name: file.name, mime: file.type || "application/octet-stream", bytes: file.size }] })); return id
  },
}))
let draftQueue=Promise.resolve()
useCreative.subscribe((current,previous)=>{
  if(!current.ready || current.temporary || previous.temporary || current.document === previous.document && current.dirty === previous.dirty)return
  const snapshot=current.dirty ? current.document : null
  draftQueue=draftQueue.catch(()=>undefined).then(()=>writeCreativeDraft(snapshot)).catch(error=>{useCreative.setState({error:`Draft recovery could not be saved: ${String(error)}. Save or export your project before closing.`})})
})
