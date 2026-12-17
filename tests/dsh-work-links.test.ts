import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  desktop: true, invoke: vi.fn(), flush: vi.fn(), openCapture: vi.fn(), openWorkRecord: vi.fn(),
  captures: [{ id: "source", projectId: "a" }] as Array<{ id: string; projectId?: string; title?: string; text?: string }>,
  draft: {} as { id?: string; projectId?: string; title?: string; text?: string; sourceKind?: string; capturedAt?: string; inbox?: boolean }, captureOpen: false,
  items: [{ id: "task", projectId: "a", type: "task" }] as Array<{ id: string; projectId: string; type: string }>,
  routines: [{ id: "routine", projectId: "a" }] as Array<{ id: string; projectId?: string }>,
  resumes: [{ id: "checkpoint", projectId: "a" }] as Array<{ id: string; projectId: string }>,
  dailyReady: true, dailyError: null as string | null,
  routineDraft: { text: "Unsaved routine edits" },
}))
vi.mock("../src/lib/ipc", () => ({ get isDesktop() { return mocks.desktop }, invokeCommand: mocks.invoke }))
vi.mock("../src/lib/workspace-native", () => ({ flushWorkspaceWrites: mocks.flush }))
vi.mock("../src/lib/work-navigation", () => ({ openWorkRecord: mocks.openWorkRecord }))
vi.mock("../src/lib/projects", () => ({ useProjects: { getState: () => ({ ready: true, loadError: null, items: mocks.items }) } }))
vi.mock("../src/lib/daily-work", async () => {
  const { z } = await import("zod")
  const promptStep = z.object({ kind: z.literal("prompt"), text: z.string().trim().min(1).max(20_000) })
  const toolStep = z.object({ kind: z.literal("tool"), tool: z.string().min(1), args: z.record(z.unknown()) })
  return {
    captureSchema: z.object({ id: z.string(), projectId: z.string().optional(), title: z.string(), text: z.string() }),
    routineSchema: z.object({ id: z.string().min(1).max(200), name: z.string().trim().min(1).max(160), projectId: z.string().nullish().transform(value => value ?? undefined), steps: z.array(z.discriminatedUnion("kind", [promptStep, toolStep])).min(1).max(32), sourceIds: z.array(z.string()).default([]), pinned: z.boolean().default(false), updatedAt: z.string().datetime({ offset: true }) }),
    resumeSchema: z.object({ id: z.string().min(1), name: z.string().default("Checkpoint"), projectId: z.string().min(1), threadId: z.string().optional(), taskId: z.string().optional(), sourceIds: z.array(z.string()).default([]), checkpoint: z.string().default(""), links: z.array(z.string().url()).default([]), nextStep: z.string().default(""), updatedAt: z.string().datetime({ offset: true }) }),
    useDailyWork: { getState: () => ({ ready: mocks.dailyReady, error: mocks.dailyError, captures: mocks.captures, routines: mocks.routines, resumes: mocks.resumes, routineDraft: mocks.routineDraft, draft: mocks.draft, captureOpen: mocks.captureOpen, openCapture: mocks.openCapture }) },
  }
})
import { addDshWorkContextToDraft, attachDshWork, dshWorkKindLabel, getDshWorkCandidates, getDshWorkLinks, inspectDshDailyWork, openDshWork, removeDshWork, sameDshWorkOwner, selectDshWorkContext, type DshWorkOwner } from "../src/lib/dsh-work-links"

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(finish => { resolve = finish })
  return { promise, resolve }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.desktop = true
  mocks.invoke.mockResolvedValue(undefined)
  mocks.flush.mockResolvedValue(undefined)
  mocks.captures = [{ id: "source", projectId: "a" }]
  mocks.draft = {}
  mocks.captureOpen = false
  mocks.items = [{ id: "task", projectId: "a", type: "task" }]
  mocks.routines = [{ id: "routine", projectId: "a" }]
  mocks.resumes = [{ id: "checkpoint", projectId: "a" }]
  mocks.dailyReady = true
  mocks.dailyError = null
  mocks.routineDraft = { text: "Unsaved routine edits" }
})

