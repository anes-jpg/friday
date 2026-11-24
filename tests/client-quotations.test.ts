import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

describe("client quotation snapshots", () => {
  let storage: Map<string, string>
  beforeEach(() => {
    vi.resetModules(); storage = new Map()
    vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) })
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.doUnmock("../src/lib/ipc") })
  async function fixture() {
    const projects = await import("../src/lib/projects"), clients = await import("../src/lib/client-acquisition"), services = await import("../src/lib/service-workspace"), quotations = await import("../src/lib/client-quotations")
    const project = projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "Client work", responseLanguage: "fr" })
    projects.useProjects.getState().saveProject(project)
    const lead = await clients.useClientAcquisition.getState().save({ ...clients.newClientLead(project, []), name: "Atlas", contactName: "سارة", phone: "+213 555 00 00 00" })
    const draft = { ...services.emptyService("quotation"), title: "Site vitrine", client: "Atlas", terms: "Deux révisions.\nالتسليم بعد مراجعة المحتوى.", quote: [{ id: crypto.randomUUID(), label: "Accueil | الصفحة الرئيسية", quantity: 3, unitPrice: "1200,25" }] }
    const item = await services.saveService(project.id, draft)
    await quotations.useClientQuotations.getState().load(project.id)
    return { ...projects, ...clients, ...services, ...quotations, project, lead, draft, item }
  }
  it("binds exact client IDs and freezes source facts without updating the lead or service", async () => {
    const c = await fixture(), other = await c.useClientAcquisition.getState().save({ ...c.newClientLead(c.project, []), name: c.lead.name })
    const first = await c.useClientQuotations.getState().prepare(c.lead, c.item, "fr"), second = await c.useClientQuotations.getState().prepare(other, c.item, "ar")
    expect(first.clientId).toBe(c.lead.id); expect(second.clientId).toBe(other.id); expect(first.id).not.toBe(second.id)
    expect(first.totalCentimes).toBe(360_075); expect(first.lines[0].unitCentimes).toBe(120_025)
    expect(first.clientRevision).toBe(c.lead.revision); expect(c.useClientAcquisition.getState().leads.find(value => value.id === c.lead.id)).toEqual(c.lead)
    expect(c.useProjects.getState().items[0]).toEqual(c.item)
    await c.saveService(c.project.id, { ...c.readService(c.item), title: "A changed service", quote: [{ ...c.draft.quote[0], unitPrice: "1" }] }, c.item)
    expect(c.useClientQuotations.getState().records.find(value => value.id === first.id)).toEqual(first)
    vi.resetModules()
    const restarted = await import("../src/lib/client-quotations")
    await restarted.useClientQuotations.getState().load(c.project.id)
    expect(restarted.useClientQuotations.getState().records.find(value => value.id === first.id)).toEqual(first)
  })
  it("rejects unsaved client edits and retained source drafts without clearing them", async () => {
    const c = await fixture(), edited = { ...c.lead, proposal: "Keep this unfinished draft" }
    c.useClientAcquisition.getState().draft(edited)
    await expect(c.useClientQuotations.getState().prepare(c.lead, c.item, "fr")).rejects.toThrow("current edits")
    await expect(c.useClientQuotations.getState().prepare(edited, c.item, "fr")).rejects.toThrow("current edits")
    expect(c.useClientAcquisition.getState().drafts[0]).toEqual(edited)
    c.useClientAcquisition.getState().discard(c.lead.id)
    const draft = { ...c.readService(c.item), terms: "Unsaved changes" }
    c.writeServiceRecovery(c.project.id, draft, c.item)
    await expect(c.useClientQuotations.getState().prepare(c.lead, c.item, "fr")).rejects.toThrow("retained draft")
    expect(c.readServiceRecovery(c.project.id)?.draft).toEqual(draft)
  })
  it("rejects cross-project, removed and same-revision raw source replacements", async () => {
    const c = await fixture(), foreign = c.projectFromDraft({ ...c.emptyProjectDraft, name: "Other" })
    c.useProjects.getState().saveProject(foreign)
    await expect(c.useClientQuotations.getState().prepare(c.lead, { ...c.item, projectId: foreign.id }, "fr")).rejects.toThrow("client's project")
    const changed = { ...c.item, description: JSON.stringify({ ...c.readService(c.item), terms: "Changed without a new revision" }) }
    c.useProjects.getState().saveItem(changed)
    await expect(c.useClientQuotations.getState().prepare(c.lead, c.item, "fr")).rejects.toThrow("engagement changed")
    c.useProjects.getState().removeItem(c.item.id)
    await expect(c.useClientQuotations.getState().prepare(c.lead, c.item, "fr")).rejects.toThrow("engagement changed")
    expect(c.useClientQuotations.getState().records).toEqual([])
  })
  it("distinguishes same-name services by exact source ID", async () => {
    const c = await fixture(), secondItem = await c.saveService(c.project.id, { ...c.draft, quote: [{ ...c.draft.quote[0], unitPrice: "42.00" }] })
    expect(secondItem.title).toBe(c.item.title)
    const first = await c.useClientQuotations.getState().prepare(c.lead, c.item, "fr"), second = await c.useClientQuotations.getState().prepare(c.lead, secondItem, "fr")
    expect(first.serviceItemId).toBe(c.item.id); expect(second.serviceItemId).toBe(secondItem.id)
    expect(first.totalCentimes).toBe(360_075); expect(second.totalCentimes).toBe(12_600)
  })
  it("checks persisted browser client revisions and exact raw source rather than trusting memory", async () => {
    const c = await fixture(), key = "friday-client-leads-v1", original = storage.get(key) as string
    const saved = JSON.parse(original) as { version: number; leads: typeof c.lead[] }
    storage.set(key, JSON.stringify({ ...saved, leads: [{ ...c.lead, revision: c.lead.revision + 1 }] }))
    await expect(c.useClientQuotations.getState().prepare(c.lead, c.item, "fr")).rejects.toThrow("client changed in storage")
    storage.set(key, original)
    const workspaceKey = "friday-project-workspace-v2", workspace = JSON.parse(storage.get(workspaceKey) as string) as { items: typeof c.item[] }
    workspace.items[0].description = JSON.stringify({ ...c.readService(c.item), terms: "Changed in storage" })
    storage.set(workspaceKey, JSON.stringify(workspace))
    await expect(c.useClientQuotations.getState().prepare(c.lead, c.item, "fr")).rejects.toThrow("engagement changed in storage")
  })
  it("preserves unreadable rows, exports valid snapshots and refuses new writes", async () => {
    const c = await fixture(), quote = await c.useClientQuotations.getState().prepare(c.lead, c.item, "fr"), key = "friday-client-quotations-v1"
    const corrupt = { id: crypto.randomUUID(), projectId: c.project.id, privateMarker: "preserve-original" }
    const original = JSON.stringify({ version: 1, records: [quote, corrupt] }); storage.set(key, original)
    await c.useClientQuotations.getState().load(c.project.id)
    expect(c.useClientQuotations.getState().records).toEqual([quote]); expect(c.useClientQuotations.getState().issues[c.project.id]).toHaveLength(1)
    expect(c.clientQuotationMarkdown(quote)).toContain("Devis")
    await expect(c.useClientQuotations.getState().prepare(c.lead, c.item, "fr")).rejects.toThrow("unreadable")
    expect(storage.get(key)).toBe(original)
  })
  it("keeps source/client deletion exports and cascades only explicit project removal", async () => {
    const c = await fixture(), quote = await c.useClientQuotations.getState().prepare(c.lead, c.item, "ar")
    c.useProjects.getState().removeItem(c.item.id)
    c.useClientAcquisition.setState({ leads: [] })
    storage.set("friday-client-leads-v1", JSON.stringify({ version: 1, leads: [] }))
    await c.useClientQuotations.getState().load(c.project.id)
    expect(c.useClientQuotations.getState().records).toEqual([quote]); expect(c.clientQuotationMarkdown(quote)).toContain("عرض سعر")
    c.useProjects.getState().removeProject(c.project.id)
    expect(c.useClientQuotations.getState().records).toEqual([])
    expect(JSON.parse(storage.get("friday-client-quotations-v1") as string).records).toEqual([])
  })
  it("keeps prior snapshots and drafts when capacity or storage fails", async () => {
    const c = await fixture(), quote = await c.useClientQuotations.getState().prepare(c.lead, c.item, "en"), key = "friday-client-quotations-v1"
    const records = Array.from({ length: 200 }, () => ({ ...quote, id: crypto.randomUUID() }))
    const original = JSON.stringify({ version: 1, records }); storage.set(key, original)
    await c.useClientQuotations.getState().load(c.project.id)
    await expect(c.useClientQuotations.getState().prepare(c.lead, c.item, "fr")).rejects.toThrow("200-quotation")
    expect(storage.get(key)).toBe(original)
    storage.set(key, JSON.stringify({ version: 1, records: [quote] })); await c.useClientQuotations.getState().load(c.project.id)
    vi.stubGlobal("localStorage", { getItem: (name: string) => storage.get(name) ?? null, setItem: () => { throw new Error("storage full") } })
    await expect(c.useClientQuotations.getState().prepare(c.lead, c.item, "fr")).rejects.toThrow("storage full")
    expect(c.useClientQuotations.getState().records).toEqual([quote]); expect(c.useClientQuotations.getState().busy).toEqual([])
  })
  it("uses exact integer arithmetic including the safe-number boundary", async () => {
    const c = await fixture(), base = { id: crypto.randomUUID(), label: "Exact", unitCentimes: 90_071_992_547, quantity: 100_000 }
    const tail = { id: crypto.randomUUID(), label: "Tail", unitCentimes: 40_991, quantity: 1 }
    expect(c.clientQuotationTotal([base, tail])).toBe(Number.MAX_SAFE_INTEGER)
    expect(() => c.clientQuotationTotal([base, { ...tail, unitCentimes: 40_992 }])).toThrow("too large")
    expect(c.priceCentimes("999999999,99")).toBe(99_999_999_999)
    const quote = await c.useClientQuotations.getState().prepare(c.lead, c.item, "en")
    expect(c.clientQuotationSchema.safeParse({ ...quote, totalCentimes: quote.totalCentimes + 1 }).success).toBe(false)
    expect(c.clientQuotationSchema.safeParse({ ...quote, lines: [quote.lines[0], quote.lines[0]] }).success).toBe(false)
    expect(c.clientQuotationSchema.safeParse({ ...quote, lines: [] }).success).toBe(false)
    expect(c.clientQuotationLineSchema.safeParse({ ...quote.lines[0], label: " \n " }).success).toBe(false)
    expect(c.clientQuotationSchema.safeParse({ ...quote, terms: "Retain\u0000this" }).success).toBe(false)
    expect(c.clientQuotationSchema.safeParse({ ...quote, clientName: "A\u0000B" }).success).toBe(false)
    expect(c.clientQuotationSchema.safeParse({ ...quote, lines: [quote.lines[0], { ...quote.lines[0], id: quote.lines[0].id.toUpperCase() }] }).success).toBe(false)
    expect(c.clientQuotationRequestSchema.safeParse({ id: quote.id, projectId: quote.projectId, clientId: quote.clientId, expectedClientRevision: quote.clientRevision, language: "fr", service: { id: c.item.id, projectId: c.project.id, title: c.item.title, description: "漢".repeat(300_001) } }).success).toBe(false)
  })
  it("exports translated headings with escaped supplied text and isolated exact DZD amounts", async () => {
    const c = await fixture(), quote = await c.useClientQuotations.getState().prepare(c.lead, c.item, "fr")
    const text = c.clientQuotationMarkdown({ ...quote, title: "[bad](javascript:x)", terms: "<script>do()</script>\n# claim", lines: [{ ...quote.lines[0], label: "A|B\n<script>" }] })
    expect(text).toContain("# Devis"); expect(text).toContain("Désignation"); expect(text).toContain("A\\|B &lt;script&gt;")
    expect(text).not.toContain("<script>"); expect(text).not.toContain("[bad](javascript:x)")
    expect(text).toContain("\u20663 600,75 DZD\u2069"); expect(text).toContain("\\# claim")
    const arabic = c.clientQuotationMarkdown({ ...quote, language: "ar" })
    expect(arabic).toContain("عرض سعر"); expect(arabic).toContain("سعر الوحدة"); expect(arabic).toContain(c.draft.terms)
    expect(arabic).toContain("\u2066+213 555 00 00 00\u2069"); expect(c.clientQuotationFilename(quote)).toMatch(/-fr-[a-f0-9]{8}\.md$/)
  })
  it("retains origin identity through delayed native creation and preserves newer drafts", async () => {
    let finish: ((value: unknown) => void) | undefined
    const invoke = vi.fn((command: string, _args?: Record<string, unknown>) => command === "list_client_quotations" ? Promise.resolve({ records: [], issues: [] }) : new Promise(resolve => { finish = resolve }))
    vi.doMock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: invoke }))
    const projects = await import("../src/lib/projects"), clients = await import("../src/lib/client-acquisition"), services = await import("../src/lib/service-workspace"), quotations = await import("../src/lib/client-quotations")
    const project = projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "First" }), other = projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "Second" })
    projects.useProjects.setState({ projects: [project, other], items: [], activeId: project.id, ready: true, loadError: null })
    const lead = { ...clients.newClientLead(project, []), revision: 1, name: "First client" }
    clients.useClientAcquisition.setState({ leads: [lead], drafts: [], errors: {}, storageError: null })
    const draft = { ...services.emptyService("quotation"), quote: [{ id: crypto.randomUUID(), label: "Page", quantity: 1, unitPrice: "12,01" }] }
    const item = { id: "exact-source", projectId: project.id, type: "task" as const, status: "todo" as const, tag: services.SERVICE_TAG, title: draft.title, description: JSON.stringify(draft) }
    projects.useProjects.setState({ items: [item] }); await quotations.useClientQuotations.getState().load(project.id)
    const pending = quotations.useClientQuotations.getState().prepare(lead, item, "fr")
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"))
    const request = quotations.clientQuotationRequestSchema.parse(invoke.mock.calls.find(call => call[0] === "create_client_quotation")?.[1]?.request)
    expect(request.clientId).toBe(lead.id); expect(request.service.description).toBe(item.description)
    projects.useProjects.setState({ activeId: other.id }); const newer = { ...lead, proposal: "new local draft" }; clients.useClientAcquisition.getState().draft(newer)
    const quote = { version: 1, id: request.id, projectId: project.id, clientId: lead.id, clientRevision: lead.revision, ...quotations.previewClientQuotation(lead, item, "fr"), createdAt: new Date().toISOString() }
    finish?.(quote)
    expect((await pending).projectId).toBe(project.id); expect(projects.useProjects.getState().activeId).toBe(other.id)
    expect(clients.useClientAcquisition.getState().drafts[0]).toEqual(newer); expect(quotations.useClientQuotations.getState().records[0].clientId).toBe(lead.id)
    clients.useClientAcquisition.getState().discard(lead.id); finish = undefined
    const replacement = quotations.useClientQuotations.getState().prepare(lead, item, "fr")
    const rejected = expect(replacement).rejects.toThrow("originating project changed")
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"))
    const latest = quotations.clientQuotationRequestSchema.parse(invoke.mock.calls.filter(call => call[0] === "create_client_quotation").at(-1)?.[1]?.request)
    projects.useProjects.setState({ projects: [other] }); projects.useProjects.setState({ projects: [structuredClone(project), other] })
    finish?.({ ...quote, id: latest.id }); await rejected
    expect(quotations.useClientQuotations.getState().records).toEqual([])
  })
  it("rejects delayed native loads after the originating project disappears", async () => {
    let finish: ((value: unknown) => void) | undefined
    vi.doMock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: () => new Promise(resolve => { finish = resolve }) }))
    const projects = await import("../src/lib/projects"), quotations = await import("../src/lib/client-quotations")
    const project = projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "Original" })
    projects.useProjects.setState({ projects: [project], activeId: project.id, ready: true, loadError: null })
    const pending = quotations.useClientQuotations.getState().load(project.id)
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"))
    projects.useProjects.setState({ projects: [], activeId: null }); finish?.({ records: [], issues: [] }); await pending
    expect(quotations.useClientQuotations.getState().loaded).toEqual([]); expect(quotations.useClientQuotations.getState().errors[project.id]).toContain("no longer exists")
  })
  it("rejects old history when a removed project is recreated with identical fields", async () => {
    let finish: ((value: unknown) => void) | undefined
    vi.doMock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: () => new Promise(resolve => { finish = resolve }) }))
    const projects = await import("../src/lib/projects"), quotations = await import("../src/lib/client-quotations")
    const project = projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "Owner" })
    projects.useProjects.setState({ projects: [project], ready: true, loadError: null })
    const pending = quotations.useClientQuotations.getState().load(project.id)
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"))
    projects.useProjects.setState({ projects: [] }); projects.useProjects.setState({ projects: [structuredClone(project)] })
    finish?.({ records: [], issues: [] }); await pending
    expect(quotations.useClientQuotations.getState().loaded).toEqual([])
    expect(quotations.useClientQuotations.getState().errors[project.id]).toContain("originating project changed")
  })
})
