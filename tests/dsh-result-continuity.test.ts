import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Capture } from "../src/lib/daily-work"
import type { ProjectItem } from "../src/lib/projects"
import type { DshAnswerPreview, DshAnswerSaveOptions, DshAnswerSelection } from "../src/lib/dsh-result-continuity"

const mocks = vi.hoisted(() => ({
  desktop: true, invoke: vi.fn(), flush: vi.fn(), queue: vi.fn(), publishDaily: vi.fn(), publishProjects: vi.fn(),
  dailyReady: true, dailyError: null as string | null, projectsReady: true, projectsError: null as string | null,
  projects: [{ id: "project-a" }, { id: "project-b" }], activeId: "project-a", captures: [] as Capture[], items: [] as ProjectItem[],
  draft: { text: "Keep my unsaved capture edits" }, selectedSourceIds: ["existing-source"], prompt: "Keep my unsent Harness draft",
}))
vi.mock("../src/lib/ipc", () => ({ get isDesktop() { return mocks.desktop }, invokeCommand: mocks.invoke }))
vi.mock("../src/lib/workspace-native", () => ({ flushWorkspaceWrites: mocks.flush, durableWorkspaceWrite: mocks.queue,
  nativeSave: vi.fn(), nativeDelete: vi.fn(), queueWorkspaceWrite: vi.fn(), importBrowserWorkspace: vi.fn() }))
vi.mock("../src/lib/daily-work", async () => {
  const actual = await vi.importActual<typeof import("../src/lib/daily-work")>("../src/lib/daily-work")
  return { ...actual, useDailyWork: { getState: () => ({ ready: mocks.dailyReady, error: mocks.dailyError, captures: mocks.captures,
    draft: mocks.draft, selectedSourceIds: mocks.selectedSourceIds }), setState: mocks.publishDaily } }
})
vi.mock("../src/lib/projects", async () => {
  const actual = await vi.importActual<typeof import("../src/lib/projects")>("../src/lib/projects")
  return { ...actual, useProjects: { getState: () => ({ ready: mocks.projectsReady, loadError: mocks.projectsError,
    projects: mocks.projects, activeId: mocks.activeId, items: mocks.items }), setState: mocks.publishProjects } }
})
import { addDshAnswerToDraft, captureDshAnswer, previewDshAnswer, sameDshAnswerOwner, saveDshAnswer } from "../src/lib/dsh-result-continuity"
import { captureSchema } from "../src/lib/daily-work"
import { itemSchema } from "../src/lib/projects"

