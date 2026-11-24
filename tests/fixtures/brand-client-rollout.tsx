import React, { useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { ProjectItem } from "../../src/lib/projects"
import type { ClientLead } from "../../src/lib/client-acquisition"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/frosted-shell.css"
import "../../src/styles/frosted-chat.css"
import "../../src/styles/frosted-workspaces.css"
import "../../src/styles/brand-studio.css"
import "../../src/styles/client-follow-ups.css"

const prefix = "brand-client-rollout-fixture:"
const read = <T,>(key: string, fallback: T): T => { const value = localStorage.getItem(prefix + key); return value ? JSON.parse(value) as T : fallback }
let records = read<ProjectItem[]>("records", [])
let unavailable = true, failWrite = false, failAssetRead = false, corruptAssetRead = false, failAssetRemove = false
let heldWrite: Promise<void> | undefined, releaseWrite: (() => void) | undefined, writePending = false
let heldRead: Promise<void> | undefined, releaseRead: (() => void) | undefined, readPending = false
let holdEveryRead = false, pendingReads = 0
let copiedText = ""
const calls: Array<{ command: string; projectId?: string; namespace?: string; assetId?: string }> = []
const generationRequests: Array<{ text: string; sourceIds: string[]; projectId: string }> = []
const assetKeys = (namespace?: string) => Object.keys(localStorage).filter(key => key.startsWith(prefix + "asset:") && (!namespace || key.startsWith(prefix + `asset:${namespace}:`)))
const assetIdentity = (args: Record<string, unknown>) => {
  if (!/^[0-9a-f-]{36}$/.test(String(args.documentId)) || !/^[0-9a-f-]{36}$/.test(String(args.assetId))) throw new Error("Fixture native storage requires UUID namespaces.")
  return prefix + `asset:${args.documentId}:${args.assetId}`
}
let savedLeads: ClientLead[] = []
mockIPC(async (command, args) => {
  calls.push({ command, projectId: typeof args.projectId === "string" ? args.projectId : undefined, namespace: typeof args.documentId === "string" ? args.documentId : undefined, assetId: typeof args.assetId === "string" ? args.assetId : undefined })
  if (command === "workspace_save") {
    if (failWrite) throw new Error("Fixture disk write failed; draft is retained.")
    if (args.kind === "item") { const item = args.record as ProjectItem; records = [...records.filter(record => record.id !== item.id), item]; localStorage.setItem(prefix + "records", JSON.stringify(records)) }
    return null
  }
  if (command === "creative_asset_put") {
    const key = assetIdentity(args)
    if (heldWrite) { const pending = heldWrite; heldWrite = undefined; writePending = true; await pending; writePending = false }
    if (failWrite) throw new Error("Fixture asset write failed.")
    if (assetKeys(String(args.documentId)).length >= 128) throw new Error("A creative document can contain at most 128 assets")
    if (localStorage.getItem(key) !== null) throw new Error("Fixture asset identity already exists.")
    localStorage.setItem(key, JSON.stringify(args.bytes)); return null
  }
  if (command === "creative_asset_remove") {
    const key = assetIdentity(args), id = String(args.assetId)
    if (failAssetRemove) throw new Error("Fixture asset cleanup failed.")
    if (records.some(record => JSON.stringify(record).includes(id))) throw new Error("Saved work still references this asset.")
    localStorage.removeItem(key); return null
  }
  if (command === "creative_asset_get") {
    if (heldRead) { const pending = heldRead; if (!holdEveryRead) heldRead = undefined; pendingReads++; readPending = true; await pending; pendingReads--; readPending = pendingReads > 0 }
    if (failAssetRead) throw new Error("Fixture original asset is unavailable.")
    const bytes = read<number[] | null>(`asset:${args.documentId}:${args.assetId}`, null)
    if (!bytes) throw new Error("Fixture original asset is missing.")
    return corruptAssetRead ? bytes.map((byte, index) => index === 0 ? byte ^ 1 : byte) : bytes
  }
  if (command === "list_client_leads") {
    if (unavailable && args.projectId === "550e8400-e29b-41d4-a716-446655440003") throw new Error("Fixture project temporarily unavailable.")
    return savedLeads.filter(lead => lead.projectId === args.projectId)
  }
  if (command === "save_client_lead") {
    const lead = args.lead as ClientLead, previous = savedLeads.find(item => item.id === lead.id)
    if ((previous?.revision || 0) !== args.expectedRevision) throw new Error("Fixture client revision changed.")
    const saved = { ...lead, revision: lead.revision + 1, updatedAt: new Date().toISOString() }
    savedLeads = [...savedLeads.filter(item => item.id !== saved.id), saved]; return saved
  }
  if (command === "plugin:clipboard-manager|write_text") { copiedText = String(args.text); return null }
  if (command === "workspace_select" || command === "save_daily_preferences") return null
  if (command === "get_run_history" || command === "get_reconcile_actions" || command === "list_browser_sessions") return []
  throw new Error(`Unexpected rollout fixture command: ${command}`)
})
const [{ BrandKit }, { ClientFollowUpPanel }, { ClientAcquisition }, projects, clients, daily, brands, boardAssets, followUps, services] = await Promise.all([
  import("../../src/components/project/BrandKit"), import("../../src/components/work/ClientFollowUpPanel"), import("../../src/components/project/ClientAcquisition"),
  import("../../src/lib/projects"), import("../../src/lib/client-acquisition"), import("../../src/lib/daily-work"), import("../../src/lib/brand-kit"),
  import("../../src/lib/brand-board-assets"), import("../../src/lib/client-follow-ups"), import("../../src/lib/service-workspace"),
])
const project = { ...projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "Atelier Atlas · Alger", responseLanguage: "en" }), id: "550e8400-e29b-41d4-a716-446655440001" }
const other = { ...projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "عيادة النور · وهران", responseLanguage: "ar" }), id: "550e8400-e29b-41d4-a716-446655440002" }
const third = { ...projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "Projet indisponible", responseLanguage: "fr" }), id: "550e8400-e29b-41d4-a716-446655440003" }
const today = followUps.followUpCalendarDay("Africa/Algiers")
const yesterday = new Date(new Date(today + "T12:00:00Z").getTime() - 86_400_000).toISOString().slice(0, 10)
const cafe = { ...clients.newClientLead(project, []), id: "550e8400-e29b-41d4-a716-446655440011", revision: 1, name: "Café El Bahdja", stage: "proposal" as const, nextAction: "Relire le devis avec Samira et confirmer les textes en français et en arabe.", followUpDate: today, phone: "+213 555 010 203", contactName: "Samira" }
const clinic = { ...clients.newClientLead(other, []), id: "550e8400-e29b-41d4-a716-446655440012", revision: 1, name: "عيادة النور", stage: "ready" as const, nextAction: "مراجعة وصف الخدمات وتأكيد ساعات العمل مع صاحب العيادة", followUpDate: yesterday }
const done = { ...clients.newClientLead(project, []), id: "550e8400-e29b-41d4-a716-446655440013", revision: 1, name: "Maison Tlemcen", nextAction: "Photos reçues et classées.", followUpDate: yesterday }
savedLeads = [cafe, clinic, done]
const tasks: ProjectItem[] = [cafe, clinic, done].map(lead => ({ id: `client-follow-up-${lead.id}`, projectId: lead.projectId, type: "task", title: lead.nextAction, status: lead.id === done.id ? "done" : "todo", dueDate: lead.followUpDate, tag: "client-follow-up" }))
const quotation = { ...services.emptyService("quotation"), client: cafe.name, title: "Devis identité visuelle", quote: [{ id: crypto.randomUUID(), label: "Planche de marque", quantity: 2, unitPrice: "1200,25" }, { id: crypto.randomUUID(), label: "Ajustement", quantity: 3, unitPrice: "0.10" }] }
const quoteItem: ProjectItem = { id: "550e8400-e29b-41d4-a716-446655440021", projectId: project.id, type: "task", title: quotation.title, status: "todo", tag: services.SERVICE_TAG, description: JSON.stringify(quotation) }
const corruptQuote: ProjectItem = { id: "550e8400-e29b-41d4-a716-446655440022", projectId: other.id, type: "task", title: "Devis à récupérer", status: "todo", tag: services.SERVICE_TAG, description: "{invalid quotation" }
projects.useProjects.setState({ projects: [project, other, third], items: [...tasks, quoteItem, corruptQuote, ...records], activeId: project.id, ready: true, loadError: null })
clients.useClientAcquisition.setState({ leads: [], drafts: [{ ...cafe, nextAction: "Draft action is retained and not yet scheduled." }], loaded: [], errors: {}, busy: [], storageError: null })
daily.useDailyWork.setState(state => ({ ready: true, error: null, captures: [], preferences: { ...state.preferences, timezone: "Africa/Algiers" } }))
const fixture = {
  get generationRequests() { return generationRequests },
  get records() { return records }, get calls() { return calls }, get copiedText() { return copiedText }, get clients() { return clients.useClientAcquisition.getState() }, get projectIds() { return { project: project.id, other: other.id, cafe: cafe.id, clinic: clinic.id, done: done.id } },
  unavailable(value: boolean) { unavailable = value }, failWrites(value: boolean) { failWrite = value }, failAssetReads(value: boolean) { failAssetRead = value }, corruptAssetReads(value: boolean) { corruptAssetRead = value },
  failAssetRemoves(value: boolean) { failAssetRemove = value },
  assetCount(namespace?: string) { return assetKeys(namespace).length },
  assetIds(namespace: string) { return assetKeys(namespace).map(key => key.slice((prefix + `asset:${namespace}:`).length)) },
  holdAssetWrite() { heldWrite = new Promise<void>(resolve => { releaseWrite = resolve }) }, releaseAssetWrite() { releaseWrite?.(); releaseWrite = undefined }, get writePending() { return writePending },
  holdAssetRead() { holdEveryRead = false; heldRead = new Promise<void>(resolve => { releaseRead = resolve }) },
  holdAllAssetReads() { holdEveryRead = true; heldRead = new Promise<void>(resolve => { releaseRead = resolve }) },
  releaseAssetRead() { heldRead = undefined; holdEveryRead = false; releaseRead?.(); releaseRead = undefined }, get readPending() { return readPending },
  language(language: string) { projects.useProjects.setState(state => ({ projects: state.projects.map(value => value.id === project.id ? { ...value, responseLanguage: language } : value), activeId: project.id })) },
  calendarAt(timezone: string, date: string) { return followUps.followUpCalendarDay(timezone, new Date(date)) },
  sanitizeSvg(source: string) { return boardAssets.sanitizeBrandSvg(source) },
  readBrand() { const record = records.find(item => item.projectId === project.id && item.tag === brands.BRAND_TAG); return record ? brands.readBrand(record) : null },
}
declare global { interface Window { rolloutFixture: typeof fixture } }
window.rolloutFixture = fixture
function Fixture() {
  const [view, setView] = useState("brand"), [selected, setSelected] = useState({ projectId: project.id, clientId: "" })
  useEffect(() => {
    const open = (event: Event) => { const record = (event as CustomEvent<{ projectId: string; view: string; clientId?: string }>).detail; if (record.view === "clients") { setSelected({ projectId: record.projectId, clientId: record.clientId || "" }); setView("client") } }
    window.addEventListener("friday:open-work-record", open); return () => window.removeEventListener("friday:open-work-record", open)
  }, [])
  const selectedProject = projects.useProjects(state => state.projects.find(value => value.id === selected.projectId)) || project
  return <main className="min-h-screen w-full p-4">
    <nav aria-label="Fixture views" className="flex flex-wrap gap-4 mb-4"><button type="button" onClick={() => setView("brand")}>Brand kit fixture</button><button type="button" onClick={() => setView("queue")}>Client queue fixture</button><button type="button" onClick={() => document.documentElement.classList.toggle("light")}>Fixture theme</button><button type="button" onClick={() => document.documentElement.classList.toggle("reduce-motion")}>Fixture reduced motion</button></nav>
    {/* Match Console → ProjectWorkspace containment. Span the isolated pane across the omitted switcher column. */}
    <div className="wb-route-host"><div className="workspace-route"><div className="project-workspace"><div className="project-main w-full col-span-2">{view === "brand" ? <BrandKit key={project.id} project={project} onAsk={(text, sourceIds, projectId) => generationRequests.push({ text, sourceIds, projectId })} /> : view === "queue" ? <ClientFollowUpPanel /> : <ClientAcquisition key={`${selectedProject.id}:${selected.clientId}`} project={selectedProject} initialClientId={selected.clientId} />}</div></div></div></div>
  </main>
}
const host = document.getElementById("root")
if (!host) throw new Error("Rollout fixture host missing")
createRoot(host).render(<Fixture />)
