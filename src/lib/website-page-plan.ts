import { create } from "zustand"
import { z } from "zod"
import type { WebsiteDraft } from "./better-tstack"
import type { Capture } from "./daily-work"
import { brandContext, brandReviewIssue } from "./brand-kit"
import { websiteDesignTemplate, websiteDesignTemplateSource } from "./website-design-templates"

const sectionSchema = z.object({ id: z.string().uuid(), title: z.string().max(160), copy: z.string().max(4000) })
const pageSchema = z.object({
  id: z.string().uuid(), title: z.string().max(160), path: z.string().max(160), inNavigation: z.boolean(),
  sections: z.array(sectionSchema).min(1).max(16),
})
export const websitePagePlanSchema = z.object({
  version: z.literal(1), id: z.string().uuid(), projectId: z.string().min(1).max(200), revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  pages: z.array(pageSchema).min(1).max(12),
  approval: z.object({ revision: z.number().int().min(1), context: z.string().max(1_500_000), approvedAt: z.string().datetime() }).optional(),
}).superRefine((plan, context) => {
  const ids = plan.pages.flatMap(page => [page.id, ...page.sections.map(section => section.id)])
  if (new Set(ids).size !== ids.length) context.addIssue({ code: z.ZodIssueCode.custom, message: "Page and section identifiers must be unique." })
})
export type WebsitePagePlan = z.infer<typeof websitePagePlanSchema>
export type WebsitePlannedPage = WebsitePagePlan["pages"][number]
export type WebsitePlannedSection = WebsitePlannedPage["sections"][number]
const savedSchema = z.object({ version: z.literal(1), plans: z.array(websitePagePlanSchema).max(500) }).superRefine((data, context) => {
  if (new Set(data.plans.map(plan => plan.projectId)).size !== data.plans.length) context.addIssue({ code: z.ZodIssueCode.custom, message: "Only one page plan is allowed per project." })
})
const storageKey = "friday-website-page-plans-v1"
const sectionNames = { offer: "Introduction", services: "Services", contact: "Contact", faq: "Questions & answers" }

export function newWebsiteSection(title = "New section"): WebsitePlannedSection { return { id: crypto.randomUUID(), title, copy: "" } }
export function newWebsitePage(index: number): WebsitePlannedPage {
  return { id: crypto.randomUUID(), title: `Page ${index}`, path: `/page-${index}`, inNavigation: true, sections: [newWebsiteSection("Introduction")] }
}
export function newWebsitePagePlan(draft: WebsiteDraft): WebsitePagePlan {
  return { version: 1, id: crypto.randomUUID(), projectId: draft.projectId, revision: 1, pages: [{ id: crypto.randomUUID(), title: "Home", path: "/", inNavigation: true, sections: draft.sections.map(section => newWebsiteSection(sectionNames[section])) }] }
}

