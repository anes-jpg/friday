import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ClientLead } from "../src/lib/client-acquisition"
import type { ProjectItem } from "../src/lib/projects"

describe("owned client follow-up writes", () => {
  let storage: Map<string, string>
  beforeEach(() => {
    vi.resetModules(); storage = new Map()
    vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) })
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.doUnmock("../src/lib/ipc") })
  async function fixture(desktop = true) {
    let acknowledgement: unknown
    const invoke = vi.fn(async (_command: string, _args?: Record<string, unknown>) => acknowledgement)
    vi.doMock("../src/lib/ipc", () => ({ isDesktop: desktop, invokeCommand: invoke }))
    const projects = await import("../src/lib/projects"), clients = await import("../src/lib/client-acquisition"), queue = await import("../src/lib/workspace-native")
    const daily = await import("../src/lib/daily-work")
    const project = projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "Owned client work" })
    projects.useProjects.setState({ projects: [project], items: [], ready: true, loadError: null, activeId: project.id })
    const lead = { ...clients.newClientLead(project, []), revision: 1, name: "Café Atlas", followUpDate: "2026-11-13", nextAction: "Relire le devis" }
    clients.useClientAcquisition.setState({ leads: [lead], drafts: [], errors: {}, storageError: null, draftError: null, draftReadFailed: false })
    const task = clients.clientFollowUpTask(lead)
    projects.useProjects.setState({ items: [task] })
    daily.useDailyWork.setState({ ready: true, error: null, captures: [] })
    acknowledgement = task
    const workspace = { version: 2, projects: [project], items: [task], activeId: project.id }
    storage.set("friday-project-workspace-v2", JSON.stringify(workspace))
    storage.set("friday-client-leads-v1", JSON.stringify({ version: 1, leads: [lead] }))
    storage.set("friday-client-lead-drafts-v1", JSON.stringify({ version: 1, leads: [] }))
    return { ...projects, ...clients, ...queue, ...daily, project, lead, task, invoke, workspace, acknowledge: (value: unknown) => { acknowledgement = value } }
  }
  async function holdQueue(c: Awaited<ReturnType<typeof fixture>>) {
    let release: (() => void) | undefined
    const blocker = c.durableWorkspaceWrite(() => new Promise<void>(resolve => { release = resolve }))
    await vi.waitFor(() => expect(release).toBeTypeOf("function"))
    return async () => { release?.(); await blocker }
  }
  it("rejects a queued Update when completion changes after its checkpoint", async () => {
    const c = await fixture(), release = await holdQueue(c)
    const update = c.saveClientFollowUp(c.lead), rejection = expect(update).rejects.toThrow("changed")
    c.useProjects.setState({ items: [{ ...c.task, status: "done" }] })
    await release(); await rejection
    expect(c.invoke).not.toHaveBeenCalled()
    expect(c.useProjects.getState().items[0].status).toBe("done")
  })

  it.each<[string, Partial<ProjectItem>]>([
    ["priority", { priority: "critical" }], ["description", { description: "Retained newer notes" }],
    ["evidence IDs", { sourceIds: ["new-evidence"] }], ["evidence links", { sourceLinks: ["https://new.example"] }],
    ["origin", { origin: { threadId: "thread", messageId: "message" } }],
    ["date", { dueDate: "2026-11-15" }], ["title", { title: "A reviewed replacement" }],
  ])("rejects queued changes to %s without restoring the older task", async (_name, patch) => {
    const c = await fixture(), release = await holdQueue(c), changed = { ...c.task, ...patch }
    const rejection = expect(c.saveClientFollowUp(c.lead)).rejects.toThrow("changed")
    c.useProjects.setState({ items: [changed] }); await release(); await rejection
    expect(c.invoke).not.toHaveBeenCalled(); expect(c.useProjects.getState().items).toEqual([changed])
  })

  it.each(["delete", "unseen Add"])("rejects a queued %s identity conflict", async kind => {
    const c = await fixture()
    if (kind === "unseen Add") c.useProjects.setState({ items: [] })
    const release = await holdQueue(c), rejection = expect(c.saveClientFollowUp(c.lead)).rejects.toThrow("changed")
    const items = kind === "delete" ? [] : [c.task]
    c.useProjects.setState({ items }); await release(); await rejection
    expect(c.invoke).not.toHaveBeenCalled(); expect(c.useProjects.getState().items).toEqual(items)
  })

  it.each(["revision", "content", "draft", "removed client"])("rejects a queued saved client %s change and retains edits", async kind => {
    const c = await fixture(), release = await holdQueue(c), retained = { ...c.lead, proposal: "Keep these draft edits" }
    const rejection = expect(c.saveClientFollowUp(c.lead)).rejects.toThrow(/changed|Save the lead/)
    if (kind === "draft") c.useClientAcquisition.getState().draft(retained)
    else c.useClientAcquisition.setState({ leads: kind === "removed client" ? [] : [{ ...c.lead, ...(kind === "revision" ? { revision: 2 } : { scope: "Saved without a revision change" }) }] })
    await release(); await rejection
    expect(c.invoke).not.toHaveBeenCalled(); expect(c.useProjects.getState().items).toEqual([c.task])
    if (kind === "draft") expect(c.useClientAcquisition.getState().drafts).toEqual([retained])
  })

  it("rejects a removed and identical recreated project while a follow-up waits", async () => {
    const c = await fixture(), release = await holdQueue(c)
    const rejection = expect(c.saveClientFollowUp(c.lead)).rejects.toThrow("project changed")
    c.useProjects.setState({ projects: [] }); c.useProjects.setState({ projects: [c.project] })
    await release(); await rejection; expect(c.invoke).not.toHaveBeenCalled()
  })

  it("uses the dedicated command with all checkpoint fields and preserves other navigation and rows", async () => {
    const c = await fixture(), other = { ...c.task, id: "other-task", projectId: "another-project" }
    const withOrigin = { ...c.task, status: "done" as const, origin: { threadId: "thread", messageId: "message" } }
    c.useProjects.setState({ items: [withOrigin, other], activeId: "another-project" }); c.acknowledge(withOrigin)
    const result = await c.saveClientFollowUp(c.lead)
    expect(result).toEqual(withOrigin); expect(c.useProjects.getState().activeId).toBe("another-project")
    expect(c.useProjects.getState().items).toContainEqual(other)
    expect(c.invoke).toHaveBeenCalledExactlyOnceWith("save_client_follow_up", { request: { lead: c.lead, expectedTask: c.clientFollowUpCheckpoint(withOrigin) } })
    expect(Object.keys(c.clientFollowUpCheckpoint(withOrigin))).toHaveLength(12)
  })

  it("creates an absent native task with an explicit null checkpoint and keeps an identical retained draft", async () => {
    const c = await fixture(); c.useProjects.setState({ items: [] })
    c.useClientAcquisition.getState().draft(c.lead)
    expect(await c.saveClientFollowUp(c.lead)).toEqual(c.task)
    expect(c.invoke).toHaveBeenCalledExactlyOnceWith("save_client_follow_up", { request: { lead: c.lead, expectedTask: null } })
    expect(c.useProjects.getState().items).toEqual([c.task]); expect(c.useClientAcquisition.getState().drafts).toEqual([c.lead])
  })

  it("rejects queued source deletion in memory before calling native storage", async () => {
    const c = await fixture(), source = { ...c.task, id: "source-note", type: "note" as const, tag: "research" }, lead = { ...c.lead, sourceIds: [source.id] }
    c.useProjects.setState({ items: [c.task, source] }); c.useClientAcquisition.setState({ leads: [lead] })
    const release = await holdQueue(c), rejection = expect(c.saveClientFollowUp(lead)).rejects.toThrow("source was removed or changed ownership")
    c.useProjects.setState({ items: [c.task] }); await release(); await rejection
    expect(c.invoke).not.toHaveBeenCalled(); expect(c.useProjects.getState().items).toEqual([c.task])
  })

  it.each(["task", "client", "draft", "owner"])("does not publish over a newer %s after native acknowledgement", async kind => {
    const c = await fixture()
    let finish: ((value: unknown) => void) | undefined
    c.invoke.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const rejection = expect(c.saveClientFollowUp(c.lead)).rejects.toThrow("may already have been saved")
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"))
    const newer = { ...c.task, status: "in-progress" as const }
    if (kind === "task") c.useProjects.setState({ items: [newer] })
    if (kind === "client") c.useClientAcquisition.setState({ leads: [{ ...c.lead, scope: "New saved scope" }] })
    if (kind === "draft") c.useClientAcquisition.getState().draft({ ...c.lead, outreach: "Keep these newer edits" })
    if (kind === "owner") c.useProjects.setState({ projects: [] })
    finish?.(c.task); await rejection
    expect(c.useProjects.getState().items).toEqual([kind === "task" ? newer : c.task])
    if (kind === "draft") expect(c.useClientAcquisition.getState().drafts[0].outreach).toBe("Keep these newer edits")
  })

  it.each<[string, unknown]>([
    ["malformed", { type: 42 }], ["wrong identity", { id: "foreign" }],
    ["wrong owner", { projectId: "foreign" }], ["changed content", { description: "Unreviewed content" }],
  ])("rejects a %s native reply without publishing success", async (_name, patch) => {
    const c = await fixture(); c.acknowledge({ ...c.task, ...(patch as Record<string, unknown>) })
    await expect(c.saveClientFollowUp(c.lead)).rejects.toThrow("may already have been saved")
    expect(c.useProjects.getState().items).toEqual([c.task])
  })

  it("normalizes native null origin and preserves known origin while stripping unknown reply fields", async () => {
    const c = await fixture(); c.acknowledge({ ...c.task, origin: null, privateMarker: "native metadata" })
    expect(await c.saveClientFollowUp(c.lead)).toEqual(c.task)
    const task = { ...c.task, origin: { threadId: "thread", messageId: "message" } }
    c.useProjects.setState({ items: [task] }); c.acknowledge({ ...task, origin: { ...task.origin, extra: "preserved natively" } })
    expect((await c.saveClientFollowUp(c.lead)).origin).toEqual(task.origin)
  })

  it("requires explicit nullable checkpoint fields and explicit expectedTask absence", async () => {
    const c = await fixture(), checkpoint = c.clientFollowUpCheckpoint(c.task)
    expect(c.clientFollowUpRequestSchema.safeParse({ lead: c.lead }).success).toBe(false)
    expect(c.clientFollowUpRequestSchema.safeParse({ lead: c.lead, expectedTask: null }).success).toBe(true)
    for (const field of Object.keys(checkpoint)) {
      const incomplete: Record<string, unknown> = { ...checkpoint }; delete incomplete[field]
      expect(c.clientFollowUpCheckpointSchema.safeParse(incomplete).success, field).toBe(false)
    }
    const optional = { ...c.task, title: `\uFEFF  ${c.task.title}  `, description: null, priority: null, dueDate: null, sourceIds: null, sourceLinks: null, origin: null }
    expect(c.clientFollowUpCheckpoint(optional)).toEqual({ ...checkpoint, description: "", priority: null, dueDate: null, sourceIds: [], sourceLinks: [], origin: null })
  })

  it.each(["lead", "draft"])("rejects ambiguous duplicate %s IDs", async kind => {
    const c = await fixture()
    c.useClientAcquisition.setState(kind === "lead" ? { leads: [c.lead, { ...c.lead, projectId: "foreign" }] } : { drafts: [c.lead, c.lead] })
    await expect(c.saveClientFollowUp(c.lead)).rejects.toThrow("duplicated")
    expect(c.invoke).not.toHaveBeenCalled()
  })

  it("refuses NUL-containing client fields and wrong-type or wrong-tag task collisions", async () => {
    const c = await fixture()
    await expect(c.saveClientFollowUp({ ...c.lead, scope: "Invalid\0scope" })).rejects.toThrow("invalid text")
    for (const patch of [{ type: "note" as const }, { tag: "unrelated" }]) {
      const collision = { ...c.task, ...patch }; c.useProjects.setState({ items: [collision] })
      await expect(c.saveClientFollowUp(c.lead)).rejects.toThrow("not an owned")
      expect(() => c.clientFollowUpTask(c.lead, collision)).toThrow("not an owned")
      expect(c.useProjects.getState().items).toEqual([collision])
    }
    expect(c.invoke).not.toHaveBeenCalled()
  })

  it.each(["client", "task", "draft", "project", "duplicate client"])("checks persisted browser %s changes independently of memory", async kind => {
    const c = await fixture(false), release = await holdQueue(c)
    const rejection = expect(c.saveClientFollowUp(c.lead)).rejects.toThrow(/changed|duplicated/)
    if (kind === "client" || kind === "duplicate client") storage.set("friday-client-leads-v1", JSON.stringify({ version: 1, leads: kind === "client" ? [{ ...c.lead, scope: "Changed persisted content" }] : [c.lead, c.lead] }))
    if (kind === "draft") storage.set("friday-client-lead-drafts-v1", JSON.stringify({ version: 1, leads: [{ ...c.lead, outreach: "Retained persisted edits" }] }))
    if (kind === "task") storage.set("friday-project-workspace-v2", JSON.stringify({ ...c.workspace, items: [{ ...c.task, priority: "critical" }] }))
    if (kind === "project") storage.set("friday-project-workspace-v2", JSON.stringify({ ...c.workspace, projects: [{ ...c.project, name: "Changed persisted owner" }] }))
    const originals = new Map(storage); await release(); await rejection
    expect(storage).toEqual(originals); expect(c.useProjects.getState().items).toEqual([c.task])
  })

  it("merges browser metadata and origin extras without replacing unrelated rows or envelope fields", async () => {
    const c = await fixture(false), origin = { threadId: "thread", messageId: "message" }
    c.useProjects.setState({ items: [{ ...c.task, origin }] })
    const original = { ...c.task, origin: { ...origin, extra: { keep: true } }, privateMarker: { latest: true } }, other = { id: "unrelated", raw: ["keep"] }
    const workspace = { ...c.workspace, items: [original, other], activeId: "somewhere-else", inherited: "retained" }
    storage.set("friday-project-workspace-v2", JSON.stringify(workspace))
    expect((await c.saveClientFollowUp(c.lead)).origin).toEqual(origin)
    expect(JSON.parse(storage.get("friday-project-workspace-v2") as string)).toEqual(workspace)
    expect(c.invoke).not.toHaveBeenCalled()
  })

  it("adds one browser task from observed absence without disturbing unrelated raw rows", async () => {
    const c = await fixture(false), other = { id: "other-record", inherited: { keep: true } }
    c.useProjects.setState({ items: [] })
    storage.set("friday-project-workspace-v2", JSON.stringify({ ...c.workspace, items: [other], marker: "keep" }))
    expect(await c.saveClientFollowUp(c.lead)).toEqual(c.task)
    expect(JSON.parse(storage.get("friday-project-workspace-v2") as string)).toEqual({ ...c.workspace, items: [other, c.task], marker: "keep" })
    expect(c.useProjects.getState().items).toEqual([c.task])
  })

  it("clones inherited generator metadata and preserves identical active task status", async () => {
    const c = await fixture(), existing = { ...c.task, status: "in-progress" as const, origin: { threadId: "thread", messageId: "message" }, metadata: { retained: [1, 2] } }
    const generated = c.clientFollowUpTask(c.lead, existing)
    expect(generated).toEqual(existing); expect(generated).not.toBe(existing)
    expect(generated.origin).not.toBe(existing.origin)
    expect(c.clientFollowUpTask({ ...c.lead, nextAction: "\uFEFF  Relire le devis  " }, existing).status).toBe("in-progress")
  })

  it("rejects changed browser source ownership and preserves the exact persisted original", async () => {
    const c = await fixture(false), note = { ...c.task, id: "source-note", type: "note" as const, tag: "research" }, lead = { ...c.lead, sourceIds: [note.id] }
    c.useClientAcquisition.setState({ leads: [lead] }); c.useProjects.setState({ items: [c.task, note] })
    storage.set("friday-client-leads-v1", JSON.stringify({ version: 1, leads: [lead] }))
    storage.set("friday-project-workspace-v2", JSON.stringify({ ...c.workspace, items: [c.task, { ...note, projectId: "foreign" }] }))
    const original = storage.get("friday-project-workspace-v2")
    await expect(c.saveClientFollowUp(lead)).rejects.toThrow("source was removed or changed ownership")
    expect(storage.get("friday-project-workspace-v2")).toBe(original)
  })

  it("preserves corrupt browser data and fails a rejected storage write without store publication", async () => {
    const c = await fixture(false), original = storage.get("friday-project-workspace-v2") as string
    storage.set("friday-project-workspace-v2", "{broken")
    await expect(c.saveClientFollowUp(c.lead)).rejects.toThrow(); expect(storage.get("friday-project-workspace-v2")).toBe("{broken")
    storage.set("friday-project-workspace-v2", original)
    vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: () => { throw new Error("Quota exceeded") } })
    await expect(c.saveClientFollowUp(c.lead)).rejects.toThrow("Quota exceeded")
    expect(storage.get("friday-project-workspace-v2")).toBe(original); expect(c.useProjects.getState().items).toEqual([c.task])
  })

  it.each(["records", "drafts"])("refuses malformed and unknown browser client %s fields without writing the workspace", async kind => {
    const c = await fixture(false), key = kind === "records" ? "friday-client-leads-v1" : "friday-client-lead-drafts-v1"
    for (const changed of [{ ...c.lead, privateMarker: "unsupported" }, { ...c.lead, delivery: { ...c.lead.delivery, extra: true } }, { ...c.lead, scope: 42 }]) {
      const original = JSON.stringify({ version: 1, leads: [changed] }); storage.set(key, original)
      const originals = new Map(storage)
      await expect(c.saveClientFollowUp(c.lead)).rejects.toThrow("invalid or unsupported fields")
      expect(storage).toEqual(originals); expect(c.useProjects.getState().items).toEqual([c.task])
    }
  })

  it.each(["records", "drafts"])("bounds original browser client %s bytes before stripping oversized unknown metadata", async kind => {
    const c = await fixture(false), key = kind === "records" ? "friday-client-leads-v1" : "friday-client-lead-drafts-v1"
    const original = JSON.stringify({ version: 1, leads: [{ ...c.lead, privateMarker: "界".repeat(84_000) }] })
    storage.set(key, original); const originals = new Map(storage)
    await expect(c.saveClientFollowUp(c.lead)).rejects.toThrow("storage limit")
    expect(storage).toEqual(originals); expect(c.useProjects.getState().items).toEqual([c.task])
  })

  it("enforces original title, raw-record and aggregate UTF-8 request bounds without truncation", async () => {
    const c = await fixture(false)
    expect(() => c.clientFollowUpCheckpoint({ ...c.task, title: ` ${" ".repeat(1000)}${c.task.title}` })).toThrow("storage limit")
    expect(() => c.clientFollowUpCheckpoint({ ...c.task, inherited: "x".repeat(2_000_000) })).toThrow("storage limit")
    const lead: ClientLead = { ...c.lead, opportunity: "界".repeat(8000), scope: "界".repeat(8000), proposal: "界".repeat(40_000), outreach: "界".repeat(20_000) }
    const checkpoint = { ...c.clientFollowUpCheckpoint(c.task), description: "x".repeat(1_800_000) }
    expect(new TextEncoder().encode(JSON.stringify(lead)).byteLength).toBeLessThan(250_000)
    expect(c.clientFollowUpCheckpointSchema.safeParse(checkpoint).success).toBe(true)
    expect(c.clientFollowUpRequestSchema.safeParse({ lead, expectedTask: checkpoint }).success).toBe(false)
    const original = JSON.stringify({ ...c.workspace, items: [{ ...c.task, inherited: "x".repeat(2_000_000) }] })
    storage.set("friday-project-workspace-v2", original)
    await expect(c.saveClientFollowUp(c.lead)).rejects.toThrow("storage limit")
    expect(storage.get("friday-project-workspace-v2")).toBe(original)
  })
})
