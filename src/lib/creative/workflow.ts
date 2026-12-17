import { nodeRequest } from "./graph"
import { parseCreative, type CreativeDocument } from "./schema"
import type { Workflow, WorkflowPreview, WorkflowStep } from "./workflow-schema"

export type WorkflowObservation =
  | { status: "completed"; runId: string; output: string }
  | { status: "approval"; runId: string; preview: WorkflowPreview }
  | { status: "running"; runId: string }
  | { status: "failed" | "cancelled" | "interrupted"; runId?: string; error: string }

export interface WorkflowEngine {
  execute(prompt: string, context: Workflow["context"], requestId: string): Promise<WorkflowObservation>
  inspect(context: Workflow["context"], requestId: string): Promise<WorkflowObservation | null>
  confirm(context: Workflow["context"], requestId: string, preview: WorkflowPreview): Promise<WorkflowObservation>
  cancel(requestId: string): Promise<void>
}
export interface WorkflowHost {
  read(): CreativeDocument
  commit(expected: CreativeDocument, next: CreativeDocument): Promise<CreativeDocument>
  lock(locked: boolean): void
  activity(busy: boolean, preview: WorkflowPreview | null): void
}

export async function workflowFingerprint(doc: CreativeDocument): Promise<string> {
  const { workflow: _workflow, revision: _revision, updatedAt: _updated, ...content } = doc
  const bytes = new TextEncoder().encode(JSON.stringify(content))
  const hash = await crypto.subtle.digest("SHA-256", bytes)
  return Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, "0")).join("")
}

export function workflowOrder(doc: CreativeDocument): string[] {
  parseCreative(doc)
  const order: string[] = [], remaining = new Set(doc.graph.nodes.map(node => node.id))
  while (remaining.size) {
    const next = doc.graph.nodes.find(node => remaining.has(node.id) && doc.graph.edges.every(edge => edge.target !== node.id || !remaining.has(edge.source)))
    if (!next) throw new Error("Workflow contains a cycle")
    remaining.delete(next.id); order.push(next.id)
  }
  return order
}

/** One coordinator per Studio store, independent of the mounted editor. */
export class WorkflowRunner {
  private busy = false
  private stopped = false
  private preview: WorkflowPreview | null = null
  private document: CreativeDocument | null = null
  private requestId: string | undefined
  constructor(private host: WorkflowHost, private engine: WorkflowEngine) {}

