import { describe, expect, it } from "vitest"
import { formatWorkStepDuration, fromHarnessActions, fromPendingPlan, fromPlanSteps, fromToolCalls, summarizeWorkSteps, type ChatWorkStep, type PendingWorkPlan } from "../src/lib/chat-work-steps"
import type { DshHostAction } from "../src/lib/dsh-host-actions"
import type { PlanStep, ToolCall } from "../src/lib/types"

const plan = (overrides: Partial<PendingWorkPlan> = {}): PendingWorkPlan => ({ id: "plan-a", status: "executing", current_step_index: 1,
  steps: [{ description: "Read the request", tier: "Green", completed: false }, { description: "Prepare the draft", tier: "Amber", completed: false }, { description: "Publish after review", tier: "Red", completed: false }], ...overrides })
const action = (overrides: Partial<DshHostAction> = {}): DshHostAction => ({ id: "action-a", runtimeId: "runtime-a", sessionId: "session-a", sdkSessionId: "sdk-a", callId: "call-a", requestId: "request-a", threadId: "thread-a", projectId: null, root: "C:/workspace", providerProfileId: "profile-a", providerFingerprint: "fingerprint-a", tool: "mcp.call", args: {}, status: "completed", runId: null, plan: null, result: null, error: null, createdAt: 0, updatedAt: 0, ...overrides })
const tool = (overrides: Partial<ToolCall> = {}): ToolCall => ({ id: "tool-a", name: "fs.read", tier: "green", status: "pending", args: {}, ...overrides })

