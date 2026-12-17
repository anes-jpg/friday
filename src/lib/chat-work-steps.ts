import type { DshHostAction } from "./dsh-host-actions"
import type { PendingPlanBackend, PlanStep, RiskTier, ToolCall } from "./types"
import { toolSummary } from "./chat-tool-history"

export type ChatWorkStepStatus = "waiting" | "active" | "review" | "done" | "failed" | "skipped" | "refused" | "cancelled" | "interrupted" | "unknown"

/** A presentation of recorded work. It never owns execution or approval. */
export interface ChatWorkStep {
  id: string
  label: string
  status: ChatWorkStepStatus
  tier?: RiskTier
  durationMs?: number
  description?: string
}

export interface ChatWorkStepsOptions { awaitingReview?: boolean }
export type PendingWorkPlan = Pick<PendingPlanBackend, "id" | "steps" | "current_step_index" | "status">
export type ChatWorkStepsState = "empty" | "waiting" | "active" | "review" | "done" | "attention" | "stopped" | "unconfirmed"
export interface ChatWorkStepsSummary {
  totalCount: number
  completedCount: number
  activeCount: number
  reviewCount: number
  attentionCount: number
  state: ChatWorkStepsState
  label: string
}

function recordedDuration(ms: unknown): number | undefined {
  return typeof ms === "number" && Number.isFinite(ms) && ms >= 0 ? ms : undefined
}

function recordedTier(tier: unknown): RiskTier | undefined {
  if (typeof tier !== "string") return undefined
  const normalized = tier.toLowerCase()
  return normalized === "green" || normalized === "amber" || normalized === "red" ? normalized : undefined
}

function nativeStatus(status: unknown): ChatWorkStepStatus {
  if (typeof status !== "string") return "unknown"
  const normalized = status.trim().toLowerCase()
  if (normalized.startsWith("awaiting")) return "review"
  switch (normalized) {
    case "pending": case "queued": case "waiting": case "planned": return "waiting"
    case "running": case "executing": case "active": return "active"
    case "ok": case "done": case "completed": return "done"
    case "failed": case "skipped": case "refused": case "cancelled": case "interrupted": return normalized
    default: return "unknown"
  }
}

function outputRecord(output: unknown): Record<string, unknown> | undefined {
  if (typeof output === "string") {
    try { return outputRecord(JSON.parse(output)) } catch { return undefined }
  }
  return output !== null && typeof output === "object" && !Array.isArray(output) ? output as Record<string, unknown> : undefined
}

function recordedOutputSummary(output: unknown): string | undefined {
  const record = outputRecord(output)
  if (record) {
    if (Array.isArray(record.content)) {
      const text = record.content.flatMap(item => {
        const block = outputRecord(item)
        return block?.type === "text" && typeof block.text === "string" ? [block.text] : []
      }).join("\n").trim()
      if (text) return text.slice(0, 240)
    }
    for (const key of ["error", "message", "summary", "result"]) {
      if (typeof record[key] === "string" && record[key].trim()) return record[key].trim().slice(0, 240)
    }
    return undefined
  }
  return typeof output === "string" && output.trim() ? output.trim().slice(0, 240) : undefined
}

export function fromPlanSteps(steps: readonly PlanStep[], { awaitingReview = false }: ChatWorkStepsOptions = {}): ChatWorkStep[] {
  return steps.map(step => {
    const status = nativeStatus(step.status)
    return { id: step.id, label: step.label, status: awaitingReview && status === "active" ? "review" : status,
      tier: recordedTier(step.tier), durationMs: recordedDuration(step.elapsed_ms) }
  })
}

