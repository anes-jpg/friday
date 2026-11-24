import { describe, expect, it, vi } from "vitest"
import { newCreative, parseCreative, type CreativeDocument } from "../src/lib/creative/schema"
import { WorkflowRunner, workflowOrder, type WorkflowEngine, type WorkflowHost, type WorkflowObservation } from "../src/lib/creative/workflow"
import type { WorkflowPreview } from "../src/lib/creative/workflow-schema"

const context = { projectId: "project", threadId: "studio-thread", providerProfileId: "chosen-provider" }
const preview: WorkflowPreview = { id: "plan", run_id: "native-run", heard: "Write a file", tier: "Red", status: "awaiting_confirm", diff: "-old\n+new", steps: [] }
function fixture() {
  let document = newCreative("Workflow", context.projectId)
  document.graph.nodes[0].prompt = "Build a small portfolio."
  const engine: WorkflowEngine = {
    execute: vi.fn(async () => ({ status: "completed", runId: crypto.randomUUID(), output: "Generated result" })),
    inspect: vi.fn(async () => null), confirm: vi.fn(async () => ({ status: "completed", runId: "native-run", output: "Approved result" })), cancel: vi.fn(async () => {}),
  }
  const saved: CreativeDocument[] = []
  const host: WorkflowHost = {
    read: () => document,
    commit: vi.fn(async (expected, next) => { expect(document).toBe(expected); document = parseCreative({ ...next, revision: next.revision + 1 }); saved.push(document); return document }),
    lock: vi.fn(), activity: vi.fn(),
  }
  return { engine, host, saved, runner: new WorkflowRunner(host, engine), read: () => document, change: (next: CreativeDocument) => { document = next } }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(finish => { resolve = finish })
  return { promise, resolve }
}
describe("Studio workflow execution", () => {
  it("runs dependencies in order, persists each request first and propagates output", async () => {
    const f = fixture()
    vi.mocked(f.engine.execute).mockImplementation(async (prompt, owner, id) => {
      expect(owner).toEqual(context)
      expect(f.saved.at(-1)?.workflow?.steps.some(step => step.attempts.some(attempt => attempt.requestId === id))).toBe(true)
      return { status: "completed", runId: "run", output: prompt.includes("Design direction step") ? "Warm editorial direction" : "Website result" }
    })
    await f.runner.start(context)
    expect(f.read().workflow?.status).toBe("completed")
    expect(f.engine.execute).toHaveBeenCalledTimes(2)
    expect(vi.mocked(f.engine.execute).mock.calls[1][0]).toContain("Warm editorial direction")
    expect(f.read().graph.nodes[2].output).toBe("Website result")
    expect(f.host.lock).toHaveBeenLastCalledWith(false)
  })
  it("sorts branches independently of node array order", () => {
    const f = fixture(), doc = f.read(), ids = doc.graph.nodes.map(node => node.id)
    doc.graph.nodes.reverse()
    expect(workflowOrder(doc)).toEqual(ids)
  })
  it("rejects empty root instructions before saving or executing", async () => {
    const f = fixture(); f.read().graph.nodes[0].prompt = ""
    await expect(f.runner.start(context)).rejects.toThrow(/Add instructions/)
    expect(f.engine.execute).not.toHaveBeenCalled(); expect(f.saved).toHaveLength(0)
  })
  it("reuses accepted outputs without making another request", async () => {
    const f = fixture(); f.read().graph.nodes[1] = { ...f.read().graph.nodes[1], status: "ready", output: "User accepted direction" }
    await f.runner.start(context)
    expect(f.engine.execute).toHaveBeenCalledTimes(1)
    expect(vi.mocked(f.engine.execute).mock.calls[0][0]).toContain("User accepted direction")
  })
  it("pauses at a review node and only proceeds after explicit acceptance", async () => {
    const f = fixture(), doc = f.read(), reviewId = crypto.randomUUID(), exportId = crypto.randomUUID()
    doc.graph.nodes.push({ ...doc.graph.nodes[2], id: reviewId, kind: "review", name: "Review" }, { ...doc.graph.nodes[2], id: exportId, kind: "export", name: "Export" })
    doc.graph.edges.push({ id: crypto.randomUUID(), source: doc.graph.nodes[2].id, target: reviewId }, { id: crypto.randomUUID(), source: reviewId, target: exportId })
    await f.runner.start(context)
    expect(f.read().workflow?.status).toBe("review"); expect(f.engine.execute).toHaveBeenCalledTimes(2)
    const recovered = new WorkflowRunner(f.host, f.engine)
    await recovered.resume(); expect(f.engine.execute).toHaveBeenCalledTimes(2)
    await recovered.approveReview()
    expect(f.engine.execute).toHaveBeenCalledTimes(3); expect(f.read().workflow?.status).toBe("completed")
  })
  it("handles multiple native previews and captures only the final result", async () => {
    const f = fixture()
    vi.mocked(f.engine.execute).mockResolvedValueOnce({ status: "approval", runId: "native-run", preview })
    await f.runner.start(context)
    expect(f.read().workflow?.status).toBe("approval"); expect(f.read().graph.nodes[1].output).toBe("")
    vi.mocked(f.engine.confirm).mockResolvedValueOnce({ status: "approval", runId: "native-run", preview: { ...preview, id: "second-plan" } })
    await f.runner.confirm(); expect(f.engine.execute).toHaveBeenCalledTimes(1)
    await f.runner.confirm()
    expect(vi.mocked(f.engine.confirm).mock.calls[1][2].id).toBe("second-plan")
    expect(f.read().graph.nodes[1].output).toBe("Approved result"); expect(f.read().workflow?.status).toBe("completed")
  })
  it("recovers a native completion after a transport failure without replaying it", async () => {
    const f = fixture(); vi.mocked(f.engine.execute).mockRejectedValueOnce(new Error("Connection lost after execution"))
    await f.runner.start(context)
    expect(f.read().workflow?.status).toBe("interrupted")
    vi.mocked(f.engine.inspect).mockResolvedValue({ status: "completed", runId: "original-run", output: "Recovered direction" })
    await new WorkflowRunner(f.host, f.engine).resume()
    expect(f.engine.execute).toHaveBeenCalledTimes(2)
    expect(f.read().graph.nodes[1].output).toBe("Recovered direction")
  })
  it("does not replay an unknown result until the user explicitly retries", async () => {
    const f = fixture(); vi.mocked(f.engine.execute).mockRejectedValueOnce(new Error("Transport lost"))
    await f.runner.start(context); const recovered = new WorkflowRunner(f.host, f.engine)
    await recovered.resume(); expect(f.engine.execute).toHaveBeenCalledTimes(1)
    await recovered.retry()
    expect(f.engine.cancel).toHaveBeenCalledTimes(1)
    expect(f.read().workflow?.steps[1].attempts).toHaveLength(2)
    expect(f.engine.execute).toHaveBeenCalledTimes(3)
  })
  it("suppresses late results and cancels only the captured request", async () => {
    const f = fixture(), pending = deferred<WorkflowObservation>()
    vi.mocked(f.engine.execute).mockReturnValueOnce(pending.promise)
    const running = f.runner.start(context)
    await vi.waitFor(() => expect(f.engine.execute).toHaveBeenCalledTimes(1))
    const request = vi.mocked(f.engine.execute).mock.calls[0][2]
    await f.runner.cancel()
    expect(f.engine.cancel).toHaveBeenCalledWith(request)
    pending.resolve({ status: "completed", runId: "late-run", output: "Must not overwrite" }); await running
    expect(f.read().workflow?.status).toBe("cancelled"); expect(f.read().graph.nodes[1].output).toBe("")
    expect(f.engine.execute).toHaveBeenCalledTimes(1)
  })
  it("stops before execution if its checkpoint cannot be saved", async () => {
    const f = fixture(); vi.mocked(f.host.commit).mockRejectedValueOnce(new Error("Disk full"))
    await expect(f.runner.start(context)).rejects.toThrow(/Disk full/)
    expect(f.engine.execute).not.toHaveBeenCalled()
  })
  it("refuses resume after manual edits or project changes", async () => {
    const f = fixture(); vi.mocked(f.engine.execute).mockRejectedValueOnce(new Error("Lost connection"))
    await f.runner.start(context)
    f.change({ ...f.read(), name: "Edited by hand" })
    await expect(new WorkflowRunner(f.host, f.engine).resume()).rejects.toThrow(/inputs changed/)
    expect(f.engine.execute).toHaveBeenCalledTimes(1)
  })
  it("does not dispatch the next step if saving a completed output fails", async () => {
    const f = fixture()
    const original = vi.mocked(f.host.commit).getMockImplementation()!
    vi.mocked(f.host.commit).mockImplementation(async (expected, next) => {
      if (next.graph.nodes[1].output) throw new Error("Completed output could not be saved")
      return original(expected, next)
    })
    await f.runner.start(context)
    expect(f.engine.execute).toHaveBeenCalledTimes(1)
    expect(f.read().workflow?.status).toBe("interrupted")
  })
  it("reconciles a cancelled request before retrying its step", async () => {
    const f = fixture()
    vi.mocked(f.engine.execute).mockResolvedValueOnce({ status: "approval", runId: "native-run", preview })
    await f.runner.start(context); await f.runner.cancel()
    expect(f.read().workflow?.steps[1].status).toBe("cancelled")
    vi.mocked(f.engine.inspect).mockResolvedValueOnce({ status: "completed", runId: "native-run", output: "Completed just before cancellation" })
    await f.runner.retry()
    expect(f.engine.execute).toHaveBeenCalledTimes(2)
    expect(f.read().graph.nodes[1].output).toBe("Completed just before cancellation")
  })
  it("clears a stopped checkpoint after edits while retaining outputs", async () => {
    const f = fixture()
    vi.mocked(f.engine.execute).mockResolvedValueOnce({ status: "approval", runId: "native-run", preview })
    await f.runner.start(context); await f.runner.cancel()
    f.change({ ...f.read(), name: "Updated inputs" })
    await f.runner.clearCheckpoint()
    expect(f.read().workflow).toBeUndefined()
    expect(f.read().graph.nodes[0].output).toBe("Build a small portfolio.")
    expect(f.engine.cancel).toHaveBeenCalledTimes(2)
  })
  it("rejects duplicate starts while executing", async () => {
    const f = fixture(), pending = deferred<WorkflowObservation>(); vi.mocked(f.engine.execute).mockReturnValueOnce(pending.promise)
    const first = f.runner.start(context); await vi.waitFor(() => expect(f.engine.execute).toHaveBeenCalledTimes(1))
    await expect(f.runner.start(context)).rejects.toThrow(/Wait/)
    pending.resolve({ status: "completed", runId: "run", output: "Direction" }); await first
    expect(f.engine.execute).toHaveBeenCalledTimes(2)
  })
})
