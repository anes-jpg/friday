import React, { useState } from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { DshRuntimeInstallation, DshSession, DshStatus } from "../../src/lib/dsh-harness"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/frosted-shell.css"
import "../../src/styles/deepseek-harness.css"

// Synthetic IPC exercises controls and ownership; it installs/starts nothing.
const calls: { command: string; args: Record<string, unknown> }[] = []
let installation: DshRuntimeInstallation = { phase: "notInstalled", version: "0.2.2rc2", installed: false, integrityVerified: false, downloadedBytes: 0, totalBytes: 86959936, message: "The pinned Harness runtime is not installed." }
let runtime: DshStatus = { runtimeId: null, providerId: null, model: null, running: false, initialized: false, profile: null, cwd: null, pendingRequests: 0, diagnostics: [], eventCount: 0 }
let finishInstall: ((failure?: string) => void) | null = null
let finishStart: (() => void) | null = null
const first: DshSession = { id: "first-session", sdkSessionId: "sdk-first", projectId: "first-folder", root: "C:/fixture/first", profile: "sdk", provider: "saved-provider", model: "exact-model", name: "First project", status: "created", createdAt: 1, updatedAt: 1, revision: 1 }
const second: DshSession = { ...first, id: "second-session", sdkSessionId: "sdk-second", projectId: "second-folder", root: "C:/fixture/second", provider: "second-provider", model: "second-model", name: "Second project" }
mockIPC(async (command, payload) => {
  const args = (payload || {}) as Record<string, unknown>
  calls.push({ command, args: structuredClone(args) })
  if (command === "dsh_runtime_status") return structuredClone(installation)
  if (command === "dsh_runtime_install") {
    installation = { ...installation, phase: "downloading", downloadedBytes: 43000000, message: "Downloading the pinned runtime…" }
    await new Promise<void>((resolve, reject) => {
      finishInstall = failure => {
        finishInstall = null
        if (failure) { installation = { ...installation, phase: "error", message: failure }; reject(new Error(failure)) }
        else { installation = { ...installation, installed: true, integrityVerified: true, phase: "ready", downloadedBytes: installation.totalBytes, message: "Pinned runtime files verified." }; resolve() }
      }
    })
    return structuredClone(installation)
  }
  if (command === "dsh_session_start") {
    if (args.sessionId !== first.id || args.projectId !== first.projectId) throw new Error("Startup ownership was changed")
    await new Promise<void>(resolve => { finishStart = () => { finishStart = null; runtime = { ...runtime, runtimeId: "first-runtime", providerId: first.provider, model: first.model, running: true, initialized: true, profile: "sdk", cwd: first.root }; resolve() } })
    return structuredClone(runtime)
  }
  throw new Error(`Unexpected runtime fixture command: ${command}`)
})
const { HarnessRuntimeSetup } = await import("../../src/components/workbench/HarnessRuntimeSetup")
const { Button } = await import("../../src/components/ui/button")
function Fixture() {
  const [session, setSession] = useState(first)
  const [shownRuntime, setShownRuntime] = useState(runtime)
  return <main className="dsh-workspace"><HarnessRuntimeSetup session={session} runtime={shownRuntime} onChange={async () => { setShownRuntime(structuredClone(runtime)) }} onCreateSession={() => undefined} /><Button type="button" onClick={() => setSession(second)}>Select second session</Button><p>Selected: {session.name}</p></main>
}
const fixture = { snapshot: () => ({ calls: structuredClone(calls), installing: Boolean(finishInstall), starting: Boolean(finishStart) }), finishInstall: (failure?: string) => finishInstall?.(failure), finishStart: () => finishStart?.() }
declare global { interface Window { dshRuntimeFixture: typeof fixture } }
window.dshRuntimeFixture = fixture
document.documentElement.classList.add("dark", "reduce-motion")
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Fixture /></QueryClientProvider>)
