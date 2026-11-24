import { useEffect, useMemo, useState } from "react"
import { ArrowRight, Check, Circle, History, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useWebsiteActions, websiteActionContext, type WebsiteAction, type ManagedWebsitePreview } from "@/lib/website-actions"
import { useWebsiteBuilder } from "@/lib/better-tstack"
import { useWebsitePagePlans, websitePlanApprovalIssue } from "@/lib/website-page-plan"
import { useDailyWork } from "@/lib/daily-work"
import type { WorkspaceProject } from "@/lib/projects"
import { websiteActionLabels, websiteEvidenceRevision, websiteReadiness } from "@/lib/website-readiness"
import "@/styles/website-readiness.css"

type Props = {
  project: WorkspaceProject
  preview: ManagedWebsitePreview
  locked?: boolean
  onAction: (kind: WebsiteAction["kind"]) => void
  onReviewPlan?: () => void
}
const timeLabel = (value?: number) => value === undefined ? "Time unavailable" : new Date(value).toLocaleString()

/** Step/count structure adapted from Watermelon's onboarding-checklist; native results own completion. */
export function WebsiteReadiness({ project, preview, locked = false, onAction, onReviewPlan }: Props) {
  const actions = useWebsiteActions(state => state.actions)
  const invalidations = useWebsiteActions(state => state.invalidations)
  const storageError = useWebsiteActions(state => state.storageError)
  const saveError = useWebsiteActions(state => state.saveError)
  const draft = useWebsiteBuilder(state => state.drafts.find(value => value.projectId === project.id))
  const scaffold = useWebsiteBuilder(state => state.runs.find(value => value.projectId === project.id))
  const builderError = useWebsiteBuilder(state => state.storageError || state.draftError)
  const plans = useWebsitePagePlans(state => state.plans)
  const plannerError = useWebsitePagePlans(state => state.storageError)
  const unsaved = useWebsitePagePlans(state => state.unsavedProjectIds)
  const sources = useDailyWork(state => state.captures)
  const sourcesError = useDailyWork(state => state.error)
  const sourcesReady = useDailyWork(state => state.ready)
  const [evidence, setEvidence] = useState<{ context: string; revision: string }>()
  const [error, setError] = useState<string | null>(null)
  const context = useMemo(() => websiteActionContext(project.id), [project.id, project.rootPath, draft, scaffold, builderError, plans, plannerError, unsaved, sources, sourcesError, sourcesReady, invalidations, saveError])
  useEffect(() => {
    let active = true
    if (context) void websiteEvidenceRevision(context).then(revision => { if (active) { setEvidence({ context, revision }); setError(null) } }).catch(() => { if (active) setError("Saved context could not be compared. Earlier results remain in history.") })
    return () => { active = false }
  }, [context])
  const contextRevision = evidence?.context === context ? evidence?.revision : undefined
  const contentIssue = builderError || plannerError || sourcesError || (unsaved.includes(project.id) ? "Save the page plan before reviewing it." : draft ? websitePlanApprovalIssue(plans.find(value => value.projectId === project.id), draft, sources) : "Save the website brief and review its pages.")
  const { steps, next } = websiteReadiness({ project, scaffold, actions, contextRevision, contentIssue, preview })
  const history = actions.filter(action => action.projectId === project.id)
  const completed = steps.filter(step => step.state === "recorded").length
  const invalidated = () => {
    setError(null)
    try { useWebsiteActions.getState().invalidate(project.id) }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
  }
  return <section className="website-readiness" aria-label="Saved website progress">
    <header className="website-readiness-heading"><div><span className="instrument-label">Your next steps</span><h4>Pick up where you left off.</h4><p>Keep the page plan and command results together.</p></div><span className="website-readiness-count" aria-label={`${completed} of ${steps.length} steps recorded`}>{completed}<span> / {steps.length}</span></span></header>
    <ol className="website-readiness-list">{steps.map((step, index) => <li key={step.id} data-state={step.state}>
      <span className="website-readiness-marker" aria-hidden="true">{step.state === "recorded" ? <Check size={14} /> : step.state === "active" ? <Circle size={14} /> : index + 1}</span>
      <div><div className="website-readiness-step-heading"><strong>{step.title}</strong><span>{step.label}</span></div><p>{step.detail}</p></div>
    </li>)}</ol>
    {next && <div className="website-readiness-next"><div><span className="instrument-label">Suggested next step</span><strong>{next.title}</strong></div>{next.action ? <Button type="button" variant="outline" disabled={locked || Boolean(storageError)} onClick={() => { if (next.action) onAction(next.action) }}>{next.title}<ArrowRight size={14} /></Button> : next.id === "content" && onReviewPlan ? <Button type="button" variant="outline" disabled={locked} onClick={onReviewPlan}>Review pages & copy<ArrowRight size={14} /></Button> : null}</div>}
    <div className="website-readiness-note"><p>Results describe each recorded run and saved plan. File edits made afterward are not verified. Mark changes here, then rerun checks and build before delivery.</p><Button type="button" variant="ghost" size="sm" disabled={locked || Boolean(storageError) || history.length === 0} onClick={invalidated}><RefreshCw size={14} />Files changed since these checks</Button></div>
    <details className="website-readiness-history"><summary><History size={14} />Saved attempts <span>{history.length}</span></summary>{history.length ? <ol>{history.map(action => <li key={action.requestId}><details><summary><span>{websiteActionLabels[action.kind]}</span><span>{action.status}</span><time>{timeLabel(action.observedAt)}</time></summary><p className="website-subtle">{action.contextRevision && action.contextRevision === contextRevision && action.scaffoldRequestId === scaffold?.requestId ? "Current saved context" : action.contextRevision ? "Earlier saved context" : "Recorded before context tracking"} · Request {action.requestId}</p><code>{action.root}</code>{action.command && <pre>{action.command}</pre>}{action.output && <pre>{action.output}</pre>}{action.error && <p className="project-error">{action.error}</p>}</details></li>)}</ol> : <p>No command attempts have been saved yet.</p>}<p className="website-subtle">Up to 30 recent attempts per project are kept here. Unresolved requests are retained; older native runs remain in Run history.</p></details>
    {(error || storageError || saveError) && <p role="alert" className="project-error">{error || storageError || saveError}</p>}
  </section>
}
