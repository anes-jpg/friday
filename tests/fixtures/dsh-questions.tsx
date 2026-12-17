import React from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { DshRpcId, DshSession, DshSessionMessage, DshUserQuestion } from "../../src/lib/dsh-harness"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/workbench.css"

// UI-only fixture: native requests are synthetic; no runtime or provider runs.
const calls: { command: string; args: Record<string, unknown> }[] = []
const unexpected: string[] = []
const session: DshSession = { id: "friday-session", sdkSessionId: "sdk-session", projectId: null, root: null, profile: "sdk", provider: "fixture-provider", model: "exact-model", name: "Plan the next week", status: "awaiting_input", createdAt: 1796112000000, updatedAt: 1796112000000, revision: 1 }
const conversation: DshSessionMessage[] = Array.from({ length: 66 }, (_, index) => ({ sessionId: session.id, sequence: index + 1, sdkMessageId: `message-${index + 1}`, role: index % 2 === 0 ? "user" : "assistant", text: index === 65 ? "A concrete plan:\n\n- Review your notes.\n- Finish the project brief.\n\n```typescript\nconst result = 'Saved reply';\n```\n\n![Remote image](https://example.invalid/tracker.png)\n\n[Blocked script](javascript:alert%281%29) [Blocked data](data:text/html,unsafe) [Blocked file](file:///C:/private.txt)\n\n[![Document preview](https://example.invalid/preview.png)](https://example.invalid/document)\n\nA sourced detail.[^note]\n\n[^note]: A saved source note.\n\n<script>window.harnessInjected = true</script>" : `Saved conversation message ${index + 1}`, occurredAt: 1796112000000 + index * 1000, truncated: false }))
let running = true
let runtimeProvider = session.provider
let runtimeModel = session.model
let finishWait: ((value: null) => void) | null = null
const rpcId: DshRpcId = { kind: "string", value: "req_8f6f6a4a162b42dfb12a474ae4ef1b47" }
let questions: DshUserQuestion[] = [{ runtimeId: "runtime-fixture", rpcId, fridaySessionId: session.id, projectId: null, sessionId: session.sdkSessionId, requestId: "logical-question", questions: [
  { id: "approach", header: "Planning", question: "How should I organize the week?", detail: "Keep deep work together and leave time for project follow-ups.\nThe plan stays in this workspace.", options: [{ label: "Group by project", description: "Keep related work together." }, { label: "Group by day", description: "Build a daily schedule." }], multiSelect: false },
  { id: "sources", question: "Which context should I include?", options: [{ label: "Notes" }, { label: "Tasks" }], multiSelect: true },
] }]
mockIPC(async (command, payload) => {
  const args = (payload || {}) as Record<string, unknown>
  calls.push({ command, args: structuredClone(args) })
  switch (command) {
    case "dsh_status": return { runtimeId: "runtime-fixture", providerId: runtimeProvider, model: runtimeModel, running, initialized: running, profile: "sdk", cwd: "C:/fixture/work", pendingRequests: 0, diagnostics: [], eventCount: 0 }
    case "dsh_runtime_status": return { phase: "ready", version: "0.2.2rc2", installed: true, integrityVerified: true, downloadedBytes: 86959936, totalBytes: 86959936, message: "Synthetic verified installation for UI checks only." }
    case "dsh_office_status": return { phase: "notInstalled", operationId: null, installed: false, version: "0.2.3", nodeVersion: "22.23.5", progress: null, message: "Synthetic optional resource status; no Office setup or conversion runs." }
    case "dsh_events": case "dsh_session_events": case "dsh_pending_requests":
    case "dsh_work_links_list": case "dsh_work_link_candidates": case "dsh_host_actions_list": return []
    case "dsh_session_messages": {
      if (args.sessionId !== session.id || args.projectId !== session.projectId) throw new Error("Conversation ownership mismatch")
      const before = typeof args.beforeSequence === "number" ? args.beforeSequence : Infinity
      const limit = Math.min(64, Math.max(1, typeof args.limit === "number" ? args.limit : 32))
      return structuredClone(conversation.filter(message => message.sequence < before).slice(-limit))
    }
    case "dsh_session_list": return [structuredClone(session)]
    case "dsh_user_questions": return structuredClone(questions)
    case "dsh_session_wait": return new Promise<null>(resolve => { finishWait = resolve })
    case "dsh_respond_user_question":
      if (args.runtimeId !== "runtime-fixture" || args.sessionId !== session.id || args.requestId !== "logical-question" || JSON.stringify(args.rpcId) !== JSON.stringify(rpcId)) throw new Error("Question ownership mismatch")
      questions = []
      finishWait?.(null)
      return null
    case "dsh_stop": running = false; finishWait?.(null); return null
    case "workspace_select": case "get_active_thread": return null
    default: unexpected.push(command); throw new Error(`Unexpected Harness question fixture command: ${command}`)
  }
})
const nativeFetch = window.fetch.bind(window)
window.fetch = (input, init) => {
  const address = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
  if (new URL(address, location.href).origin !== location.origin) return Promise.reject(new Error("External requests disabled in Harness question fixture"))
  return nativeFetch(input, init)
}
const [{ HarnessPanel }, { useExtensions }, { useSettings }, { useProjects }] = await Promise.all([
  import("../../src/components/workbench/HarnessPanel"), import("../../src/lib/extensions"), import("../../src/lib/settings"), import("../../src/lib/projects"),
])
await import("../../src/styles/frosted-shell.css")
useExtensions.setState({ packages: [], revision: 0, ready: true, error: null, busy: false })
useProjects.setState({ projects: [], items: [], activeId: null, ready: true, loadError: null })
useSettings.setState(state => ({ loaded: true, saved: { ...state.saved, appearance: { ...state.saved.appearance, motion: "reduced" } } }))
document.documentElement.classList.add("dark", "reduce-motion")
const fixture = {
  snapshot: () => ({ calls: structuredClone(calls), unexpected: [...unexpected], waiting: finishWait !== null }),
  appendReply(text = "A fresh reply while you read earlier work.") {
    const sequence = conversation.length + 1
    conversation.push({ sessionId: session.id, sequence, sdkMessageId: `message-${sequence}`, role: "assistant", text: `${text}\n\nAnother sourced detail.[^note]\n\n[^note]: A second saved source note.`, occurredAt: 1796112000000 + sequence * 1000, truncated: false })
  },
  permission() {
    questions = [{ runtimeId: "runtime-fixture", rpcId, fridaySessionId: session.id, projectId: null, sessionId: session.sdkSessionId, requestId: "logical-question", questions: [{ id: "permission", question: "Allow project changes?", detail: "Write a project file", options: [{ label: "Reject" }, { label: "Allow once" }, { label: "Always allow" }], multiSelect: false, intent: { kind: "approval", reject: "Reject", approve: "Allow once", always: "Always allow" } }] }]
  },
  cancel() { questions = [] },
  runtimeIdentity(provider: string, model: string) { runtimeProvider = provider; runtimeModel = model },
}
declare global { interface Window { dshFixture: typeof fixture } }
window.dshFixture = fixture
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><main className="friday-workspace h-screen w-full flex-col"><div className="wb-project-files"><HarnessPanel /></div></main></QueryClientProvider>)
