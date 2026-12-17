import React, { useState } from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { DshOfficeStatus } from "../../src/lib/dsh-office"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/workbench.css"

// Production HarnessPanel and Office setup controls; all native IPC is synthetic.
// Nothing in this fixture downloads resources, starts a provider or changes files.
const calls: Array<{ command: string; args: Record<string, unknown> }> = []
const unexpected: string[] = []
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const queryKey = ["dsh-office-status"] as const
const resting = (overrides: Partial<DshOfficeStatus> = {}): DshOfficeStatus => ({ phase: "notInstalled", operationId: null, installed: false, version: "0.2.3", nodeVersion: "22.23.5", progress: null, message: "Optional Office resources are not installed.", ...overrides })
let nativeStatus = resting()
let operationNumber = 0
let hold: "install" | "cancel" | null = null
let pending: { kind: "install" | "cancel"; finish: () => void } | null = null
let failure: string | null = null
let statusFailure: string | null = null

function response(kind: "install" | "cancel", value: DshOfficeStatus): Promise<DshOfficeStatus> {
  if (hold !== kind) return Promise.resolve(structuredClone(value))
  hold = null
  return new Promise(resolve => { pending = { kind, finish() { pending = null; resolve(structuredClone(value)) } } })
}

mockIPC(async (command, payload) => {
  const args = (payload || {}) as Record<string, unknown>
  calls.push({ command, args: structuredClone(args) })
  if (command === "dsh_office_status") {
    if (statusFailure) throw new Error(statusFailure)
    return structuredClone(nativeStatus)
  }
  if (command === "dsh_office_install") {
    if (failure) { const message = failure; failure = null; throw new Error(message) }
    if (typeof args.repair !== "boolean" || nativeStatus.phase === "working") throw new Error("Synthetic resource setup refused an invalid or duplicate start")
    operationNumber += 1
    nativeStatus = resting({ phase: "working", operationId: `office-operation-${operationNumber}`, installed: nativeStatus.installed, progress: { phase: "downloading", artifact: "office-kit", completedArtifacts: 1, totalArtifacts: 5, downloadedBytes: 1_048_576, extractedBytes: 0, message: "Downloading the pinned Office resources." }, message: "Office resource setup is working." })
    return response("install", nativeStatus)
  }
  if (command === "dsh_office_cancel") {
    if (typeof args.operationId !== "string" || args.operationId !== nativeStatus.operationId) throw new Error("Synthetic resource cancellation refused a different operation")
    nativeStatus = resting({ message: `Cancelled only ${args.operationId}.` })
    return response("cancel", nativeStatus)
  }
  if (command === "dsh_status") return { runtimeId: null, providerId: null, model: null, running: false, initialized: false, profile: null, cwd: null, pendingRequests: 0, diagnostics: [], eventCount: 0 }
  if (command === "dsh_runtime_status") return { phase: "ready", version: "0.2.2rc2", installed: true, integrityVerified: true, downloadedBytes: 1, totalBytes: 1, message: "Synthetic installed runtime; it remains stopped." }
  if (command === "dsh_session_list") return []
  if (["get_active_thread", "workspace_select"].includes(command)) return null
  if (["dsh_events", "dsh_session_events", "dsh_pending_requests", "dsh_user_questions", "dsh_session_messages", "dsh_work_links_list", "dsh_host_actions_list"].includes(command)) return []
  unexpected.push(command)
  throw new Error(`Unexpected Office resource fixture command: ${command}`)
})

const [{ HarnessPanel }, { useExtensions }, { useProjects }, { useSettings }] = await Promise.all([
  import("../../src/components/workbench/HarnessPanel"), import("../../src/lib/extensions"), import("../../src/lib/projects"), import("../../src/lib/settings"),
])
await import("../../src/styles/frosted-shell.css")
useExtensions.setState({ packages: [], revision: 0, ready: true, error: null, busy: false })
useProjects.setState({ projects: [], items: [], activeId: null, ready: true, loadError: null })
useSettings.setState(state => ({ loaded: true, saved: { ...state.saved, appearance: { ...state.saved.appearance, motion: "reduced" } } }))
document.documentElement.classList.add("dark", "reduce-motion")

const fixture = {
  snapshot: () => ({ calls: structuredClone(calls), unexpected: [...unexpected], status: structuredClone(nativeStatus), cached: queryClient.getQueryData<DshOfficeStatus>(queryKey), pending: pending?.kind ?? null }),
  async setStatus(value: DshOfficeStatus, refresh = true) { nativeStatus = structuredClone(value); if (refresh) await queryClient.invalidateQueries({ queryKey }) },
  holdNext(value: NonNullable<typeof hold>) { hold = value },
  finishPending() { pending?.finish() },
  failNextAction(message: string) { failure = message },
  async failStatus(message: string) { statusFailure = message; await queryClient.resetQueries({ queryKey }) },
  recoverStatus() { statusFailure = null },
}
declare global { interface Window { dshOfficeFixture: typeof fixture } }
window.dshOfficeFixture = fixture

function Fixture() {
  const [shown, setShown] = useState(true)
  return <main className="friday-workspace h-screen w-full flex-col">
    <button type="button" onClick={() => setShown(value => !value)}>{shown ? "Close Harness workspace" : "Open Harness workspace"}</button>
    <div className="wb-project-files">{shown && <HarnessPanel />}</div>
  </main>
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={queryClient}><Fixture /></QueryClientProvider>)
