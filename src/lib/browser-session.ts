import { invokeCommand, isDesktop } from "./ipc"

export interface BrowserSession { label: string; url: string; title: string }
export interface PageControl {
  node: number; label: string; role: string; kind: "click" | "fill" | "select"; value: string; disabled: boolean
  options: Array<{ value: string; label: string; disabled: boolean }>
}
export interface PageSnapshot extends BrowserSession { snapshotId: string; text: string; actions: PageControl[] }
function nativeOnly() { if (!isDesktop) throw new Error("Live browser actions are available in the Windows app.") }
export async function listBrowserSessions() { nativeOnly(); return invokeCommand<BrowserSession[]>("list_browser_sessions") }
export async function openBrowserSession(url: string) { nativeOnly(); return invokeCommand<string>("open_browser_session", { url }) }
export async function readBrowserSession(label: string) { nativeOnly(); return invokeCommand<PageSnapshot>("read_browser_session", { label }) }
export function browserActionArgs(snapshot: PageSnapshot, control: PageControl, value: string): Record<string, unknown> {
  if (control.disabled || !snapshot.actions.some(item => item.node === control.node && item.label === control.label && item.kind === control.kind)) throw new Error("Read the page and select an available control.")
  if (control.kind === "select" && !control.options.some(option => option.value === value && !option.disabled)) throw new Error("Choose an available option.")
  return { label: snapshot.label, snapshotId: snapshot.snapshotId, url: snapshot.url, control: control.label, node: control.node, action: control.kind, ...(control.kind !== "click" ? { value } : {}) }
}
