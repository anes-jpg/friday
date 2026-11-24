import type { Message, PendingPlanBackend, RiskTier } from "./types"
import type { WebsiteAction } from "./website-actions"
import { parseMessageDisplay } from "./message-display"

export function websiteActionForMessage(message: Message, threadId: string, actions: WebsiteAction[]): WebsiteAction | undefined {
  const runId = message.runId || (/^msg-.+-assistant$/.test(message.id) ? message.id.slice(4, -10) : undefined)
  if (message.role !== "assistant" || !runId) return undefined
  return actions.find(action => action.threadId === threadId && action.runId === runId)
}

export function websiteActionPlan(action: WebsiteAction | undefined): PendingPlanBackend | undefined {
  if (action?.status !== "approval" || !action.preview || action.preview.run_id !== action.runId) return undefined
  const steps = action.preview.steps.map(step => {
    const tier = step.tier.toLowerCase()
    if (!["green", "amber", "red"].includes(tier)) return undefined
    return { ...step, tier: tier as RiskTier }
  })
  if (steps.some(step => !step)) return undefined
  return { ...action.preview, steps: steps.filter(step => step !== undefined), current_step_index: 0, undoable: false }
}

export function isCurrentWebsiteApproval(action: WebsiteAction, current: WebsiteAction | undefined): boolean {
  return Boolean(websiteActionPlan(current) && current?.requestId === action.requestId && current.runId === action.runId
    && current.threadId === action.threadId && current.projectId === action.projectId && current.root === action.root
    && current.providerProfileId === action.providerProfileId && JSON.stringify(current.preview) === JSON.stringify(action.preview))
}

/** Technical tool arguments are data, and never create an approval by themselves. */
export function isToolArgumentPreview(text: string): boolean {
  try {
    const parsed: unknown = JSON.parse(text)
    return Array.isArray(parsed) && parsed.length > 0 && parsed.every(value => value !== null && typeof value === "object" && !Array.isArray(value)
      && "tool" in value && typeof value.tool === "string" && "arguments" in value && value.arguments !== null && typeof value.arguments === "object" && !Array.isArray(value.arguments))
  } catch { return false }
}

export function chatApprovalDisplay(message: Message, action?: WebsiteAction) {
  const display = parseMessageDisplay(message)
  const plan = action ? websiteActionPlan(action) : message.pendingPlan || message.pending_plan || undefined
  if (action && ["completed", "failed", "cancelled", "interrupted"].includes(action.status)) {
    const sayText = action.status === "failed" ? action.kind === "preview" ? "The website preview did not start." : "The website action failed."
      : action.status === "completed" ? "The website action finished."
      : action.status === "cancelled" ? "The website action was cancelled." : "The website action was interrupted."
    return { sayText, showContent: [action.error, action.output].filter(Boolean).join("\n\n"), plan: undefined, unboundDetails: undefined }
  }
  if (plan?.diff?.trim() === display.showContent.trim()) return { ...display, showContent: "", plan, unboundDetails: undefined }
  const nativeApproval = message.role === "assistant" && /^msg-.+-assistant$/.test(message.id)
    && /^(Review the full details and say confirm to continue\.|Review the preview and say go ahead within eight seconds\.)$/.test(display.sayText)
    && isToolArgumentPreview(display.showContent)
  if (!plan && nativeApproval) return { sayText: "Saved action preview. Open Work to review its current status.", showContent: "", plan: undefined, unboundDetails: display.showContent }
  return { ...display, plan, unboundDetails: undefined }
}
