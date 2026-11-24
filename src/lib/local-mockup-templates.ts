import { z } from "zod"
import { checkMockupSignal, MAX_TEMPLATE_BYTES, MAX_TEMPLATE_COUNT, MAX_TEMPLATE_TOTAL, inspectMockupPsd, type LocalMockupFile, type LocalMockupTemplate } from "./mockup-template-files"

const templateSchema = z.object({ id: z.string().regex(/^[a-f0-9]{64}$/), sha256: z.string().regex(/^[a-f0-9]{64}$/), name: z.string().min(1).max(1024), bytes: z.number().int().min(40).max(MAX_TEMPLATE_BYTES), width: z.number().int().positive().max(30000), height: z.number().int().positive().max(30000), depth: z.number().int() }).refine(value => value.id === value.sha256)
function openLibrary(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") { reject(new Error("Local template storage is unavailable in this browser.")); return }
    const request = indexedDB.open("friday-local-mockup-templates-v1", 1)
    request.onupgradeneeded = () => { request.result.createObjectStore("metadata", { keyPath: "id" }); request.result.createObjectStore("originals", { keyPath: "template.id" }) }
    let blocked = false
    request.onblocked = () => { blocked = true; reject(new Error("Close other FRIDAY windows and retry opening the local template library.")) }
    request.onerror = () => reject(request.error || new Error("Local template storage could not open."))
    request.onsuccess = () => { const database = request.result; if (blocked) { database.close(); return }; database.onversionchange = () => database.close(); resolve(database) }
  })
}
export async function listLocalMockupTemplates(): Promise<LocalMockupTemplate[]> {
  const database = await openLibrary()
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction("metadata", "readonly").objectStore("metadata").getAll(undefined, MAX_TEMPLATE_COUNT + 1)
      request.onerror = () => reject(request.error)
      request.onsuccess = () => { try { resolve(z.array(templateSchema).max(MAX_TEMPLATE_COUNT).parse(request.result).sort((first, second) => first.name.localeCompare(second.name, undefined, { numeric: true }) || first.id.localeCompare(second.id))) } catch { reject(new Error("The saved template index is damaged. Your originals have been retained.")) } }
    })
  } finally { database.close() }
}
export async function saveLocalMockupTemplates(files: LocalMockupFile[], signal: AbortSignal): Promise<void> {
  checkMockupSignal(signal)
  const database = await openLibrary()
  try {
    checkMockupSignal(signal)
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(["metadata", "originals"], "readwrite")
      let failure: unknown
      const abort = () => { failure = new DOMException("Template import cancelled", "AbortError"); transaction.abort() }
      signal.addEventListener("abort", abort, { once: true })
      transaction.oncomplete = () => { signal.removeEventListener("abort", abort); resolve() }
      transaction.onabort = () => { signal.removeEventListener("abort", abort); reject(failure || transaction.error || new Error("Templates could not be saved. Check available disk space; the existing library was retained.")) }
      transaction.onerror = () => { failure ||= transaction.error }
      const metadata = transaction.objectStore("metadata"), originals = transaction.objectStore("originals")
      const current = metadata.getAll(undefined, MAX_TEMPLATE_COUNT + 1)
      current.onsuccess = () => {
        try {
          checkMockupSignal(signal)
          const known = z.array(templateSchema).max(MAX_TEMPLATE_COUNT).parse(current.result)
          const merged = new Map(known.map(item => [item.id, item]))
          for (const file of files) { const item = templateSchema.parse(file.template); if (file.blob.size !== item.bytes) throw new Error("Template bytes changed before saving."); merged.set(item.id, item) }
          if (merged.size > MAX_TEMPLATE_COUNT || [...merged.values()].reduce((sum, item) => sum + item.bytes, 0) > MAX_TEMPLATE_TOTAL) throw new Error("The local library holds 24 templates and 512 MiB. Remove an unused template before importing more.")
          for (const file of files) { metadata.put(file.template); originals.put(file) }
        } catch (error) { failure = error; transaction.abort() }
      }
    })
  } finally { database.close() }
}
export async function readLocalMockupTemplate(id: string, signal: AbortSignal): Promise<LocalMockupFile> {
  checkMockupSignal(signal)
  const database = await openLibrary()
  let stored: LocalMockupFile
  try {
    stored = await new Promise<LocalMockupFile>((resolve, reject) => {
      const request = database.transaction("originals", "readonly").objectStore("originals").get(id)
      request.onerror = () => reject(request.error)
      request.onsuccess = () => request.result ? resolve(request.result as LocalMockupFile) : reject(new Error("The local PSD is missing. Import its original file again."))
    })
  } finally { database.close() }
  const metadata = templateSchema.parse(stored.template)
  if (!(stored.blob instanceof Blob) || metadata.id !== id || metadata.bytes !== stored.blob.size) throw new Error("The saved template is damaged. Import its original file again.")
  const checked = await inspectMockupPsd(stored.blob, metadata.name, signal)
  if (checked.template.sha256 !== id) throw new Error("The saved PSD bytes changed. Import its original file again.")
  return { ...checked, license: stored.license }
}
export async function removeLocalMockupTemplate(id: string): Promise<void> {
  const database = await openLibrary()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(["metadata", "originals"], "readwrite")
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error || new Error("The local template could not be removed."))
      transaction.objectStore("metadata").delete(id); transaction.objectStore("originals").delete(id)
    })
  } finally { database.close() }
}
export function importLocalMockupFiles(files: File[], signal: AbortSignal, onProgress: (name: string) => void): Promise<LocalMockupFile[]> {
  checkMockupSignal(signal)
  if (!files.length || files.length > MAX_TEMPLATE_COUNT || files.some(file => !/\.(?:psd|zip)$/i.test(file.name))) return Promise.reject(new Error("Choose up to 24 PSD files or ZIP archives containing PSDs."))
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("../workers/mockup-template-import.ts", import.meta.url), { type: "module" })
    const timer = setTimeout(() => { cleanup(); reject(new Error("Template import took too long. Import the PSD files individually and retry.")) }, 90_000)
    const cleanup = () => { clearTimeout(timer); worker.terminate(); signal.removeEventListener("abort", abort) }
    const abort = () => { cleanup(); reject(new DOMException("Template import cancelled", "AbortError")) }
    signal.addEventListener("abort", abort, { once: true })
    worker.onerror = event => { cleanup(); reject(new Error(event.message || "The template importer stopped. Retry the original download.")) }
    worker.onmessage = (event: MessageEvent<{ type: "progress"; name: string } | { type: "error"; message: string } | { type: "complete"; files: LocalMockupFile[] }>) => {
      if (event.data.type === "progress") onProgress(event.data.name)
      else if (event.data.type === "error") { cleanup(); reject(new Error(event.data.message)) }
      else { const results = event.data.files; cleanup(); resolve(results) }
    }
    worker.postMessage({ files })
  })
}
