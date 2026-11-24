import React from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { CreativeDocument } from "../../src/lib/creative/schema"
import type { RequestRun } from "../../src/lib/creative/workflow-native"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

const requests = new Map<string, RequestRun>()
const calls: string[] = []
let slow = false, finish: (() => void) | undefined
mockIPC(async (command, args) => {
  calls.push(command)
  if (command === "creative_save") { const doc = args.document as CreativeDocument; return { ...doc, revision: Number(args.expected ?? 0) + 1 } }
  if (command === "get_request_run") return requests.get(String(args.requestId)) ?? null
  if (command === "submit_utterance") {
    const id = crypto.randomUUID(), requestId = String(args.requestId), approval = requests.size === 1 && !slow
    const saved: RequestRun = { run: { id, request_id: requestId, thread_id: String(args.threadId), project_id: null, provider_profile_id: String(args.providerProfileId), utterance: String(args.utterance), status: approval ? "awaiting_confirmation" : "completed", created_at: Date.now(), updated_at: Date.now() }, events: [] }
    saved.events = [{ run_id: id, sequence: 1, timestamp: Date.now(), step: null, status: approval ? "awaiting_confirmation" : "completed", detail: approval ? { plan: { id: "review-file", run_id: id, heard: "Write the portfolio", tier: "Red", status: "awaiting_confirm", diff: "--- portfolio.html\n+++ portfolio.html\n+<h1>Portfolio</h1>", steps: [{ description: "Write portfolio.html", tier: "Red", completed: false }] } } : { show: "A clear editorial portfolio with accessible navigation and verified content." } }]
    requests.set(requestId, saved)
    if (slow) { saved.run.status = "running"; await new Promise<void>(resolve => { finish = resolve }) }
    return { run_id: id, say: "The step is ready.", show: approval ? "Review the file preview." : "A clear editorial portfolio.", tokens: 0 }
  }
  if (command === "confirm_plan") {
    const saved = [...requests.values()].find(saved => saved.run.status === "awaiting_confirmation")!
    saved.run.status = "completed"; saved.events.push({ run_id: saved.run.id, sequence: 2, timestamp: Date.now(), step: null, status: "completed", detail: { show: "Website result with semantic markup and keyboard navigation." } })
    return { id: "review-file", status: "done" }
  }
  if (command === "cancel_request") {
    const saved = requests.get(String(args.requestId))
    if (saved) { saved.run.status = "cancelled"; saved.events.push({ run_id: saved.run.id, sequence: 2, timestamp: Date.now(), step: null, status: "cancelled", detail: { message: "Cancelled fixture" } }) }
    finish?.(); return null
  }
  if (command === "get_run_events") return [...requests.values()].find(saved => saved.run.id === args.runId)?.events ?? []
  if (command === "get_run_receipt") return null
  if (command === "get_reconcile_actions") return []
  throw new Error(`Unexpected workflow fixture command: ${command}`)
})
const [{ CreativeTab }, { useCreative }, { newCreative }, { useFriday }] = await Promise.all([
  import("../../src/surfaces/console/CreativeTab"), import("../../src/lib/creative/store"), import("../../src/lib/creative/schema"), import("../../src/lib/store"),
])
function seed() {
  const doc = newCreative("Portfolio workflow")
  doc.graph.nodes[0].prompt = "Create a welcoming portfolio for a documentary photographer."
  const review = { ...doc.graph.nodes[2], id: crypto.randomUUID(), kind: "review" as const, name: "Review the website", prompt: "Check accessibility and the content before exporting.", position: { x: 960, y: 80 } }
  const output = { ...review, id: crypto.randomUUID(), kind: "export" as const, name: "Prepare export", position: { x: 1280, y: 80 } }
  doc.graph.nodes.push(review, output)
  doc.graph.edges.push({ id: crypto.randomUUID(), source: doc.graph.nodes[2].id, target: review.id }, { id: crypto.randomUUID(), source: review.id, target: output.id })
  useCreative.setState({ document: doc, documents: [], ready: true, busy: false, dirty: true, workflowLocked: false, activation: useCreative.getState().activation + 1, past: [], future: [], view: "nodes" })
}
useFriday.setState({ activeModelId: "workflow-fixture" })
seed()
const fixture = { get state() { return useCreative.getState().document }, get calls() { return calls }, prepareSlow() { requests.clear(); calls.length = 0; slow = true; seed() } }
declare global { interface Window { creativeWorkflow: typeof fixture } }
window.creativeWorkflow = fixture
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient()}><div className="friday-workspace h-screen flex-col"><CreativeTab /></div></QueryClientProvider>)
