import React, { useState } from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { ClientLead } from "../../src/lib/client-acquisition"
import type { ProjectItem } from "../../src/lib/projects"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/workbench.css"
import "../../src/styles/frosted-shell.css"
import "../../src/styles/client-follow-ups.css"

const records = new Map<string, ClientLead>()
const taskRecords = new Map<string, ProjectItem>()
const calls: string[] = []
let fail = false
let releaseQueue: (() => void) | undefined
let heldNativeFollowUp: Promise<void> | undefined, releaseNativeFollowUp: (() => void) | undefined, nativeFollowUpPending = false
let routeClient: ((id: string) => void) | undefined
function checkpoint(item: ProjectItem) {
  return { id: item.id, projectId: item.projectId, type: item.type, title: item.title.trim(), description: item.description ?? "", status: item.status,
    priority: item.priority ?? null, dueDate: item.dueDate ?? null, tag: item.tag, sourceIds: item.sourceIds ?? [], sourceLinks: item.sourceLinks ?? [], origin: item.origin ?? null }
}
function checkpointFingerprint(value: ReturnType<typeof checkpoint> | null) {
  return value ? JSON.stringify([value.id, value.projectId, value.type, value.title, value.description, value.status, value.priority, value.dueDate, value.tag,
    value.sourceIds, value.sourceLinks, value.origin ? [value.origin.threadId, value.origin.messageId] : null]) : "null"
}
mockIPC(async (command, args) => {
  calls.push(command)
  if (command === "list_client_leads") return [...records.values()].filter(lead => lead.projectId === args.projectId)
  if (command === "save_client_lead") {
    if (fail) throw new Error("Fixture storage failure. Your draft is retained.")
    const lead = args.lead as ClientLead, prior = records.get(lead.id)
    if ((prior?.revision ?? 0) !== args.expectedRevision) throw new Error("This lead changed elsewhere")
    const saved = { ...lead, revision: lead.revision + 1, updatedAt: new Date().toISOString() }
    records.set(saved.id, saved); return saved
  }
  if (command === "workspace_save") {
    const record = args.record as ProjectItem
    if (args.kind === "item") taskRecords.set(record.id, structuredClone(record))
    return null
  }
  if (command === "save_client_follow_up") {
    if (heldNativeFollowUp) { const pending = heldNativeFollowUp; heldNativeFollowUp = undefined; nativeFollowUpPending = true; await pending; nativeFollowUpPending = false }
    const request = args.request as { lead: ClientLead; expectedTask: ReturnType<typeof checkpoint> | null }
    const saved = records.get(request.lead.id)
    if (!saved || JSON.stringify(saved) !== JSON.stringify(request.lead)) throw new Error("The saved client changed. Reload and compare before retrying.")
    const id = `client-follow-up-${saved.id}`, current = taskRecords.get(id)
    if (checkpointFingerprint(current ? checkpoint(current) : null) !== checkpointFingerprint(request.expectedTask)) throw new Error("The follow-up task changed. Review its latest version before retrying.")
    const item = clientFollowUpTask(saved, current)
    taskRecords.set(id, structuredClone(item))
    return item
  }
  throw new Error(`Unexpected client fixture command: ${command}`)
})
const [{ ClientAcquisition }, { ClientFollowUpPanel }, { useProjects, emptyProjectDraft, projectFromDraft, saveDurableItem }, { useDailyWork, newCapture }, { useClientAcquisition, clientFollowUpTask }, { durableWorkspaceWrite }] = await Promise.all([
  import("../../src/components/project/ClientAcquisition"), import("../../src/components/work/ClientFollowUpPanel"), import("../../src/lib/projects"), import("../../src/lib/daily-work"), import("../../src/lib/client-acquisition"), import("../../src/lib/workspace-native"),
])
const project = projectFromDraft({ ...emptyProjectDraft, name: "Café Atlas · Website", tags: "business-website" })
const source = newCapture({ id: `${project.id}-business-verified`, projectId: project.id, title: "Café Atlas contact page", url: "https://atlas.example/contact", sourceKind: "url", text: JSON.stringify({ name: "Café Atlas", website: "https://atlas.example", email: "owner@atlas.example", address: "Supplied address", source: "https://atlas.example/contact" }) })
useProjects.setState({ projects: [project], items: [], activeId: project.id, ready: true, loadError: null })
useDailyWork.setState({ captures: [source], ready: true, error: null })
const fixture = {
  get state() { return useClientAcquisition.getState() }, get tasks() { return useProjects.getState().items }, get calls() { return calls },
  get storedTasks() { return [...taskRecords.values()] },
  get nativeFollowUpPending() { return nativeFollowUpPending },
  holdNativeFollowUp() { heldNativeFollowUp = new Promise<void>(resolve => { releaseNativeFollowUp = resolve }) },
  releaseNativeFollowUp() { releaseNativeFollowUp?.(); releaseNativeFollowUp = undefined },
  addOtherClient() {
    const now = new Date().toISOString()
    const lead: ClientLead = { ...useClientAcquisition.getState().leads[0], id: crypto.randomUUID(), name: "Atelier Lina", revision: 1, sourceIds: [], followUpDate: "", nextAction: "", createdAt: now, updatedAt: now }
    records.set(lead.id, structuredClone(lead))
    useClientAcquisition.setState(state => ({ leads: [...state.leads, lead] }))
    return lead.id
  },
  navigateClient(id: string) { if (!routeClient) throw new Error("The client route is not mounted."); routeClient(id) },
  failSave(value: boolean) { fail = value },
  async decorateFollowUp() {
    const task = useProjects.getState().items.find(item => item.type === "task" && item.tag === "client-follow-up")
    if (!task) throw new Error("An owned task is required.")
    await saveDurableItem({ ...task, priority: "high", origin: { threadId: "fixture-thread", messageId: "fixture-message" } })
  },
  holdFollowUpQueue() {
    if (releaseQueue) throw new Error("The fixture queue is already held.")
    const blocked = new Promise<void>(resolve => { releaseQueue = resolve })
    void durableWorkspaceWrite(() => blocked)
  },
  changeFollowUpDuringHold() {
    if (!releaseQueue) throw new Error("Hold the queue before changing the observed task.")
    const task = useProjects.getState().items.find(item => item.type === "task" && item.tag === "client-follow-up")
    if (!task) throw new Error("An owned task is required.")
    const changed: ProjectItem = { ...task, status: "in-progress" }
    taskRecords.set(changed.id, structuredClone(changed))
    useProjects.setState(state => ({ items: state.items.map(item => item.id === changed.id ? changed : item) }))
  },
  releaseFollowUpQueue() {
    if (!releaseQueue) throw new Error("The fixture queue is not held.")
    const release = releaseQueue; releaseQueue = undefined; release()
  },
  async completeFollowUp() {
    const tasks = useProjects.getState().items.filter(item => item.type === "task" && item.tag === "client-follow-up")
    if (tasks.length !== 1) throw new Error("The fixture needs one owned follow-up task.")
    await saveDurableItem({ ...tasks[0], status: "done" })
  },
  changeSaved() { const lead = [...records.values()][0]; if (lead) records.set(lead.id, { ...lead, revision: lead.revision + 1, opportunity: "Newer independently saved goal" }) },
}
declare global { interface Window { clientFixture: typeof fixture } }
window.clientFixture = fixture
function Fixture() {
  const [mounted, setMounted] = useState(true)
  const [queue, setQueue] = useState(false)
  const [initialClientId, setInitialClientId] = useState("")
  routeClient = setInitialClientId
  return <div className="min-h-screen w-full"><button onClick={() => setMounted(value => !value)}>Toggle client editor</button><button onClick={() => setQueue(value => !value)}>{queue ? "Return to client editor" : "Show Today client queue"}</button>{queue ? <ClientFollowUpPanel /> : mounted && <ClientAcquisition project={project} initialClientId={initialClientId} />}</div>
}
const host = document.getElementById("root")
if (!host) throw new Error("Fixture host missing")
createRoot(host).render(<Fixture />)
