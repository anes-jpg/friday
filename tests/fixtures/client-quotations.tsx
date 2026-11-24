import React, { useState } from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { ClientLead } from "../../src/lib/client-acquisition"
import type { ProjectItem } from "../../src/lib/projects"
import type { ClientQuotation, ClientQuotationRequest } from "../../src/lib/client-quotations"
import type { ServiceDraft } from "../../src/lib/service-workspace"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/frosted-shell.css"
import "../../src/styles/frosted-chat.css"
import "../../src/styles/frosted-workspaces.css"

// Isolated native protocol simulation. Real transactional/storage behavior is
// verified separately through client_quotations::tests against SQLite.
const prefix = "quotation-snapshots-fixture:"
let quotes: ClientQuotation[] = JSON.parse(localStorage.getItem(prefix + "quotes") || "[]") as ClientQuotation[]
let savedLeads: ClientLead[] = [], savedItems: ProjectItem[] = []
const calls: string[] = []
let copiedText = "", failCopy = false, corrupt = false, failCreate = false
let hold: Promise<void> | undefined, release: (() => void) | undefined, pending = false
let holdRead: Promise<void> | undefined, releaseRead: (() => void) | undefined, readPending = false
mockIPC(async (command, args) => {
  calls.push(command)
  if (command === "list_client_leads") return savedLeads.filter(lead => lead.projectId === args.projectId)
  if (command === "save_client_lead") {
    const lead = args.lead as ClientLead, prior = savedLeads.find(value => value.id === lead.id)
    if ((prior?.revision ?? 0) !== args.expectedRevision) throw new Error("Fixture client revision conflict.")
    const saved = { ...lead, revision: lead.revision + 1, updatedAt: new Date().toISOString() }
    savedLeads = [...savedLeads.filter(value => value.id !== saved.id), saved]
    return saved
  }
  if (command === "list_client_quotations") {
    if (holdRead) { const wait = holdRead; holdRead = undefined; readPending = true; await wait; readPending = false }
    return { records: quotes.filter(quote => quote.projectId === args.projectId), issues: corrupt ? ["Fixture damaged quotation is retained."] : [] }
  }
  if (command === "create_client_quotation") {
    if (hold) { const wait = hold; hold = undefined; pending = true; await wait; pending = false }
    if (failCreate || corrupt) throw new Error("Fixture quotation storage failure; history is retained.")
    const request = args.request as ClientQuotationRequest
    const lead = savedLeads.find(value => value.id === request.clientId && value.projectId === request.projectId)
    const item = savedItems.find(value => value.id === request.service.id && value.projectId === request.projectId)
    if (!lead || lead.revision !== request.expectedClientRevision) throw new Error("Fixture selected client changed.")
    if (!item || item.title !== request.service.title || item.description !== request.service.description || request.service.projectId !== request.projectId) throw new Error("Fixture selected service changed.")
    if (quotes.some(quote => quote.id === request.id)) throw new Error("Fixture quotation ID already exists.")
    const source = JSON.parse(item.description || "{}") as ServiceDraft
    const lines = source.quote.map(line => ({ id: line.id, label: line.label, quantity: line.quantity, unitCentimes: services.priceCentimes(line.unitPrice) }))
    const total = lines.reduce((sum, line) => sum + BigInt(line.quantity) * BigInt(line.unitCentimes), 0n)
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Fixture total overflow.")
    const quote: ClientQuotation = { version: 1, id: request.id, projectId: request.projectId, clientId: lead.id, clientRevision: lead.revision,
      clientName: lead.name, contactName: lead.contactName, email: lead.email, phone: lead.phone,
      serviceItemId: item.id, serviceRevision: source.revision, serviceContentRevision: source.contentRevision,
      title: source.title, customerText: source.client, language: request.language, currency: "DZD", createdAt: new Date().toISOString(),
      lines, terms: source.terms, totalCentimes: Number(total) }
    quotes = [...quotes, quote]; localStorage.setItem(prefix + "quotes", JSON.stringify(quotes)); return quote
  }
  if (command === "workspace_save") {
    if (args.kind === "item") { const item = args.record as ProjectItem; savedItems = [...savedItems.filter(value => value.id !== item.id), item] }
    return null
  }
  if (command === "plugin:clipboard-manager|write_text") {
    if (failCopy) throw new Error("Fixture clipboard unavailable.")
    copiedText = String(args.text); return null
  }
  throw new Error(`Unexpected quotation fixture command: ${command}`)
})
const [{ ClientAcquisition }, projects, clients, services, quotations, daily] = await Promise.all([
  import("../../src/components/project/ClientAcquisition"), import("../../src/lib/projects"), import("../../src/lib/client-acquisition"),
  import("../../src/lib/service-workspace"), import("../../src/lib/client-quotations"), import("../../src/lib/daily-work"),
])
const project = { ...projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "Atelier Atlas · Alger", responseLanguage: "fr" }), id: "quotation-atlas" }
const otherProject = { ...projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "Atelier Atlas · Alger", responseLanguage: "ar" }), id: "quotation-other" }
const primary = { ...clients.newClientLead(project, []), id: "550e8400-e29b-41d4-a716-446655441011", revision: 1, name: "Café Atlas", contactName: "Samira", phone: "+213 555 010 203", email: "samira@atlas.example", scope: "Identité visuelle et menu" }
const secondary = { ...clients.newClientLead(project, []), id: "550e8400-e29b-41d4-a716-446655441012", revision: 1, name: "Café Atlas", contactName: "Yasmine" }
const foreign = { ...clients.newClientLead(otherProject, []), id: "550e8400-e29b-41d4-a716-446655441013", revision: 1, name: "Café Atlas", contactName: "عميل آخر" }
const draft = { ...services.emptyService("quotation"), revision: 7, contentRevision: 4, title: "Identité visuelle · عرض سعر", client: "Texte client fourni · الأطلس",
  quote: [{ id: "550e8400-e29b-41d4-a716-446655442001", label: "Planche | marque <script> & aperçu", quantity: 2, unitPrice: "1200,25" },
    { id: "550e8400-e29b-41d4-a716-446655442002", label: "مراجعة القائمة", quantity: 3, unitPrice: "0.10" }], terms: "Révision après retour du client.\nالشروط بحاجة لتأكيد.\n[Texte fourni](https://example.com) <b>original</b>" }