describe("recorded execution step adapters", () => {
  it("uses a current index only for the active row, never as proof of earlier completion", () => {
    expect(fromPendingPlan(plan()).map(step => step.status)).toEqual(["waiting", "active", "waiting"])
    const completed = plan()
    completed.steps[0].completed = true
    expect(fromPendingPlan(completed).map(step => step.status)).toEqual(["done", "active", "waiting"])
  })
  it("shows exact review targets without presenting an approval wait as execution", () => {
    const steps = fromPendingPlan(plan({ status: "awaiting_confirm" }))
    expect(steps.map(step => step.status)).toEqual(["waiting", "review", "waiting"])
    expect(summarizeWorkSteps(steps)).toMatchObject({ state: "review", completedCount: 0, activeCount: 0, reviewCount: 1 })
    const utterance: PlanStep[] = [{ id: "u", label: "Review write", status: "active", tier: "red" }]
    expect(fromPlanSteps(utterance, { awaitingReview: true })[0].status).toBe("review")
    expect(summarizeWorkSteps(fromPlanSteps(utterance), { awaitingReview: true })).toMatchObject({ state: "review", activeCount: 0, reviewCount: 1 })
  })
  it("does not invent success when a completed plan contains unconfirmed steps", () => {
    expect(fromPendingPlan(plan({ status: "done" })).map(step => step.status)).toEqual(["unknown", "unknown", "unknown"])
    expect(summarizeWorkSteps(fromPendingPlan(plan({ status: "completed" })))) .toMatchObject({ state: "unconfirmed", completedCount: 0 })
  })
  it("retains interruption and cancellation on every unfinished row without completing siblings", () => {
    const original = plan({ status: "cancelled" })
    original.steps[0].completed = true
    expect(fromPendingPlan(original).map(step => step.status)).toEqual(["done", "cancelled", "cancelled"])
    expect(fromPendingPlan({ ...original, status: "interrupted" }).map(step => step.status)).toEqual(["done", "interrupted", "interrupted"])
    expect(fromPendingPlan(plan({ status: "failed" })).map(step => step.status)).toEqual(["waiting", "failed", "waiting"])
    expect(fromPendingPlan(plan({ status: "refused" })).map(step => step.status)).toEqual(["waiting", "refused", "waiting"])
  })
  it("handles an invalid index or unknown native status conservatively", () => {
    for (const index of [-1, 0.5, 12, Infinity]) expect(fromPendingPlan(plan({ current_step_index: index })).every(step => step.status === "unknown")).toBe(true)
    expect(fromPendingPlan(plan({ status: "unexpected-native-state" })).every(step => step.status === "unknown")).toBe(true)
    expect(fromHarnessActions([action({ status: "unexpected-native-state" })])[0].status).toBe("unknown")
  })
  it("preserves exact tool outcomes and suppresses a successful MCP error", () => {
    const statuses = ["pending", "running", "ok", "failed", "refused", "cancelled", "interrupted"] as const
    expect(fromToolCalls(statuses.map((status, index) => tool({ id: String(index), status }))).map(step => step.status)).toEqual(["waiting", "active", "done", "failed", "refused", "cancelled", "interrupted"])
    expect(fromToolCalls([tool({ status: "ok", output: '{"isError":true,"content":[{"type":"text","text":"Actual error"}]}' })])[0]).toMatchObject({ status: "failed", description: "Actual error" })
  })
  it("honors host denial/error evidence and leaves explicit terminal outcomes intact", () => {
    const result = { receipt_id: null, undoable: false, tool_name: "mcp.call", output: { isError: true }, duration_ms: 0, tier: "Amber" as const, allowed: true, args: {} }
    expect(fromHarnessActions([action({ result })])[0]).toMatchObject({ status: "failed", durationMs: 0, tier: "amber" })
    expect(fromHarnessActions([action({ result: { ...result, allowed: false } })])[0].status).toBe("refused")
    expect(fromHarnessActions([action({ status: "interrupted", result })])[0].status).toBe("interrupted")
    expect(fromHarnessActions([action({ error: "Native write failed" })])[0]).toMatchObject({ status: "failed", description: "Native write failed" })
    expect(fromHarnessActions([action({ status: "awaiting_review" })])[0].status).toBe("review")
  })
  it("retains zero duration and omits invalid timings and absent risk metadata", () => {
    expect(fromToolCalls([tool({ duration_ms: 0 })])[0].durationMs).toBe(0)
    for (const duration_ms of [-1, NaN, Infinity]) expect(fromToolCalls([tool({ duration_ms })])[0].durationMs).toBeUndefined()
    expect(fromHarnessActions([action()])[0].tier).toBeUndefined()
    expect(formatWorkStepDuration(0)).toBe("0 ms")
    expect(formatWorkStepDuration(1200)).toBe("1.2 s")
    expect(formatWorkStepDuration(62_000)).toBe("1 min 2 s")
    expect(formatWorkStepDuration(undefined)).toBeUndefined()
    expect(formatWorkStepDuration(-1)).toBeUndefined()
    expect(formatWorkStepDuration(Infinity)).toBeUndefined()
  })
  it("counts only explicit completed rows and describes mixed outcomes", () => {
    const statuses: ChatWorkStep["status"][] = ["done", "active", "waiting", "review", "failed", "refused", "cancelled", "interrupted", "skipped", "unknown"]
    const steps = statuses.map((status, index) => ({ id: String(index), label: status, status }))
    expect(summarizeWorkSteps(steps)).toMatchObject({ totalCount: 10, completedCount: 1, activeCount: 1, reviewCount: 1, attentionCount: 3, state: "review" })
    expect(summarizeWorkSteps([{ id: "skip", label: "Unrun", status: "skipped" }])).toMatchObject({ state: "stopped", completedCount: 0 })
    expect(summarizeWorkSteps([])).toMatchObject({ state: "empty", totalCount: 0, completedCount: 0 })
    expect(summarizeWorkSteps([{ id: "done", label: "Recorded", status: "done" }])).toMatchObject({ state: "done", completedCount: 1 })
  })
  it("does not mutate native plans, utterance steps, tools, or action records", () => {
    const pending = plan(), calls = [tool()], actions = [action()], utterance: PlanStep[] = [{ id: "u", label: "Speak", tier: "green", status: "active" }]
    const before = JSON.stringify({ pending, calls, actions, utterance })
    fromPendingPlan(pending); fromToolCalls(calls); fromHarnessActions(actions); fromPlanSteps(utterance, { awaitingReview: true })
    expect(JSON.stringify({ pending, calls, actions, utterance })).toBe(before)
  })
})
