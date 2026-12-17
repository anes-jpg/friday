import { useId, useRef, type ReactNode } from "react"
import { Upload, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { BrandIdentityStudy, IdentityMasterRole } from "@/lib/brand-board"
import type { IdentityStudyManifest, PreparedIdentityStudyImport } from "@/lib/brand-identity-study"
import { downloadBlob } from "@/lib/creative/archive"
import "@/styles/brand-identity-study.css"

const roleNames: Record<IdentityMasterRole, string> = { symbol: "Symbol", wordmark: "Wordmark", horizontalLockup: "Horizontal lockup" }

interface BrandIdentityStudyImportProps {
  name: string
  background?: string
  ownerKey: string
  study?: BrandIdentityStudy
  review?: Pick<PreparedIdentityStudyImport, "manifest" | "preview">
  disabled: boolean
  phase?: "reviewing" | "adopting"
  error?: string
  producedReview?: ReactNode
  onReview: (files: File[], ownerKey: string) => void
  onAdopt: () => void
  onCancel: () => void
  onRemove: () => void
}

/** A local review surface; choosing files never publishes an identity. */
export function BrandIdentityStudyImport({ name, background = "#ffffff", ownerKey, study, review, disabled, phase, error, producedReview, onReview, onAdopt, onCancel, onRemove }: BrandIdentityStudyImportProps) {
  const id = useId(), input = useRef<HTMLInputElement>(null), pickerOwner = useRef(ownerKey)
  const manifest = review?.manifest
  const preview = review?.preview || []
  const downloadManifest = () => {
    if (disabled || !name.trim()) return
    const template: IdentityStudyManifest = {
      format: "friday-identity-study", version: 1, name: name.trim(),
      rationale: "Replace with the design rationale for these masters.",
      provenance: { kind: "authored", source: "Replace with the author or generation source." },
      variants: { primary: { background, symbol: "symbol.svg", wordmark: "wordmark.svg", horizontalLockup: "horizontal-lockup.svg" } },
    }
    downloadBlob(new Blob([JSON.stringify(template, null, 2)], { type: "application/json" }), "identity-study.json")
  }
  return <section className="identity-study" aria-labelledby={`${id}-title`} aria-busy={Boolean(phase)}>
    <div className="identity-study-heading"><div><h4 id={`${id}-title`}>Original identity masters</h4><p>Bring a considered symbol, wordmark and lockup into every expression of this kit.</p></div><Button type="button" variant="outline" disabled={disabled || !name.trim()} onClick={() => { pickerOwner.current = ownerKey; input.current?.click() }}><Upload size={14} aria-hidden="true" />{study ? "Review replacement study" : "Review study files"}</Button></div>
    <input ref={input} className="sr-only" type="file" multiple accept=".json,.svg" aria-label="Choose identity-study manifest and SVG masters" disabled={disabled || !name.trim()} onClick={() => { pickerOwner.current = ownerKey }} onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ""; if (files.length) onReview(files, pickerOwner.current) }} />
    {producedReview}
    {!name.trim() && <p>Enter an identity name before reviewing a study.</p>}
    {!review && <p>Choose one JSON manifest and three outlined SVG masters, or six with reverse variants. The manifest name must match <strong dir="auto">{name.trim() || "your identity name"}</strong>. Each SVG needs outlined lettering and no embedded images.</p>}
    <details className="identity-study-instructions"><summary>Prepare study files</summary><div><p>Download a manifest for the current identity name. Replace its rationale and source, choose authored or generated provenance, and confirm the approved background. Save your outlined masters as symbol.svg, wordmark.svg and horizontal-lockup.svg, or update those filenames in the manifest.</p><p>For a reverse set, add a reverse object beside primary with a distinct approved background and three additional SVG filenames. Choose the manifest and all three or six SVGs together. The template includes no artwork.</p><Button type="button" variant="ghost" disabled={disabled || !name.trim()} onClick={downloadManifest}>Download manifest template</Button></div></details>
    {study && <div className="identity-study-current"><div><strong dir="auto">{study.name}</strong><span>Active in this identity kit · {study.provenance.kind === "generated" ? "Generated study" : "Authored study"}</span><p dir="auto">{study.provenance.source}</p></div><Button type="button" variant="ghost" disabled={disabled} onClick={onRemove}><X size={14} aria-hidden="true" />Remove study from draft</Button></div>}
    {phase && <div className="identity-study-actions"><p role="status">{phase === "reviewing" ? "Checking the manifest and opening every master…" : "Adding the reviewed masters to this draft…"}</p><Button type="button" variant="ghost" onClick={onCancel}>Cancel {phase === "reviewing" ? "review" : "adoption"}</Button></div>}
    {manifest && <div className="identity-study-review">
      <div className="identity-study-review-copy"><h5>Review before adoption</h5><p dir="auto">{manifest.rationale}</p><p dir="auto">{manifest.provenance.kind === "generated" ? "Generated" : "Authored"} · {manifest.provenance.source}</p></div>
      <div className="identity-study-masters">{preview.map(master => <figure key={`${master.variant}:${master.role}`}><img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="320" viewBox="0 0 800 320"><rect width="800" height="320" fill="${master.background}"/><image href="${master.dataUrl}" x="48" y="40" width="704" height="240" preserveAspectRatio="xMidYMid meet"/></svg>`)}`} alt={`${master.variant === "primary" ? "Primary" : "Reverse"} ${roleNames[master.role].toLowerCase()} on approved ${master.background} ground`} /><figcaption><strong>{roleNames[master.role]}</strong><span>{master.variant === "primary" ? "Primary" : "Reverse"} · {master.background.toUpperCase()}</span><small dir="auto">{master.file.name}</small></figcaption></figure>)}</div>
      <p>Adoption activates these master roles in the identity kit and keeps your original board logo. This changes the draft; review ownership and final artwork before saving for client work.</p>
      <div className="identity-study-actions"><Button type="button" variant="outline" disabled={disabled} onClick={onAdopt}>Adopt study for this draft</Button><Button type="button" variant="ghost" disabled={Boolean(phase)} onClick={onCancel}>Keep current identity</Button></div>
    </div>}
    {error && <p className="project-error" role="alert">{error}</p>}
    {study && !review && <p>Removing this study restores the original-logo or recipe fallback. Undo in the board toolbar restores the study.</p>}
  </section>
}
