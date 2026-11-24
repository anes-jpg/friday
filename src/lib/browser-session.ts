import { invokeCommand, isDesktop } from "./ipc"

export interface BrowserSession { label: string; url: string; title: string }
export interface PageControl {
  node: number; label: string; role: string; kind: "click" | "fill" | "select" | "upload"; value: string; disabled: boolean
  options: Array<{ value: string; label: string; disabled: boolean }>
  frame?: string; frameUrl?: string; accept?: string; multiple?: boolean; files?: UploadMetadata[]
}
export interface UploadMetadata { name: string; size: number; type: string; lastModified: number; sha256?: string }
export interface UploadPreview { token: string; files: UploadMetadata[] }
export interface BrowserFrame { id: string; label: string; url: string; status: "readable" | "cross-origin" | "unavailable" | "depth-limit" }
export interface BrowserActivity { kind: string; status: string; url?: string; label?: string; filename?: string; size?: number; sha256?: string; path?: string; error?: string }
export interface PageSnapshot extends BrowserSession { snapshotId: string; text: string; actions: PageControl[]; frames?: BrowserFrame[]; truncated?: boolean; activity?: BrowserActivity[] }
function nativeOnly() { if (!isDesktop) throw new Error("Live browser actions are available in the Windows app.") }
export async function listBrowserSessions() { nativeOnly(); return invokeCommand<BrowserSession[]>("list_browser_sessions") }
export async function openBrowserSession(url: string) { nativeOnly(); return invokeCommand<string>("open_browser_session", { url }) }
export async function readBrowserSession(label: string) { nativeOnly(); return invokeCommand<PageSnapshot>("read_browser_session", { label }) }
export async function chooseBrowserUpload(snapshot: PageSnapshot, control: PageControl, projectId?: string) {
  nativeOnly()
  return invokeCommand<UploadPreview | null>("choose_browser_upload", { label: snapshot.label, snapshotId: snapshot.snapshotId, node: control.node, projectId })
}
function webAddress(raw: string) {
  const url = new URL(raw)
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || raw.length > 4000) throw new Error("Use an HTTP(S) address without embedded credentials.")
  return url.href
}
export function browserDownloadArgs(snapshot: PageSnapshot, downloadUrl: string, filename: string): Record<string, unknown> {
  const name = filename.trim()
  if (!name || name.length > 180 || /[<>:"/\\|?*\u0000-\u001f]/.test(name) || /[. ]$/.test(name) || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name)) throw new Error("Use an ordinary filename without folders or Windows reserved characters.")
  return { label: snapshot.label, snapshotId: snapshot.snapshotId, url: snapshot.url, downloadUrl: webAddress(downloadUrl), filename: name }
}
export function browserActionArgs(snapshot: PageSnapshot, control: PageControl, value: string, upload?: UploadPreview | null, popupUrl?: string): Record<string, unknown> {
  if (control.disabled || !snapshot.actions.some(item => item.node === control.node && item.label === control.label && item.kind === control.kind && item.frame === control.frame && item.frameUrl === control.frameUrl)) throw new Error("Read the page and select an available control.")
  if (control.kind === "select" && !control.options.some(option => option.value === value && !option.disabled)) throw new Error("Choose an available option.")
  if (control.kind === "upload" && (!upload?.token || !upload.files.length || upload.files.length > 8 || (!control.multiple && upload.files.length !== 1) || upload.files.reduce((sum, file) => sum + file.size, 0) > 4 * 1024 * 1024 || upload.files.some(file => !file.name || !Number.isSafeInteger(file.size) || file.size < 0 || !/^[a-f0-9]{64}$/.test(file.sha256 || "")))) throw new Error("Choose files for this upload field before reviewing it.")
  if (popupUrl && control.kind !== "click") throw new Error("Popup review requires a click.")
  return { label: snapshot.label, snapshotId: snapshot.snapshotId, url: snapshot.url, control: control.label, node: control.node, action: control.kind, ...(control.frame && control.frame!=="main" ? {frame:control.frame,frameUrl:control.frameUrl} : {}), ...(control.kind === "fill" || control.kind === "select" ? { value } : {}), ...(control.kind === "upload" ? { uploadToken: upload?.token, files: upload?.files } : {}), ...(popupUrl ? { popupUrl: webAddress(popupUrl) } : {}) }
}