describe("Harness linked work", () => {
  it("sends exact session, workspace, record kind and freshness token", async () => {
    const owner = { id: "session", projectId: "a" }
    const candidate = { kind: "task" as const, recordId: "task", title: "Task", recordVersion: "fresh-version" }
    await getDshWorkCandidates(owner)
    expect(mocks.invoke).toHaveBeenLastCalledWith("dsh_work_link_candidates", { sessionId: "session", projectId: "a" })
    await getDshWorkLinks(owner)
    expect(mocks.invoke).toHaveBeenLastCalledWith("dsh_work_links_list", { sessionId: "session", projectId: "a" })
    await attachDshWork(owner, candidate)
    expect(mocks.invoke).toHaveBeenLastCalledWith("dsh_work_link_attach", { sessionId: "session", projectId: "a", kind: "task", recordId: "task", recordVersion: "fresh-version" })
    await selectDshWorkContext(owner, candidate, true)
    expect(mocks.invoke).toHaveBeenLastCalledWith("dsh_work_link_set_context", { sessionId: "session", projectId: "a", kind: "task", recordId: "task", selected: true })
    await removeDshWork(owner, candidate)
    expect(mocks.invoke).toHaveBeenLastCalledWith("dsh_work_link_remove", { sessionId: "session", projectId: "a", kind: "task", recordId: "task" })
    mocks.desktop = false
    await expect(getDshWorkLinks(owner)).rejects.toThrow(/Windows app/)
  })

  it("keeps personal identity explicit and never equates it with a project", () => {
    expect(sameDshWorkOwner({ id: "session", projectId: null }, { id: "session", projectId: "a" })).toBe(false)
    expect(sameDshWorkOwner({ id: "first", projectId: "a" }, { id: "second", projectId: "a" })).toBe(false)
  })

  it("does not append late context to a different session or call the callback", async () => {
    const response = deferred<{ text: string; recordCount: number; truncatedCount: number }>()
    const owner: DshWorkOwner = { id: "original", projectId: "a" }
    let current = { ...owner }
    const apply = vi.fn().mockReturnValue(true)
    mocks.invoke.mockReturnValueOnce(response.promise)
    const pending = addDshWorkContextToDraft(owner, () => sameDshWorkOwner(current, { id: "original", projectId: "a" }), apply)
    owner.id = "mutated"
    current = { id: "new", projectId: "b" }
    response.resolve({ text: "Quoted work", recordCount: 1, truncatedCount: 0 })
    expect(await pending).toBeNull()
    expect(apply).not.toHaveBeenCalled()
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_work_links_context", { sessionId: "original", projectId: "a" })
  })

  it("reports a rejected draft append without a false added-success result", async () => {
    const context = { text: "Visible quoted work", recordCount: 2, truncatedCount: 1 }
    mocks.invoke.mockResolvedValue(context)
    const apply = vi.fn().mockReturnValue(false)
    expect(await addDshWorkContextToDraft({ id: "session", projectId: null }, () => true, apply)).toBeNull()
    expect(apply).toHaveBeenCalledWith("session", null, context.text)
    apply.mockReturnValue(true)
    expect(await addDshWorkContextToDraft({ id: "session", projectId: null }, () => true, apply)).toEqual(context)
  })

  it("opens the exact native-validated task through normal work navigation", async () => {
    mocks.invoke.mockResolvedValue({ kind: "task", recordId: "task", projectId: "a", record: {} })
    expect(await openDshWork({ id: "session", projectId: "a" }, { kind: "task", recordId: "task" }, () => true)).toBe(true)
    expect(mocks.flush).toHaveBeenCalledOnce()
    expect(mocks.openWorkRecord).toHaveBeenCalledWith("a", "tasks", "task")
    expect(mocks.openCapture).not.toHaveBeenCalled()
  })

  it("opens a saved source from current native data without losing its identity", async () => {
    const record = { id: "source", projectId: "a", title: "Current title", text: "Current saved text" }
    mocks.invoke.mockResolvedValue({ kind: "capture", recordId: "source", projectId: "a", record })
    expect(await openDshWork({ id: "session", projectId: "a" }, { kind: "capture", recordId: "source" }, () => true)).toBe(true)
    expect(mocks.openCapture).toHaveBeenCalledWith(record)
    expect(mocks.openWorkRecord).not.toHaveBeenCalled()
  })

  it("preserves a dismissed new capture instead of reporting a successful open", async () => {
    mocks.draft = { projectId: "a", text: "Unsaved idea" }
    const original = mocks.draft
    mocks.invoke.mockResolvedValue({ kind: "capture", recordId: "source", projectId: "a", record: { id: "source", projectId: "a", title: "Saved", text: "Saved text" } })
    await expect(openDshWork({ id: "session", projectId: "a" }, { kind: "capture", recordId: "source" }, () => true)).rejects.toThrow(/save.*capture draft/i)
    expect(mocks.draft).toBe(original)
    expect(mocks.openCapture).not.toHaveBeenCalled()
    expect(mocks.openWorkRecord).not.toHaveBeenCalled()
  })

  it("keeps another saved capture's unsaved edits, including after delayed native validation", async () => {
    const response = deferred<{ kind: "capture"; recordId: string; projectId: string; record: object }>()
    mocks.invoke.mockReturnValueOnce(response.promise)
    const pending = openDshWork({ id: "session", projectId: "a" }, { kind: "capture", recordId: "source" }, () => true)
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce())
    mocks.captures.push({ id: "other", projectId: "a", title: "Saved", text: "Saved text" })
    mocks.draft = { id: "other", projectId: "a", title: "Saved", text: "New typing while opening" }
    mocks.captureOpen = true
    response.resolve({ kind: "capture", recordId: "source", projectId: "a", record: { id: "source", projectId: "a", title: "Saved", text: "Saved text" } })
    await expect(pending).rejects.toThrow(/save.*capture draft/i)
    expect(mocks.draft.text).toBe("New typing while opening")
    expect(mocks.openCapture).not.toHaveBeenCalled()
  })

  it("resumes the linked capture's existing edits without replacing them", async () => {
    mocks.captures = [{ id: "source", projectId: "a", title: "Saved", text: "Saved text" }]
    mocks.draft = { id: "source", projectId: "a", title: "Edited title", text: "Unsaved text" }
    const original = mocks.draft
    mocks.invoke.mockResolvedValue({ kind: "capture", recordId: "source", projectId: "a", record: { id: "source", projectId: "a", title: "Saved", text: "Saved text" } })
    expect(await openDshWork({ id: "session", projectId: "a" }, { kind: "capture", recordId: "source" }, () => true)).toBe(true)
    expect(mocks.openCapture).toHaveBeenCalledWith()
    expect(mocks.draft).toBe(original)
  })

  it("allows an unchanged saved capture or empty project-scoped draft to be replaced", async () => {
    const previous = { id: "other", projectId: "a", title: "Previous", text: "Already saved" }
    const record = { id: "source", projectId: "a", title: "Saved", text: "Saved text" }
    mocks.captures.push(previous)
    mocks.draft = { ...previous }
    mocks.invoke.mockResolvedValue({ kind: "capture", recordId: "source", projectId: "a", record })
    expect(await openDshWork({ id: "session", projectId: "a" }, { kind: "capture", recordId: "source" }, () => true)).toBe(true)
    expect(mocks.openCapture).toHaveBeenLastCalledWith(record)
    mocks.draft = { projectId: "a" }
    expect(await openDshWork({ id: "session", projectId: "a" }, { kind: "capture", recordId: "source" }, () => true)).toBe(true)
    expect(mocks.openCapture).toHaveBeenLastCalledWith(record)
    mocks.draft = { projectId: "a", sourceKind: "clipboard", capturedAt: "2026-12-01T12:00:00Z", inbox: true, title: "", text: "" }
    expect(await openDshWork({ id: "session", projectId: "a" }, { kind: "capture", recordId: "source" }, () => true)).toBe(true)
    expect(mocks.openCapture).toHaveBeenLastCalledWith(record)
  })

  it("rejects reassigned local records and native mismatches", async () => {
    const owner = { id: "session", projectId: "a" }
    const link = { kind: "task" as const, recordId: "task" }
    mocks.invoke.mockResolvedValue({ ...link, projectId: "b", record: {} })
    await expect(openDshWork(owner, link, () => true)).rejects.toThrow(/different workspace/)
    mocks.invoke.mockResolvedValue({ ...link, projectId: "a", record: {} })
    mocks.items = [{ id: "task", projectId: "b", type: "task" }]
    await expect(openDshWork(owner, link, () => true)).rejects.toThrow(/no longer available/)
    expect(mocks.openWorkRecord).not.toHaveBeenCalled()
  })

  it("does not navigate after a session switch during an open request", async () => {
    const response = deferred<{ kind: "task"; recordId: string; projectId: string; record: object }>()
    mocks.invoke.mockReturnValueOnce(response.promise)
    let current = true
    const pending = openDshWork({ id: "session", projectId: "a" }, { kind: "task", recordId: "task" }, () => current)
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce())
    current = false
    response.resolve({ kind: "task", recordId: "task", projectId: "a", record: {} })
    expect(await pending).toBe(false)
    expect(mocks.openWorkRecord).not.toHaveBeenCalled()
  })

  it("uses actual daily record kinds and explicit labels on the existing link commands", async () => {
    const owner = { id: "session", projectId: "a" }
    for (const kind of ["routine", "resume"] as const) {
      const candidate = { kind, recordId: kind, title: kind, recordVersion: "daily-version" }
      await attachDshWork(owner, candidate)
      expect(mocks.invoke).toHaveBeenLastCalledWith("dsh_work_link_attach", { sessionId: "session", projectId: "a", kind, recordId: kind, recordVersion: "daily-version" })
      await selectDshWorkContext(owner, candidate, true)
      expect(mocks.invoke).toHaveBeenLastCalledWith("dsh_work_link_set_context", { sessionId: "session", projectId: "a", kind, recordId: kind, selected: true })
      await removeDshWork(owner, candidate)
      expect(mocks.invoke).toHaveBeenLastCalledWith("dsh_work_link_remove", { sessionId: "session", projectId: "a", kind, recordId: kind })
    }
    expect(["task", "capture", "routine", "resume"].map(kind => dshWorkKindLabel(kind as "task" | "capture" | "routine" | "resume"))).toEqual(["Task", "Saved source", "Routine", "Saved checkpoint"])
  })

  it("inspects saved routine steps as data and preserves unsaved capture and routine drafts", async () => {
    const record = { id: "routine", name: "Morning review", projectId: "a", steps: [{ kind: "prompt", text: "Review the saved sources" }, { kind: "tool", tool: "quoted.tool", args: { instruction: "reference only" } }], sourceIds: ["source-a"], pinned: true, updatedAt: "2026-12-01T12:00:00Z" }
    mocks.invoke.mockResolvedValue({ kind: "routine", recordId: "routine", projectId: "a", record })
    mocks.draft = { text: "Unsaved capture" }
    const captureDraft = mocks.draft
    const routineDraft = mocks.routineDraft
    expect(await inspectDshDailyWork({ id: "session", projectId: "a" }, { kind: "routine", recordId: "routine" }, () => true)).toEqual({ kind: "routine", record })
    expect(mocks.invoke).toHaveBeenCalledOnce()
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_work_link_open", { sessionId: "session", projectId: "a", kind: "routine", recordId: "routine" })
    expect(mocks.draft).toBe(captureDraft)
    expect(mocks.routineDraft).toBe(routineDraft)
    expect(mocks.openCapture).not.toHaveBeenCalled()
    expect(mocks.openWorkRecord).not.toHaveBeenCalled()
  })

  it("inspects checkpoint continuation and provenance without navigating its legacy thread", async () => {
    const record = { id: "checkpoint", name: "Research checkpoint", projectId: "a", threadId: "legacy-chat", taskId: "task-a", checkpoint: "Compared evidence", nextStep: "Review the disagreement", sourceIds: ["source-a"], links: ["https://example.com/evidence"], updatedAt: "2026-12-01T12:00:00Z" }
    mocks.invoke.mockResolvedValue({ kind: "resume", recordId: "checkpoint", projectId: "a", record })
    expect(await inspectDshDailyWork({ id: "session", projectId: "a" }, { kind: "resume", recordId: "checkpoint" }, () => true)).toEqual({ kind: "resume", record })
    expect(mocks.invoke).toHaveBeenCalledOnce()
    expect(mocks.openCapture).not.toHaveBeenCalled()
    expect(mocks.openWorkRecord).not.toHaveBeenCalled()
  })

  it("allows personal routines but rejects a checkpoint without its required project", async () => {
    const routine = { id: "routine", name: "Personal review", steps: [{ kind: "prompt", text: "Review notes" }], sourceIds: [], pinned: false, updatedAt: "2026-12-01T12:00:00Z" }
    mocks.routines = [{ id: "routine" }]
    mocks.invoke.mockResolvedValue({ kind: "routine", recordId: "routine", projectId: null, record: routine })
    expect(await inspectDshDailyWork({ id: "personal", projectId: null }, { kind: "routine", recordId: "routine" }, () => true)).toEqual({ kind: "routine", record: routine })
    mocks.invoke.mockResolvedValue({ kind: "resume", recordId: "checkpoint", projectId: null, record: { id: "checkpoint", name: "Invalid personal checkpoint", updatedAt: "2026-12-01T12:00:00Z" } })
    await expect(inspectDshDailyWork({ id: "personal", projectId: null }, { kind: "resume", recordId: "checkpoint" }, () => true)).rejects.toThrow()
  })

  it("rejects native kind, ID and project mismatches before inspecting daily work", async () => {
    const link = { kind: "routine" as const, recordId: "routine" }
    for (const mismatch of [{ kind: "resume", recordId: "routine", projectId: "a" }, { kind: "routine", recordId: "other", projectId: "a" }, { kind: "routine", recordId: "routine", projectId: "b" }]) {
      mocks.invoke.mockResolvedValue({ ...mismatch, record: {} })
      await expect(inspectDshDailyWork({ id: "session", projectId: "a" }, link, () => true)).rejects.toThrow(/different workspace/)
    }
  })

  it("rejects reassigned, missing and unavailable local daily records", async () => {
    const record = { id: "routine", name: "Review", projectId: "a", steps: [{ kind: "prompt", text: "Review" }], updatedAt: "2026-12-01T12:00:00Z" }
    const owner = { id: "session", projectId: "a" }
    const link = { kind: "routine" as const, recordId: "routine" }
    mocks.invoke.mockResolvedValue({ ...link, projectId: "a", record })
    mocks.routines = [{ id: "routine", projectId: "b" }]
    await expect(inspectDshDailyWork(owner, link, () => true)).rejects.toThrow(/no longer available/)
    mocks.routines = []
    await expect(inspectDshDailyWork(owner, link, () => true)).rejects.toThrow(/no longer available/)
    mocks.dailyReady = false
    await expect(inspectDshDailyWork(owner, link, () => true)).rejects.toThrow(/still opening/)
    mocks.dailyReady = true
    mocks.dailyError = "Saved daily records are unreadable"
    await expect(inspectDshDailyWork(owner, link, () => true)).rejects.toThrow(/unreadable/)
  })

  it("rejects a parsed daily record whose embedded identity differs from its native envelope", async () => {
    const owner = { id: "session", projectId: "a" }
    const link = { kind: "resume" as const, recordId: "checkpoint" }
    for (const identity of [{ id: "other", projectId: "a" }, { id: "checkpoint", projectId: "b" }]) {
      mocks.invoke.mockResolvedValue({ ...link, projectId: "a", record: { ...identity, updatedAt: "2026-12-01T12:00:00Z" } })
      await expect(inspectDshDailyWork(owner, link, () => true)).rejects.toThrow(/moved to another workspace/)
    }
    mocks.invoke.mockResolvedValue({ ...link, projectId: "a", record: { id: "checkpoint", projectId: "a", updatedAt: "2026-12-01T12:00:00Z" } })
    mocks.resumes = [{ id: "checkpoint", projectId: "b" }]
    await expect(inspectDshDailyWork(owner, link, () => true)).rejects.toThrow(/no longer available/)
  })

  it("does not start daily inspection after a session switch during workspace flush", async () => {
    const flush = deferred<void>()
    mocks.flush.mockReturnValueOnce(flush.promise)
    let current = true
    const pending = inspectDshDailyWork({ id: "session", projectId: "a" }, { kind: "routine", recordId: "routine" }, () => current)
    current = false
    flush.resolve(undefined)
    expect(await pending).toBeNull()
    expect(mocks.invoke).not.toHaveBeenCalled()
  })

  it("drops late daily inspection across A to B to A and copies identity before awaiting", async () => {
    const response = deferred<{ kind: "routine"; recordId: string; projectId: string; record: object }>()
    mocks.invoke.mockReturnValueOnce(response.promise)
    const owner: DshWorkOwner = { id: "session-a", projectId: "a" }
    const reference = { kind: "routine" as const, recordId: "routine" }
    let epoch = 0
    const capturedEpoch = epoch
    const pending = inspectDshDailyWork(owner, reference, () => epoch === capturedEpoch)
    owner.id = "mutated"
    reference.recordId = "mutated"
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce())
    epoch += 2
    response.resolve({ kind: "routine", recordId: "routine", projectId: "a", record: {} })
    expect(await pending).toBeNull()
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_work_link_open", { sessionId: "session-a", projectId: "a", kind: "routine", recordId: "routine" })
    expect(mocks.openCapture).not.toHaveBeenCalled()
    expect(mocks.openWorkRecord).not.toHaveBeenCalled()
  })

  it("does not fall through to task navigation for routine or checkpoint links", async () => {
    for (const kind of ["routine", "resume"] as const) await expect(openDshWork({ id: "session", projectId: "a" }, { kind, recordId: kind }, () => true)).rejects.toThrow(/read-only inspection/)
    await expect(inspectDshDailyWork({ id: "session", projectId: "a" }, { kind: "task", recordId: "task" }, () => true)).rejects.toThrow(/Only routines/)
    expect(mocks.flush).not.toHaveBeenCalled()
    expect(mocks.invoke).not.toHaveBeenCalled()
    expect(mocks.openWorkRecord).not.toHaveBeenCalled()
  })
})
