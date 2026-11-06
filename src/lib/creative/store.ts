import { create } from "zustand"
import { newCreative, parseCreative, type CreativeDocument, type CreativeView } from "./schema"
import { listCreative, saveCreative, putAsset, readCreativeDraft, writeCreativeDraft } from "./storage"
interface CreativeState {
  documents: CreativeDocument[]; document: CreativeDocument | null; view: CreativeView; ready: boolean; dirty: boolean; busy: boolean; error: string | null
  past: CreativeDocument[]; future: CreativeDocument[]
  hydrate: () => Promise<void>; open: (id: string) => void; create: (name?: string, projectId?: string) => void
  edit: (update: (doc: CreativeDocument) => CreativeDocument) => void; undo: () => void; redo: () => void; save: () => Promise<void>
  addAsset: (file: File) => Promise<string>
}
export const useCreative = create<CreativeState>((set, get) => ({
  documents: [], document: null, view: "nodes", ready: false, dirty: false, busy: false, error: null, past: [], future: [],
  hydrate: async () => { try { const documents = await listCreative(), draft=await readCreativeDraft(); set({ documents, ready: true, error: null }); if (!get().document) set({ document: draft ?? documents[0] ?? null,dirty:Boolean(draft) }) } catch (e) { set({ ready:false,error: String(e) }) } },
  open: id => { if (get().busy || get().dirty) throw new Error("Save or export your draft before opening another project."); const document = get().documents.find(d => d.id === id); if (!document) throw new Error("Project is unavailable"); set({ document, dirty:false,past: [], future: [], error: null }) },
  create: (name, projectId) => { if (get().busy || get().dirty) throw new Error("Save your current draft first."); set({ document: newCreative(name, projectId), dirty: true, past: [], future: [], error: null }) },
  edit: update => { const current = get().document; if (!current) return; try { const document = parseCreative(update(current)); set({ document, dirty: true, past: [...get().past.slice(-29), current], future: [], error: null }) } catch (e) { set({ error: String(e) }) } },
  undo: () => { const s = get(), prior = s.past.at(-1); if (prior && s.document) set({ document: { ...prior, revision: s.document.revision }, past: s.past.slice(0, -1), future: [s.document, ...s.future], dirty: true }) },
  redo: () => { const s = get(), next = s.future[0]; if (next && s.document) set({ document: { ...next, revision: s.document.revision }, future: s.future.slice(1), past: [...s.past, s.document], dirty: true }) },
  save: async () => {
    const s = get(); if (!s.document || s.busy || !s.ready) return
    const snapshot = s.document; set({ busy: true, error: null })
    try { const saved = await saveCreative(snapshot, s.documents.some(d => d.id === snapshot.id) ? snapshot.revision : null)
      set(current => ({ documents: [saved, ...current.documents.filter(d => d.id !== saved.id)],
        document: current.document?.id === saved.id ? { ...current.document, revision: saved.revision, updatedAt: saved.updatedAt } : current.document,
        dirty: current.document?.id === snapshot.id && current.document !== snapshot }))
    } catch (e) { set({ error: String(e) }); throw e } finally { set({ busy: false }) }
  },
  addAsset: async file => {
    const snapshot = get().document; if (!snapshot) throw new Error("Create a project first"); if (snapshot.assets.length >= 128) throw new Error("Asset limit reached")
    const id = crypto.randomUUID(); await putAsset(snapshot.id, id, file)
    if (get().document?.id !== snapshot.id) throw new Error("Project changed during import; reopen the originating project")
    get().edit(d => ({ ...d, assets: [...d.assets, { id, name: file.name, mime: file.type || "application/octet-stream", bytes: file.size }] })); return id
  },
}))
let draftQueue=Promise.resolve()
useCreative.subscribe((current,previous)=>{
  if(!current.ready || current.document === previous.document && current.dirty === previous.dirty)return
  const snapshot=current.dirty ? current.document : null
  draftQueue=draftQueue.catch(()=>undefined).then(()=>writeCreativeDraft(snapshot)).catch(error=>{useCreative.setState({error:`Draft recovery could not be saved: ${String(error)}. Save or export your project before closing.`})})
})
