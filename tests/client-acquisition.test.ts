import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

describe("client acquisition", () => {
  let storage: Map<string, string>
  beforeEach(() => {
    vi.resetModules(); storage = new Map()
    vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) })
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.doUnmock("../src/lib/ipc") })

  async function fixture() {
    const projects = await import("../src/lib/projects")
    const daily = await import("../src/lib/daily-work")
    const client = await import("../src/lib/client-acquisition")
    const project = projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "Café Atlas · Website", tags: "business-website" })
    projects.useProjects.getState().saveProject(project)
    const source = daily.newCapture({ id: `${project.id}-business-source`, projectId: project.id, title: "Business listing", text: JSON.stringify({ name: "Café Atlas", website: "https://atlas.example", email: null, phone: null }) })
    await daily.useDailyWork.getState().saveCapture(source)
    return { ...client, ...projects, ...daily, project, source }
  }

  it("uses saved business facts and an existing website project without inventing contact details", async () => {
    const context = await fixture()
    const lead = context.newClientLead(context.project)
    expect(lead.name).toBe("Café Atlas")
    expect(lead.websiteProjectId).toBe(context.project.id)
    expect(lead.email).toBe(""); expect(lead.phone).toBe("")
    const verified = context.newCapture({ ...context.source, id: `${context.project.id}-business-verified`, text: JSON.stringify({ name: "Atlas Café", email: "owner@atlas.example", website: "javascript:alert(1)" }) })
    await context.useDailyWork.getState().saveCapture(verified)
    const updated = context.newClientLead(context.project)
    expect(updated.name).toBe("Atlas Café"); expect(updated.email).toBe("owner@atlas.example"); expect(updated.website).toBe("")
    expect(updated.sourceIds).toEqual([verified.id])
    expect(context.useProjects.getState().projects).toHaveLength(1)
  })

  it("builds editable drafts from the supplied scope and available research without fabricated terms", async () => {
    const context = await fixture()
    const lead = { ...context.newClientLead(context.project), scope: "A menu, directions and contact page." }
    const drafts = context.createClientDrafts(lead, context.clientProjectSources(context.project.id))
    expect(drafts.proposal).toContain(context.source.text)
    expect(drafts.proposal).toContain(context.source.id)
    expect(drafts.proposal).toContain("To be agreed after scope review")
    expect(drafts.outreach).toContain("A menu, directions and contact page.")
    expect(drafts.outreach).not.toContain("owner@")
    expect(() => context.createClientDrafts({ ...lead, scope: "" }, context.clientProjectSources(context.project.id))).toThrow("Describe the work")
    expect(() => context.createClientDrafts(lead, [])).toThrow("Select available saved research")
  })

  it("retains all field edits across remount and keeps saved records revision checked", async () => {
    const context = await fixture()
    const lead = { ...context.newClientLead(context.project), scope: "Menu", proposal: "Edited proposal", outreach: "Edited outreach", followUpDate: "2026-11-12", nextAction: "Review the proposal" }
    context.useClientAcquisition.getState().draft(lead)
    vi.resetModules()
    const reopened = await import("../src/lib/client-acquisition")
    expect(reopened.useClientAcquisition.getState().drafts[0]).toEqual(lead)
    const saved = await reopened.useClientAcquisition.getState().save(lead)
    expect(saved.revision).toBe(1)
    expect(reopened.useClientAcquisition.getState().drafts).toEqual([])
    await expect(reopened.useClientAcquisition.getState().save(lead)).rejects.toThrow("changed elsewhere")
    vi.resetModules()
    const restarted = await import("../src/lib/client-acquisition")
    await restarted.useClientAcquisition.getState().load(lead.projectId)
    expect(restarted.useClientAcquisition.getState().leads[0].proposal).toBe("Edited proposal")
    expect(restarted.useClientAcquisition.getState().leads[0].nextAction).toBe("Review the proposal")
  })

  it("retains drafts and the previous saved record when storage rejects a save", async () => {
    const context = await fixture()
    const saved = await context.useClientAcquisition.getState().save(context.newClientLead(context.project))
    const draft = { ...saved, proposal: "Keep my new proposal" }
    context.useClientAcquisition.getState().draft(draft)
    vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: () => { throw new Error("Quota exceeded") } })
    await expect(context.useClientAcquisition.getState().save(draft)).rejects.toThrow("Quota exceeded")
    expect(context.useClientAcquisition.getState().drafts[0].proposal).toBe("Keep my new proposal")
    expect(context.useClientAcquisition.getState().leads[0].proposal).toBe("")
  })

  it("preserves corrupt saved drafts and warns rather than overwriting them", async () => {
    storage.set("friday-client-lead-drafts-v1", "{broken")
    const context = await fixture()
    const draft = context.newClientLead(context.project)
    context.useClientAcquisition.getState().draft(draft)
    expect(context.useClientAcquisition.getState().draftError).toContain("preserved")
    expect(context.useClientAcquisition.getState().drafts[0]).toEqual(draft)
    expect(storage.get("friday-client-lead-drafts-v1")).toBe("{broken")
  })

  it("blocks removed sources and cross-project source attachment before saving", async () => {
    const context = await fixture()
    const lead = context.newClientLead(context.project)
    context.useDailyWork.setState({ captures: [] })
    await expect(context.useClientAcquisition.getState().save(lead)).rejects.toThrow("source was removed")
    context.useDailyWork.setState({ captures: [{ ...context.source, projectId: "another-project" }] })
    await expect(context.useClientAcquisition.getState().save(lead)).rejects.toThrow("source was removed")
    context.useProjects.getState().removeProject(context.project.id)
    await expect(context.useClientAcquisition.getState().save({ ...lead, sourceIds: [] })).rejects.toThrow("no longer exists")
  })

  it("creates one dated follow-up task with retained evidence and does not reopen unchanged completed tasks", async () => {
    const context = await fixture()
    const lead = { ...context.newClientLead(context.project), followUpDate: "2026-11-12", nextAction: "Confirm the scope" }
    const saved = await context.useClientAcquisition.getState().save(lead)
    const first = await context.saveClientFollowUp(saved)
    const second = await context.saveClientFollowUp(saved)
    expect(first.id).toBe(second.id)
    expect(context.useProjects.getState().items).toHaveLength(1)
    expect(first.sourceIds).toEqual([context.source.id])
    expect(first.dueDate).toBe("2026-11-12")
    await context.saveDurableItem({ ...first, status: "done" })
    expect((await context.saveClientFollowUp(saved)).status).toBe("done")
    expect(context.clientFollowUpTask({ ...saved, followUpDate: "2026-11-15" }, { ...first, status: "done" }).status).toBe("todo")
    await expect(context.saveClientFollowUp({ ...saved, nextAction: "Unsaved edit" })).rejects.toThrow("Save the lead")
  })

  it("reopens a saved replacement action on the same day while preserving its task identity and evidence", async () => {
    const context = await fixture()
    const saved = await context.useClientAcquisition.getState().save({ ...context.newClientLead(context.project), followUpDate: "2026-11-13", nextAction: "Relire le devis" })
    const first = await context.saveClientFollowUp(saved)
    await context.saveDurableItem({ ...first, status: "done", priority: "high" })
    const replacement = await context.useClientAcquisition.getState().save({ ...saved, nextAction: "تأكيد موعد مراجعة العرض" })
    const reopened = await context.saveClientFollowUp(replacement)
    expect(reopened.status).toBe("todo")
    expect(reopened.id).toBe(first.id)
    expect(reopened.title).toContain(replacement.nextAction)
    expect(reopened.projectId).toBe(first.projectId)
    expect(reopened.sourceIds).toEqual(first.sourceIds)
    expect(reopened.sourceLinks).toEqual(first.sourceLinks)
    expect(reopened.priority).toBe("high")
    expect(context.useProjects.getState().items).toHaveLength(1)
    await context.saveDurableItem({ ...reopened, status: "done" })
    expect((await context.saveClientFollowUp(replacement)).status).toBe("done")
    const spaced = await context.useClientAcquisition.getState().save({ ...replacement, nextAction: `  ${replacement.nextAction}  ` })
    expect((await context.saveClientFollowUp(spaced)).status).toBe("done")
    expect(context.clientFollowUpTask(replacement, { ...reopened, status: "in-progress" }).status).toBe("in-progress")
    expect(context.clientFollowUpTask({ ...replacement, name: "Café Atlas : Oran" }, { ...reopened, status: "done" }).status).toBe("todo")
    expect(() => context.clientFollowUpTask(replacement, { ...reopened, projectId: "foreign" })).toThrow("another lead or project")
  })

  it("rejects invalid dates, unsafe links and uncompleted delivery claims", async () => {
    const context = await fixture(), lead = context.newClientLead(context.project)
    expect(context.validClientDate("2028-02-29")).toBe(true)
    expect(context.validClientDate("2026-02-29")).toBe(false)
    for (const previewUrl of ["javascript:alert(1)", "file:///C:/private", "https://user:secret@example.com"]) expect(() => context.validateClientLead({ ...lead, previewUrl })).toThrow("HTTP or HTTPS")
    expect(() => context.validateClientLead({ ...lead, stage: "delivered" })).toThrow("delivery checklist")
    expect(context.validateClientLead({ ...lead, stage: "delivered", delivery: { scopeApproved: true, previewReviewed: true, filesDelivered: true, acceptanceRecorded: true } }).stage).toBe("delivered")
  })

  it("captures native save identity even when the user selects another project before completion", async () => {
    let finish: ((value: unknown) => void) | undefined
    const invoke = vi.fn((command: string, args?: Record<string, unknown>) => {
      if (command === "save_client_lead") return new Promise(resolve => { finish = resolve })
      return Promise.resolve(args)
    })
    vi.doMock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: invoke }))
    const projects = await import("../src/lib/projects"), daily = await import("../src/lib/daily-work"), client = await import("../src/lib/client-acquisition")
    const first = projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "First" })
    const second = projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "Second" })
    projects.useProjects.setState({ projects: [first, second], activeId: first.id, ready: true, loadError: null })
    daily.useDailyWork.setState({ ready: true, error: null })
    const lead = { ...client.newClientLead(first), name: "First client" }
    client.useClientAcquisition.getState().draft(lead)
    const pending = client.useClientAcquisition.getState().save(lead)
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"))
    projects.useProjects.setState({ activeId: second.id })
    finish?.({ ...lead, revision: 1 })
    const saved = await pending
    expect(saved.projectId).toBe(first.id)
    expect(projects.useProjects.getState().activeId).toBe(second.id)
    expect(invoke.mock.calls.find(call => call[0] === "save_client_lead")?.[1]?.expectedRevision).toBe(0)
    expect(client.useClientAcquisition.getState().leads[0].projectId).toBe(first.id)
  })
})
