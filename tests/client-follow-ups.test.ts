import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import type { ClientLead } from "../src/lib/client-acquisition"
import type { ProjectItem, WorkspaceProject } from "../src/lib/projects"

// Prepare the large UI graph outside timed behavior checks. The SSR case below
// discards this evaluation, seeds storage and imports fresh stores after reset.
await import("../src/components/project/ClientAcquisition")

let followUps: typeof import("../src/lib/client-follow-ups")
let services: typeof import("../src/lib/service-workspace")
beforeAll(async () => {
  vi.resetModules()
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} })
  followUps = await import("../src/lib/client-follow-ups")
  services = await import("../src/lib/service-workspace")
})
afterAll(() => vi.unstubAllGlobals())

const project = (id = "atlas", name = "Café Atlas"): WorkspaceProject => ({ id, name, directive: "", kind: "general", status: "active", tags: [], instructions: "", responseLanguage: "fr", contextLinks: [], providerId: "", expanded: true, created_at: "2026-11-12T00:00:00Z", updated_at: "2026-11-12T00:00:00Z" })
const lead = (patch: Partial<ClientLead> = {}): ClientLead => ({ version: 1, id: "19b6c060-bf8d-4b03-8f00-9257178d3eef", projectId: "atlas", revision: 1, name: "Café Atlas", stage: "proposal", contactName: "Amine", email: "", phone: "+213 555 12 34 56", website: "", sourceIds: [], opportunity: "", scope: "", budget: "Price to discuss", timeline: "", proposal: "", outreach: "", followUpDate: "2026-11-13", nextAction: "Relancer le devis", websiteProjectId: "", previewUrl: "", delivery: { scopeApproved: false, previewReviewed: false, filesDelivered: false, acceptanceRecorded: false }, createdAt: "2026-11-12T00:00:00Z", updatedAt: "2026-11-12T00:00:00Z", ...patch })
const task = (value: ClientLead, patch: Partial<ProjectItem> = {}): ProjectItem => ({ id: `client-follow-up-${value.id}`, projectId: value.projectId, type: "task", tag: "client-follow-up", title: "Follow-up", status: "todo", dueDate: value.followUpDate, ...patch })

