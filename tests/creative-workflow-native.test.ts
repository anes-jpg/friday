import { beforeEach, describe, expect, it, vi } from "vitest"
import { executeAiTurn } from "../src/lib/ai"
import { invokeCommand } from "../src/lib/ipc"
import { inspectWorkflowRequest, nativeWorkflowEngine, type RequestRun } from "../src/lib/creative/workflow-native"
import { workflowPreviewSchema } from "../src/lib/creative/workflow-schema"

vi.mock("../src/lib/ai", () => ({ executeAiTurn: vi.fn() }))
vi.mock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: vi.fn() }))
const context = { projectId: "project", threadId: "thread", providerProfileId: "provider", expectedProjectRoot: "C:/owned" }
function record(status = "completed"): RequestRun {
  return { run: { id: "native", request_id: "request", thread_id: "thread", project_id: "project", provider_profile_id: "provider", utterance: "Prompt", status, created_at: 0, updated_at: 0 }, events: [{ run_id: "native", status: "completed", sequence: 2, timestamp: 0, step: null, detail: { show: "Persisted final output" } }] }
}
beforeEach(() => vi.resetAllMocks())
describe("native workflow adapter", () => {
  it("uses a persisted completion receipt and captured ownership", async () => {
    vi.mocked(invokeCommand).mockResolvedValue(record())
    const result = await nativeWorkflowEngine.execute("Do this step", context, "request")
    expect(result).toEqual({ status: "completed", runId: "native", output: "Persisted final output" })
    expect(executeAiTurn).toHaveBeenCalledWith("Do this step", [], "command", { ...context, requestId: "request", sourceIds: [] })
  })
  it("rejects records from another project, conversation or provider", async () => {
    for (const field of ["project_id", "thread_id", "provider_profile_id", "request_id"] as const) {
      const wrong = record(); wrong.run[field] = "other"
      vi.mocked(invokeCommand).mockResolvedValue(wrong)
      await expect(inspectWorkflowRequest(context, "request")).rejects.toThrow(/ownership/)
    }
  })
  it("does not mistake an intermediate event or missing result for completion", async () => {
    const incomplete = record(); incomplete.events[0].status = "running"
    vi.mocked(invokeCommand).mockResolvedValue(incomplete)
    await expect(inspectWorkflowRequest(context, "request")).rejects.toThrow(/completion receipt/)
    vi.mocked(invokeCommand).mockResolvedValue(null)
    await expect(nativeWorkflowEngine.execute("Do this step", context, "request")).rejects.toThrow(/no execution record/)
  })
  it("requires the exact current preview before confirming", async () => {
    const preview = workflowPreviewSchema.parse({ id: "preview", run_id: "native", heard: "write", tier: "Red", status: "awaiting_confirm", steps: [], diff: "new preview" })
    const pending = record("awaiting_confirmation"); pending.events[0] = { ...pending.events[0], status: "awaiting_confirmation", detail: { plan: preview } }
    vi.mocked(invokeCommand).mockResolvedValue(pending)
    await expect(nativeWorkflowEngine.confirm(context, "request", { ...preview, diff: "old preview" })).rejects.toThrow(/preview changed/)
    expect(vi.mocked(invokeCommand).mock.calls.every(call => call[0] !== "confirm_plan")).toBe(true)
    vi.mocked(invokeCommand).mockResolvedValueOnce(pending).mockResolvedValueOnce({}).mockResolvedValueOnce(record())
    expect(await nativeWorkflowEngine.confirm(context, "request", preview)).toMatchObject({ status: "completed" })
    expect(invokeCommand).toHaveBeenCalledWith("confirm_plan", { planId: "preview", confirmation: "confirm" })
  })
  it("cancels by request identity even before a run ID exists", async () => {
    await nativeWorkflowEngine.cancel("still-preparing")
    expect(invokeCommand).toHaveBeenCalledExactlyOnceWith("cancel_request", { requestId: "still-preparing" })
  })
})
