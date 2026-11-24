import { useEffect, useMemo, useRef, useState } from "react"
import { ArrowUpRight, Check, Copy, Download, Plus, RefreshCw } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { WorkspaceCard, WorkspaceCardContent, WorkspaceCardFooter, WorkspaceCardHeader } from "@/components/workbench/WorkspaceCard"
import { copySharedText } from "@/lib/capture-input"
import { useDailyWork } from "@/lib/daily-work"
import { useProjects, type WorkspaceProject } from "@/lib/projects"
import { cn } from "@/lib/utils"
import { clientDraftRequest, clientProjectSources, clientStageLabels, clientStages, createClientDrafts, deliverySteps, newClientLead, safeClientUrl, saveClientFollowUp, useClientAcquisition, validClientDate, type ClientLead } from "@/lib/client-acquisition"
import { followUpCalendarDay } from "@/lib/client-follow-ups"
import { OutreachDraftCard } from "./OutreachDraftCard"
import { ClientQuotations } from "./ClientQuotations"
import "@/styles/client-acquisition.css"

export interface ClientAcquisitionProps {
  project: WorkspaceProject
  onAsk?: (text: string, sourceIds: string[], projectId: string) => void
  onOpenPreview?: (projectId: string) => void
  initialClientId?: string
}

function downloadDraft(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }))
  const anchor = document.createElement("a")
  anchor.href = url; anchor.download = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").slice(0, 120)
  document.body.append(anchor); anchor.click(); anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function describeLead(lead: ClientLead): string {
  return [lead.name, `Stage: ${clientStageLabels[lead.stage]}`, `Contact: ${lead.contactName} ${lead.email} ${lead.phone}`,
    `Website: ${lead.website}`, `Goal: ${lead.opportunity}`, `Scope: ${lead.scope}`, `Budget: ${lead.budget}`,
    `Timeline: ${lead.timeline}`, `Next: ${lead.followUpDate} ${lead.nextAction}`, `Preview: ${lead.previewUrl}`,
    `Sources: ${lead.sourceIds.join(", ")}`, `Website project: ${lead.websiteProjectId}`,
    ...deliverySteps.map(step => `${step.label}: ${lead.delivery[step.key] ? "yes" : "no"}`),
    `Proposal:\n${lead.proposal}`, `Outreach:\n${lead.outreach}`].join("\n\n")
}

