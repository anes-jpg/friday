import { useEffect, useId, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import type { BrandKit } from "@/lib/brand-kit"
import { assertBrandGenerationReceiptCurrent, assertProducedBrandStudyCurrent, listProducedBrandStudies, loadProducedBrandStudy, readBrandGenerationReceipt, useBrandGenerationReceipts, type BrandGenerationReceipt, type ProducedBrandStudyCandidate } from "@/lib/brand-produced-study"

const labels: Record<BrandGenerationReceipt["status"], string> = {
  prepared: "Generation request prepared.", dispatched: "Generation request sent.", queued: "Generation is queued.",
  running: "Generation is running.", awaiting_confirmation: "Generation is waiting for confirmation in its conversation.",
  completed: "Generation returned. Check its recorded files before review.", failed: "Generation stopped with an error.",
  cancelled: "Generation was cancelled.", interrupted: "Generation was interrupted.",
}

/** Resolves the original run's files for the existing review; it never adopts. */
export function BrandProducedStudyReview({ projectId, value, ownerKey, disabled, onReview }: {
  projectId: string; value: BrandKit; ownerKey: string; disabled: boolean
  onReview: (files: (signal: AbortSignal) => Promise<File[]>, ownerKey: string, assertSourceCurrent: () => void) => void
}) {
  const receipt = useBrandGenerationReceipts(state => state.receipts[projectId])
  const [error, setError] = useState(""), [busy, setBusy] = useState(false)
  const [candidates, setCandidates] = useState<ProducedBrandStudyCandidate[]>([]), [selected, setSelected] = useState("")
  const [checked, setChecked] = useState(false)
  const id = useId(), alive = useRef(true), sequence = useRef(0)
  useEffect(() => {
    alive.current = true
    try { readBrandGenerationReceipt(projectId) } catch (failure) { setError(String(failure)) }
    return () => { alive.current = false; sequence.current++ }
  }, [projectId])
  useEffect(() => {
    sequence.current++; setBusy(false); setCandidates([]); setSelected(""); setChecked(false)
    if (receipt) {
      try { assertBrandGenerationReceiptCurrent(receipt, projectId, value); setError("") }
      catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
    }
  }, [receipt, projectId, ownerKey, value])
  if (!receipt && !error) return null
  const unavailable = !receipt?.runId || ["prepared", "dispatched", "failed", "cancelled", "interrupted"].includes(receipt.status) || Boolean(receipt.persistenceError)
  const inspect = async () => {
    if (disabled || busy || !receipt || unavailable) return
    const token = ++sequence.current
    setBusy(true); setError(""); setCandidates([]); setSelected(""); setChecked(false)
    try {
      assertBrandGenerationReceiptCurrent(receipt, projectId, value)
      const found = await listProducedBrandStudies(receipt)
      assertBrandGenerationReceiptCurrent(receipt, projectId, value)
      if (!alive.current || token !== sequence.current) return
      setCandidates(found); setSelected(found[0]?.manifestActionId || ""); setChecked(true)
    } catch (failure) {
      if (alive.current && token === sequence.current) setError(failure instanceof Error ? failure.message : String(failure))
    } finally { if (alive.current && token === sequence.current) setBusy(false) }
  }
  const review = () => {
    const candidate = candidates.find(item => item.manifestActionId === selected)
    if (!receipt || !candidate || disabled || busy) return
    const assertSourceCurrent = () => assertProducedBrandStudyCurrent(receipt, projectId, value)
    onReview(async signal => {
      signal.throwIfAborted()
      assertSourceCurrent()
      const files = await loadProducedBrandStudy(receipt, candidate)
      signal.throwIfAborted()
      assertSourceCurrent()
      return files
    }, ownerKey, assertSourceCurrent)
  }
  return <div className="identity-study-review" aria-labelledby={`${id}-title`} aria-busy={busy}>
    <div className="identity-study-review-copy"><h5 id={`${id}-title`}>Study from this generation</h5>
      {receipt && <p role="status">{labels[receipt.status]} Only files written by that run can be offered here.</p>}
      {receipt?.error && <p>{receipt.error}</p>}
      {receipt?.persistenceError && <p role="alert" className="project-error">{receipt.persistenceError}</p>}
      {checked && !candidates.length && <p>No recorded identity-study manifest was produced. You can still review a complete study with the file picker.</p>}
      {candidates.length > 0 && <label className="service-field">Produced study<select aria-label="Produced identity study" value={selected} disabled={disabled || busy} onChange={event => setSelected(event.target.value)}>{candidates.map(candidate => <option key={candidate.manifestActionId} value={candidate.manifestActionId}>{candidate.relativePath}</option>)}</select></label>}
    </div>
    <div className="identity-study-actions"><Button type="button" variant="outline" disabled={disabled || busy || unavailable} onClick={() => void inspect()}>{busy ? "Checking recorded files…" : "Check generated files"}</Button>
      {candidates.length > 0 && <Button type="button" variant="outline" disabled={disabled || busy || !selected} onClick={review}>Review produced study</Button>}</div>
    {error && <p className="project-error" role="alert">{error}</p>}
  </div>
}