const operationId = "11111111-1111-4111-8111-111111111111"
function selection(): DshAnswerSelection {
  return { sessionId: "session-a", sdkSessionId: "sdk-a", projectId: "project-a", messageId: "message-a", sequence: 3, actionIds: ["action-a"] }
}
function preview(): DshAnswerPreview {
  const owner = selection()
  const action = { id: "action-a", runtimeId: "runtime-a", sdkSessionId: "sdk-a", memberBindingId: null, rootSdkSessionId: null,
    callId: "call-a", requestId: "request-a", runId: "run-a", tool: "web.browse" as const, receiptId: "receipt-a", completedAt: 100 }
  const source = { actionId: "action-a", url: "https://source.invalid/article", title: "Recorded source", excerpt: "Actual captured excerpt",
    kind: "page" as const, partial: false, excerptTruncated: false }
  return { selection: owner, message: { sessionId: "session-a", sdkMessageId: "message-a", sequence: 3, role: "assistant", text: "Actual saved assistant answer",
    occurredAt: 200, sdkOccurredAt: 150, truncated: false }, origin: { version: 1, sessionId: owner.sessionId, sdkSessionId: owner.sdkSessionId,
    projectId: owner.projectId, messageId: owner.messageId, sequence: owner.sequence, occurredAt: 200, messageTruncated: false,
    evidenceRelationship: "user_selected_session_receipts", actions: [action], sourcesLimited: false }, sources: [source],
    candidates: [{ action, sourceCount: 1, sourcesLimited: false }], candidatesLimited: false, previewVersion: "a".repeat(64),
    draftContext: "Quoted native answer with exact saved origin and selected receipt identities.", draftContextIssue: null, canLink: true }
}
function options(): DshAnswerSaveOptions {
  return { operationId, title: "Reviewed findings", followUp: { title: "Check uncertainty", text: "  Compare the saved excerpts.  " }, linkToSession: true }
}
function acknowledged(review = preview(), reviewed = options()) {
  const sourceIds = review.sources.map((_, index) => `harness-source-${reviewed.operationId}-${index}`)
  const origin = { threadId: `harness-${review.selection.sessionId}`, messageId: review.selection.messageId, harness: structuredClone(review.origin) }
  const answerId = `harness-answer-${reviewed.operationId}`, capturedAt = "2026-12-03T12:00:00Z"
  return { selection: structuredClone(review.selection), previewVersion: review.previewVersion, operationId: reviewed.operationId,
    answer: { id: answerId, title: reviewed.title.trim(), sourceKind: "idea", text: review.message.text, capturedAt, projectId: review.selection.projectId,
      inbox: true, sourceIds, origin },
    sources: review.sources.map((source, index) => ({ id: sourceIds[index], title: source.title, sourceKind: "url", text: source.excerpt, url: source.url,
      capturedAt, projectId: review.selection.projectId, inbox: true, origin: { ...origin, harness: { ...structuredClone(review.origin), source: structuredClone(source) } } })),
    followUp: reviewed.followUp ? { id: `harness-followup-${reviewed.operationId}`, projectId: review.selection.projectId ?? "", type: "task", status: "todo",
      title: reviewed.followUp.title.trim(), description: reviewed.followUp.text.trim(), sourceIds: [answerId, ...sourceIds],
      sourceLinks: [...new Set(review.sources.map(source => source.url))], origin } : null,
    alreadySaved: false, linkedAnswer: reviewed.linkToSession, linkedFollowUp: reviewed.linkToSession && Boolean(reviewed.followUp) }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(finish => { resolve = finish })
  return { promise, resolve }
}

function serialWorkspaceQueue() {
  let pending = Promise.resolve()
  mocks.queue.mockImplementation((write: () => Promise<void>) => {
    const operation = pending.then(write)
    pending = operation.catch(() => {})
    return operation
  })
}

function nativeSnapshot(saved = acknowledged(), removedProject = false) {
  const captures = [saved.answer, ...saved.sources].map(record => captureSchema.parse(record))
  if (removedProject) for (const record of captures) delete record.projectId
  return { version: 4, projects: removedProject ? [{ id: "project-b" }] : [{ id: "project-a" }, { id: "project-b" }], captures,
    items: removedProject || !saved.followUp ? [] : [itemSchema.parse(saved.followUp)] }
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.desktop = true; mocks.dailyReady = true; mocks.dailyError = null; mocks.projectsReady = true; mocks.projectsError = null
  mocks.projects = [{ id: "project-a" }, { id: "project-b" }]; mocks.activeId = "project-a"; mocks.captures = []; mocks.items = []
  mocks.draft = { text: "Keep my unsaved capture edits" }; mocks.selectedSourceIds = ["existing-source"]; mocks.prompt = "Keep my unsent Harness draft"
  mocks.flush.mockResolvedValue(undefined)
  mocks.queue.mockImplementation(async (write: () => Promise<void>) => { await write() })
  mocks.publishDaily.mockImplementation((update: (state: { captures: Capture[] }) => { captures: Capture[] }) => { mocks.captures = update({ captures: mocks.captures }).captures })
  mocks.publishProjects.mockImplementation((update: (state: { items: ProjectItem[] }) => { items: ProjectItem[] }) => { mocks.items = update({ items: mocks.items }).items })
  mocks.invoke.mockResolvedValue(preview())
})

