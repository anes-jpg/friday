import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { WebsiteDraft } from "../src/lib/better-tstack"
import type { Capture } from "../src/lib/daily-work"

let storage: Map<string, string>
const draft: WebsiteDraft = { version: 1, projectId: "atlas", step: 1, preset: "business", name: "atlas-site", packageManager: "pnpm", siteName: "Café Atlas", brief: "A bilingual café website", direction: "Editorial", style: "editorial", language: "French and Arabic", sections: ["offer", "contact"], sourceIds: [] }
const source: Capture = { id: "source", projectId: "atlas", title: "Owner facts", sourceKind: "idea", text: "Hours remain unknown.", capturedAt: "2026-11-10T10:00:00.000Z", inbox: false }
beforeEach(() => {
  vi.resetModules(); storage = new Map()
  vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) })
})
afterEach(() => { vi.unstubAllGlobals() })
async function fixture() {
  const c = await import("../src/lib/website-page-plan")
  const plan = c.newWebsitePagePlan(draft)
  plan.pages[0].sections = plan.pages[0].sections.map(section => ({ ...section, copy: "Horaires à confirmer par le propriétaire. المواعيد تحتاج إلى تأكيد." }))
  c.useWebsitePagePlans.getState().save(plan)
  return { ...c, plan }
}
describe("saved website page plans", () => {
  it("creates an unapproved home plan and keeps Arabic/French copy across reload", async () => {
    const c = await fixture()
    expect(c.plan.pages[0]).toMatchObject({ title: "Home", path: "/", inNavigation: true })
    expect(c.plan.approval).toBeUndefined()
    c.useWebsitePagePlans.getState().approve(draft, [])
    vi.resetModules()
    const reopened = await import("../src/lib/website-page-plan")
    const plan = reopened.useWebsitePagePlans.getState().plans[0]
    expect(plan.pages[0].sections[0].copy).toContain("المواعيد")
    expect(reopened.websitePlanApprovalIssue(plan, draft, [])).toBeNull()
  })
  it("invalidates approval for copy, navigation, order, sections, pages and rejects older edits", async () => {
    const c = await fixture()
    c.useWebsitePagePlans.getState().approve(draft, [])
    let current = c.useWebsitePagePlans.getState().plans[0]
    const extra = c.newWebsitePage(2)
    extra.title = "خدمات"; extra.path = "/خدمات"; extra.sections[0].copy = "Nos services. خدماتنا."
    c.useWebsitePagePlans.getState().save({ ...current, pages: [...current.pages, extra] })
    expect(c.useWebsitePagePlans.getState().plans[0]).toMatchObject({ revision: 2, approval: undefined })
    expect(() => c.useWebsitePagePlans.getState().save(current)).toThrow("changed")
    c.useWebsitePagePlans.getState().approve(draft, [])
    current = c.useWebsitePagePlans.getState().plans[0]
    c.useWebsitePagePlans.getState().save({ ...current, pages: [...current.pages].reverse().map(page => ({ ...page, inNavigation: false, sections: [...page.sections].reverse() })) })
    expect(c.useWebsitePagePlans.getState().plans[0]).toMatchObject({ revision: 3, approval: undefined })
    c.useWebsitePagePlans.getState().approve(draft, [])
    current = c.useWebsitePagePlans.getState().plans[0]
    c.useWebsitePagePlans.getState().save({ ...current, pages: current.pages.filter(page => page.path === "/").map(page => ({ ...page, sections: [{ ...page.sections[0], copy: "New owner-approved wording" }] })) })
    expect(c.useWebsitePagePlans.getState().plans[0]).toMatchObject({ revision: 4, approval: undefined })
  })
  it("binds approval to brief, language, selected sources and exact quoted evidence", async () => {
    const c = await fixture(), sourcedDraft = { ...draft, sourceIds: [source.id] }
    const captureDraft = { ...sourcedDraft, templateId: "creative-practice" as const }
    const capturedTemplate = JSON.parse(c.websitePlanContext(captureDraft, [source])) as { designTemplate: { inspoCaptureUrl?: string } }
    expect(capturedTemplate.designTemplate.inspoCaptureUrl).toMatch(/^https:\/\//)
    c.useWebsitePagePlans.getState().approve(sourcedDraft, [source])
    const plan = c.useWebsitePagePlans.getState().plans[0]
    expect(c.websitePlanApprovalIssue(plan, sourcedDraft, [source])).toBeNull()
    expect(c.websitePlanApprovalIssue(plan, { ...sourcedDraft, step: 3 }, [source])).toBeNull()
    for (const patch of [{ brief: "Changed" }, { language: "Arabic" }, { direction: "New art direction" }, { sourceIds: [] }, { templateId: "hospitality" }]) expect(c.websitePlanApprovalIssue(plan, { ...sourcedDraft, ...patch }, [source])).toContain("Review and approve")
    for (const patch of [{ text: "Changed facts" }, { title: "Changed attribution" }, { url: "https://example.test" }, { path: "C:/different.txt" }]) expect(c.websitePlanApprovalIssue(plan, sourcedDraft, [{ ...source, ...patch }])).toContain("Review and approve")
    expect(c.websitePlanApprovalIssue(plan, sourcedDraft, [{ ...source, projectId: "another" }])).toContain("missing")
    expect(c.websitePlanApprovalIssue(plan, sourcedDraft, [{ ...source, extractionError: "Unable to read document" }])).toContain("extraction error")
    expect(c.websitePlanApprovalIssue(plan, sourcedDraft, [{ ...source, extractionError: "" }])).toContain("extraction error")
  })
  it("allows Unicode local routes and rejects ambiguous, duplicate or unsafe routes", async () => {
    const c = await fixture(), page = c.newWebsitePage(2)
    page.title = "À propos / خدمات"; page.sections[0].copy = "Our story. قصتنا."
    for (const path of ["/à-propos", "/خدمات", "/services/local"]) expect(c.websitePagePlanIssue({ ...c.plan, pages: [...c.plan.pages, { ...page, path }] })).toBeNull()
    for (const path of ["https://example.com", "//remote", "/../secret", "/%2e%2e/secret", "/services?x=1", "/page#target", "/page/", "/with space", "\\page", "/"]) expect(c.websitePagePlanIssue({ ...c.plan, pages: [...c.plan.pages, { ...page, path }] })).not.toBeNull()
    const pages = [{ ...c.plan.pages[0], path: "/CAFÉ" }, { ...page, path: "/cafe\u0301" }]
    expect(c.websitePagePlanIssue({ ...c.plan, pages })).toContain("unique route")
    expect(c.websitePagePlanIssue({ ...c.plan, pages: [{ ...page, path: "/about" }] })).toContain("home page")
  })
  it("keeps projects isolated and refuses empty copy, duplicate ids and forged approvals", async () => {
    const c = await fixture(), fresh = c.newWebsitePagePlan({ ...draft, projectId: "other" })
    c.useWebsitePagePlans.getState().save(fresh)
    expect(c.useWebsitePagePlans.getState().plans).toHaveLength(2)
    expect(c.websitePlanApprovalIssue(c.plan, { ...draft, projectId: "other" }, [])).toContain("this website")
    expect(() => c.useWebsitePagePlans.getState().approve({ ...draft, projectId: "other" }, [])).toThrow("draft copy")
    expect(() => c.useWebsitePagePlans.getState().save({ ...c.plan, pages: [c.plan.pages[0], c.plan.pages[0]] })).toThrow()
    c.useWebsitePagePlans.getState().save({ ...c.plan, approval: { revision: 1, context: c.websitePlanContext(draft, []), approvedAt: new Date().toISOString() } })
    expect(c.useWebsitePagePlans.getState().plans.find(plan => plan.projectId === draft.projectId)?.approval).toBeUndefined()
  })
  it("preserves unreadable storage and refuses overwrite", async () => {
    storage.set("friday-website-page-plans-v1", "{corrupt")
    const c = await import("../src/lib/website-page-plan")
    expect(c.useWebsitePagePlans.getState().storageError).toContain("could not be read")
    expect(() => c.useWebsitePagePlans.getState().ensure(draft)).toThrow("could not be read")
    expect(storage.get("friday-website-page-plans-v1")).toBe("{corrupt")
  })
  it("retains unsaved edits and blocks approval until a durable retry succeeds", async () => {
    const c = await fixture(), original = storage.get("friday-website-page-plans-v1")
    vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: () => { throw new Error("quota") } })
    expect(() => c.useWebsitePagePlans.getState().save({ ...c.plan, pages: c.plan.pages.map(page => ({ ...page, title: "Keep this edit" })) })).toThrow("could not be saved")
    expect(c.useWebsitePagePlans.getState().plans[0].pages[0].title).toBe("Keep this edit")
    expect(storage.get("friday-website-page-plans-v1")).toBe(original)
    expect(() => c.useWebsitePagePlans.getState().approve(draft, [])).toThrow("Save the page plan")
    vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) })
    c.useWebsitePagePlans.getState().save(c.useWebsitePagePlans.getState().plans[0])
    c.useWebsitePagePlans.getState().approve(draft, [])
    expect(c.useWebsitePagePlans.getState().unsavedProjectIds).toEqual([])
    expect(c.websitePlanApprovalIssue(c.useWebsitePagePlans.getState().plans[0], draft, [])).toBeNull()
  })
  it("bounds the combined serialized copy and sources including JSON escaping", async () => {
    const c = await fixture()
    const sources = Array.from({ length: 64 }, (_, index) => ({ ...source, id: `source-${index}`, text: '"'.repeat(8000) }))
    const sourced = { ...draft, sourceIds: sources.map(value => value.id) }
    expect(() => c.useWebsitePagePlans.getState().approve(sourced, sources)).toThrow("too large")
    const arabicSources = sources.map(value => ({ ...value, text: "ع".repeat(8000) }))
    expect(() => c.useWebsitePagePlans.getState().approve(sourced, arabicSources)).toThrow("too large")
    const evidence = c.websitePlanSources({ ...draft, sourceIds: [source.id] }, [{ ...source, text: "a".repeat(9000) }])
    expect(evidence[0]).toMatchObject({ text: "a".repeat(8000), truncated: true, sourceLength: 9000 })
  })
})
