import { useId } from "react"
import { ChevronDown } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { BakeryPreflightReport } from "@/lib/bakery-kit"
import type { IdentityPreflightReport, IdentityReviewTarget } from "@/lib/brand-identity-preflight"

interface BrandQualityReviewProps {
  report?: IdentityPreflightReport | BakeryPreflightReport
  onLocate?: (target: IdentityReviewTarget) => void
  pending: string
  footnote: string
}

export function BrandQualityReview({ report, pending, footnote, onLocate }: BrandQualityReviewProps) {
  const id = useId()
  const counts = report?.counts
  const checks = report?.checks ?? []
  const ordered = onLocate ? [...checks].sort((first, second) => Number("targets" in second && Boolean(second.targets?.length)) - Number("targets" in first && Boolean(first.targets?.length))) : checks
  const label = !report ? "Incomplete" : report.status === "fail" ? "Changes needed" : report.status === "pass" ? "Checks clear" : "Review items"
  const summary = counts ? `${counts.pass} passed · ${counts.warn + ("unmeasured" in counts ? counts.unmeasured : 0)} to review · ${counts.fail} failed` : pending
  return <details className="identity-preflight">
    <summary>
      <strong>Live quality review</strong>
      <span className="identity-preflight-state">{label}<ChevronDown size={14} aria-hidden="true" /></span>
      <small>{summary}</small>
    </summary>
    {report && <ol className="identity-preflight-list">{ordered.map(check => {
      const details = check.details ?? []
      const targets = "targets" in check ? check.targets : undefined
      const list = details.length > 0 && <ul>{details.map((detail, index) => <li key={index}>{detail}</li>)}</ul>
      const evidence = check.evidence && <small>{check.evidence}</small>
      return <li key={check.id} data-check={check.id} data-status={check.status}>
        <div><strong>{check.title}</strong><span>{check.status === "warn" ? "Review" : check.status}</span></div>
        {targets?.length ? <>
          <ul className="identity-review-targets">{targets.map((target, index) => {
            const descriptionId = `${id}-${check.id}-${index}`
            return <li key={JSON.stringify([target.canvasId, target.elementId])}>
              <span id={descriptionId}><strong dir="auto">{target.label}</strong> {target.hint}</span>
              {onLocate && <Button size="sm" variant="outline" type="button" aria-describedby={descriptionId} onClick={() => onLocate(target)}>Show element</Button>}
            </li>
          })}</ul>
          <details><summary>Measurements and method</summary><p>{check.summary}</p>{list}{evidence}</details>
        </> : <>
          <p>{check.summary}</p>
          {check.id === "client-design-profile" && details.length > 4
            ? <details><summary>{details.length} profile details</summary>{list}</details>
            : list}
          {evidence}
        </>}
      </li>
    })}</ol>}
    <p className="identity-generator-footnote">{footnote}</p>
  </details>
}