/** A project key prevents in-flight work from replacing the newly selected project's editor. */
export function ClientAcquisition(props: ClientAcquisitionProps) {
  return <ClientAcquisitionProject key={props.project.id} {...props} />
}
function ClientAcquisitionProject({ project, onAsk, onOpenPreview, initialClientId }: ClientAcquisitionProps) {
  const clients = useClientAcquisition()
  const captures = useDailyWork(state => state.captures)
  const timezone = useDailyWork(state => state.preferences.timezone)
  const items = useProjects(state => state.items)
  const projects = useProjects(state => state.projects)
  const [selected, setSelected] = useState(initialClientId || "")
  const appliedSelection = useRef<string | undefined>(undefined)
  const [query, setQuery] = useState("")
  const [stage, setStage] = useState("all")
  const [tab, setTab] = useState("brief")
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState("")
  const [confirm, setConfirm] = useState<"regenerate" | "discard" | "compare" | null>(null)
  const [quotationHistory, setQuotationHistory] = useState(false)
  const alive = useRef(true), running = useRef(false)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const sources = useMemo(() => clientProjectSources(project.id, captures, items), [project.id, captures, items])
  const projectLeads = useMemo(() => {
    const combined = new Map(clients.leads.filter(lead => lead.projectId === project.id).map(lead => [lead.id, lead]))
    for (const draft of clients.drafts) if (draft.projectId === project.id) combined.set(draft.id, draft)
    return [...combined.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }, [clients.leads, clients.drafts, project.id])
  const lead = projectLeads.find(item => item.id === selected) ?? (!selected ? projectLeads[0] : undefined)
  const editor = useRef({ projectId: project.id, clientId: lead?.id ?? selected, initialClientId, generation: 0 })
  if (editor.current.projectId !== project.id || editor.current.clientId !== (lead?.id ?? selected) || editor.current.initialClientId !== initialClientId) {
    editor.current = { projectId: project.id, clientId: lead?.id ?? selected, initialClientId, generation: editor.current.generation + 1 }
  }
  const saved = clients.leads.find(item => item.id === lead?.id && item.projectId === project.id)
  const dirty = Boolean(lead && (!saved || JSON.stringify(lead) !== JSON.stringify(saved)))
  const conflict = Boolean(lead && saved && lead.revision !== saved.revision)
  const busy = working || Boolean(lead && clients.busy.includes(lead.id))
  const visible = projectLeads.filter(item => (stage === "all" || item.stage === stage) && `${item.name} ${item.email} ${item.nextAction}`.toLowerCase().includes(query.toLowerCase()))
  const missingSources = lead?.sourceIds.filter(id => !sources.some(source => source.id === id)) ?? []
  const followUp = items.find(item => item.id === `client-follow-up-${lead?.id}` && item.projectId === project.id && item.type === "task" && item.tag === "client-follow-up")
  const calendar = (() => { try { return { day: followUpCalendarDay(timezone), error: "" } } catch { return { day: "", error: "The saved timezone is invalid. Review Daily work settings before relying on follow-up dates." } } })()
  const followUpSummary = (value: ClientLead) => {
    const task = items.find(item => item.id === `client-follow-up-${value.id}` && item.projectId === project.id && item.type === "task" && item.tag === "client-follow-up")
    const savedLead = clients.leads.find(item => item.id === value.id && item.projectId === project.id)
    const date = task?.dueDate ?? savedLead?.followUpDate ?? value.followUpDate
    if (!date) return null
    const label = task?.status === "done" ? "Follow-up completed" : !validClientDate(date) ? "Invalid follow-up date" : !savedLead ? "Draft follow-up" : calendar.day && date <= calendar.day ? "Follow-up due" : "Follow up"
    return <small>{label} · <bdi>{date}</bdi></small>
  }
  useEffect(() => { void clients.load(project.id) }, [project.id, clients.load])
  useEffect(() => {
    if (!initialClientId || appliedSelection.current === initialClientId) return
    const requested = projectLeads.find(item => item.id === initialClientId && item.projectId === project.id)
    if (requested) { setSelected(requested.id); setStage("all"); setQuery(""); setTab("brief"); setError(null); setNotice(""); appliedSelection.current = initialClientId }
    else if (clients.loaded.includes(project.id) && !clients.errors[project.id]) {
      setSelected(initialClientId); setError("This client is no longer available in the originating project."); setNotice(""); appliedSelection.current = initialClientId
    }
  }, [initialClientId, project.id, projectLeads, clients.loaded, clients.errors])
  useEffect(() => {
    if (!clients.draftError) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = "" }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [clients.draftError])
  const action = async (operation: () => Promise<string>) => {
    if (running.current) return
    const origin = editor.current
    const ownsEditor = () => alive.current && editor.current.generation === origin.generation && editor.current.projectId === origin.projectId && editor.current.clientId === origin.clientId
    running.current = true
    setWorking(true); setError(null); setNotice("")
    try { const message = await operation(); if (ownsEditor()) setNotice(message) }
    catch (failure) { if (ownsEditor()) setError(failure instanceof Error ? failure.message : String(failure)) }
    finally { running.current = false; if (alive.current) setWorking(false) }
  }
  const change = (patch: Partial<ClientLead>) => {
    if (!lead || busy) return
    try { clients.draft({ ...lead, ...patch }); setSelected(lead.id); setNotice("") }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
  }
  const start = (seed: boolean) => {
    try {
      const draft = newClientLead(project, seed ? captures : [])
      const previous = seed && draft.sourceIds.length ? projectLeads.find(item => item.sourceIds.includes(draft.sourceIds[0]) && item.websiteProjectId === draft.websiteProjectId) : undefined
      if (previous) { setSelected(previous.id); setNotice("Opened the lead already linked to this business research."); return }
      clients.draft(seed ? draft : { ...draft, name: "", websiteProjectId: "" })
      setSelected(draft.id); setTab("brief"); setError(null); setNotice("")
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
  }
  const generate = () => {
    if (!lead) return
    try { change(createClientDrafts(lead, sources)); setTab("drafts"); setNotice("Drafts prepared from your scope and selected research. Review the wording before using them.") }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
    setConfirm(null)
  }
  const textField = (key: "name" | "contactName" | "email" | "phone" | "website" | "budget" | "timeline" | "previewUrl" | "nextAction" | "followUpDate", label: string, max: number, type = "text") => <Field key={key}>
    <FieldLabel htmlFor={`client-${key}`}>{label}</FieldLabel>
    <Input id={`client-${key}`} type={type} maxLength={max} value={lead?.[key] || ""} disabled={busy} onChange={event => change({ [key]: event.target.value })} />
  </Field>
  return <section className="client-acquisition" aria-label={`Client acquisition for ${project.name}`}>
    <header className="client-heading"><div><h3>Client acquisition</h3><p>From saved research to a proposal, follow-up and handover.</p></div><div className="client-actions">
      <Button variant="outline" disabled={busy} onClick={() => start(true)}>Use project research</Button>
      <Button variant="outline" disabled={busy} onClick={() => start(false)}><Plus data-icon="inline-start" />Add lead</Button>
      <Button variant="outline" disabled={busy} onClick={() => setQuotationHistory(true)}>Quotation history</Button>
      <Button variant="ghost" size="icon" aria-label="Reload client records" disabled={busy} onClick={() => void clients.load(project.id)}><RefreshCw /></Button>
    </div></header>
    {(error || clients.errors[project.id] || clients.draftError || calendar.error) && <Alert variant="destructive"><AlertDescription>{error || clients.errors[project.id] || clients.draftError || calendar.error}</AlertDescription></Alert>}
    {notice && <p className="client-notice" role="status">{notice}</p>}
    <div className="client-layout">
      <aside className="client-list" aria-label="Client leads"><FieldGroup className="client-fields">
        <Field><FieldLabel htmlFor="client-search">Find a lead</FieldLabel><Input id="client-search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Business or next action" /></Field>
        <Field><FieldLabel htmlFor="client-filter">Filter stage</FieldLabel><Select value={stage} onValueChange={setStage}><SelectTrigger id="client-filter"><SelectValue /></SelectTrigger><SelectContent><SelectGroup><SelectItem value="all">All stages</SelectItem>{clientStages.map(value => <SelectItem key={value} value={value}>{clientStageLabels[value]}</SelectItem>)}</SelectGroup></SelectContent></Select></Field>
      </FieldGroup><p className="client-caption">{projectLeads.length} lead{projectLeads.length === 1 ? "" : "s"} in this project</p>
        <ul>{visible.map(item => <li key={item.id}><button type="button" disabled={busy} aria-pressed={lead?.id === item.id} onClick={() => { setSelected(item.id); setError(null); setNotice("") }}>
          <strong>{item.name || "Untitled lead"}</strong><span>{clientStageLabels[item.stage]}{clients.drafts.some(draft => draft.id === item.id) ? " · Draft edits" : ""}</span>
          {followUpSummary(item)}
        </button></li>)}</ul>
        {!visible.length && <p className="client-caption">{projectLeads.length ? "No leads match this filter." : clients.loaded.includes(project.id) ? "Add a lead or use this project's saved business research." : "Loading client records…"}</p>}
      </aside>
      {lead ? <WorkspaceCard className="client-editor"><WorkspaceCardHeader><div className="client-editor-heading"><div><h3>{lead.name || "New lead"}</h3><p>{dirty ? "Draft edits retained on this device" : `Saved · ${new Date(lead.updatedAt).toLocaleString()}`}</p></div><Badge variant="neutral">{clientStageLabels[lead.stage]}</Badge></div></WorkspaceCardHeader>
        <WorkspaceCardContent><Tabs value={tab} onValueChange={setTab} className="client-tabs"><TabsList aria-label="Client record sections"><TabsTrigger value="brief">Brief & sources</TabsTrigger><TabsTrigger value="drafts">Drafts</TabsTrigger><TabsTrigger value="delivery">Follow-up & delivery</TabsTrigger><TabsTrigger value="quotations">Quotations</TabsTrigger></TabsList>
          <TabsContent value="quotations"><ClientQuotations project={project} lead={lead} dirty={dirty || conflict} disabled={busy} /></TabsContent>
          <TabsContent value="brief"><FieldGroup className="client-fields">
            {textField("name", "Business name", 160)}
            <Field><FieldLabel htmlFor="client-stage">Stage</FieldLabel><Select value={lead.stage} disabled={busy} onValueChange={value => change({ stage: value as ClientLead["stage"] })}><SelectTrigger id="client-stage"><SelectValue /></SelectTrigger><SelectContent><SelectGroup>{clientStages.map(value => <SelectItem key={value} value={value}>{clientStageLabels[value]}</SelectItem>)}</SelectGroup></SelectContent></Select><FieldDescription>Record what actually happened; sharing a draft here does not contact the client.</FieldDescription></Field>
            <FieldGroup className="client-field-grid">{textField("contactName", "Contact name (if known)", 160)}{textField("email", "Email from a verified source", 320, "email")}{textField("phone", "Phone from a verified source", 100, "tel")}{textField("website", "Current website", 2000, "url")}</FieldGroup>
            <Field><FieldLabel htmlFor="client-opportunity">Client goal or opportunity</FieldLabel><Textarea id="client-opportunity" value={lead.opportunity} rows={3} maxLength={8000} disabled={busy} onChange={event => change({ opportunity: event.target.value })} placeholder="What the client needs, and what still needs confirming" /></Field>
            <Field><FieldLabel htmlFor="client-scope">Proposed work</FieldLabel><Textarea id="client-scope" value={lead.scope} rows={4} maxLength={8000} disabled={busy} onChange={event => change({ scope: event.target.value })} placeholder="List the pages, content and services you are offering" /></Field>
            <FieldGroup className="client-field-grid">{textField("budget", "Proposed price (optional)", 160)}{textField("timeline", "Proposed timeline (optional)", 160)}</FieldGroup>
            <FieldSet><FieldLegend>Saved research</FieldLegend><FieldDescription>Select evidence for this business. Source text is preserved in the proposal for review.</FieldDescription>
              {sources.length ? sources.map(source => <Field key={source.id} orientation="horizontal"><Checkbox id={`client-source-${source.id}`} checked={lead.sourceIds.includes(source.id)} disabled={busy} onCheckedChange={checked => change({ sourceIds: checked ? [...new Set([...lead.sourceIds, source.id])] : lead.sourceIds.filter(id => id !== source.id) })} /><div className="client-source"><FieldLabel htmlFor={`client-source-${source.id}`}>{source.title}</FieldLabel><details><summary>Read saved evidence</summary><p>{source.text.slice(0, 8000)}{source.text.length > 8000 ? "\n[Open the original saved source for the full text.]" : ""}</p>{source.url && safeClientUrl(source.url) && <a href={source.url} target="_blank" rel="noopener noreferrer">Open source <ArrowUpRight size={12} /></a>}</details></div></Field>) : <p className="client-caption">Capture research or save a note in this project first.</p>}
              {missingSources.map(id => <Field key={id} orientation="horizontal"><Checkbox id={`client-missing-${id}`} checked disabled={busy} onCheckedChange={() => change({ sourceIds: lead.sourceIds.filter(value => value !== id) })} /><FieldLabel htmlFor={`client-missing-${id}`}>Unavailable source · uncheck to remove ({id})</FieldLabel></Field>)}
            </FieldSet>
          </FieldGroup></TabsContent>
          <TabsContent value="drafts"><div className="client-draft-actions"><Button variant="outline" disabled={busy} onClick={() => lead.proposal || lead.outreach ? setConfirm("regenerate") : generate()}>Create proposal & outreach drafts</Button><p className="client-caption">These drafts remain local until you copy, download or choose a separate action.</p></div>
            <FieldGroup className="client-fields">{(["proposal", "outreach"] as const).map(kind => kind === "outreach" ? <OutreachDraftCard key={kind} name={lead.name} recipient={lead.email} text={lead.outreach} disabled={busy} onChange={change} actions={<><Button variant="ghost" size="sm" disabled={busy || !lead.outreach} onClick={() => void action(async () => { await copySharedText(lead.outreach); return "Draft copied." })}><Copy data-icon="inline-start" />Copy draft</Button><Button variant="ghost" size="sm" disabled={busy || !lead.outreach} onClick={() => downloadDraft(lead.outreach, `${lead.name || "Client"}-outreach.md`)}><Download data-icon="inline-start" />Download draft</Button>{onAsk && <Button variant="ghost" size="sm" disabled={busy || !lead.outreach || missingSources.length > 0} onClick={() => onAsk(clientDraftRequest(lead, "outreach"), [...lead.sourceIds], project.id)}>Refine with FRIDAY<ArrowUpRight data-icon="inline-end" /></Button>}</>} /> : <Field key={kind}><FieldLabel htmlFor={`client-${kind}`}>{kind === "proposal" ? "Proposal" : "Outreach draft"}</FieldLabel><Textarea id={`client-${kind}`} rows={12} maxLength={kind === "proposal" ? 40000 : 20000} value={lead[kind]} disabled={busy} onChange={event => change({ [kind]: event.target.value })} /><div className="client-actions">
              <Button variant="ghost" size="sm" disabled={busy || !lead[kind]} onClick={() => void action(async () => { await copySharedText(lead[kind]); return "Draft copied." })}><Copy data-icon="inline-start" />Copy</Button>
              <Button variant="ghost" size="sm" disabled={busy || !lead[kind]} onClick={() => downloadDraft(lead[kind], `${lead.name || "Client"}-${kind}.md`)}><Download data-icon="inline-start" />Download</Button>
              {onAsk && <Button variant="ghost" size="sm" disabled={busy || !lead[kind] || missingSources.length > 0} onClick={() => onAsk(clientDraftRequest(lead, kind), [...lead.sourceIds], project.id)}>Refine with FRIDAY<ArrowUpRight data-icon="inline-end" /></Button>}
            </div></Field>)}</FieldGroup>
          </TabsContent>
          <TabsContent value="delivery"><FieldGroup className="client-fields">
            <FieldGroup className="client-field-grid">{textField("followUpDate", "Follow-up date", 10, "date")}{textField("nextAction", "Next action", 240)}</FieldGroup>
            <div className="client-actions"><Button variant="outline" disabled={busy || dirty || !lead.followUpDate || !lead.nextAction.trim()} onClick={() => void action(async () => { await saveClientFollowUp(lead); return "Follow-up task saved in this project's Work queue." })}>{followUp ? "Update follow-up task" : "Add follow-up task"}</Button><p className="client-caption">{dirty ? "Save this lead before adding its task." : followUp ? `Task ${followUp.status.replaceAll("-", " ")} · ${followUp.dueDate}` : "Creates a dated task in Work; it does not send a message."}</p></div>
            <Field><FieldLabel htmlFor="client-website-project">Website project</FieldLabel><Select value={lead.websiteProjectId || "none"} disabled={busy} onValueChange={value => change({ websiteProjectId: value === "none" ? "" : value })}><SelectTrigger id="client-website-project"><SelectValue placeholder="Link an existing project" /></SelectTrigger><SelectContent><SelectGroup><SelectItem value="none">No linked project</SelectItem>{projects.map(value => <SelectItem key={value.id} value={value.id}>{value.name}</SelectItem>)}</SelectGroup></SelectContent></Select><FieldDescription>Links an existing workspace; no duplicate website project is created.</FieldDescription></Field>
            {textField("previewUrl", "Website preview URL (optional)", 2000, "url")}
            <div className="client-actions">{lead.websiteProjectId && onOpenPreview && <Button variant="outline" disabled={busy || !projects.some(value => value.id === lead.websiteProjectId)} onClick={() => onOpenPreview(lead.websiteProjectId)}>Open project preview<ArrowUpRight data-icon="inline-end" /></Button>}{lead.previewUrl && safeClientUrl(lead.previewUrl) && <a href={lead.previewUrl} target="_blank" rel="noopener noreferrer">Open preview URL<ArrowUpRight size={14} /></a>}</div>
            <FieldSet><FieldLegend>Delivery checklist</FieldLegend>{deliverySteps.map(step => <Field key={step.key} orientation="horizontal"><Checkbox id={`client-delivery-${step.key}`} checked={lead.delivery[step.key]} disabled={busy} onCheckedChange={checked => change({ delivery: { ...lead.delivery, [step.key]: checked === true } })} /><FieldLabel htmlFor={`client-delivery-${step.key}`}>{step.label}</FieldLabel></Field>)}</FieldSet>
          </FieldGroup></TabsContent>
        </Tabs></WorkspaceCardContent>
        <WorkspaceCardFooter><Button variant="outline" disabled={busy || !dirty || conflict} onClick={() => void action(async () => { await clients.save(lead); return "Client lead saved." })}>{busy ? "Saving…" : "Save lead"}<Check data-icon="inline-end" /></Button>
          {dirty && <Button variant="ghost" disabled={busy} onClick={() => setConfirm("discard")}>Discard draft edits</Button>}
          {conflict && <Button variant="outline" disabled={busy} onClick={() => setConfirm("compare")}>Compare with saved version</Button>}
          <span className="client-caption">{conflict ? "The saved record changed. Your edits are retained." : dirty ? "Unsaved lead changes" : "Saved"}</span>
        </WorkspaceCardFooter>
      </WorkspaceCard> : <Empty><EmptyHeader><EmptyTitle>Turn research into client work</EmptyTitle><EmptyDescription>Keep the business brief, proposal, next action and delivery record together.</EmptyDescription></EmptyHeader><EmptyContent><Button variant="outline" onClick={() => start(true)}>Start with project research</Button></EmptyContent></Empty>}
    </div>
    <Dialog open={quotationHistory} onOpenChange={setQuotationHistory}><DialogContent className="client-dialog client-quotation-dialog"><DialogHeader><DialogTitle>Project quotation history</DialogTitle><DialogDescription>Review and export this project's prepared quotations, including versions whose original client or engagement was removed.</DialogDescription></DialogHeader><ClientQuotations project={project} historyOnly /></DialogContent></Dialog>
    <Dialog open={Boolean(confirm)} onOpenChange={open => { if (!open) setConfirm(null) }}><DialogContent className={cn("client-dialog", confirm === "compare" && "client-compare")}><DialogHeader><DialogTitle>{confirm === "regenerate" ? "Replace the current drafts?" : confirm === "compare" ? "Compare your edits with the saved lead" : "Discard these draft edits?"}</DialogTitle><DialogDescription>{confirm === "regenerate" ? "This replaces both proposal and outreach text with new drafts from your scope and selected research." : confirm === "compare" ? "Review both records before applying your complete draft over the newer saved version." : "The last saved lead is kept. An unsaved new lead will be removed."}</DialogDescription></DialogHeader>
      {confirm === "compare" && lead && saved && <div className="client-field-grid"><Field><FieldLabel htmlFor="client-saved-compare">Saved lead</FieldLabel><Textarea id="client-saved-compare" readOnly rows={14} value={describeLead(saved)} /></Field><Field><FieldLabel htmlFor="client-draft-compare">Your retained edits</FieldLabel><Textarea id="client-draft-compare" readOnly rows={14} value={describeLead(lead)} /></Field></div>}
      <DialogFooter><Button variant="ghost" onClick={() => setConfirm(null)}>Keep editing</Button><Button variant="outline" onClick={() => {
        if (confirm === "regenerate") generate()
        else if (confirm === "compare" && lead && saved) { change({ revision: saved.revision, createdAt: saved.createdAt }); setConfirm(null); setNotice("Your reviewed edits are ready to save over the latest version.") }
        else if (lead) { clients.discard(lead.id); if (!saved) setSelected(""); setConfirm(null); setError(null) }
      }}>{confirm === "regenerate" ? "Replace both drafts" : confirm === "compare" ? "Use my edits on this saved version" : "Discard draft edits"}</Button></DialogFooter>
    </DialogContent></Dialog>
  </section>
}
