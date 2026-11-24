import { useState } from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { ClientLead } from "../../src/lib/client-acquisition"
import type { Message } from "../../src/lib/types"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/workbench.css"

// Synthetic persisted records exercise actual components; no external app receives input.
const threadId = "reference-thread", runId = "reference-run"
const calls: string[] = []
let savedLead: ClientLead
const savedMessages = Array.from({ length: 16 }, (_, index) => ({ id: `reference-message-${index}`, role: index % 2 ? "assistant" : "user", say: index % 2 ? `Recorded answer ${index}.` : `Please review saved source ${index}.`, show: index % 2 ? "This is retained fixture text.\n\n".repeat(4) : undefined, created_at: 1794412800 + index * 60 }))
savedMessages.push({ id: `msg-${runId}-assistant`, role: "assistant", say: "The recorded results are below.", show: "Two actions completed; one failed; one remains uncertain.", created_at: 1794413800 })
const history = [{ messageId: `msg-${runId}-assistant`, runId, status: "interrupted", actions: [
  { id: "read", tool: "fs.read", tier: "Green", status: "completed", args: { path: "fixture.md" }, outcome: { tool_name: "fs.read", output: "Read the actual saved fixture text.", duration_ms: 8 } },
  { id: "web", tool: "web.browse", tier: "Green", status: "completed", args: { url: "https://example.test" }, outcome: { title: "Recorded source", message: "Saved page excerpt." } },
  { id: "check", tool: "shell.run", tier: "Red", status: "failed", args: { binary: "fixture-check" }, outcome: { error: "Recorded process exit: 1" } },
  { id: "uncertain", tool: "mcp.call", tier: "Red", status: "interrupted", args: { serverId: "recorded-server", tool: "review_record", arguments: {} }, outcome: null, reconcileRequired: true },
] }]
mockIPC((command, args) => {
  calls.push(command)
  if (command === "get_threads") return [{ id: threadId, title: "Saved conversation", created_at: 1794412800, updated_at: 1794413800, message_count: savedMessages.length, pinned: false }]
  if (command === "get_active_thread") return threadId
  if (command === "get_messages") return args.threadId === threadId ? savedMessages : []
  if (command === "get_thread_tool_history") return args.threadId === threadId ? history : []
  if (command === "list_client_leads") return savedLead ? [savedLead] : []
  if (command === "save_client_lead") { savedLead = { ...(args.lead as ClientLead), revision: (args.expectedRevision as number) + 1 }; return savedLead }
  if (["workspace_save", "set_active_thread", "workspace_import", "workspace_import_daily", "get_speech_readiness"].includes(command)) return null
  throw new Error(`Unexpected reference fixture command: ${command}`)
}, { shouldMockEvents: true })
const [{ ChatTab }, { useFriday }, { useProjects, projectFromDraft, emptyProjectDraft }, { useDailyWork }, { ClientAcquisition }, { newClientLead, useClientAcquisition }] = await Promise.all([
  import("../../src/surfaces/console/ChatTab"), import("../../src/lib/store"), import("../../src/lib/projects"), import("../../src/lib/daily-work"), import("../../src/components/project/ClientAcquisition"), import("../../src/lib/client-acquisition"),
])
const project = { ...projectFromDraft({ ...emptyProjectDraft, name: "Fixture company" }), id: "outreach-project", threadId }
savedLead = { ...newClientLead(project), name: "Fixture company", email: "owner@example.test", scope: "Review retained wording", outreach: "Subject: Saved proposal\n\nHello,\n\nPlease review the saved proposal.", proposal: "# Saved proposal" }
useProjects.setState({ projects: [project], activeId: project.id, items: [], ready: true })
useDailyWork.setState({ ready: true, launchReady: true, error: null })
useFriday.setState({ threads: [], activeThreadId: null, orb: "idle", chatHistoryOpen: false })
document.documentElement.dataset.theme = new URLSearchParams(location.search).get("theme") === "dark" ? "dark" : "bright"
const fixture = {
  get calls() { return calls },
  get messages() { return useFriday.getState().threads.find(thread => thread.id === threadId)?.messages },
  get drafts() { return useClientAcquisition.getState().drafts },
  working(owner = threadId) { useFriday.setState({ orb: "thinking", chatWork: { threadId: owner, label: "Reading the selected source…" } }) },
  idle() { useFriday.setState({ orb: "idle" }) },
  append() { useFriday.getState().pushMessage(threadId, { id: "new-live-message", role: "assistant", content: "New live response", created_at: new Date().toISOString() }, false) },
  searchCases() { useFriday.setState(state => ({ threads: state.threads.map(thread => thread.id === threadId ? { ...thread, messages: thread.messages.map((message, index) => index === 5 ? { ...message, show: `${"Retained context. ".repeat(30)}Original diagnostic needle for finder.` } : message.id === `msg-${runId}-assistant` ? { ...message, toolCalls: message.toolCalls?.map(call => call.id === "read" ? { ...call, output: `${call.output}\n${"Recorded context. ".repeat(30)}Original payload needle for tool search.` } : call), tool_calls: message.tool_calls?.map(call => call.id === "read" ? { ...call, output: `${call.output}\n${"Recorded context. ".repeat(30)}Original payload needle for tool search.` } : call) } : message) } : thread) })) },
  longHistory() { useFriday.setState(state => ({ threads: state.threads.map(thread => thread.id === threadId ? { ...thread, messages: Array.from({ length: 400 }, (_, index): Message => ({ id: `long-message-${index}`, role: index % 2 ? "assistant" : "user", content: index === 350 ? "Later conversation needle at message 350" : `Retained turn ${index}`, created_at: new Date(1794412800000 + index * 60000).toISOString() })) } : thread) })) },
  otherThread() { useFriday.setState(state => ({ activeThreadId: "another-reference-thread", threads: [...state.threads, { id: "another-reference-thread", title: "Another retained conversation", messages: Array.from({ length: 4 }, (_, index): Message => ({ id: `other-message-${index}`, role: index % 2 ? "assistant" : "user", content: `Another conversation message ${index}`, created_at: new Date().toISOString() })) }] })) },
  plan() { useFriday.setState(state => ({ threads: state.threads.map(thread => thread.id === threadId ? { ...thread, messages: [...thread.messages, { id: "reference-plan", role: "assistant", content: "", say: "Review this file edit.", created_at: new Date().toISOString(), pendingPlan: { id: "reference-plan-id", run_id: "reference-plan-run", heard: "Update the selected file", steps: [{ description: "Replace the reviewed text", tier: "Red", completed: false }], current_step_index: 0, diff: "--- before\n+++ after\n-old\n+new", tier: "Red", status: "awaiting_confirm", undoable: false } }] } : thread) })) },
}
declare global { interface Window { chatReferenceFixture: typeof fixture } }
window.chatReferenceFixture = fixture
function Fixture() {
  const [view, setView] = useState("chat"), [mounted, setMounted] = useState(true)
  return <div className="friday-workspace h-screen flex flex-col"><div className="flex gap-4 p-2"><button onClick={() => setView("chat")}>Fixture chat</button><button onClick={() => setView("outreach")}>Fixture outreach</button><button onClick={() => setMounted(!mounted)}>Remount</button></div><div className="min-h-0 flex-1 overflow-auto">{mounted && (view === "chat" ? <ChatTab /> : <ClientAcquisition project={project} />)}</div></div>
}
const host = document.getElementById("root")
if (!host) throw new Error("Missing fixture root")
createRoot(host).render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Fixture /></QueryClientProvider>)
