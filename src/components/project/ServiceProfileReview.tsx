import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { brandRecord, readBrand } from "@/lib/brand-kit"
import { useProjects, type ProjectItem, type WorkspaceProject } from "@/lib/projects"
import { recordFingerprint } from "@/lib/workspace-record"
import { serviceProfileRulesForProject } from "@/lib/service-readiness"
import { assessServiceProfileReviews, SERVICE_PROFILE_REVIEW_LIMIT } from "@/lib/service-profile-review"
import { readService, recordServiceProfileReview, serviceMaterial, type ServiceDraft } from "@/lib/service-workspace"

const outcomes = {
  "meets-rule": "Meets recorded rule",
  "needs-change": "Needs changes",
  "not-reviewed": "Not reviewed",
} as const

export function ServiceProfileReview({ project, draft, item, dirty, busy, onRun, onNotice }: {
  project: WorkspaceProject
  draft: ServiceDraft
  item?: ProjectItem
  dirty: boolean
  busy: boolean
  onRun: (operation: (saved: ProjectItem) => Promise<ServiceDraft | void>) => Promise<boolean>
  onNotice: (notice: string) => void
}) {
  useProjects(state => state.items)
  const rules = serviceProfileRulesForProject(project.id, draft.workflow)
  const targets = [
    ...draft.deliverables.filter(value => value.text.trim()).map(value => ({ kind: "deliverable" as const, id: value.id, name: value.name })),
    ...draft.files.map(value => ({ kind: "file" as const, id: value.id, name: value.path })),
  ]
  const [ruleId, setRuleId] = useState("")
  const [targetKey, setTargetKey] = useState("")
  const [inspectedContext, setInspectedContext] = useState("")
  const [outcome, setOutcome] = useState<keyof typeof outcomes>("not-reviewed")
  const [reviewer, setReviewer] = useState("")
  const [observation, setObservation] = useState("")
  const [evidence, setEvidence] = useState("")
  const selectedRule = rules.find(value => value.id === ruleId)
  const selectedTarget = targets.find(value => `${value.kind}:${value.id}` === targetKey)
  const selectedText = selectedTarget?.kind === "deliverable" ? draft.deliverables.find(value => value.id === selectedTarget.id)?.text : undefined
  const savedBrand = brandRecord(project.id)
  const brand = savedBrand ? readBrand(savedBrand) : undefined
  const comparisonContext = JSON.stringify([savedBrand ? recordFingerprint(savedBrand) : null, draft.contentRevision, serviceMaterial(draft)])
  const comparisonChanged = Boolean(selectedRule && selectedTarget && inspectedContext !== comparisonContext)
  const reviews = assessServiceProfileReviews(project, draft)
  const conclusive = outcome !== "not-reviewed"
  const reviewed = Boolean(brand && brand.reviewedRevision === brand.revision)
  const canSave = Boolean(item && !dirty && !busy && selectedRule?.status === "recorded" && selectedTarget
    && (!conclusive || (reviewed && reviewer.trim() && observation.trim() && evidence.trim()))
    && !comparisonChanged && reviews.length < SERVICE_PROFILE_REVIEW_LIMIT)

  const save = async () => {
    if (!canSave || !savedBrand || !selectedRule || !selectedTarget || !item) return
    const expectedBrand = recordFingerprint(savedBrand)
    const expectedItem = recordFingerprint(item)
    const submitted = { requirementId: selectedRule.id, target: { kind: selectedTarget.kind, id: selectedTarget.id }, outcome, reviewer, observation, evidence }
    const saved = await onRun(async current => {
      const currentBrand = brandRecord(project.id)
      if (!currentBrand || recordFingerprint(currentBrand) !== expectedBrand || recordFingerprint(current) !== expectedItem
        || readService(current).contentRevision !== draft.contentRevision) {
        throw new Error("The saved brand or deliverable changed before review. Review the current rule and output, then try again.")
      }
      return recordServiceProfileReview(project, current, submitted)
    })
    if (saved) {
      setObservation(value => value === submitted.observation ? "" : value)
      setEvidence(value => value === submitted.evidence ? "" : value)
      onNotice("Manual brand review saved against the rule, deliverable and revisions you reviewed.")
    }
  }

  return <section className="service-delivery-section service-profile-review" aria-labelledby="service-profile-review-title">
    <header>
      <h5 id="service-profile-review-title">Brand conformance review</h5>
      <p>Compare an actual deliverable with one saved profile rule. Record your observation and evidence; FRIDAY does not assess visual quality or infer client approval.</p>
    </header>
    <div className="service-field-grid">
      <label>Saved profile rule<select value={ruleId} onChange={event => { setRuleId(event.target.value); setInspectedContext(comparisonContext) }}>
        <option value="">Choose a rule…</option>
        {rules.map(rule => <option key={rule.id} value={rule.id} disabled={rule.status !== "recorded"}>{rule.label}{rule.status !== "recorded" ? " · Open" : ""}</option>)}
      </select></label>
      <label>Deliverable to review<select value={targetKey} onChange={event => { setTargetKey(event.target.value); setInspectedContext(comparisonContext) }}>
        <option value="">Choose saved work…</option>
        {targets.map(target => <option key={target.id} value={`${target.kind}:${target.id}`}>{target.kind === "file" ? "Attachment" : "Text"} · {target.name}</option>)}
      </select></label>
    </div>
    {selectedRule && <div className="service-profile-rule"><strong>{selectedRule.label}</strong><p dir="auto">{selectedRule.value || "This rule is open. Save a profile decision in BrandKit before reviewing it."}</p></div>}
    {selectedText && <details className="service-profile-rule"><summary>Inspect selected deliverable text</summary><p dir="auto">{selectedText}</p></details>}
    {comparisonChanged && <>
      <p className="service-hint" role="status">The saved brand or deliverable changed. Inspect the current rule and work before continuing; your notes are retained.</p>
      <Button variant="outline" disabled={dirty || busy} onClick={() => { setInspectedContext(comparisonContext); setOutcome("not-reviewed") }}>Use current rule and deliverable</Button>
    </>}
    <div className="service-field-grid">
      <label>Review outcome<select value={outcome} onChange={event => setOutcome(event.target.value as keyof typeof outcomes)}>{Object.entries(outcomes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label>Reviewer<Input maxLength={160} value={reviewer} onChange={event => setReviewer(event.target.value)} dir="auto"/></label>
    </div>
    <label>What you observed<Textarea rows={3} maxLength={4000} value={observation} onChange={event => setObservation(event.target.value)} dir="auto" placeholder="Describe how the chosen deliverable follows or differs from this rule…"/></label>
    <label>Review evidence or reference<Textarea rows={2} maxLength={4000} value={evidence} onChange={event => setEvidence(event.target.value)} dir="auto" placeholder="Screenshot filename, page and viewport, quoted passage, or other review reference…"/></label>
    <Button variant="outline" disabled={!canSave} onClick={() => void save()}>Save manual brand review</Button>
    {dirty && <p className="service-hint">Save the engagement first, then compare its saved deliverable with the rule.</p>}
    {!targets.length && <p className="service-hint">Add deliverable text or attach the work in this delivery pack to start a review.</p>}
    {conclusive && !reviewed && <p className="service-hint">Complete internal review of the current BrandKit revision before recording a conclusive result.</p>}
    {reviews.length >= SERVICE_PROFILE_REVIEW_LIMIT && <p className="service-hint">This engagement has reached its {SERVICE_PROFILE_REVIEW_LIMIT}-review limit.</p>}
    <div className="service-check-results service-profile-review-history">
      {reviews.slice().reverse().map(review => <details key={review.id} data-current={review.current} data-result={review.outcome}>
        <summary><strong>{review.requirement.label} · {review.target.name}</strong><span>{review.current ? outcomes[review.outcome] : `Out of date · ${outcomes[review.outcome]}`}</span></summary>
        <p>Manual · {review.reviewer || "Reviewer not recorded"} · content r{review.contentRevision} · brand r{review.brandRevision} · {new Date(review.reviewedAt).toLocaleString()}</p>
        {!review.current && <ul>{review.staleReasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
        <p className="service-profile-rule" dir="auto">{review.requirement.value}</p>
        <p dir="auto">{review.observation || "No observation recorded."}</p>
        <p dir="auto">Evidence: {review.evidence || "Not recorded"}</p>
      </details>)}
    </div>
    {!reviews.length && <p className="service-hint">No manual brand reviews recorded. Saved profile coverage does not establish conformance.</p>}
  </section>
}
