import { useId } from "react"
import { Download, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { downloadBlob } from "@/lib/creative/archive"
import { strToU8, zipSync } from "fflate"
import { buildDesignProfileDocuments, isDesignColor, type BrandDesignProfile, type DesignProfileSnapshot } from "@/lib/brand-design-profile"
import { BoardColorPicker } from "./BoardColorPicker"
import "@/styles/brand-design-profile.css"

type SectionKey = keyof Pick<BrandDesignProfile, "strategy" | "voice" | "logo" | "composition" | "imagery" | "website" | "store" | "production">
type Section = BrandDesignProfile[SectionKey]
type CollectionKey = "colors" | "typography" | "sources" | "unresolved"

const sections: Array<{ key: SectionKey; title: string; description: string }> = [
  { key: "strategy", title: "Strategy", description: "Positioning decisions that guide every channel." },
  { key: "voice", title: "Voice", description: "How the brand sounds, writes and translates." },
  { key: "logo", title: "Logo use", description: "Owner-confirmed rules for marks and lockups." },
  { key: "composition", title: "Composition", description: "Layout, spacing, shapes and motion direction." },
  { key: "imagery", title: "Imagery", description: "Subjects, visual direction and restrictions." },
  { key: "website", title: "Website", description: "Structure and interaction principles for web work." },
  { key: "store", title: "Store", description: "Catalog, product page and checkout guidance." },
  { key: "production", title: "Production", description: "Known print, digital and delivery constraints." },
]

const fields: Record<SectionKey, Array<{ key: string; label: string; rows: number; maxLength: number }>> = {
  strategy: [
    { key: "purpose", label: "Purpose", rows: 3, maxLength: 1200 },
    { key: "positioning", label: "Positioning", rows: 3, maxLength: 1200 },
    { key: "audience", label: "Audience", rows: 3, maxLength: 1200 },
    { key: "differentiation", label: "Differentiation", rows: 3, maxLength: 1200 },
  ],
  voice: [
    { key: "personality", label: "Personality", rows: 3, maxLength: 1200 },
    { key: "writing", label: "Writing style", rows: 3, maxLength: 1200 },
    { key: "terminology", label: "Terminology and translation", rows: 3, maxLength: 1200 },
  ],
  logo: [
    { key: "usage", label: "Approved usage", rows: 3, maxLength: 1200 },
    { key: "clearSpace", label: "Clear-space decision", rows: 2, maxLength: 800 },
    { key: "minimumSize", label: "Minimum-size decision", rows: 2, maxLength: 800 },
    { key: "restrictions", label: "Restrictions", rows: 3, maxLength: 1200 },
  ],
  composition: [
    { key: "layout", label: "Layout", rows: 3, maxLength: 1200 },
    { key: "spacing", label: "Spacing", rows: 2, maxLength: 800 },
    { key: "shapes", label: "Shapes and graphic language", rows: 3, maxLength: 1200 },
    { key: "motion", label: "Motion direction", rows: 2, maxLength: 800 },
  ],
  imagery: [
    { key: "direction", label: "Direction", rows: 3, maxLength: 1200 },
    { key: "subjects", label: "Subjects and framing", rows: 3, maxLength: 1200 },
    { key: "restrictions", label: "Restrictions", rows: 3, maxLength: 1200 },
  ],
  website: [
    { key: "structure", label: "Structure", rows: 3, maxLength: 1200 },
    { key: "interaction", label: "Interaction", rows: 3, maxLength: 1200 },
    { key: "accessibility", label: "Accessibility", rows: 3, maxLength: 1200 },
  ],
  store: [
    { key: "catalog", label: "Catalog", rows: 3, maxLength: 1200 },
    { key: "productPages", label: "Product pages", rows: 3, maxLength: 1200 },
    { key: "checkout", label: "Checkout", rows: 3, maxLength: 1200 },
  ],
  production: [
    { key: "print", label: "Print", rows: 3, maxLength: 1200 },
    { key: "digital", label: "Digital", rows: 3, maxLength: 1200 },
    { key: "delivery", label: "Delivery", rows: 3, maxLength: 1200 },
  ],
}

type ProfileProps = {
  projectId: string
  snapshot?: DesignProfileSnapshot
  value: BrandDesignProfile
  disabled?: boolean
  onChange: (profile: BrandDesignProfile) => boolean | void
}

function downloadProfile(snapshot: DesignProfileSnapshot, format: "bundle" | "markdown" | "json" | "html") {
  const docs = buildDesignProfileDocuments(snapshot)
  const contents: Record<Exclude<typeof format, "bundle">, { content: string; filename: string; mime: string }> = {
    markdown: { content: docs.markdown, filename: "DESIGN.md", mime: "text/markdown;charset=utf-8" },
    json: { content: docs.json, filename: "design-profile.json", mime: "application/json;charset=utf-8" },
    html: { content: docs.guidelinesHtml, filename: "guidelines.html", mime: "text/html;charset=utf-8" },
  }
  const stem = snapshot.brandName.trim() || "brand"
  if (format !== "bundle") {
    const file = contents[format]
    downloadBlob(new Blob([file.content], { type: file.mime }), `${stem}-${file.filename}`)
    return
  }
  const files: Record<string, Uint8Array> = {
    "DESIGN.md": strToU8(docs.markdown),
    "design-profile.json": strToU8(docs.json),
    "guidelines.html": strToU8(docs.guidelinesHtml),
  }
  downloadBlob(new Blob([zipSync(files, { level: 0 }).slice().buffer as ArrayBuffer], { type: "application/zip" }), `${stem}-design-profile.zip`)
}

function TextSection({ section, value, disabled, onChange }: { section: (typeof sections)[number]; value: Section; disabled: boolean; onChange: (next: Section) => void }) {
  return <details className="brand-profile-section" open>
    <summary><span><strong>{section.title}</strong><small>{section.description}</small></span><span aria-hidden="true">⌄</span></summary>
    <div className="brand-profile-section-fields">
      {fields[section.key].map(field => <label key={field.key}>{field.label}<Textarea rows={field.rows} maxLength={field.maxLength} value={String(value[field.key as keyof Section] || "")} onChange={event => onChange({ ...value, [field.key]: event.target.value })} disabled={disabled} dir="auto" placeholder="Add an owner-confirmed decision or leave blank for review…" /></label>)}
    </div>
  </details>
}

export function BrandDesignProfile({ projectId, snapshot, value: profile, disabled = false, onChange }: ProfileProps) {
  const hasIncompleteColor = profile.colors.some(({ value }) => value && !isDesignColor(value))
  const exportDisabled = disabled || !snapshot
  const update = (next: BrandDesignProfile) => !disabled && onChange(next) !== false
  const updateSection = (key: SectionKey, next: Section) => update({ ...profile, [key]: next })
  const updateCollection = (key: CollectionKey, index: number, patch: Record<string, string>) => {
    const next = profile[key].map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item) as BrandDesignProfile[CollectionKey]
    return update({ ...profile, [key]: next })
  }
  const addCollection = (key: CollectionKey) => {
    const blank = key === "colors" ? { role: "", value: "", usage: "" } : key === "typography" ? { role: "", family: "", weight: "", usage: "" } : key === "sources" ? { label: "", reference: "", note: "" } : { topic: "", question: "" }
    update({ ...profile, [key]: [...profile[key], blank] } as BrandDesignProfile)
  }
  const removeCollection = (key: CollectionKey, index: number) => update({ ...profile, [key]: profile[key].filter((_, itemIndex) => itemIndex !== index) } as BrandDesignProfile)

  return <section className="brand-design-profile" aria-label="Editable client design profile">
    <header className="brand-profile-header">
      <div><h3>Design profile</h3><p>Record the client’s design decisions. Leave open questions blank for review.</p></div>
      <div className="brand-profile-status"><strong>{!snapshot ? "Check profile" : snapshot.draft ? "Draft export" : snapshot.reviewedRevision === snapshot.brandRevision ? "Internally reviewed" : "Review needed"}</strong><small>Internal review is not client approval.</small></div>
    </header>
    <div className="brand-profile-actions">
      <Button type="button" variant="outline" disabled={exportDisabled} onClick={() => snapshot && downloadProfile(snapshot, "markdown")}><Download size={15}/>DESIGN.md</Button>
      <Button type="button" variant="outline" disabled={exportDisabled} onClick={() => snapshot && downloadProfile(snapshot, "json")}>Structured JSON</Button>
      <Button type="button" variant="outline" disabled={exportDisabled} onClick={() => snapshot && downloadProfile(snapshot, "html")}>Guidelines</Button>
      <Button type="button" variant="outline" disabled={exportDisabled} onClick={() => snapshot && downloadProfile(snapshot, "bundle")}>Export all files</Button>
    </div>
    <Tabs defaultValue={hasIncompleteColor ? "tokens" : "profile"} className="brand-profile-tabs">
      <TabsList aria-label="Design profile sections">
        <TabsTrigger value="profile">Core profile</TabsTrigger>
        <TabsTrigger value="tokens">Tokens</TabsTrigger>
        <TabsTrigger value="evidence">Evidence</TabsTrigger>
      </TabsList>
      <TabsContent value="profile" className="brand-profile-sections">
        {sections.map(section => <TextSection key={section.key} section={section} value={profile[section.key]} disabled={disabled} onChange={next => updateSection(section.key, next)} />)}
      </TabsContent>
      <TabsContent value="tokens" className="brand-profile-collections">
        <CollectionEditor title="Semantic colors" projectId={projectId} keyName="colors" rows={profile.colors} disabled={disabled} onAdd={() => addCollection("colors")} onRemove={index => removeCollection("colors", index)} onChange={(index, patch) => updateCollection("colors", index, patch)} />
        <CollectionEditor title="Typography roles" keyName="typography" rows={profile.typography} disabled={disabled} onAdd={() => addCollection("typography")} onRemove={index => removeCollection("typography", index)} onChange={(index, patch) => updateCollection("typography", index, patch)} />
      </TabsContent>
      <TabsContent value="evidence" className="brand-profile-collections">
        <CollectionEditor title="Sources and provenance" keyName="sources" rows={profile.sources} disabled={disabled} onAdd={() => addCollection("sources")} onRemove={index => removeCollection("sources", index)} onChange={(index, patch) => updateCollection("sources", index, patch)} />
        <CollectionEditor title="Unresolved decisions" keyName="unresolved" rows={profile.unresolved} disabled={disabled} onAdd={() => addCollection("unresolved")} onRemove={index => removeCollection("unresolved", index)} onChange={(index, patch) => updateCollection("unresolved", index, patch)} />
      </TabsContent>
    </Tabs>
  </section>
}