  private async exclusive(work: () => Promise<void>) {
    if (this.busy) throw new Error("Wait for the current workflow operation.")
    this.busy = true; this.stopped = false
    let succeeded = false, locked = false
    try { this.host.lock(true); locked = true; this.host.activity(true, this.preview); await work(); succeeded = true }
    finally {
      this.busy = false
      if (locked) {
        this.host.activity(false, this.preview)
        const status = this.host.read().workflow?.status
        this.host.lock(succeeded && (status === "running" || status === "review" || status === "approval"))
      }
    }
  }
  private current(): CreativeDocument {
    const doc = this.host.read()
    if (this.document && doc !== this.document) throw new Error("The Studio document changed. Reopen its saved workflow before continuing.")
    return doc
  }
  private async save(update: (doc: CreativeDocument, run: Workflow) => CreativeDocument) {
    const before = this.current()
    if (!before.workflow) throw new Error("No workflow checkpoint exists")
    let next = update(before, before.workflow)
    next = parseCreative({ ...next, workflow: { ...next.workflow, fingerprint: await workflowFingerprint(next), updatedAt: new Date().toISOString() } })
    this.document = await this.host.commit(before, next)
  }
  private async step(status: Workflow["status"], nodeId: string, update: Partial<WorkflowStep>, output?: string) {
    await this.save((doc, run) => ({ ...doc,
      workflow: { ...run, status, steps: run.steps.map(step => step.nodeId === nodeId ? { ...step, ...update } : step) },
      graph: output === undefined ? doc.graph : { ...doc.graph, nodes: doc.graph.nodes.map(node => node.id === nodeId ? { ...node, output, status: "ready", outputRevision: doc.revision + 1 } : node) },
    }))
  }
  async start(context: Workflow["context"]) {
    return this.exclusive(async () => {
      const doc = this.host.read()
      if (doc.workflow && doc.workflow.status !== "completed") throw new Error("Resume or retry the saved workflow first. Edit its inputs only after reviewing any partial actions.")
      if (doc.projectId !== context.projectId) throw new Error("Workflow project ownership does not match.")
      const order = workflowOrder(doc)
      if (!order.length) throw new Error("Add a workflow step first.")
      for (const node of doc.graph.nodes) {
        if (!node.prompt.trim() && !(node.status === "ready" && node.output.trim()) && !doc.graph.edges.some(edge => edge.target === node.id)) throw new Error(`Add instructions to ${node.name} before running.`)
      }
      const workflow: Workflow = { id: crypto.randomUUID(), context, status: "running", fingerprint: await workflowFingerprint(doc), updatedAt: new Date().toISOString(),
        steps: order.map(nodeId => {
          const node = doc.graph.nodes.find(node => node.id === nodeId)!
          return { nodeId, status: node.kind !== "review" && node.status === "ready" && node.output.trim() ? "completed" : "pending", attempts: [] }
        }) }
      this.preview = null
      this.document = await this.host.commit(doc, parseCreative({ ...doc, workflow }))
      await this.drive()
    })
  }
  private async load() {
    this.document = this.host.read()
    const run = this.document.workflow
    if (!run) throw new Error("No workflow to resume.")
    if (run.context.projectId !== this.document.projectId || run.fingerprint !== await workflowFingerprint(this.document)) throw new Error("Workflow inputs changed. Cancel this checkpoint, review the outputs, then start a new run.")
    if (run.steps.length !== this.document.graph.nodes.length || new Set(run.steps.map(step => step.nodeId)).size !== run.steps.length || run.steps.some(step => !this.document?.graph.nodes.some(node => node.id === step.nodeId))) throw new Error("Workflow checkpoint does not match its graph.")
    return run
  }
  async resume() {
    return this.exclusive(async () => {
      const run = await this.load()
      if (run.status === "completed") throw new Error("This workflow has ended.")
      const step = run.steps.find(step => step.status !== "completed")
      if (step?.attempts.length && step.status !== "pending" && step.status !== "review") {
        const attempt = step.attempts.at(-1)!
        const result = await this.engine.inspect(run.context, attempt.requestId)
        if (!await this.observe(step, result ?? { status: "interrupted", error: "No native result found. Review run history before retrying." })) return
      } else if (step?.status === "review") { await this.step("review", step.nodeId, { status: "review" }); return }
      await this.drive()
    })
  }
  async approveReview() {
    return this.exclusive(async () => {
      const run = await this.load(), step = run.steps.find(step => step.status !== "completed")
      if (!step || step.status !== "review") throw new Error("There is no output awaiting review.")
      const upstream = this.current().graph.edges.filter(edge => edge.target === step.nodeId).map(edge => this.current().graph.nodes.find(node => node.id === edge.source)!).map(node => `${node.name}:\n${node.output}`).join("\n\n")
      await this.step("running", step.nodeId, { status: "completed" }, upstream || "Reviewed and approved.")
      await this.drive()
    })
  }
  async confirm() {
    return this.exclusive(async () => {
      const run = await this.load(), step = run.steps.find(step => step.status !== "completed"), preview = this.preview
      if (!step || step.status !== "approval" || !preview) throw new Error("Refresh the native preview before confirming.")
      this.requestId = step.attempts.at(-1)!.requestId
      try {
        const result = await this.engine.confirm(run.context, this.requestId, preview)
        if (await this.observe(step, result)) await this.drive()
      } finally { this.requestId = undefined }
    })
  }
  /** Retry is an explicit user action after reconciling any partial native effects. */
  async retry() {
    return this.exclusive(async () => {
      const run = await this.load(), step = run.steps.find(step => step.status !== "completed")
      if (!step || !["failed", "cancelled", "interrupted"].includes(step.status)) throw new Error("Refresh the saved result before retrying this step.")
      const attempt = step.attempts.at(-1)
      if (attempt) {
        await this.engine.cancel(attempt.requestId)
        const result = await this.engine.inspect(run.context, attempt.requestId)
        if (result?.status === "completed") { if (await this.observe(step, result)) await this.drive(); return }
        if (result?.status === "running" || result?.status === "approval") throw new Error("The previous request is still active. Cancel it before retrying.")
      }
      await this.step("running", step.nodeId, { status: "pending", error: undefined })
      await this.drive()
    })
  }
  async cancel() {
    this.stopped = true
    const doc = this.host.read(), run = doc.workflow
    const requestId = this.requestId ?? run?.steps.find(step => step.status !== "completed")?.attempts.at(-1)?.requestId
    if (requestId) await this.engine.cancel(requestId)
    // An in-flight save/submit owns checkpoint serialization until its boundary.
    if (this.busy) return
    const current = this.host.read()
    if (current.id !== doc.id || current.workflow?.id !== run?.id) throw new Error("The workflow changed while cancelling. Its native request was stopped.")
    this.document = current; this.preview = null
    if (run && current.workflow?.status !== "cancelled") await this.markStopped()
    this.host.lock(false); this.host.activity(false, null)
  }
  async clearCheckpoint() {
    return this.exclusive(async () => {
      const doc = this.host.read(), run = doc.workflow
      if (run && !["completed", "cancelled", "failed", "interrupted"].includes(run.status)) throw new Error("Cancel the workflow before clearing its checkpoint.")
      const requestId = run?.steps.find(step => step.status !== "completed")?.attempts.at(-1)?.requestId
      if (requestId) await this.engine.cancel(requestId)
      this.preview = null
      // Native history and undo receipts remain in their existing database.
      this.document = await this.host.commit(doc, parseCreative({ ...doc, workflow: undefined }))
    })
  }
  private async observe(step: WorkflowStep, result: WorkflowObservation): Promise<boolean> {
    if (this.stopped) { await this.markStopped(); return false }
    const attempts = step.attempts.map((attempt, index) => index === step.attempts.length - 1 ? { ...attempt, runId: result.runId } : attempt)
    this.preview = result.status === "approval" ? result.preview : null
    this.host.activity(this.busy, this.preview)
    if (result.status === "completed") {
      if (!result.output.trim() || result.output.length > 100_000) throw new Error("The step returned an empty or oversized output. Inspect its native run before retrying.")
      await this.step("running", step.nodeId, { status: "completed", attempts, error: undefined }, result.output)
      return true
    }
    const error = "error" in result ? result.error.slice(0, 4000) : undefined
    if (this.current().workflow?.status !== result.status || step.status !== result.status || step.error !== error || JSON.stringify(step.attempts) !== JSON.stringify(attempts)) {
      await this.step(result.status, step.nodeId, { status: result.status, attempts, error })
    }
    return false
  }
  private async markStopped() {
    this.preview = null
    await this.save((doc, run) => ({ ...doc, workflow: { ...run, status: "cancelled", steps: run.steps.map(step => ["running", "approval"].includes(step.status) ? { ...step, status: "cancelled" } : step) } }))
  }
  private async drive() {
    while (!this.stopped) {
      const doc = this.current(), run = doc.workflow!, step = run.steps.find(step => step.status !== "completed")
      if (!step) { await this.save((doc, run) => ({ ...doc, workflow: { ...run, status: "completed" } })); return }
      if (step.status !== "pending") return
      const node = doc.graph.nodes.find(node => node.id === step.nodeId)!
      if (doc.graph.edges.some(edge => edge.target === node.id && run.steps.find(step => step.nodeId === edge.source)?.status !== "completed")) throw new Error("A dependency has not completed.")
      if (node.kind === "review") { await this.step("review", node.id, { status: "review" }); return }
      if (node.kind === "brief") { await this.step("running", node.id, { status: "completed" }, node.prompt); continue }
      if (step.attempts.length >= 32) throw new Error("Step retry limit reached. Review the graph and start a new workflow.")
      const requestId = crypto.randomUUID()
      // Persist request identity before any native action; an ambiguous return is never replayed.
      await this.step("running", node.id, { status: "running", attempts: [...step.attempts, { requestId }], error: undefined })
      if (this.stopped) break
      this.requestId = requestId
      try {
        const result = await this.engine.execute(nodeRequest(this.current(), node), run.context, requestId)
        if (!await this.observe(this.current().workflow!.steps.find(step => step.nodeId === node.id)!, result)) return
      } catch (error) {
        if (this.stopped) { await this.markStopped(); return }
        // Keep the request ID for exact reconciliation; transport errors can follow real actions.
        await this.step("interrupted", node.id, { status: "interrupted", error: String(error).slice(0, 4000) })
        return
      } finally { this.requestId = undefined }
    }
    await this.markStopped()
  }
}
