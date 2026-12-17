import React, { useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { ProjectItem } from "../../src/lib/projects"
import type { ClientLead } from "../../src/lib/client-acquisition"
import type { ProducedBrandStudyCandidate } from "../../src/lib/brand-produced-study"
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
// Full-resolution preview tests opt into binary storage; existing fixture consumers keep their localStorage format.
const binaryAssets = new URLSearchParams(location.search).get("binaryAssets") === "1"
const assetBytes = new Map<string, Uint8Array>()
const assetDatabase = binaryAssets ? await new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open("friday-brand-rollout-fixture-assets-v1", 1)
  request.onupgradeneeded = () => request.result.createObjectStore("assets")
  request.onerror = () => reject(request.error || new Error("Fixture binary storage could not open."))
  request.onblocked = () => reject(new Error("Fixture binary storage is blocked by another page."))
  request.onsuccess = () => { request.result.onversionchange = () => request.result.close(); resolve(request.result) }
}) : undefined
if (assetDatabase) await new Promise<void>((resolve, reject) => {
  const transaction = assetDatabase.transaction("assets", "readonly"), store = transaction.objectStore("assets")
  const keys = store.getAllKeys(), values = store.getAll()
  transaction.oncomplete = () => {
    const stored = values.result as Uint8Array[]
    keys.result.forEach((key, index) => assetBytes.set(String(key), new Uint8Array(stored[index])))
    resolve()
  }
  transaction.onabort = () => reject(transaction.error || new Error("Fixture binary assets could not be loaded."))
})
const readAsset = (namespace: string, id: string): number[] | null => {
  const key = prefix + `asset:${namespace}:${id}`
  if (!binaryAssets) return read<number[] | null>(`asset:${namespace}:${id}`, null)
  const bytes = assetBytes.get(key)
  return bytes ? [...bytes] : null
}
async function storeAsset(key: string, bytes?: Uint8Array): Promise<void> {
  if (!assetDatabase) { bytes ? localStorage.setItem(key, JSON.stringify([...bytes])) : localStorage.removeItem(key); return }
  const stored = bytes && new Uint8Array(bytes)
  await new Promise<void>((resolve, reject) => {
    const transaction = assetDatabase.transaction("assets", "readwrite"), store = transaction.objectStore("assets")
    transaction.oncomplete = () => { stored ? assetBytes.set(key, stored) : assetBytes.delete(key); resolve() }
    transaction.onabort = () => reject(transaction.error || new Error("Fixture binary asset write failed."))
    stored ? store.add(stored, key) : store.delete(key)
  })
}
let records = read<ProjectItem[]>("records", [])
let unavailable = true, failWrite = false, failAssetRead = false, corruptAssetRead = false, failAssetRemove = false
let heldWrite: Promise<void> | undefined, releaseWrite: (() => void) | undefined, writePending = false
let heldRead: Promise<void> | undefined, releaseRead: (() => void) | undefined, readPending = false
let holdEveryRead = false, pendingReads = 0
let producedOwner: Record<string, unknown> | undefined, producedCandidates: ProducedBrandStudyCandidate[] = [], producedResults: Record<string, unknown> = {}
let producedListFailure = "", heldProducedRead: Promise<void> | undefined, releaseProducedRead: (() => void) | undefined, producedReadPending = false
let heldStudyFileRead: Promise<void> | undefined, releaseStudyFileRead: (() => void) | undefined, studyFileReadPending = false
const originalFileRead = File.prototype.arrayBuffer
File.prototype.arrayBuffer = async function (this: File) {
  if (heldStudyFileRead && /\.svg$/i.test(this.name)) {
    const pending = heldStudyFileRead; heldStudyFileRead = undefined; studyFileReadPending = true
    await pending; studyFileReadPending = false
  }
  return originalFileRead.call(this)
}
let copiedText = ""
const calls: Array<{ command: string; projectId?: string; namespace?: string; assetId?: string; input?: Record<string, unknown> }> = []
const generationRequests: Array<{ text: string; sourceIds: string[]; projectId: string }> = []
const assetKeys = (namespace?: string) => (binaryAssets ? [...assetBytes.keys()] : Object.keys(localStorage)).filter(key => key.startsWith(prefix + "asset:") && (!namespace || key.startsWith(prefix + `asset:${namespace}:`)))
const assetIdentity = (args: Record<string, unknown>) => {
  if (!/^[0-9a-f-]{36}$/.test(String(args.documentId)) || !/^[0-9a-f-]{36}$/.test(String(args.assetId))) throw new Error("Fixture native storage requires UUID namespaces.")
  return prefix + `asset:${args.documentId}:${args.assetId}`
}
let savedLeads: ClientLead[] = []
mockIPC(async (command, args) => {
  const produced = command === "list_produced_brand_studies" || command === "resolve_produced_brand_study"
  const input = produced && args.input && typeof args.input === "object" ? args.input as Record<string, unknown> : undefined
  calls.push({ command, projectId: typeof args.projectId === "string" ? args.projectId : undefined, namespace: typeof args.documentId === "string" ? args.documentId : undefined, assetId: typeof args.assetId === "string" ? args.assetId : undefined, ...(input ? { input: structuredClone(input) } : {}) })
  if (produced) {
    if (!producedOwner || !input || Object.entries(producedOwner).some(([key, value]) => input[key] !== value)) throw new Error("Fixture produced-study native ownership mismatch.")
    if (command === "list_produced_brand_studies") {
      if (producedListFailure) throw new Error(producedListFailure)
      return structuredClone(producedCandidates)
    }
    const result = producedResults[String(input.manifestActionId)]
    if (!result) throw new Error("Fixture selected study has no recorded manifest write.")
    if (heldProducedRead) { const pending = heldProducedRead; heldProducedRead = undefined; producedReadPending = true; await pending; producedReadPending = false }
    return structuredClone(result)
  }
  if (command === "font_library_catalog") {
    if (failAssetRead) throw new Error("Fixture font library is unavailable.")
    return (await fetch("/scratch/font-library-2026-11-25/catalog.json")).json()
  }
  if (command === "font_library_original") {
    if (heldRead) { const pending = heldRead; heldRead = undefined; readPending = true; await pending; readPending = false }
    if (failAssetRead) throw new Error("Fixture font library is unavailable.")
    const catalog = await (await fetch("/scratch/font-library-2026-11-25/catalog.json")).json() as { commit: string; families: Array<{ id: string; license: string; licenseSha256: string; fonts: Array<{ file: string }> }> }
    const family = catalog.families.find(item => item.id === args.familyId), font = family?.fonts.find(item => item.file === args.file)
    if (!family || !font) throw new Error("Fixture font is not in the selected family.")
    const bytes = [...new Uint8Array(await (await fetch("/scratch/font-library-2026-11-25/" + font.file)).arrayBuffer())]
    if (corruptAssetRead) bytes[0] ^= 1
    return { font, bytes, licenseText: await (await fetch("/scratch/font-library-2026-11-25/" + family.license)).text(), licenseSha256: family.licenseSha256, sourceUrl: `https://github.com/google/fonts/tree/${catalog.commit}/ofl/${family.id}`, commit: catalog.commit }
  }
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
    if (binaryAssets ? assetBytes.has(key) : localStorage.getItem(key) !== null) throw new Error("Fixture asset identity already exists.")
    await storeAsset(key, new Uint8Array(args.bytes as number[])); return null
  }
  if (command === "creative_asset_remove") {
    const key = assetIdentity(args), id = String(args.assetId)
    if (failAssetRemove) throw new Error("Fixture asset cleanup failed.")
    if (records.some(record => JSON.stringify(record).includes(id))) throw new Error("Saved work still references this asset.")
    await storeAsset(key); return null
  }
  if (command === "creative_asset_get") {
    if (heldRead) { const pending = heldRead; if (!holdEveryRead) heldRead = undefined; pendingReads++; readPending = true; await pending; pendingReads--; readPending = pendingReads > 0 }
    if (failAssetRead) throw new Error("Fixture original asset is unavailable.")
    const bytes = readAsset(String(args.documentId), String(args.assetId))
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
const approvalSourceBrand = { version: 1 as const, revision: 1, name: "Approval source", arabicName: "", frenchName: "", contacts: "", facts: "Owner-confirmed source facts", tone: "", languages: "Arabic / French", palette: "", typography: "", assets: "", reviewedRevision: 1, reviewedAt: new Date().toISOString(), clientApprovalHistory: [{ id: "550e8400-e29b-41d4-a716-446655440031", brandRevision: 1, approvedBy: "Source client", evidence: "Approval email reference SOURCE-14", recordedAt: new Date().toISOString() }] }
const approvalSourceItem: ProjectItem = { id: `brand-${other.id}`, projectId: other.id, type: "note", title: "Brand · Approval source", status: "todo", tag: brands.BRAND_TAG, description: JSON.stringify(approvalSourceBrand) }
projects.useProjects.setState({ projects: [project, other, third], items: [...tasks, quoteItem, corruptQuote, approvalSourceItem, ...records], activeId: project.id, ready: true, loadError: null })
clients.useClientAcquisition.setState({ leads: [], drafts: [{ ...cafe, nextAction: "Draft action is retained and not yet scheduled." }], loaded: [], errors: {}, busy: [], storageError: null })
daily.useDailyWork.setState(state => ({ ready: true, error: null, captures: [], preferences: { ...state.preferences, timezone: "Africa/Algiers" } }))
const fixture = {
  get generationRequests() { return generationRequests },
  setProducedStudies(owner: Record<string, unknown>, candidates: ProducedBrandStudyCandidate[], results: Record<string, unknown>) { producedOwner = structuredClone(owner); producedCandidates = structuredClone(candidates); producedResults = structuredClone(results); producedListFailure = "" },
  failProducedList(message: string) { producedListFailure = message },
  holdProducedRead() { heldProducedRead = new Promise<void>(resolve => { releaseProducedRead = resolve }) },
  releaseProducedRead() { releaseProducedRead?.(); releaseProducedRead = undefined }, get producedReadPending() { return producedReadPending },
  holdStudyFileRead() { heldStudyFileRead = new Promise<void>(resolve => { releaseStudyFileRead = resolve }) },
  releaseStudyFileRead() { releaseStudyFileRead?.(); releaseStudyFileRead = undefined }, get studyFileReadPending() { return studyFileReadPending },
  get records() { return records }, get calls() { return calls }, get copiedText() { return copiedText }, get clients() { return clients.useClientAcquisition.getState() }, get projectIds() { return { project: project.id, other: other.id, cafe: cafe.id, clinic: clinic.id, done: done.id } },
  unavailable(value: boolean) { unavailable = value }, failWrites(value: boolean) { failWrite = value }, failAssetReads(value: boolean) { failAssetRead = value }, corruptAssetReads(value: boolean) { corruptAssetRead = value },
  failAssetRemoves(value: boolean) { failAssetRemove = value },
  assetCount(namespace?: string) { return assetKeys(namespace).length },
  assetIds(namespace: string) { return assetKeys(namespace).map(key => key.slice((prefix + `asset:${namespace}:`).length)) },
  readAsset,
  removeAsset(namespace: string, id: string) { return storeAsset(assetIdentity({ documentId: namespace, assetId: id })) },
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
