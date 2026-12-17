import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { HarnessWorkContextReceipt, WorkContextPacket, WorkContextPolicy, WorkContextRequest, WorkContextScope } from "../../src/lib/work-context-contract"
import type { LoadedWorkMemoryData } from "../../src/lib/work-context"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/frosted-shell.css"
import "./work-memory.css"

// Production MemoryTab, context wrappers and styles with synthetic IPC/data only.
// This fixture does not invoke a provider, native journal, external service or file operation.
const calls: Array<{ command: string; args: unknown }> = [], unexpected: string[] = []
const policies = new Map<string, WorkContextPolicy>(), recordedReceipts: WorkContextPacket[] = []
const harnessReceipts: HarnessWorkContextReceipt[] = []
let heldHistoryScope: string | null = null, releaseHistory: (() => void) | null = null
let data: LoadedWorkMemoryData, backend: typeof import("../../src/lib/work-context"), defaults: typeof import("../../src/lib/work-context-contract")
const key = (scope: WorkContextScope) => JSON.stringify(scope)
const scopeFrom = (payload: Record<string, unknown>) => defaults.workContextScopeSchema.parse(payload.scope)
mockIPC(async (command, payload) => {
  const args = (payload || {}) as Record<string, unknown>
  calls.push({ command, args: structuredClone(args) })
  if (command === "get_active_thread") return null
  if (command === "get_facts") return data.facts.map(fact => ({ id: fact.id, content: `${fact.subject} — ${fact.value}`, confidence: fact.confidence, source_message_id: fact.source_message_id, created_at: Date.parse(String(fact.created_at)) / 1000, pinned: fact.pinned }))
  if (command === "work_memory_snapshot") return backend.buildLoadedWorkMemorySnapshot(scopeFrom(args), data)
  if (command === "work_context_get_policy") { const scope = scopeFrom(args); return policies.get(key(scope)) || defaults.defaultWorkContextPolicy(scope) }
  if (command === "work_context_get_receipts") return recordedReceipts.filter(packet => defaults.sameWorkContextScope(packet.scope, scopeFrom(args)))
  if (command === "dsh_context_receipts") {
    const scope = scopeFrom(args)
    const captured = harnessReceipts.filter(receipt => defaults.sameWorkContextScope(receipt, scope) && (args.sessionId === null || args.sessionId === receipt.sessionId)).slice(0, Number(args.limit))
    if (heldHistoryScope === key(scope)) await new Promise<void>(resolve => { releaseHistory = resolve })
    return captured
  }
  if (command === "work_context_save_policy") {
    const draft = defaults.workContextPolicySchema.parse(args.policy), current = policies.get(key(draft.scope)) || defaults.defaultWorkContextPolicy(draft.scope)
    if (current.revision !== args.expectedRevision) throw new Error("Context rules changed in another view. Reload before saving.")
    const saved = { ...draft, revision: current.revision + 1 }; policies.set(key(draft.scope), saved); return saved
  }
  if (command === "work_context_preview") {
    const request = defaults.workContextRequestSchema.parse(args.request)
    return backend.prepareLoadedWorkContext(request, policies.get(key(request.scope)) || defaults.defaultWorkContextPolicy(request.scope), data)
  }
  unexpected.push(command); throw new Error(`Unexpected work-memory fixture IPC: ${command}`)
})
const [{ MemoryTab }, { useFriday }, { useProjects }, { useDailyWork }, { useWorkbench }, context, contract] = await Promise.all([
  import("../../src/surfaces/console/MemoryTab"), import("../../src/lib/store"), import("../../src/lib/projects"),
  import("../../src/lib/daily-work"), import("../../src/lib/workbench"), import("../../src/lib/work-context"), import("../../src/lib/work-context-contract"),
])
backend = context; defaults = contract
const now = "2026-12-03T12:00:00.000Z"
harnessReceipts.push(...(["submitted", "uncertain", "prepared"] as const).map((delivery, index) => ({
  requestId: `01934000-0000-7000-8000-00000000000${index + 1}`, sessionId: "launch-harness", sdkSessionId: "fixture-sdk",
  runtimeId: "stopped-fixture-runtime", runtimeGeneration: "fixture-generation", memberBindingId: null, rootSdkSessionId: null,
  threadId: "harness-launch-harness", projectId: "launch", expectedProjectRoot: "C:\\Fixture\\Launch",
  providerFingerprint: "a".repeat(64), turn: 2, step: 3 - index, policyRevision: 1, fingerprint: "b".repeat(64), delivery,
  contextEventSeq: delivery === "submitted" ? 5 : null, requestEventSeq: delivery === "submitted" ? 8 : null,
  included: [{ nodeId: "capture:launch-source", fingerprint: "c".repeat(64), bytes: 80, protected: true, compacted: false }],
  usedBytes: 140, budgetBytes: 4096, createdAt: Date.parse(now) - index * 1000, updatedAt: Date.parse(now),
})))
data = {
  projects: [{ id: "launch", name: "Product launch", directive: "Ship the reviewed release", rootPath: "C:\\Fixture\\Launch", kind: "design", status: "active", tags: [], instructions: "Keep approved copy", responseLanguage: "en", contextLinks: [], providerId: "", expanded: true, created_at: now, updated_at: now, threadId: "launch-thread" }, { id: "research", name: "Customer research", directive: "Review interviews", rootPath: "C:\\Fixture\\Research", kind: "research", status: "active", tags: [], instructions: "", responseLanguage: "en", contextLinks: [], providerId: "", expanded: true, created_at: now, updated_at: now }],
  items: [{ id: "launch-task", projectId: "launch", type: "task", title: "Publish reviewed release notes", description: "Check screenshots and the signed-off copy.", status: "in-progress", sourceIds: ["launch-source"] }, { id: "personal-note", projectId: "", type: "note", title: "Weekend errands", description: "Coffee and groceries", status: "todo" }, { id: "research-task", projectId: "research", type: "task", title: "Compare customer interviews", status: "todo" }],
  captures: [{ id: "launch-source", projectId: "launch", title: "Approved launch reference", sourceKind: "idea", text: "The release notes must preserve the reviewed launch decisions and screenshots.", capturedAt: now, inbox: false }],
  routines: [], resumes: [], documents: [], automations: [],
  threads: [{ id: "launch-thread", title: "Launch review", message_count: 1, messages: [{ id: "launch-message", role: "assistant", content: "Keep the launch copy short and cite the release source.", created_at: now, projectId: "launch", sourceIds: ["launch-source"] }] }],
  facts: [{ id: "launch-fact", subject: "Approved launch decision", value: "Keep the release copy short.", tier: "semantic", confidence: 1, source_message_id: "launch-message", created_at: now, pinned: false }, { id: "personal-fact", subject: "Writing preference", value: "Use plain English.", tier: "semantic", confidence: 1, source_message_id: "user-direct", created_at: now, pinned: false }],
}
useProjects.setState({ projects: data.projects, items: data.items, activeId: "launch", ready: true, loadError: null })
useDailyWork.setState({ captures: data.captures, routines: [], resumes: [] })
useWorkbench.setState({ documents: [] })
useFriday.setState({ facts: data.facts, threads: data.threads, automations: [] })
const params = new URLSearchParams(location.search)
document.documentElement.dataset.theme = params.get("theme") === "light" ? "light" : "dark"
document.documentElement.classList.add("reduce-motion")
const api = {
  calls, unexpected,
  holdHarnessHistory: (scope: WorkContextScope) => { heldHistoryScope = key(scope) },
  releaseHarnessHistory: () => { heldHistoryScope = null; releaseHistory?.(); releaseHistory = null },
  rules: () => [...policies.values()],
  record: async (request: WorkContextRequest, delivery: WorkContextPacket["delivery"]) => {
    const packet = await backend.prepareLoadedWorkContext(request, policies.get(key(request.scope)) || defaults.defaultWorkContextPolicy(request.scope), data)
    const recorded = { ...packet, requestId: "fixture-recorded-request", delivery }
    backend.recordWorkContextPacket(recorded)
    if (delivery !== "preview") { recordedReceipts.splice(0, recordedReceipts.length, recorded) }
  },
  conflict: (scope: WorkContextScope) => { const current = policies.get(key(scope)) || defaults.defaultWorkContextPolicy(scope); policies.set(key(scope), { ...current, revision: current.revision + 1, customInstructions: "Changed in another view" }) },
}
Object.assign(window, { workMemoryFixture: api })
const { WorkContextInspector } = await import("../../src/components/memory/WorkContextInspector")
const dockScope = { projectId: "launch", expectedProjectRoot: "C:\\Fixture\\Launch" }
const dockSnapshot = params.has("dock") ? await backend.buildLoadedWorkMemorySnapshot(dockScope, data) : null
createRoot(document.getElementById("root")!).render(<main className={`work-memory-fixture${params.has("dock") ? " is-dock" : ""}`}><header>Synthetic verification data · no live provider or external service</header>{params.has("dock") ? <WorkContextInspector compact request={{ scope: dockScope, query: "release notes", selectedNodeIds: [], threadId: null, harnessSessionId: null }} snapshot={dockSnapshot} selectedNode={dockSnapshot?.nodes.find(node => node.id === "capture:launch-source")} /> : <MemoryTab />}</main>)