/** An index identifies the current row; only an explicit completed flag proves completion. */
export function fromPendingPlan(plan: PendingWorkPlan): ChatWorkStep[] {
  const planStatus = nativeStatus(plan.status)
  const currentIsValid = Number.isInteger(plan.current_step_index) && plan.current_step_index >= 0 && plan.current_step_index < plan.steps.length
  return plan.steps.map((step, index) => {
    let status: ChatWorkStepStatus = "waiting"
    let description: string | undefined
    if (step.completed === true) status = "done"
    else if (planStatus === "cancelled" || planStatus === "interrupted" || planStatus === "skipped") status = planStatus
    else if (planStatus === "done") {
      status = "unknown"
      description = "The plan ended without confirming this step."
    } else if (planStatus === "unknown" || (!currentIsValid && planStatus !== "waiting")) {
      status = "unknown"
      description = "This step has no confirmed execution outcome."
    } else if (index === plan.current_step_index) status = planStatus
    return { id: `${plan.id}-step-${index}`, label: step.description, status, tier: recordedTier(step.tier), description }
  })
}

export function fromToolCalls(calls: readonly ToolCall[]): ChatWorkStep[] {
  return calls.map(call => {
    const recorded = nativeStatus(call.status)
    const status = outputRecord(call.output)?.isError === true && recorded === "done" ? "failed" : recorded
    return { id: call.id, label: call.name, status, tier: recordedTier(call.tier), durationMs: recordedDuration(call.duration_ms),
      description: call.output?.trim() ? toolSummary(call) : undefined }
  })
}

/** These are recorded host actions, not proof that an external creative job finished. */
export function fromHarnessActions(actions: readonly DshHostAction[]): ChatWorkStep[] {
  return actions.map(action => {
    let status = nativeStatus(action.status)
    if (!["failed", "refused", "cancelled", "interrupted"].includes(status)) {
      if (action.result?.allowed === false) status = "refused"
      else if (outputRecord(action.result?.output)?.isError === true || action.error?.trim()) status = "failed"
    }
    return { id: action.id, label: action.tool, status,
      tier: recordedTier(action.result?.tier ?? action.plan?.tier), durationMs: recordedDuration(action.result?.duration_ms),
      description: action.error?.trim().slice(0, 240) || recordedOutputSummary(action.result?.output) }
  })
}

export function summarizeWorkSteps(steps: readonly ChatWorkStep[], { awaitingReview = false }: ChatWorkStepsOptions = {}): ChatWorkStepsSummary {
  const totalCount = steps.length
  const count = (status: ChatWorkStepStatus) => steps.filter(step => step.status === status).length
  const completedCount = count("done")
  const activeCount = awaitingReview ? 0 : count("active")
  const reviewCount = count("review") + (awaitingReview ? count("active") : 0)
  const attentionCount = count("failed") + count("refused") + count("interrupted")
  const completion = `${completedCount} of ${totalCount} complete`
  let state: ChatWorkStepsState = "waiting"
  let label = `${count("waiting")} waiting · ${completion}`
  if (!totalCount) { state = "empty"; label = "No steps recorded" }
  else if (awaitingReview || reviewCount) { state = "review"; label = `Review required · ${completion}` }
  else if (activeCount) {
    state = "active"
    label = `${activeCount} in progress${attentionCount ? ` · ${attentionCount} need${attentionCount === 1 ? "s" : ""} attention` : ""} · ${completion}`
  } else if (attentionCount) { state = "attention"; label = `${attentionCount} need${attentionCount === 1 ? "s" : ""} attention · ${completion}` }
  else if (count("cancelled") || count("skipped")) {
    state = "stopped"
    label = `${[count("cancelled") ? `${count("cancelled")} cancelled` : "", count("skipped") ? `${count("skipped")} skipped` : ""].filter(Boolean).join(" · ")} · ${completion}`
  } else if (count("unknown")) { state = "unconfirmed"; label = `${count("unknown")} unconfirmed · ${completion}` }
  else if (completedCount === totalCount) { state = "done"; label = completion }
  return { totalCount, completedCount, activeCount, reviewCount, attentionCount, state, label }
}

/** Recorded duration only; this component never starts a live timer. */
export function formatWorkStepDuration(ms: number | undefined): string | undefined {
  if (recordedDuration(ms) === undefined || ms === undefined) return undefined
  if (ms < 1_000) return `${Math.round(ms)} ms`
  if (ms < 60_000) return `${Number((ms / 1_000).toFixed(1))} s`
  const seconds = Math.floor(ms / 1_000)
  return `${Math.floor(seconds / 60)} min${seconds % 60 ? ` ${seconds % 60} s` : ""}`
}
