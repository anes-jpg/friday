import React from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { DshHostAction, DshHostPlan, DshOfficePreview } from "../../src/lib/dsh-host-actions"
import type { DshSession, DshStatus } from "../../src/lib/dsh-harness"
import type { WorkspaceProject } from "../../src/lib/projects"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/workbench.css"

// Production HarnessPanel and actual query/store code; all native IPC is synthetic.
const now = Date.now()
const sessionA: DshSession = { id: "host-session-a", sdkSessionId: "host-sdk-a", projectId: "host-project-a", root: "C:/fixture/work", profile: "sdk", provider: "fixture-provider", model: "exact-model", name: "Project work", status: "running", createdAt: now, updatedAt: now, revision: 1 }
const sessionB: DshSession = { ...sessionA, id: "host-session-b", sdkSessionId: "host-sdk-b", projectId: "host-project-b", root: "C:/fixture/other", name: "Other work" }
const sessions = [sessionA, sessionB]
const runtime: DshStatus = { runtimeId: "host-runtime", providerId: "fixture-provider", model: "exact-model", running: true, initialized: true, profile: "sdk", cwd: sessionA.root, pendingRequests: 0, diagnostics: [], eventCount: 0 }
let mode: "matching" | "offline" | "other" = "matching"
const project = (session: DshSession): WorkspaceProject => ({ id: session.projectId || "", name: session.name, rootPath: session.root || "", directive: "", kind: "general", status: "active", tags: [], instructions: "", responseLanguage: "en", contextLinks: [], providerId: session.provider, expanded: true, created_at: new Date(now).toISOString(), updated_at: new Date(now).toISOString() })
function plan(id: string, tier: "Amber" | "Red", filename: string): DshHostPlan {
  return { id: `plan-${id}`, run_id: `run-${id}`, expires_at: now + 3600000, heard: `Apply the reviewed ${id} change.`, steps: [{ description: `Review the exact ${filename} target`, tier, completed: true }, { description: "Apply only the proposed change", tier, completed: false }], current_step_index: 1, diff: `--- ${filename}\n+++ ${filename}\n-Original <script>window.untrustedAction=true</script>\n+Reviewed text only`, filename, tier, status: "awaiting_confirm", result_summary: null, undoable: true, pending_tools: [{ name: id, arguments: { path: filename } }] }
}
function action(id: string, tool: string, status: string, nativePlan: DshHostPlan | null = null, session = sessionA): DshHostAction {
  return { id, runtimeId: runtime.runtimeId || "", sessionId: session.id, sdkSessionId: session.sdkSessionId, callId: `call-${id}`, requestId: `request-${id}`, threadId: `thread-${session.id}`, projectId: session.projectId, root: session.root || "", providerProfileId: session.provider, providerFingerprint: "synthetic-fingerprint", tool, args: { path: `${session.root}/${id}.md`, text: "Exact native arguments" }, status, runId: `run-${id}`, plan: nativePlan, result: status === "completed" ? { receipt_id: id === "saved" ? "receipt-exact-saved-action" : null, undoable: id === "saved", tool_name: tool, output: { saved: true, action: id }, duration_ms: 42, tier: "Amber", allowed: true, args: { path: `${session.root}/${id}.md` } } : null, error: status === "failed" ? "Native read-back failed; the result is unverified." : null, createdAt: now - 1000, updatedAt: now }
}
const initial = [
  action("red", "fs.delete", "awaiting_review", plan("red", "Red", "C:/fixture/work/red.md")),
  action("amber", "fs.write", "awaiting_review", plan("amber", "Amber", "C:/fixture/work/amber.md")),
  action("running", "research.search", "running"),
  { ...action("saved", "fs.move", "completed"), runtimeId: "earlier-runtime" },
  action("failed", "office.export", "failed"),
  ...Array.from({ length: 14 }, (_, index) => action(`older-${index}`, `saved.tool.${index}`, "completed")),
  action("other", "clipboard.read", "completed", null, sessionB),
]
let records = structuredClone(initial)
const calls: Array<{ command: string; args: Record<string, unknown> }> = []
const unexpected: string[] = []
let failure: string | null = null
let delay: "confirm" | "cancel" | "undo" | null = null
let pending: (() => void) | null = null
type OfficeKind = "pdf" | "png" | "text" | "binary"
let officeSnapshot: DshOfficePreview | null = null
let delayPreview = false
let previewFailure: string | null = null
let previewSequence = 0
const pendingPreviews = new Map<string, { actionId: string; sessionId: string; projectId: unknown; finish: () => void }>()
const objectUrls: Array<{ url: string; mediaType: string }> = []
const revokedUrls: string[] = []
const createObjectUrl = URL.createObjectURL.bind(URL)
const revokeObjectUrl = URL.revokeObjectURL.bind(URL)
URL.createObjectURL = value => { const url = createObjectUrl(value); objectUrls.push({ url, mediaType: value instanceof Blob ? value.type : "media-source" }); return url }
URL.revokeObjectURL = url => { revokedUrls.push(url); revokeObjectUrl(url) }
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
async function makeOfficeSnapshot(kind: OfficeKind, stage: DshOfficePreview["stage"]): Promise<DshOfficePreview> {
  const text = '<script>window.untrustedPreview=true</script>\nname,amount\n"Reviewed <b>literal</b> text",12\nمرحبا'
  let data: Uint8Array<ArrayBuffer>, mediaType: string, extension: string
  if (kind === "png") {
    const canvas = document.createElement("canvas")
    canvas.width = 96; canvas.height = 64
    const context = canvas.getContext("2d")
    if (!context) throw new Error("Synthetic PNG fixture needs a 2D context")
    context.fillStyle = "#e7edf2"; context.fillRect(0, 0, 96, 64)
    context.fillStyle = "#405a73"; context.fillRect(12, 12, 72, 40)
    data = Uint8Array.from(atob(canvas.toDataURL("image/png").split(",")[1]), character => character.charCodeAt(0)); mediaType = "image/png"; extension = "png"
  } else if (kind === "pdf") {
    const stream = "BT /F1 18 Tf 24 72 Td (Reviewed Office PDF) Tj ET"
    const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Count 1 /Kids [3 0 R] >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 120] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`]
    let pdf = "%PDF-1.4\n"
    const offsets = [0]
    objects.forEach((value, index) => { offsets.push(pdf.length); pdf += `${index + 1} 0 obj\n${value}\nendobj\n` })
    const start = pdf.length
    pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`
    data = new TextEncoder().encode(pdf); mediaType = "application/pdf"; extension = "pdf"
  } else if (kind === "binary") { data = new Uint8Array([80, 75, 3, 4, 0, 0, 0, 0]); mediaType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"; extension = "docx" }
  else { data = new TextEncoder().encode(text); mediaType = "text/csv"; extension = "csv" }
  const sha256 = [...new Uint8Array(await crypto.subtle.digest("SHA-256", data.buffer))].map(byte => byte.toString(16).padStart(2, "0")).join("")
  return { mediaType, base64: btoa(Array.from(data, byte => String.fromCharCode(byte)).join("")), bytes: data.length, sha256, destination: `C:/fixture/work/${"long-reviewed-output-name-".repeat(5)}.${extension}`, stage }
}
function current(args: Record<string, unknown>) {
  const value = records.find(record => record.id === args.actionId && record.sessionId === args.sessionId && record.projectId === args.projectId)
  if (!value) throw new Error("Synthetic native action ownership refusal")
  return value
}
mockIPC(async (command, payload) => {
  const args = (payload || {}) as Record<string, unknown>
  calls.push({ command, args: structuredClone(args) })
  if (command === "dsh_status") return mode === "offline" ? { ...runtime, runtimeId: null, running: false, initialized: false } : mode === "other" ? { ...runtime, model: "different-model" } : structuredClone(runtime)
  if (command === "dsh_runtime_status") return { phase: "ready", version: "0.2.2rc2", installed: true, integrityVerified: true, downloadedBytes: 1, totalBytes: 1, message: "Synthetic native action verification; no runtime or provider starts." }
  if (command === "dsh_office_status") return { phase: "notInstalled", operationId: null, installed: false, version: "0.2.3", nodeVersion: "22.23.5", progress: null, message: "Synthetic optional resource status; no Office setup or conversion runs." }
  if (command === "dsh_session_list") return structuredClone(sessions)
  if (["get_active_thread", "workspace_select"].includes(command)) return null
  if (["dsh_events", "dsh_session_events", "dsh_pending_requests", "dsh_user_questions", "dsh_session_messages", "dsh_work_links_list"].includes(command)) return []
  if (command === "dsh_host_actions_list") return structuredClone(records.filter(record => record.sessionId === args.sessionId && record.projectId === args.projectId))
  if (command === "dsh_office_preview") {
    const value = current(args)
    if (Object.keys(args).sort().join(",") !== "actionId,projectId,sessionId" || !["office.convert", "office.recalculate", "office.render"].includes(value.tool) || !officeSnapshot) throw new Error("Synthetic preview requires only an exact HOST action and owner")
    const captured = structuredClone(officeSnapshot), error = previewFailure
    previewFailure = null
    const finish = () => { if (error) throw new Error(error); return structuredClone(captured) }
    if (delayPreview) {
      delayPreview = false
      const id = `office-preview-${++previewSequence}`
      return new Promise((resolve, reject) => { pendingPreviews.set(id, { actionId: value.id, sessionId: value.sessionId, projectId: value.projectId, finish: () => { pendingPreviews.delete(id); try { resolve(finish()) } catch (failure) { reject(failure) } } }) })
    }
    return finish()
  }
  const operation = command === "dsh_host_action_confirm" ? "confirm" : command === "dsh_host_action_cancel" ? "cancel" : command === "dsh_host_action_undo" ? "undo" : null
  if (operation) {
    const value = current(args)
    if (operation !== "undo" && (mode !== "matching" || args.runtimeId !== value.runtimeId)) throw new Error("Synthetic runtime ownership refusal")
    const finish = () => {
      if (failure) { const message = failure; failure = null; throw new Error(message) }
      if (operation === "undo") {
        if (value.status !== "completed" || !value.result?.undoable || args.receiptId !== value.result.receipt_id) throw new Error("Synthetic receipt inverse is unavailable")
        value.result.undoable = false
        return "Restored the original item using receipt-exact-saved-action."
      }
      if (operation === "confirm") {
        if (value.status !== "awaiting_review" || !value.plan || args.planId !== value.plan.id || (value.plan.tier === "Red" && args.explicitRed !== true)) throw new Error("Synthetic exact plan confirmation refusal")
        value.status = "completed"
        value.result = { receipt_id: `receipt-${value.id}`, undoable: true, tool_name: value.tool, output: { changed: value.id, exactTarget: value.plan.filename }, duration_ms: 48, tier: value.plan.tier, allowed: true, args: structuredClone(value.args) }
        value.plan.status = "done"
      } else value.status = "cancelled"
      value.updatedAt = Date.now()
      return structuredClone(value)
    }
    if (delay === operation) {
      delay = null
      return new Promise((resolve, reject) => { pending = () => { pending = null; try { resolve(finish()) } catch (error) { reject(error) } } })
    }
    return finish()
  }
  unexpected.push(command)
  throw new Error(`Unexpected native action fixture IPC: ${command}`)
})
const [{ HarnessPanel }, { useExtensions }, { useProjects }, { useSettings }] = await Promise.all([import("../../src/components/workbench/HarnessPanel"), import("../../src/lib/extensions"), import("../../src/lib/projects"), import("../../src/lib/settings")])
await import("../../src/styles/frosted-shell.css")
useExtensions.setState({ packages: [], revision: 0, ready: true, error: null, busy: false })
useProjects.setState({ projects: sessions.map(project), items: [], activeId: null, ready: true, loadError: null })
useSettings.setState(state => ({ loaded: true, saved: { ...state.saved, appearance: { ...state.saved.appearance, motion: "reduced" } } }))
document.documentElement.classList.add("dark", "reduce-motion")
const fixture = {
  snapshot: () => ({ calls: structuredClone(calls), unexpected: [...unexpected], records: structuredClone(records), pending: pending !== null, mode, officeSnapshot: officeSnapshot ? structuredClone(officeSnapshot) : null, pendingPreviews: [...pendingPreviews].map(([id, value]) => ({ id, actionId: value.actionId, sessionId: value.sessionId, projectId: value.projectId })), objectUrls: structuredClone(objectUrls), revokedUrls: [...revokedUrls] }),
  async setMode(value: typeof mode) { mode = value; await queryClient.invalidateQueries({ queryKey: ["dsh-status"] }) },
  delayNext(value: NonNullable<typeof delay>) { delay = value },
  rejectNext(message: string) { failure = message },
  resolve() { pending?.() },
  async reset() { records = structuredClone(initial); await queryClient.invalidateQueries({ queryKey: ["dsh-host-actions"] }) },
  async setOffice(kind: OfficeKind, stage: DshOfficePreview["stage"] = "published") {
    officeSnapshot = await makeOfficeSnapshot(kind, stage)
    runtime.runtimeId = "host-runtime"; mode = "matching"
    const value = action("office-HOST-action", "office.convert", stage === "prepared" ? "awaiting_review" : "completed", stage === "prepared" ? plan("office-HOST-action", "Red", officeSnapshot.destination) : null)
    value.updatedAt = Date.now() + ++previewSequence
    if (value.result) value.result.output = { output: { mediaType: officeSnapshot.mediaType, bytes: officeSnapshot.bytes, sha256: officeSnapshot.sha256 } }
    records = [value, ...structuredClone(initial)]
    await queryClient.invalidateQueries({ queryKey: ["dsh-status"] })
    await queryClient.invalidateQueries({ queryKey: ["dsh-host-actions"] })
  },
  delayNextPreview(message?: string) { delayPreview = true; previewFailure = message ?? null },
  resolvePreview(id: string) { const request = pendingPreviews.get(id); if (!request) throw new Error("Synthetic preview request not found"); request.finish() },
  async changeOfficeIdentity(kind: "action" | "plan" | "runtime") {
    const value = records.find(record => record.tool === "office.convert")
    if (!value) throw new Error("No Office action is mounted")
    if (kind === "action") value.id = `office-HOST-action-${++previewSequence}`
    else if (kind === "plan") { if (!value.plan) throw new Error("Prepared preview plan missing"); value.plan.id = `office-plan-${++previewSequence}` }
    else { runtime.runtimeId = `host-runtime-${++previewSequence}`; value.runtimeId = runtime.runtimeId }
    value.updatedAt = Date.now() + ++previewSequence
    await queryClient.invalidateQueries({ queryKey: ["dsh-status"] })
    await queryClient.invalidateQueries({ queryKey: ["dsh-host-actions"] })
  },
}
declare global { interface Window { dshHostFixture: typeof fixture; untrustedAction?: boolean; untrustedPreview?: boolean } }
window.dshHostFixture = fixture
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={queryClient}><main className="friday-workspace h-screen w-full flex-col"><div className="wb-project-files"><HarnessPanel /></div></main></QueryClientProvider>)
