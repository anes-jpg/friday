import React, { useState } from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

type Fact = { id: string; content: string; confidence: number; created_at: number; pinned: boolean }
let facts: Fact[] = JSON.parse(localStorage.getItem("fixture-facts") || '[{"id":"writing","content":"Writing — Use plain language","confidence":1,"created_at":1793872800,"pinned":false}]') as Fact[]
const runs = [{ id: "run-1", request_id: "request-1", thread_id: "thread-1", project_id: null, provider_profile_id: null, utterance: "Check my project", status: "completed", created_at: 1793872800000, updated_at: 1793872800000 }]
const routines: unknown[] = []
const captures: unknown[] = []
let reads = 0
const snapshot = { label: "browser-session-fixture", snapshotId: "snapshot-1", title: "Project task board", url: "https://example.test/tasks", text: "Two tasks ready to review.", actions: [
  { node: 1, label: "Task title", role: "input", kind: "fill", value: "Existing title", disabled: false, options: [] },
  { node: 2, label: "Save task", role: "button", kind: "click", value: "", disabled: false, options: [] },
] }
mockIPC((command, args) => {
  const payload = (args || {}) as Record<string, unknown>
  if (command === "get_facts") return facts
  if (command === "update_fact") {
    const fact = facts.find(item => item.id === payload.id)
    if (!fact || fact.content !== payload.expectedContent || fact.pinned !== payload.expectedPinned) throw new Error("This memory changed in another window. Reload memory before saving.")
    fact.content = String(payload.content); fact.pinned = Boolean(payload.pinned)
    localStorage.setItem("fixture-facts", JSON.stringify(facts)); return fact
  }
  if (command === "list_browser_sessions") return [{ label: snapshot.label, title: snapshot.title, url: snapshot.url }]
  if (command === "open_browser_session") return snapshot.label
  if (command === "read_browser_session") {
    if (reads++ === 0) throw new Error("Fixture: page did not respond")
    return snapshot
  }
  if (command === "get_run_events" || command === "get_reconcile_actions") return []
  if (command === "get_run_receipt" || command === "get_daily_preferences") return null
  if (command === "draft_routine_from_run") return { routine: { id: "draft-1", name: "Check my project", pinned: true, projectId: null, sourceIds: [], steps: [{ kind: "tool", tool: "project.command", args: { command: "git status --short" } }], updatedAt: "2026-11-05T10:00:00Z" }, notice: "Drafted from completed actions. Every run requests fresh confirmations." }
  if (command === "workspace_snapshot") return { version: 2, projects: [], items: [], places: [], collections: [], captures, routines, resumes: [], activeId: null }
  if (command === "workspace_save") { (payload.kind === "routine" ? routines : captures).push(payload.record); return null }
  if (command === "workspace_import_daily" || command === "workspace_import" || command === "create_thread" || command === "rename_thread") return null
  if (command === "submit_utterance") { localStorage.setItem("fixture-submitted", JSON.stringify(payload)); return { say: "Action ready for review.", show: "Review this action before confirming.", tokens: 0, tool_calls: [] } }
  throw new Error(`Unexpected fixture command: ${command}`)
}, { shouldMockEvents: true })
mockWindows("main")
const [{ MemoryTab }, { BrowserTab }, { RunHistoryView }, { RoutineEditor }, { useDailyWork }] = await Promise.all([
  import("../../src/surfaces/console/MemoryTab"), import("../../src/surfaces/console/BrowserTab"), import("../../src/surfaces/console/RunHistoryView"), import("../../src/components/work/RoutineEditor"), import("../../src/lib/daily-work"),
])
useDailyWork.setState({ ready: true })
function Fixture() {
  const [view, setView] = useState("memory")
  return <div className="h-screen flex flex-col"><nav className="flex gap-4 p-4">{["memory", "browser", "history"].map(name => <button key={name} onClick={() => setView(name)}>{name}</button>)}<button onClick={() => { facts = facts.map(fact => ({ ...fact, content: "Writing — Changed elsewhere" })) }}>Change elsewhere</button></nav><main className="flex-1 min-h-0 overflow-auto">{view === "memory" ? <MemoryTab /> : view === "browser" ? <BrowserTab /> : <RunHistoryView runs={runs} pending={false} />}</main><RoutineEditor /></div>
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient()}><Fixture /></QueryClientProvider>)