describe("daily client follow-ups", () => {
  it("uses the saved Algerian calendar at a UTC date boundary", () => {
    expect(followUps.followUpCalendarDay("Africa/Algiers", new Date("2026-11-12T23:30:00Z"))).toBe("2026-11-13")
    expect(followUps.followUpCalendarDay("UTC", new Date("2026-11-12T23:30:00Z"))).toBe("2026-11-12")
    expect(() => followUps.followUpCalendarDay("bad/timezone")).toThrow()
    expect(() => followUps.followUpCalendarDay("UTC", new Date("broken"))).toThrow("unavailable")
  })

  it("does not call completed tasks overdue even when the lead date is past", () => {
    const saved = lead({ followUpDate: "2026-11-10" })
    const [row] = followUps.clientFollowUpRows([project()], [saved], [], [task(saved, { status: "done" })], "2026-11-13")
    expect(row.state).toBe("completed")
    expect(row.needsAttention).toBe(false)
    expect(row.queued).toBe(true)
  })

  it("shows a newly saved replacement action in Due after its completed same-day task is explicitly updated", async () => {
    const { clientFollowUpTask } = await import("../src/lib/client-acquisition")
    const saved = lead(), completed = { ...clientFollowUpTask(saved), status: "done" as const }
    const replacement = { ...saved, nextAction: "تأكيد مراجعة العرض" }
    const before = followUps.clientFollowUpRows([project()], [replacement], [], [completed], "2026-11-13")
    expect(followUps.filterClientFollowUps(before, "all", "", true)).toHaveLength(0)
    const reopened = clientFollowUpTask(replacement, completed)
    const after = followUps.clientFollowUpRows([project()], [replacement], [], [reopened], "2026-11-13")
    expect(after[0].state).toBe("today")
    expect(after[0].queued).toBe(true)
    expect(followUps.filterClientFollowUps(after, "all", "", true)).toHaveLength(1)
    const done = followUps.clientFollowUpRows([project()], [replacement], [], [{ ...reopened, status: "done" }], "2026-11-13")
    expect(followUps.filterClientFollowUps(done, "all", "", true)).toHaveLength(0)
  })

  it("uses the actual task schedule and never applies a draft's date", () => {
    const saved = lead({ followUpDate: "2026-11-14" })
    const draft = { ...saved, followUpDate: "2026-11-01", nextAction: "Unsaved action" }
    const [row] = followUps.clientFollowUpRows([project()], [saved], [draft], [task(saved, { dueDate: "2026-11-15" })], "2026-11-13")
    expect(row.date).toBe("2026-11-15")
    expect(row.state).toBe("upcoming")
    expect(row.lead.nextAction).toBe(saved.nextAction)
    expect(row.hasDraft).toBe(true)
    const [draftOnly] = followUps.clientFollowUpRows([project()], [], [draft], [], "2026-11-13")
    expect(draftOnly.state).toBe("unscheduled")
    expect(draftOnly.needsAttention).toBe(false)
  })

  it("ignores another project's task and retains the saved date without claiming it is queued", () => {
    const saved = lead({ followUpDate: "2026-11-12" })
    const [row] = followUps.clientFollowUpRows([project()], [saved], [], [task(saved, { projectId: "other", status: "done" })], "2026-11-13")
    expect(row.state).toBe("overdue")
    expect(row.queued).toBe(false)
    expect(row.needsAttention).toBe(true)
    expect(followUps.clientFollowUpRows([project("other")], [saved], [], [], "2026-11-13")).toEqual([])
  })

  it("keeps invalid dates visible and excludes closed clients from daily attention", () => {
    const invalid = lead({ followUpDate: "2026-02-30" })
    expect(followUps.clientFollowUpRows([project()], [invalid], [], [], "2026-11-13")[0].state).toBe("invalid")
    const closed = lead({ stage: "closed", followUpDate: "2026-11-10" })
    const [row] = followUps.clientFollowUpRows([project()], [closed], [], [], "2026-11-13")
    expect(row.needsAttention).toBe(false)
    expect(followUps.filterClientFollowUps([row], "all", "", false)).toHaveLength(1)
    expect(followUps.filterClientFollowUps([row], "all", "", true)).toHaveLength(0)
  })

  it("sorts overdue before today's and future actions, with multilingual search and scope", () => {
    const early = lead({ id: "early", name: "مطعم الأطلس", followUpDate: "2026-11-11", nextAction: "مراجعة العرض" })
    const future = lead({ id: "future", followUpDate: "2026-11-15" })
    const rows = followUps.clientFollowUpRows([project()], [future, lead(), early], [], [], "2026-11-13")
    expect(rows.map(row => row.lead.id)).toEqual(["early", lead().id, "future"])
    expect(followUps.filterClientFollowUps(rows, "all", "مراجعة", true).map(row => row.lead.id)).toEqual(["early"])
    expect(followUps.filterClientFollowUps(rows, "atlas", "relancer", true)).toHaveLength(1)
    expect(followUps.filterClientFollowUps(rows, "other", "", false)).toHaveLength(0)
    expect(followUps.filterClientFollowUps(rows, "all", "+213", false)).toHaveLength(3)
    expect(followUps.filterClientFollowUps(rows, "all", "Proposition partagée", false)).toHaveLength(3)
    expect(followUps.filterClientFollowUps(rows, "all", "تمت مشاركة العرض", false)).toHaveLength(3)
  })

  it("shows exact saved DZD quotations and retains malformed records as recovery rows", () => {
    const draft = { ...services.emptyService("website"), title: "Menu website", client: "Atlas", quote: [{ id: "ff52766e-59c9-4083-a1e4-b15b10b0f958", label: "Menu", quantity: 3, unitPrice: "1200,50" }] }
    const quotation: ProjectItem = { id: "quote", projectId: "atlas", type: "task", tag: services.SERVICE_TAG, title: draft.title, status: "todo", description: JSON.stringify(draft) }
    const unreadable = { ...quotation, id: "broken", description: "{broken" }
    const unrelated = { ...quotation, id: "unrelated", projectId: "other" }
    const empty = { ...quotation, id: "empty", description: JSON.stringify({ ...draft, quote: [] }) }
    const rows = followUps.savedClientQuotations([project()], [quotation, unreadable, unrelated, empty], "all")
    expect(rows).toHaveLength(2)
    expect(rows.find(row => row.item.id === "quote")?.centimes).toBe(360150)
    const corrupt = rows.find(row => row.item.id === "broken")
    expect(corrupt?.error).toBeTruthy()
    expect(corrupt?.centimes).toBeUndefined()
    expect(followUps.savedClientQuotations([project()], [quotation], "other")).toEqual([])
    expect(JSON.stringify(rows)).not.toContain("paid")
  })

  it("uses explicit supported panel languages without claiming an app-wide locale", () => {
    expect(followUps.clientPanelLanguage("ar-DZ")).toBe("ar")
    expect(followUps.clientPanelLanguage("French")).toBe("fr")
    expect(followUps.clientPanelLanguage("auto")).toBe("en")
  })

  it("opens a client by its separate identity without starting a request, and ignores removed projects", async () => {
    const records = new Map<string, string>(), dispatch = vi.fn()
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => records.get(key) ?? null, setItem: (key: string, value: string) => records.set(key, value), removeItem: (key: string) => records.delete(key) })
    vi.stubGlobal("window", { dispatchEvent: dispatch })
    const { useProjects } = await import("../src/lib/projects")
    const { useFriday } = await import("../src/lib/store")
    const { openClientWorkRecord } = await import("../src/lib/work-navigation")
    useProjects.setState({ projects: [project()], items: [], activeId: null, ready: true, loadError: null })
    const orb = useFriday.getState().orb
    openClientWorkRecord("atlas", lead().id)
    expect(useProjects.getState().activeId).toBe("atlas")
    expect(useFriday.getState().tab).toBe("projects")
    expect(JSON.parse(records.get("friday-open-work-record") || "{}")).toEqual({ projectId: "atlas", view: "clients", clientId: lead().id })
    expect(useFriday.getState().orb).toBe(orb)
    expect(dispatch).toHaveBeenCalledTimes(1)
    openClientWorkRecord("removed-project", lead().id)
    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(useProjects.getState().activeId).toBe("atlas")
  })

  it("renders the requested owned lead immediately and never falls through to another client's editor", async () => {
    const requested = lead({ name: "Requested Atlas" }), other = lead({ id: "6680df75-5593-4899-ac47-bc30e693f072", name: "Another client" })
    // Zustand's server renderer reads initial storage, not later setState calls.
    vi.resetModules()
    const stored = new Map<string, string>([
      ["friday-client-leads-v1", JSON.stringify({ version: 1, leads: [other, requested] })],
      ["friday-project-workspace-v2", JSON.stringify({ version: 2, projects: [project()], activeId: "atlas", items: [task(requested, { status: "done" }), task(other, { projectId: "foreign", status: "done" })] })],
      ["friday-daily-work-v1", JSON.stringify({ version: 1, preferences: { timezone: "bad/timezone" } })],
    ])
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: () => {} })
    const { createElement } = await import("react")
    const { renderToStaticMarkup } = await import("react-dom/server")
    const { ClientAcquisition } = await import("../src/components/project/ClientAcquisition")
    const owned = renderToStaticMarkup(createElement(ClientAcquisition, { project: project(), initialClientId: requested.id }))
    expect(owned).toContain('value="Requested Atlas"')
    expect(owned).not.toContain('value="Another client"')
    expect(owned).toContain("The saved timezone is invalid")
    expect(owned.match(/Follow-up completed/g)).toHaveLength(1)
    expect(owned).not.toContain("Follow-up due")
    const foreign = renderToStaticMarkup(createElement(ClientAcquisition, { project: project(), initialClientId: "missing-client" }))
    expect(foreign).not.toContain('value="Requested Atlas"')
    expect(foreign).not.toContain('value="Another client"')
  })
})
