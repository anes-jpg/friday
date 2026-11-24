import React from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

// Isolated IPC fixture: no provider, microphone, disk write or native command runs.
const calls: Array<{ command: string; args: Record<string, unknown> }> = []
let pending: ((value: unknown) => void) | undefined
let requestId = ""
const thread = { id: "fixture-thread", title: "Website direction", messages: [], updated_at: new Date().toISOString() }
mockIPC((command, payload) => {
  const args = (payload || {}) as Record<string, unknown>
  calls.push({ command, args })
  localStorage.setItem("assistant-fixture-calls", JSON.stringify(calls))
  if (command === "submit_utterance") {
    requestId = String(args.requestId)
    return new Promise(resolve => { pending = resolve })
  }
  if (command === "get_threads") return [{ ...thread, updated_at: Math.floor(Date.parse(thread.updated_at) / 1000) }]
  if (command === "get_messages") return []
  if (command === "stop_all") return { cancelled_runs: 1, paused_automations: 0, cancelled_automations: 0, automations_paused: true, errors: [] }
  if (command === "workspace_snapshot") return { version: 2, projects: [], items: [], places: [], collections: [], captures: [], routines: [], resumes: [], activeId: null }
  if (command === "get_daily_preferences" || ["workspace_import", "workspace_import_daily", "barge_in", "cancel_run", "add_message", "rename_thread", "create_thread"].includes(command)) return null
  throw new Error(`Unexpected assistant fixture IPC: ${command}`)
}, { shouldMockEvents: true })
mockWindows("main")
const [{ ChatTab }, { useFriday, acceptRunEvent }, { useDailyWork }] = await Promise.all([
  import("../../src/surfaces/console/ChatTab"), import("../../src/lib/store"), import("../../src/lib/daily-work"),
])
useFriday.setState({ activeThreadId: thread.id, threads: [thread], orb: "idle", chatHistoryOpen: false })
useDailyWork.setState({ ready: true, error: null })
function Fixture() {
  return <div className="friday-workspace h-screen flex flex-col">
    <nav className="flex gap-4 p-4 shrink-0" aria-label="Fixture controls"><span>Isolated native IPC fixture</span>
      <button onClick={() => acceptRunEvent({ run_id: "fixture-run", sequence: 1, timestamp: Date.now(), step: "prepare", status: "running", detail: { request_id: requestId, tool: "Read project brief" } })}>Announce run</button>
      <button onClick={() => { pending?.({ run_id: "fixture-run", say: "Late result", show: "This cancelled result must not appear", tokens: 0, tool_calls: [] }); pending = undefined }}>Deliver late result</button>
      <button onClick={() => { void useFriday.getState().killSwitch() }}>Stop all work</button>
    </nav><div className="flex-1 min-h-0"><ChatTab /></div>
  </div>
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient()}><Fixture /></QueryClientProvider>)
