import type { ClientLead } from "./client-acquisition"
import type { ProjectItem, WorkspaceProject } from "./projects"
import { quoteTotal, readService, SERVICE_TAG } from "./service-workspace"

export type FollowUpState = "overdue" | "today" | "upcoming" | "completed" | "unscheduled" | "invalid"
export const clientPanelStageLabels: Record<"en" | "fr" | "ar", Record<ClientLead["stage"], string>> = {
  en: { research: "Researching", ready: "Ready to contact", contacted: "Contacted", proposal: "Proposal shared", won: "Won", delivery: "In delivery", delivered: "Delivered", closed: "Closed" },
  fr: { research: "Recherche", ready: "Prêt à contacter", contacted: "Contacté", proposal: "Proposition partagée", won: "Accord obtenu", delivery: "En réalisation", delivered: "Livré", closed: "Clôturé" },
  ar: { research: "قيد البحث", ready: "جاهز للتواصل", contacted: "تم التواصل", proposal: "تمت مشاركة العرض", won: "تم الاتفاق", delivery: "قيد التسليم", delivered: "تم التسليم", closed: "مغلق" },
}
export interface ClientFollowUpRow {
  lead: ClientLead
  project: WorkspaceProject
  hasDraft: boolean
  date: string
  state: FollowUpState
  queued: boolean
  needsAttention: boolean
}
export type SavedQuotation = { item: ProjectItem; project: WorkspaceProject; client: string; centimes: number; error?: never }
  | { item: ProjectItem; project: WorkspaceProject; error: string; client?: never; centimes?: never }

/** A date-only follow-up is compared with the user's saved calendar, never UTC. */
export function followUpCalendarDay(timezone: string, now = new Date()): string {
  if (!Number.isFinite(now.getTime())) throw new Error("The current date is unavailable.")
  const parts = new Intl.DateTimeFormat("en", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(value => value.type === type)?.value
  const year = part("year"), month = part("month"), day = part("day")
  if (!year || !month || !day) throw new Error("The current calendar day is unavailable.")
  return `${year}-${month}-${day}`
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T12:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/** Saved schedules are authoritative; draft changes are labelled, not scheduled. */
export function clientFollowUpRows(projects: WorkspaceProject[], leads: ClientLead[], drafts: ClientLead[], items: ProjectItem[], today: string): ClientFollowUpRow[] {
  const ownedProjects = new Map(projects.map(project => [project.id, project]))
  const saved = new Map(leads.map(lead => [`${lead.projectId}:${lead.id}`, lead]))
  const combined = new Map(saved)
  for (const draft of drafts) if (!combined.has(`${draft.projectId}:${draft.id}`)) combined.set(`${draft.projectId}:${draft.id}`, draft)
  const draftKeys = new Set(drafts.map(draft => `${draft.projectId}:${draft.id}`))
  const tasks = new Map(items.filter(item => item.type === "task" && item.tag === "client-follow-up").map(item => [`${item.projectId}:${item.id}`, item]))
  const rows: ClientFollowUpRow[] = []
  for (const [key, lead] of combined) {
    const project = ownedProjects.get(lead.projectId)
    if (!project) continue
    const recorded = saved.get(key)
    const task = recorded ? tasks.get(`${lead.projectId}:client-follow-up-${lead.id}`) : undefined
    const date = task?.dueDate ?? recorded?.followUpDate ?? ""
    const state: FollowUpState = task?.status === "done" ? "completed" : !date ? "unscheduled" : !validDate(date) || !validDate(today) ? "invalid" : date < today ? "overdue" : date === today ? "today" : "upcoming"
    rows.push({ lead, project, hasDraft: draftKeys.has(key), date, state, queued: Boolean(task), needsAttention: lead.stage !== "closed" && (state === "overdue" || state === "today") })
  }
  const rank: Record<FollowUpState, number> = { overdue: 0, today: 1, invalid: 2, upcoming: 3, unscheduled: 4, completed: 5 }
  return rows.sort((a, b) => rank[a.state] - rank[b.state] || a.date.localeCompare(b.date) || a.lead.name.localeCompare(b.lead.name) || a.lead.id.localeCompare(b.lead.id))
}

export function filterClientFollowUps(rows: ClientFollowUpRow[], scope: string, query: string, attentionOnly: boolean): ClientFollowUpRow[] {
  const needle = query.trim().toLocaleLowerCase()
  return rows.filter(row => (scope === "all" || row.project.id === scope) && (!attentionOnly || row.needsAttention) &&
    [row.lead.name, row.lead.contactName, row.lead.email, row.lead.phone, row.lead.stage, ...Object.values(clientPanelStageLabels).map(labels => labels[row.lead.stage]), row.lead.nextAction, row.project.name].join(" ").toLocaleLowerCase().includes(needle))
}

/** An unreadable quotation is retained as an error row, never counted as zero. */
export function savedClientQuotations(projects: WorkspaceProject[], items: ProjectItem[], scope: string): SavedQuotation[] {
  const ownedProjects = new Map(projects.map(project => [project.id, project]))
  const result: SavedQuotation[] = []
  for (const item of items) {
    const project = ownedProjects.get(item.projectId)
    if (!project || item.type !== "task" || item.tag !== SERVICE_TAG || (scope !== "all" && scope !== item.projectId)) continue
    try {
      const service = readService(item)
      if (service.quote.length) result.push({ item, project, client: service.client, centimes: quoteTotal(service.quote) })
    } catch (failure) { result.push({ item, project, error: failure instanceof Error ? failure.message : String(failure) }) }
  }
  return result.sort((a, b) => a.project.name.localeCompare(b.project.name) || a.item.title.localeCompare(b.item.title))
}

export function clientPanelLanguage(value: string): "en" | "fr" | "ar" {
  if (/^(ar(?:-|$)|arabic|عرب)/i.test(value.trim())) return "ar"
  if (/^(fr(?:-|$)|french|français)/i.test(value.trim())) return "fr"
  return "en"
}
