import { useId, useRef } from "react"
import { LayoutPanelTop, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Field, FieldLabel } from "@/components/ui/field"
import type { ExtensionPackage, ExtensionSurface } from "@/lib/extensions"

type Surfaces = NonNullable<ExtensionPackage["surfaces"]>

const toneLabels: Record<ExtensionSurface["tone"], string> = {
  neutral: "Neutral",
  cyan: "Cyan",
  amber: "Amber",
  coral: "Coral",
}

function nextId(surfaces: Surfaces): string {
  const used = new Set(surfaces.map(surface => surface.id))
  for (let index = 1; index < 100; index += 1) {
    const candidate = `surface-${index}`
    if (!used.has(candidate)) return candidate
  }
  return `surface-${Date.now()}`
}

export function ExtensionSurfaceEditor({ surfaces, onChange }: { surfaces?: Surfaces; onChange: (surfaces: Surfaces) => void }) {
  const id = useId()
  const nextRow = useRef(0)
  const rows = surfaces ?? []
  const addSurface = () => {
    const candidate = nextId(rows)
    nextRow.current += 1
    onChange([...rows, { id: candidate, slot: "workbench", kind: "status", title: "New surface", body: "Describe what this surface should keep visible.", tone: "neutral" }])
  }
  const updateSurface = (surfaceId: string, patch: Partial<ExtensionSurface>) => onChange(rows.map(surface => surface.id === surfaceId ? { ...surface, ...patch } : surface))

  return <section className="extension-surface-editor" aria-label="Declarative UI surfaces">
    <div className="extension-surface-heading">
      <div><h3>UI surfaces</h3><p className="market-footnote">Add a safe, declarative card FRIDAY can place in an approved workspace slot. Surfaces cannot run code or bypass review.</p></div>
      <span className="instrument-label">{rows.length} / 8</span>
    </div>
    {!rows.length && <div className="extension-surface-empty"><LayoutPanelTop size={16} aria-hidden="true" /><span>No surfaces yet. Add one to give this package a visible home inside FRIDAY.</span></div>}
    <div className="extension-surface-list">
      {rows.map((surface, index) => {
        const field = (name: string) => `${id}-${surface.id}-${name}`
        return <article className="extension-surface-row" key={surface.id}>
          <div className="extension-surface-row-heading"><div><span className="instrument-label">Surface {index + 1}</span><strong>{surface.title}</strong></div><Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove surface ${index + 1}`} onClick={() => onChange(rows.filter(candidate => candidate.id !== surface.id))}><Trash2 size={14} /></Button></div>
          <div className="extension-surface-fields">
            <Field><FieldLabel htmlFor={field("title")}>Title</FieldLabel><Input id={field("title")} value={surface.title} maxLength={80} onChange={event => updateSurface(surface.id, { title: event.target.value })} /></Field>
            <Field><FieldLabel htmlFor={field("id")}>Surface ID</FieldLabel><Input id={field("id")} value={surface.id} maxLength={64} spellCheck={false} onChange={event => updateSurface(surface.id, { id: event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })} /></Field>
            <Field><FieldLabel htmlFor={field("slot")}>Approved slot</FieldLabel><select id={field("slot")} value={surface.slot} onChange={event => updateSurface(surface.id, { slot: event.target.value as ExtensionSurface["slot"] })}><option value="workbench">Harness workbench</option><option value="notch">Command island details</option></select></Field>
            <Field><FieldLabel htmlFor={field("kind")}>Surface type</FieldLabel><select id={field("kind")} value={surface.kind} onChange={event => updateSurface(surface.id, { kind: event.target.value as ExtensionSurface["kind"] })}><option value="status">Status</option><option value="note">Note</option><option value="metric">Metric</option></select></Field>
            <Field><FieldLabel htmlFor={field("tone")}>Material tone</FieldLabel><select id={field("tone")} value={surface.tone} onChange={event => updateSurface(surface.id, { tone: event.target.value as ExtensionSurface["tone"] })}>{Object.entries(toneLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
          </div>
          <Field><FieldLabel htmlFor={field("body")}>Visible copy</FieldLabel><Textarea id={field("body")} rows={3} maxLength={600} value={surface.body} onChange={event => updateSurface(surface.id, { body: event.target.value })} /></Field>
          <div className="extension-surface-preview" data-tone={surface.tone}><span>{surface.kind}</span><strong>{surface.title || "Untitled surface"}</strong><p>{surface.body || "Your surface copy appears here."}</p></div>
        </article>
      })}
    </div>
    <Button type="button" size="sm" variant="outline" disabled={rows.length >= 8} onClick={addSurface}><Plus size={14} /> Add UI surface</Button>
  </section>
}