/** The bounded, quoted evidence that both approval and implementation consume. */
export function websitePlanSources(draft: WebsiteDraft, sources: Capture[]) {
  return draft.sourceIds.map(id => {
    const source = sources.find(value => value.id === id && value.projectId === draft.projectId)
    if (!source) return { id, missing: true as const }
    return { id: source.id, title: source.title, url: source.url, path: source.path, text: source.text.slice(0, 8000), truncated: source.text.length > 8000, sourceLength: source.text.length, capturedAt: source.capturedAt, extractionError: source.extractionError }
  })
}
function websitePlanBrief(draft: WebsiteDraft, sources: Capture[]) {
  const template = websiteDesignTemplate(draft.templateId ?? "local-services")
  return { projectId: draft.projectId, siteName: draft.siteName, goal: draft.brief, designStyle: draft.style, designDirection: draft.direction, language: draft.language, sections: draft.sections, preset: draft.preset,
    designTemplate: { id: template.id, name: template.name, audience: template.audience, description: template.description, pattern: template.pattern, sourceLabel: template.sourceLabel, sourceUrl: template.sourceUrl, inspoCaptureUrl: template.inspoCaptureUrl, theme: template.theme, markup: websiteDesignTemplateSource(template.id) },
    sourceEvidence: websitePlanSources(draft, sources), brand: brandContext(draft.projectId) }
}
export function websitePlanContext(draft: WebsiteDraft, sources: Capture[]): string {
  return JSON.stringify(websitePlanBrief(draft, sources))
}
export function websitePagePlanIssue(plan: WebsitePagePlan): string | null {
  if (!websitePagePlanSchema.safeParse(plan).success) return "Keep 1–12 pages with 1–16 sections each, within the displayed text limits."
  const paths = new Set<string>()
  for (const page of plan.pages) {
    if (!page.title.trim()) return "Give every page a title."
    if (!/^\/(?:[\p{L}\p{N}_-]+(?:\/[\p{L}\p{N}_-]+)*)?$/u.test(page.path.normalize("NFC"))) return "Use local page routes such as /, /services or /خدمات, without spaces, queries or trailing slashes."
    const path = page.path.normalize("NFC").toLowerCase()
    if (paths.has(path)) return "Give each page a unique route."
    paths.add(path)
    if (page.sections.some(section => !section.title.trim() || !section.copy.trim())) return `Add a heading and draft copy to every section on ${page.title}. Mark unknown facts explicitly.`
  }
  if (!paths.has("/")) return "Keep one home page at / so the website has an entry point."
  return null
}
export function websitePlanApprovalIssue(plan: WebsitePagePlan | undefined, draft: WebsiteDraft, sources: Capture[]): string | null {
  const brandIssue = brandReviewIssue(draft.projectId)
  if (brandIssue) return brandIssue
  if (!plan || plan.projectId !== draft.projectId) return "Create and approve this website's page plan before building its content."
  const issue = websitePagePlanIssue(plan)
  if (issue) return issue
  if (!draft.siteName.trim() || !draft.brief.trim() || !draft.language.trim()) return "Complete the website name, goal and language before approving the page plan."
  const evidence = websitePlanSources(draft, sources)
  if (evidence.some(source => "missing" in source)) return "A selected source is missing. Review the website's source selection."
  if (evidence.some(source => "extractionError" in source && source.extractionError !== undefined)) return "A selected source has an extraction error. Repair or remove it before approving the page plan."
  // Native persistence and source resolution bound UTF-8 bytes, including the
  // second JSON encoding around capture.text. Reserve room for receipt metadata.
  const text = JSON.stringify({ ...websitePlanBrief(draft, sources), pagePlan: { id: plan.id, revision: plan.revision, pages: plan.pages } }, null, 2)
  if (new TextEncoder().encode(JSON.stringify({ text })).byteLength > 800_000) return "This page plan and its quoted sources are too large for one content brief. Shorten the copy or select fewer sources before approving."
  if (!plan.approval || plan.approval.revision !== plan.revision || plan.approval.context !== websitePlanContext(draft, sources)) return "Review and approve the current page plan, brief and quoted sources before building content."
  return null
}
function initial() {
  try { const raw = localStorage.getItem(storageKey); return { ...(raw ? savedSchema.parse(JSON.parse(raw)) : { version: 1 as const, plans: [] }), storageError: null } }
  catch { return { version: 1 as const, plans: [] as WebsitePagePlan[], storageError: "Saved page plans could not be read. Their original data is retained; repair or export it before saving changes." } }
}
interface PagePlansStore {
  version: 1; plans: WebsitePagePlan[]; storageError: string | null; unsavedProjectIds: string[]; draftError: string | null
  ensure: (draft: WebsiteDraft) => WebsitePagePlan
  save: (plan: WebsitePagePlan) => void
  approve: (draft: WebsiteDraft, sources: Capture[]) => void
}
export const useWebsitePagePlans = create<PagePlansStore>((set, get) => {
  const persist = (plan: WebsitePagePlan) => {
    if (get().storageError) throw new Error(get().storageError || "Unreadable page plans")
    const data = savedSchema.parse({ version: 1, plans: [...get().plans.filter(value => value.projectId !== plan.projectId), plan] })
    try { localStorage.setItem(storageKey, JSON.stringify(data)) }
    catch {
      const message = "Page plan could not be saved. Your edits remain in this window; retry saving before approving or building."
      set({ ...data, unsavedProjectIds: [...new Set([...get().unsavedProjectIds, plan.projectId])], draftError: message })
      throw new Error(message)
    }
    const unsavedProjectIds = get().unsavedProjectIds.filter(id => id !== plan.projectId)
    set({ ...data, unsavedProjectIds, draftError: unsavedProjectIds.length ? get().draftError : null })
  }
  return { ...initial(), unsavedProjectIds: [], draftError: null,
    ensure: draft => {
      const saved = get().plans.find(plan => plan.projectId === draft.projectId)
      if (saved) return saved
      const plan = newWebsitePagePlan(draft); persist(plan); return plan
    },
    save: input => {
      const parsed = websitePagePlanSchema.parse(input), existing = get().plans.find(plan => plan.projectId === parsed.projectId)
      if (existing && (existing.id !== parsed.id || existing.revision !== parsed.revision)) throw new Error("This page plan changed. Reopen it before applying older edits.")
      const changed = existing && JSON.stringify(existing.pages) !== JSON.stringify(parsed.pages)
      // Only approve() can grant approval; callers cannot copy an approval onto different content.
      persist({ ...parsed, revision: changed ? parsed.revision + 1 : parsed.revision, approval: changed ? undefined : existing?.approval })
    },
    approve: (draft, sources) => {
      if (get().unsavedProjectIds.includes(draft.projectId)) throw new Error("Save the page plan before approving it.")
      const plan = get().plans.find(value => value.projectId === draft.projectId)
      if (!plan) throw new Error("Save a page plan before approving it.")
      const approved: WebsitePagePlan = { ...plan, approval: { revision: plan.revision, context: websitePlanContext(draft, sources), approvedAt: new Date().toISOString() } }
      const issue = websitePlanApprovalIssue(approved, draft, sources)
      if (issue) throw new Error(issue)
      persist(approved)
    },
  }
})