describe("recorded Harness answer continuity", () => {
  it("captures only the actual assistant identity and preserves explicit personal ownership", () => {
    const session = { id: "session-a", sdkSessionId: "sdk-a", projectId: null }
    const message = { sessionId: "session-a", sdkMessageId: "message-a", sequence: 3, role: "assistant" as const, text: "Renderer prose is not sent", occurredAt: 10, truncated: false }
    expect(captureDshAnswer(session, message)).toEqual({ ...selection(), projectId: null, actionIds: [] })
    expect(() => captureDshAnswer(session, { ...message, role: "user" })).toThrow(/actual assistant/)
    expect(() => captureDshAnswer(session, { ...message, sessionId: "other" })).toThrow(/actual assistant/)
    expect(sameDshAnswerOwner(selection(), { ...selection(), sdkSessionId: "new-sdk" })).toBe(false)
    expect(sameDshAnswerOwner(selection(), { ...selection(), projectId: null })).toBe(false)
  })

  it("sends captured native identities only, never renderer message text or output", async () => {
    const flush = deferred<void>(); mocks.flush.mockReturnValueOnce(flush.promise)
    const selected = selection(), pending = previewDshAnswer(selected, () => true)
    selected.sessionId = "mutated"; selected.actionIds.push("mutated-action")
    flush.resolve(undefined)
    expect(await pending).toEqual(preview())
    expect(mocks.invoke).toHaveBeenCalledOnce()
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_answer_preview", { selection: selection() })
  })

  it("round-trips an astral source title at the native projection's 240 UTF-16 unit bound", async () => {
    const value = preview()
    value.sources[0].title = "🦊".repeat(120)
    expect(value.sources[0].title.length).toBe(240)
    mocks.invoke.mockResolvedValueOnce(value)
    expect(await previewDshAnswer(selection(), () => true)).toEqual(value)
    mocks.invoke.mockResolvedValueOnce(acknowledged(value))
    await saveDshAnswer(value, options(), () => true)
    expect(mocks.captures[1].title).toBe(value.sources[0].title)
    expect(mocks.captures[1].origin?.harness?.source?.title).toBe(value.sources[0].title)
  })

  it("rejects a source title above 240 UTF-16 units before any store publication", async () => {
    const value = preview()
    value.sources[0].title = "🦊".repeat(121)
    mocks.invoke.mockResolvedValueOnce(value)
    await expect(previewDshAnswer(selection(), () => true)).rejects.toThrow()
    expect(mocks.publishDaily).not.toHaveBeenCalled(); expect(mocks.publishProjects).not.toHaveBeenCalled()
  })

  it.each(["owner", "sdk", "message", "role", "action", "actor", "source", "url", "relationship", "oversize"])("rejects an inconsistent %s preview before publication", async change => {
    const value = preview()
    if (change === "owner") value.origin.projectId = "project-b"
    if (change === "sdk") value.selection.sdkSessionId = "other-sdk"
    if (change === "message") value.message.sdkMessageId = "other-message"
    if (change === "role") Object.assign(value.message, { role: "user" })
    if (change === "action") value.origin.actions[0].id = "unselected-action"
    if (change === "actor") value.origin.actions[0].rootSdkSessionId = "unbound-root"
    if (change === "source") value.sources[0].actionId = "unselected-action"
    if (change === "url") value.sources[0].url = "https://user:secret@source.invalid/"
    if (change === "relationship") Object.assign(value.origin, { evidenceRelationship: "citations_used_by_answer" })
    if (change === "oversize") value.draftContext = "🦊".repeat(2100)
    mocks.invoke.mockResolvedValueOnce(value)
    await expect(previewDshAnswer(selection(), () => true)).rejects.toThrow()
    expect(mocks.publishDaily).not.toHaveBeenCalled(); expect(mocks.publishProjects).not.toHaveBeenCalled()
  })

  it("does not accept a delayed preview after an A to B to A ownership epoch change", async () => {
    const reply = deferred<DshAnswerPreview>(); mocks.invoke.mockReturnValueOnce(reply.promise)
    let epoch = 0; const capturedEpoch = epoch
    const pending = previewDshAnswer(selection(), () => epoch === capturedEpoch)
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce())
    epoch += 1; epoch += 1
    reply.resolve(preview())
    expect(await pending).toBeNull()
  })

  it("requires the desktop and an acknowledged readable captured workspace before invoking native commands", async () => {
    mocks.desktop = false
    await expect(previewDshAnswer(selection(), () => true)).rejects.toThrow(/Windows app/)
    mocks.desktop = true; mocks.dailyError = "Unreadable saved captures"
    await expect(previewDshAnswer(selection(), () => true)).rejects.toThrow(/Unreadable/)
    mocks.dailyError = null; mocks.projects = [{ id: "project-b" }]
    await expect(previewDshAnswer(selection(), () => true)).rejects.toThrow(/project no longer exists/)
    expect(mocks.invoke).not.toHaveBeenCalled()
  })

  it("preserves drafts and selections while publishing only the atomic native save acknowledgement", async () => {
    const draft = mocks.draft, selected = mocks.selectedSourceIds, prompt = mocks.prompt
    mocks.invoke.mockResolvedValueOnce(acknowledged())
    const result = await saveDshAnswer(preview(), options(), () => true)
    expect(result?.answer.text).toBe(preview().message.text)
    expect(mocks.invoke).toHaveBeenCalledOnce()
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_answer_save", { request: { selection: selection(), previewVersion: "a".repeat(64), ...options() } })
    expect(mocks.captures).toHaveLength(2); expect(mocks.items).toHaveLength(1)
    expect(mocks.items[0].projectId).toBe("project-a")
    expect(mocks.draft).toBe(draft); expect(mocks.selectedSourceIds).toBe(selected); expect(mocks.prompt).toBe(prompt); expect(mocks.activeId).toBe("project-a")
  })

  it.each(["text", "source", "origin", "task", "partial", "link", "operation"])("rejects a malformed %s save acknowledgement without partial store publication", async change => {
    const value = acknowledged()
    if (change === "text") value.answer.text = "Renderer forged replacement"
    if (change === "source") value.sources[0].url = "https://different.invalid/"
    if (change === "origin") value.answer.origin.harness.messageId = "other-message"
    if (change === "task" && value.followUp) value.followUp.projectId = "project-b"
    if (change === "partial") value.sources = []
    if (change === "link") value.linkedAnswer = false
    if (change === "operation") value.operationId = "22222222-2222-4222-8222-222222222222"
    mocks.invoke.mockResolvedValueOnce(value)
    await expect(saveDshAnswer(preview(), options(), () => true)).rejects.toThrow()
    expect(mocks.publishDaily).not.toHaveBeenCalled(); expect(mocks.publishProjects).not.toHaveBeenCalled()
  })

  it("stops before a queued native write after the captured session changes", async () => {
    const queue = deferred<void>(); let current = true
    mocks.queue.mockImplementationOnce(async (write: () => Promise<void>) => { await queue.promise; await write() })
    const pending = saveDshAnswer(preview(), options(), () => current)
    await vi.waitFor(() => expect(mocks.queue).toHaveBeenCalledOnce())
    current = false; queue.resolve(undefined)
    expect(await pending).toBeNull(); expect(mocks.invoke).not.toHaveBeenCalled()
  })

  it("rechecks local project availability inside the write queue", async () => {
    const queue = deferred<void>()
    mocks.queue.mockImplementationOnce(async (write: () => Promise<void>) => { await queue.promise; await write() })
    const pending = saveDshAnswer(preview(), options(), () => true)
    await vi.waitFor(() => expect(mocks.queue).toHaveBeenCalledOnce())
    mocks.projects = [{ id: "project-b" }]; queue.resolve(undefined)
    await expect(pending).rejects.toThrow(/project no longer exists/)
    expect(mocks.invoke).not.toHaveBeenCalled()
  })

  it("publishes an already committed late save under its captured project without UI or draft side effects", async () => {
    const reply = deferred<ReturnType<typeof acknowledged>>(); let current = true
    mocks.invoke.mockReturnValueOnce(reply.promise)
    const pending = saveDshAnswer(preview(), options(), () => current)
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce())
    current = false; mocks.activeId = "project-b"; const draft = mocks.draft
    reply.resolve(acknowledged())
    expect(await pending).toBeNull()
    expect(mocks.items[0].projectId).toBe("project-a"); expect(mocks.captures[0].projectId).toBe("project-a")
    expect(mocks.activeId).toBe("project-b"); expect(mocks.draft).toBe(draft)
  })

  it("reconciles a committed delayed acknowledgement after queued project deletion without resurrecting its task or project bindings", async () => {
    serialWorkspaceQueue()
    const saved = acknowledged(), reply = deferred<ReturnType<typeof acknowledged>>()
    const detached = nativeSnapshot(saved, true), order: string[] = []
    let current = true, deleted = false
    const draft = mocks.draft, selected = mocks.selectedSourceIds
    const unrelatedCapture = captureSchema.parse({ id: "unrelated-capture", title: "Keep capture", sourceKind: "idea", text: "Keep this text", capturedAt: saved.answer.capturedAt })
    const unrelatedItem = itemSchema.parse({ id: "unrelated-item", projectId: "project-b", title: "Keep task", type: "task", status: "todo" })
    mocks.captures = [unrelatedCapture]; mocks.items = [unrelatedItem]
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "dsh_answer_save") { order.push("save"); return reply.promise }
      if (command === "workspace_snapshot") {
        expect(deleted).toBe(true); order.push("snapshot")
        return Promise.resolve(detached)
      }
      throw new Error(`Unexpected command: ${command}`)
    })
    const pending = saveDshAnswer(preview(), options(), () => current)
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce())
    // removeProject changes renderer ownership immediately and queues native
    // removal behind the in-flight atomic answer save.
    current = false; mocks.projects = [{ id: "project-b" }]; mocks.activeId = "project-b"
    const removal = mocks.queue(async () => { deleted = true; order.push("delete") })
    reply.resolve(saved)
    expect(await pending).toBeNull(); await removal
    expect(order).toEqual(["save", "delete", "snapshot"])
    expect(mocks.invoke.mock.calls.filter(call => call[0] === "dsh_answer_save")).toHaveLength(1)
    expect(mocks.captures).toEqual([unrelatedCapture, ...detached.captures])
    expect(mocks.captures.filter(record => record.id !== unrelatedCapture.id).every(record => record.projectId === undefined)).toBe(true)
    expect(mocks.captures[1].origin?.harness?.projectId).toBe("project-a")
    expect(mocks.items).toEqual([unrelatedItem]); expect(mocks.projects).toEqual([{ id: "project-b" }])
    expect(mocks.draft).toBe(draft); expect(mocks.selectedSourceIds).toBe(selected); expect(mocks.activeId).toBe("project-b")
  })

  it("queues another authoritative read when project deletion occurs during reconciliation", async () => {
    serialWorkspaceQueue()
    const saved = { ...acknowledged(), alreadySaved: true }
    const reply = deferred<typeof saved>(), firstRead = deferred<ReturnType<typeof nativeSnapshot>>()
    const original = nativeSnapshot(saved), detached = nativeSnapshot(saved, true)
    mocks.captures = original.captures; mocks.items = original.items
    let reads = 0, deleted = false
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "dsh_answer_save") return reply.promise
      if (command === "workspace_snapshot") {
        reads += 1
        if (reads === 1) return firstRead.promise
        expect(deleted).toBe(true)
        return Promise.resolve(detached)
      }
      throw new Error(`Unexpected command: ${command}`)
    })
    const pending = saveDshAnswer(preview(), options(), () => true)
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce())
    mocks.items = []
    const taskRemoval = mocks.queue(async () => {})
    reply.resolve(saved)
    await vi.waitFor(() => expect(reads).toBe(1))
    mocks.projects = [{ id: "project-b" }]
    const projectRemoval = mocks.queue(async () => { deleted = true })
    firstRead.resolve({ ...original, items: [] })
    await pending; await taskRemoval; await projectRemoval
    expect(reads).toBe(2)
    expect(mocks.publishDaily).toHaveBeenCalledOnce(); expect(mocks.publishProjects).toHaveBeenCalledOnce()
    expect(mocks.captures).toEqual(detached.captures); expect(mocks.items).toEqual([])
  })

  it("retains current UI records when an authoritative reconciliation still reports the removed owner", async () => {
    serialWorkspaceQueue()
    const saved = acknowledged(), reply = deferred<ReturnType<typeof acknowledged>>()
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "dsh_answer_save") return reply.promise
      if (command === "workspace_snapshot") return Promise.resolve(nativeSnapshot(saved))
      throw new Error(`Unexpected command: ${command}`)
    })
    const pending = saveDshAnswer(preview(), options(), () => true)
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce())
    mocks.projects = [{ id: "project-b" }]
    reply.resolve(saved)
    await expect(pending).rejects.toThrow(/owner could not be reconciled/)
    expect(mocks.publishDaily).not.toHaveBeenCalled(); expect(mocks.publishProjects).not.toHaveBeenCalled()
    expect(mocks.invoke.mock.calls.filter(call => call[0] === "dsh_answer_save")).toHaveLength(1)
  })

  it("keeps exact retry identities and reflects links the user subsequently removed", async () => {
    const result = { ...acknowledged(), alreadySaved: true, linkedAnswer: false, linkedFollowUp: false }
    mocks.invoke.mockResolvedValueOnce(result)
    expect((await saveDshAnswer(preview(), options(), () => true))?.alreadySaved).toBe(true)
    expect(mocks.items).toHaveLength(1); expect(mocks.captures).toHaveLength(2)
  })

  it("rereads actual native content for an explicit draft append and never sends or saves a prompt", async () => {
    const apply = vi.fn().mockReturnValue(true), draft = mocks.draft
    expect(await addDshAnswerToDraft(preview(), () => true, apply)).toBe(true)
    expect(apply).toHaveBeenCalledOnce()
    expect(apply).toHaveBeenCalledWith("session-a", "project-a", preview().draftContext)
    expect(mocks.invoke).toHaveBeenCalledOnce()
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_answer_preview", { selection: selection() })
    expect(mocks.publishDaily).not.toHaveBeenCalled(); expect(mocks.publishProjects).not.toHaveBeenCalled(); expect(mocks.draft).toBe(draft)
  })

  it("refuses stale or unavailable draft context and never reports a rejected append as successful", async () => {
    const apply = vi.fn().mockReturnValue(false)
    mocks.invoke.mockResolvedValueOnce({ ...preview(), previewVersion: "b".repeat(64) })
    await expect(addDshAnswerToDraft(preview(), () => true, apply)).rejects.toThrow(/changed/)
    expect(apply).not.toHaveBeenCalled()
    mocks.invoke.mockResolvedValueOnce({ ...preview(), draftContext: null, draftContextIssue: "Select fewer actions" })
    await expect(addDshAnswerToDraft(preview(), () => true, apply)).rejects.toThrow(/fewer actions/)
    expect(apply).not.toHaveBeenCalled()
    mocks.invoke.mockResolvedValueOnce(preview())
    expect(await addDshAnswerToDraft(preview(), () => true, apply)).toBe(false)
  })

  it("rechecks archival before adding context even when the renderer still shows an active session", async () => {
    const apply = vi.fn().mockReturnValue(true)
    mocks.invoke.mockResolvedValueOnce({ ...preview(), canLink: false })
    await expect(addDshAnswerToDraft(preview(), () => true, apply)).rejects.toThrow(/Archived/)
    expect(apply).not.toHaveBeenCalled()
  })

  it("round-trips descriptive provenance and exact source IDs through the ordinary saved schemas", () => {
    const native = acknowledged(), capture = captureSchema.parse(native.answer), task = itemSchema.parse(native.followUp)
    expect(captureSchema.parse(JSON.parse(JSON.stringify(capture)))).toEqual(capture)
    expect(itemSchema.parse(JSON.parse(JSON.stringify(task)))).toEqual(task)
    expect(capture.origin?.harness?.evidenceRelationship).toBe("user_selected_session_receipts")
    expect(task.sourceIds).toEqual([native.answer.id, native.sources[0].id])
    expect(task.origin?.harness?.actions[0].requestId).toBe("request-a")
  })
})
