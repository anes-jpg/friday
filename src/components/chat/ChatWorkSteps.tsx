import { useId, useState, type ReactNode } from "react"
import { Check, ChevronDown, Circle, CircleAlert, CircleDot, CircleHelp, Clock3, ListChecks, Minus, Pause, ShieldAlert, X } from "lucide-react"
import { formatWorkStepDuration, summarizeWorkSteps, type ChatWorkStep, type ChatWorkStepStatus } from "@/lib/chat-work-steps"
import "@/styles/chat-work-steps.css"

export interface ChatWorkStepsProps {
  steps: readonly ChatWorkStep[]
  title?: string
  description?: string
  awaitingReview?: boolean
  compact?: boolean
  defaultOpen?: boolean
  children?: ReactNode
  className?: string
}

const statusLabels: Record<ChatWorkStepStatus, string> = {
  waiting: "Waiting", active: "In progress", review: "Review required", done: "Complete", failed: "Failed",
  skipped: "Skipped", refused: "Refused", cancelled: "Cancelled", interrupted: "Interrupted", unknown: "Unconfirmed",
}
const statusIcons = { waiting: Circle, active: CircleDot, review: Clock3, done: Check, failed: CircleAlert,
  skipped: Minus, refused: ShieldAlert, cancelled: X, interrupted: Pause, unknown: CircleHelp }
const riskLabels = { green: "Low risk", amber: "Review", red: "High risk" }

/**
 * Vertical markers/disclosure adapted from Agent Diagnostic Steps:
 * https://21st.dev/@michaelvereb/components/steps
 * Uses live FRIDAY records, with no demo timers, simulated progress, or execution controls.
 */
export function ChatWorkSteps({ steps, title = "Work steps", description, awaitingReview = false,
  compact = false, defaultOpen = true, children, className = "" }: ChatWorkStepsProps) {
  const [expanded, setExpanded] = useState(defaultOpen)
  const rowsId = useId()
  const summary = summarizeWorkSteps(steps, { awaitingReview })
  return <section className={`chat-work-steps ${className}`.trim()} data-state={summary.state} data-compact={compact || undefined} aria-label={title}>
    <div className="chat-work-steps-header">
      <button type="button" className="chat-work-steps-toggle" aria-label={`${expanded ? "Collapse" : "Expand"} ${title.toLocaleLowerCase()}`}
        aria-expanded={expanded} aria-controls={rowsId} onClick={() => setExpanded(value => !value)}>
        <span className="chat-work-steps-symbol" aria-hidden="true"><ListChecks size={16} /></span>
        <span className="chat-work-steps-heading"><strong>{title}</strong><span className="chat-work-steps-summary" role="status" aria-live="polite">{summary.label}</span></span>
        <ChevronDown size={16} aria-hidden="true" className="chat-work-steps-chevron" />
      </button>
      {children && <div className="chat-work-steps-actions">{children}</div>}
    </div>
    <div id={rowsId} hidden={!expanded}>
      {description && <p className="chat-work-steps-description">{description}</p>}
      {steps.length ? <ol className="chat-work-steps-list" aria-label={`${title} sequence`}>
        {steps.map((step, index) => {
          const status = awaitingReview && step.status === "active" ? "review" : step.status
          const Icon = statusIcons[status]
          const duration = formatWorkStepDuration(step.durationMs)
          return <li key={step.id} className="chat-work-step" data-status={status} aria-current={status === "active" ? "step" : undefined}>
            <span className="chat-work-step-marker" aria-hidden="true">{status === "waiting" ? index + 1 : <Icon size={14} />}</span>
            <div className="chat-work-step-content">
              <strong className="chat-work-step-label">{step.label}</strong>
              <div className="chat-work-step-meta"><span className="chat-work-step-status">{statusLabels[status]}</span>
                {duration !== undefined && <span className="chat-work-step-duration" title="Recorded duration">{duration}</span>}
                {step.tier && <span className="chat-work-step-risk" data-tier={step.tier}>{riskLabels[step.tier]}</span>}
              </div>
              {step.description && <p className="chat-work-step-description">{step.description}</p>}
            </div>
          </li>
        })}
      </ol> : <p className="chat-work-steps-empty">Steps will appear when a plan or tool action is recorded.</p>}
    </div>
  </section>
}
