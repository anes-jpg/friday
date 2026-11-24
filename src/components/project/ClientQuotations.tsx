import { useEffect, useId, useMemo, useRef, useState } from "react"
import { Copy, Download, FileText, RefreshCw } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { copySharedText } from "@/lib/capture-input"
import { useClientAcquisition, type ClientLead } from "@/lib/client-acquisition"
import { clientQuotationMarkdown, downloadClientQuotation, previewClientQuotation, quotationLabels, quotationLanguages, useClientQuotations, type ClientQuotation, type QuotationLanguage, type QuotationPreview } from "@/lib/client-quotations"
import { downloadClientQuotationHtml } from "@/lib/client-quotation-print"
import { useProjects, type ProjectItem, type WorkspaceProject } from "@/lib/projects"
import { SERVICE_TAG, formatDzd, readService } from "@/lib/service-workspace"
import { recordFingerprint } from "@/lib/workspace-record"
import "@/styles/client-quotations.css"

export interface ClientQuotationsProps { project: WorkspaceProject; lead?: ClientLead; dirty?: boolean; disabled?: boolean; historyOnly?: boolean }
/** Separate owner keys prevent delayed results from changing another client's preview. */
export function ClientQuotations(props: ClientQuotationsProps) {
  return <ClientQuotationPanel key={`${props.project.id}:${props.historyOnly ? "history" : props.lead?.id ?? "new"}`} {...props} />
}
const scrollHints = { en: "Scroll the table to see quantities and prices.", fr: "Faites défiler le tableau pour voir les quantités et les prix.", ar: "مرّر الجدول للاطلاع على الكميات والأسعار." } as const
function QuotationContent({ quote, saved }: { quote: QuotationPreview | ClientQuotation; saved?: ClientQuotation }) {
  const labels = quotationLabels[quote.language], tableHelpId = useId()
  return <section className="client-quotation-preview" lang={quote.language} dir={quote.language === "ar" ? "rtl" : "ltr"} aria-label={saved ? "Prepared quotation preview" : "Quotation to prepare"}>
    <header><div><span className="client-caption">{saved ? labels.prepared : labels.title}</span><h4 dir="auto">{quote.title}</h4><p>{labels.client}: <bdi>{quote.clientName}</bdi></p></div>{saved && <Badge variant="neutral">{labels.prepared}</Badge>}</header>
    {saved && <p className="client-caption"><bdi dir="ltr">{new Date(saved.createdAt).toLocaleString()}</bdi></p>}
    <p className="client-caption">{labels.revision}: <bdi dir="ltr">{quote.serviceRevision} / {quote.serviceContentRevision}</bdi></p>
    {quote.customerText && <p className="client-caption">{labels.customer}: <bdi>{quote.customerText}</bdi></p>}
    {(quote.contactName || quote.email || quote.phone) && <p className="client-quotation-contact"><bdi>{quote.contactName}</bdi>{quote.email && <bdi dir="ltr">{quote.email}</bdi>}{quote.phone && <bdi dir="ltr">{quote.phone}</bdi>}</p>}
    <div className="client-quotation-table" role="region" aria-label={`${labels.title} ${labels.item}`} aria-describedby={tableHelpId} tabIndex={0}><Table><TableHeader><TableRow><TableHead scope="col">{labels.item}</TableHead><TableHead scope="col">{labels.quantity}</TableHead><TableHead scope="col">{labels.unit}</TableHead><TableHead scope="col">{labels.total}</TableHead></TableRow></TableHeader><TableBody>{quote.lines.map(line => <TableRow key={line.id}><TableCell dir="auto">{line.label}</TableCell><TableCell><bdi dir="ltr">{line.quantity}</bdi></TableCell><TableCell><bdi dir="ltr">{formatDzd(line.unitCentimes)}</bdi></TableCell><TableCell><bdi dir="ltr">{formatDzd(Number(BigInt(line.quantity) * BigInt(line.unitCentimes)))}</bdi></TableCell></TableRow>)}</TableBody></Table></div>
    <p id={tableHelpId} className="client-caption client-quotation-scroll-hint">{scrollHints[quote.language]}</p>
    <div className="client-quotation-total"><span>{labels.total}</span><strong><bdi dir="ltr">{formatDzd(quote.totalCentimes)}</bdi></strong></div>
    <div className="client-quotation-terms"><h5>{labels.terms}</h5><p dir="auto">{quote.terms || labels.missingTerms}</p></div>
    <p className="client-caption">{labels.note}</p>
  </section>
}
function ClientQuotationPanel({ project, lead, dirty = false, disabled = false, historyOnly = false }: ClientQuotationsProps) {
  const quotations = useClientQuotations(), items = useProjects(state => state.items), workspaceError = useProjects(state => state.loadError)
  const savedLead = useClientAcquisition(state => state.leads.find(value => value.id === lead?.id && value.projectId === project.id))
  const [source, setSource] = useState<ProjectItem | null>(null), [selectedId, setSelectedId] = useState("")
  const [language, setLanguage] = useState<QuotationLanguage>(() => quotationLanguages.includes(project.responseLanguage as QuotationLanguage) ? project.responseLanguage as QuotationLanguage : "fr")
  const [view, setView] = useState<"candidate" | "saved">(historyOnly ? "saved" : "candidate")
  const [working, setWorking] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("")
  const alive = useRef(true), running = useRef(false), fieldId = useId()
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => { void quotations.load(project.id) }, [project.id, quotations.load])
  const services = useMemo(() => items.filter(item => item.projectId === project.id && item.type === "task" && item.tag === SERVICE_TAG), [items, project.id])
  const records = useMemo(() => quotations.records.filter(record => record.projectId === project.id && (historyOnly || record.clientId === lead?.id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [quotations.records, project.id, lead?.id, historyOnly])
  const selected = records.find(record => record.id === selectedId) ?? (!selectedId ? records[0] : undefined)
  const currentSource = source ? services.find(item => item.id === source.id) : undefined
  const sourceChanged = Boolean(source && (!currentSource || recordFingerprint(currentSource) !== recordFingerprint(source)))
  const candidate = useMemo(() => {
    if (!source || !savedLead) return { quote: undefined, issue: "" }
    try { return { quote: previewClientQuotation(savedLead, source, language), issue: "" } }
    catch (failure) { return { quote: undefined, issue: failure instanceof Error ? failure.message : String(failure) } }
  }, [source, savedLead, language])
  const loading = quotations.loading.includes(project.id), busy = working || Boolean(lead && quotations.busy.includes(lead.id))
  const loadError = quotations.errors[project.id], issues = quotations.issues[project.id] ?? []
  const blocked = disabled || busy || loading || !quotations.loaded.includes(project.id) || Boolean(loadError || workspaceError || issues.length) || !savedLead || dirty || !lead || lead.revision < 1
  const perform = async (operation: () => Promise<void>) => {
    if (running.current) return
    running.current = true; setWorking(true); setError(""); setNotice("")
    try { await operation() } catch (failure) { if (alive.current) setError(failure instanceof Error ? failure.message : String(failure)) }
    finally { running.current = false; if (alive.current) setWorking(false) }
  }
  const chooseSource = (id: string) => {
    const item = services.find(value => value.id === id)
    if (item) { setSource(structuredClone(item)); setView("candidate"); setError(""); setNotice("") }
  }
  const prepare = () => {
    if (!lead || !source || blocked || sourceChanged || !candidate.quote) return
    void perform(async () => { const quote = await quotations.prepare(lead, source, language); if (alive.current) { setSelectedId(quote.id); setView("saved"); setNotice("Quotation prepared from the reviewed saved version. Your other drafts are retained.") } })
  }
  return <section className="client-quotations" aria-label={historyOnly ? "Project quotation history" : "Client quotations"}>
    <header className="client-quotation-heading"><div><h4>{historyOnly ? "Project quotation history" : "Quotations"}</h4><p className="client-caption">{historyOnly ? "Prepared versions remain available when a client or engagement is removed." : "Freeze a saved engagement's line items and terms for this client."}</p></div><Button variant="ghost" size="icon" aria-label="Reload quotation history" disabled={busy || loading} onClick={() => void quotations.load(project.id)}><RefreshCw /></Button></header>
    {(error || loadError || workspaceError) && <Alert variant="destructive"><AlertDescription>{error || loadError || workspaceError}</AlertDescription></Alert>}
    {issues.length > 0 && <Alert><AlertDescription>{issues.length} quotation record{issues.length === 1 ? "" : "s"} need recovery. Original data is preserved; readable prepared versions remain exportable. {issues[0]}</AlertDescription></Alert>}
    {notice && <p className="client-notice" role="status">{notice}</p>}
    {loading && <p className="client-caption" role="status">Loading quotation history…</p>}
    {!historyOnly && <FieldGroup className="client-field-grid"><Field><FieldLabel htmlFor={`${fieldId}-service`}>Saved engagement</FieldLabel><Select value={source?.id ?? ""} disabled={disabled || busy || loading || !savedLead} onValueChange={chooseSource}><SelectTrigger id={`${fieldId}-service`}><SelectValue placeholder="Choose a saved engagement" /></SelectTrigger><SelectContent><SelectGroup>{services.map(item => {
      let detail = "unreadable"
      try { const value = readService(item); detail = `r${value.revision} · ${value.client || "Customer text empty"}` } catch { /* Keep the original corrupt source available for review. */ }
      return <SelectItem key={item.id} value={item.id}>{item.title} · {detail}</SelectItem>
    })}</SelectGroup></SelectContent></Select><FieldDescription>{!savedLead ? "Save this client before preparing a quotation." : dirty ? "Save this client's edits before preparing a quotation." : !services.length ? "Save an engagement with labeled quotation items in Client services first." : "Choose the exact engagement; its customer text is shown for your review."}</FieldDescription></Field><Field><FieldLabel htmlFor={`${fieldId}-language`}>Quotation language</FieldLabel><Select value={language} disabled={disabled || busy} onValueChange={value => { setLanguage(value as QuotationLanguage); setView("candidate"); setNotice("") }}><SelectTrigger id={`${fieldId}-language`}><SelectValue /></SelectTrigger><SelectContent><SelectGroup><SelectItem value="en">English</SelectItem><SelectItem value="fr">Français</SelectItem><SelectItem value="ar">العربية</SelectItem></SelectGroup></SelectContent></Select><FieldDescription>Headings use this language. Entered client facts, item text and terms are preserved.</FieldDescription></Field></FieldGroup>}
    {!historyOnly && sourceChanged && <Alert><AlertDescription>The saved engagement changed or was removed. Review its latest version before preparing another quotation. {currentSource && <Button variant="outline" size="sm" disabled={busy} onClick={() => chooseSource(currentSource.id)}>Review latest engagement</Button>}</AlertDescription></Alert>}
    {!historyOnly && candidate.issue && view === "candidate" && <Alert variant="destructive"><AlertDescription>{candidate.issue}</AlertDescription></Alert>}
    {view === "candidate" && candidate.quote && <><QuotationContent quote={candidate.quote} /><div className="client-actions"><Button disabled={blocked || sourceChanged} onClick={prepare}><FileText data-icon="inline-start" />{busy ? "Preparing…" : "Prepare quotation"}</Button><p className="client-caption">The prepared version stays unchanged after later engagement edits.</p></div></>}
    {view === "saved" && selected && <><QuotationContent quote={selected} saved={selected} /><div className="client-actions"><Button variant="outline" disabled={busy} onClick={() => void perform(async () => { await copySharedText(clientQuotationMarkdown(selected)); if (alive.current) setNotice("Prepared quotation copied as Markdown.") })}><Copy data-icon="inline-start" />Copy Markdown</Button><Button variant="outline" disabled={busy} onClick={() => { try { downloadClientQuotation(selected); setError(""); setNotice("Prepared quotation downloaded as Markdown.") } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) } }}><Download data-icon="inline-start" />Download Markdown</Button><Button variant="outline" disabled={busy} onClick={() => { try { downloadClientQuotationHtml(selected); setError(""); setNotice("Printable quotation download requested. Open the saved HTML file in a browser and choose Print.") } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) } }}><FileText data-icon="inline-start" />Download printable HTML</Button>{!historyOnly && source && <Button variant="ghost" disabled={busy} onClick={() => { setView("candidate"); setNotice("") }}>Review engagement</Button>}</div></>}
    <section className="client-quotation-history" aria-label="Prepared quotations"><header><h5>Prepared quotations</h5><span className="client-caption">{records.length} saved version{records.length === 1 ? "" : "s"}</span></header>{records.length ? <ul>{records.map(quote => <li key={quote.id}><button type="button" disabled={busy} aria-pressed={view === "saved" && selected?.id === quote.id} onClick={() => { setSelectedId(quote.id); setView("saved"); setError(""); setNotice("") }}><span><strong dir="auto">{quote.title}</strong><small><bdi>{quote.clientName}</bdi> · <bdi dir="ltr">{quote.language} · r{quote.serviceRevision} · {new Date(quote.createdAt).toLocaleString()}</bdi></small></span><bdi dir="ltr">{formatDzd(quote.totalCentimes)}</bdi></button></li>)}</ul> : !loading && <Empty><EmptyHeader><EmptyTitle>No prepared quotations yet</EmptyTitle><EmptyDescription>{historyOnly ? "Prepared quotations from this project's clients will appear here." : "Choose a saved engagement, review its line items, then prepare a quotation for this client."}</EmptyDescription></EmptyHeader></Empty>}</section>
  </section>
}