const item: ProjectItem = { id: "service-atlas-brand", projectId: project.id, type: "task", title: draft.title, status: "todo", tag: services.SERVICE_TAG, description: JSON.stringify(draft) }
const secondItem = { ...item, id: "service-atlas-second", description: JSON.stringify({ ...draft, title: draft.title, client: "Deuxième prestation", quote: [{ ...draft.quote[0], quantity: 1, unitPrice: "2500.00" }] }) }
const foreignItem = { ...item, id: "service-other-brand", projectId: otherProject.id }
savedLeads = [primary, secondary, foreign]; savedItems = [item, secondItem, foreignItem]
projects.useProjects.setState({ projects: [project, otherProject], items: savedItems, activeId: project.id, ready: true, loadError: null })
clients.useClientAcquisition.setState({ leads: savedLeads, drafts: [], loaded: [project.id, otherProject.id], errors: {}, busy: [], storageError: null })
daily.useDailyWork.setState(state => ({ ready: true, error: null, captures: [], preferences: { ...state.preferences, timezone: "Africa/Algiers" } }))
const fixture = {
  get quotes() { return quotes }, get copiedText() { return copiedText }, get calls() { return calls }, get pending() { return pending }, get readPending() { return readPending },
  ids: { project: project.id, otherProject: otherProject.id, primary: primary.id, secondary: secondary.id, foreign: foreign.id, service: item.id, secondService: secondItem.id },
  get state() { return quotations.useClientQuotations.getState() },
  holdCreate() { hold = new Promise<void>(resolve => { release = resolve }) }, releaseCreate() { release?.(); release = undefined },
  holdLoad() { holdRead = new Promise<void>(resolve => { releaseRead = resolve }) }, releaseLoad() { releaseRead?.(); releaseRead = undefined },
  failCreate(value: boolean) { failCreate = value }, failCopy(value: boolean) { failCopy = value }, corrupt(value: boolean) { corrupt = value },
  async reload() { await quotations.useClientQuotations.getState().load(project.id) },
  async prepareFor(clientId: string, serviceId: string, language: "en" | "fr" | "ar") {
    const lead = clients.useClientAcquisition.getState().leads.find(value => value.id === clientId), source = projects.useProjects.getState().items.find(value => value.id === serviceId)
    if (!lead || !source) throw new Error("Fixture source missing.")
    return quotations.useClientQuotations.getState().prepare(lead, source, language)
  },
  changeSource(id: string, nativeOnly = false) {
    const original = savedItems.find(value => value.id === id)
    if (!original) throw new Error("Fixture source missing.")
    const value = JSON.parse(original.description || "{}") as ServiceDraft
    const changed = { ...original, description: JSON.stringify({ ...value, terms: "New terms with unchanged revisions", quote: value.quote.map(line => ({ ...line, unitPrice: "999.99" })) }) }
    savedItems = savedItems.map(source => source.id === id ? changed : source)
    if (!nativeOnly) projects.useProjects.setState(state => ({ items: state.items.map(source => source.id === id ? changed : source) }))
  },
  removeSource(id: string) { savedItems = savedItems.filter(value => value.id !== id); projects.useProjects.setState(state => ({ items: state.items.filter(value => value.id !== id) })) },
  removeClient(id: string) { savedLeads = savedLeads.filter(value => value.id !== id); clients.useClientAcquisition.setState(state => ({ leads: state.leads.filter(value => value.id !== id), drafts: state.drafts.filter(value => value.id !== id) })) },
  language(language: string) { projects.useProjects.setState(state => ({ projects: state.projects.map(value => value.id === project.id ? { ...value, responseLanguage: language } : value) })) },
}
declare global { interface Window { quotationFixture: typeof fixture } }
window.quotationFixture = fixture
function Fixture() {
  const [selected, setSelected] = useState({ projectId: project.id, clientId: primary.id }), [mounted, setMounted] = useState(true)
  const chosen = projects.useProjects(state => state.projects.find(value => value.id === selected.projectId))
  return <main className="min-h-screen w-full p-4">
    <nav aria-label="Fixture views" className="flex flex-wrap gap-4 mb-4">
      <button onClick={() => setSelected({ projectId: project.id, clientId: primary.id })}>Primary client fixture</button>
      <button onClick={() => setSelected({ projectId: project.id, clientId: secondary.id })}>Same-name client fixture</button>
      <button onClick={() => setSelected({ projectId: otherProject.id, clientId: foreign.id })}>Other project fixture</button>
      <button onClick={() => setMounted(value => !value)}>Remount client fixture</button>
      <button onClick={() => document.documentElement.classList.toggle("light")}>Fixture theme</button>
    </nav>
    <div className="wb-route-host"><div className="workspace-route"><div className="project-workspace"><div className="project-main w-full col-span-2">{mounted && chosen && <ClientAcquisition project={chosen} initialClientId={selected.clientId} />}</div></div></div></div>
  </main>
}
const host = document.getElementById("root")
if (!host) throw new Error("Quotation fixture host missing.")
createRoot(host).render(<Fixture />)
