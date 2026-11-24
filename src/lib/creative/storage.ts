import { invokeCommand, isDesktop } from "../ipc"
import { parseCreative, type CreativeDocument } from "./schema"

let database: Promise<IDBDatabase> | undefined
function db(): Promise<IDBDatabase> {
  return database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("friday-creative-v1", 2)
    request.onupgradeneeded = () => { for(const name of ["documents","assets","drafts"]) if(!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name,name === "documents" ? {keyPath:"id"} : undefined) }
    request.onsuccess = () => resolve(request.result); request.onerror = () => { database = undefined; reject(request.error) }
  })
}
async function operation<T>(store: "documents" | "assets" | "drafts", mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await db()
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(store, mode), request = run(transaction.objectStore(store))
    transaction.oncomplete = () => resolve(request.result)
    transaction.onerror = () => reject(transaction.error || request.error)
    transaction.onabort = () => reject(transaction.error || new Error("Local save was interrupted"))
  })
}
// Draft recovery also uses WebView IndexedDB on Windows; saved native documents and
// binary media retain their SQLite ownership. This record never writes source files.
export async function readCreativeDraft():Promise<CreativeDocument | null> {
  const value:unknown=await operation("drafts","readonly",s=>s.get("active"))
  return value === undefined ? null : parseCreative(value)
}
export async function writeCreativeDraft(document:CreativeDocument | null):Promise<void> {
  if(document)await operation("drafts","readwrite",s=>s.put(parseCreative(document),"active"))
  else await operation("drafts","readwrite",s=>s.delete("active"))
}
export async function listCreative(): Promise<CreativeDocument[]> {
  const values: unknown = isDesktop ? await invokeCommand("creative_list") : await operation("documents", "readonly", s => s.getAll())
  if (!Array.isArray(values)) throw new Error("Creative storage returned an invalid list")
  return values.map(parseCreative)
}
export async function saveCreative(document: CreativeDocument, expected: number | null): Promise<CreativeDocument> {
  const parsed = parseCreative(document)
  if (isDesktop) return parseCreative(await invokeCommand("creative_save", { document: parsed, expected }))
  const database = await db()
  return new Promise((resolve, reject) => {
    const tx = database.transaction("documents", "readwrite"), store = tx.objectStore("documents"), request = store.get(parsed.id)
    let next: CreativeDocument
    request.onsuccess = () => {
      const prior = request.result as CreativeDocument | undefined
      if ((prior?.revision ?? null) !== expected) { reject(new Error("This document changed elsewhere. Export your draft before reopening it.")); tx.abort(); return }
      if(prior && prior.projectId !== parsed.projectId){reject(new Error("Creative project ownership cannot change"));tx.abort();return}
      next = { ...parsed, revision: (expected ?? 0) + 1, updatedAt: new Date().toISOString() }; store.put(next)
    }
    tx.oncomplete = () => resolve(next); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error || new Error("Save interrupted"))
  })
}
export async function putAsset(documentId: string, id: string, blob: Blob) {
  if (blob.size > 32_000_000) throw new Error("Asset exceeds 32 MB")
  if (isDesktop) await invokeCommand("creative_asset_put", { documentId, assetId: id, bytes: Array.from(new Uint8Array(await blob.arrayBuffer())) })
  else await operation("assets", "readwrite", s => s.put(blob, `${documentId}:${id}`))
}
export async function getAsset(documentId: string, id: string, mime: string): Promise<Blob> {
  if (isDesktop) return new Blob([new Uint8Array(await invokeCommand<number[]>("creative_asset_get", { documentId, assetId: id }))], { type: mime })
  const blob = await operation<Blob | undefined>("assets", "readonly", s => s.get(`${documentId}:${id}`))
  if (!(blob instanceof Blob)) throw new Error("Saved asset is unavailable; reimport the project package")
  return blob
}
/** Remove one explicitly abandoned import; native storage also checks saved references. */
export async function removeAsset(documentId: string, id: string): Promise<void> {
  if (isDesktop) await invokeCommand("creative_asset_remove", { documentId, assetId: id })
  else await operation("assets", "readwrite", s => s.delete(`${documentId}:${id}`))
}