function CollectionEditor({ title, projectId, keyName, rows, disabled, onAdd, onRemove, onChange }: { title: string; projectId?: string; keyName: CollectionKey; rows: Array<Record<string, string>>; disabled: boolean; onAdd: () => void; onRemove: (index: number) => void; onChange: (index: number, patch: Record<string, string>) => boolean }) {
  const definitions: Record<CollectionKey, Array<{ key: string; label: string; maxLength: number }>> = {
    colors: [{ key: "role", label: "Role", maxLength: 120 }, { key: "value", label: "Value", maxLength: 7 }, { key: "usage", label: "Usage", maxLength: 600 }],
    typography: [{ key: "role", label: "Role", maxLength: 120 }, { key: "family", label: "Family", maxLength: 240 }, { key: "weight", label: "Weight", maxLength: 80 }, { key: "usage", label: "Usage", maxLength: 600 }],
    sources: [{ key: "label", label: "Label", maxLength: 180 }, { key: "reference", label: "Reference", maxLength: 600 }, { key: "note", label: "Note", maxLength: 600 }],
    unresolved: [{ key: "topic", label: "Topic", maxLength: 180 }, { key: "question", label: "Question", maxLength: 600 }],
  }
  return <section className="brand-profile-collection">
    <div className="brand-profile-collection-heading">
      <div><h4>{title}</h4><p>Keep entries short and source-backed.</p></div>
      <Button type="button" variant="ghost" size="sm" disabled={disabled || rows.length >= (keyName === "colors" ? 16 : keyName === "typography" ? 8 : 24)} onClick={onAdd}><Plus size={14}/>Add</Button>
    </div>
    {rows.length === 0 && <p className="service-hint">No entries yet. Add one when a client decision is confirmed.</p>}
    {rows.map((row, index) => <div className="brand-profile-collection-row" key={`${keyName}-${index}`}>
      <div className="brand-profile-collection-fields">
        {definitions[keyName].map(field => projectId && field.key === "value"
          ? <SemanticColor key={field.key} projectId={projectId} index={index} value={row.value} disabled={disabled} onChange={value => onChange(index, { value })} />
          : <label key={field.key}>{field.label}<Input maxLength={field.maxLength} value={row[field.key] || ""} onChange={event => onChange(index, { [field.key]: event.target.value })} disabled={disabled} dir="auto" placeholder="Unresolved until confirmed" /></label>)}
      </div>
      <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${title} entry ${index + 1}`} disabled={disabled} onClick={() => onRemove(index)}><Trash2 size={14}/></Button>
    </div>)}
  </section>
}

function SemanticColor({ projectId, index, value, disabled, onChange }: { projectId: string; index: number; value: string; disabled: boolean; onChange: (value: string) => boolean }) {
  const id = useId()
  const invalid = value !== "" && !isDesignColor(value)
  return <div className="min-w-0">
    <label htmlFor={id}>Value</label>
    <div className="brand-profile-color">
      <BoardColorPicker projectId={projectId} label={`Semantic color ${index + 1}`} value={value} disabled={disabled} onApply={onChange} />
      <Input id={id} value={value} onChange={event => onChange(event.target.value)} disabled={disabled} dir="ltr" maxLength={7}
        autoComplete="off" spellCheck={false} placeholder="#RRGGBB" aria-invalid={invalid} aria-describedby={invalid ? id + "-help" : undefined} />
    </div>
    {invalid && <p id={id + "-help"} className="brand-profile-color-help">Use # and six hex digits, or clear the field.</p>}
  </div>
}
