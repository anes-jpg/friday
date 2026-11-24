import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { WebsiteAction } from "../src/lib/website-actions"
import type { WebsiteCheckpoint, ScaffoldReceipt } from "../src/lib/better-tstack"
import type { RequestRun } from "../src/lib/creative/workflow-native"

let storage: Map<string, string>
const requestId = "11111111-1111-4111-8111-111111111111"
const receipt: ScaffoldReceipt = { tool: "project.better_tstack", status: "scaffolded", project_path: "C:/sites/atlas", expected_parent: "C:/sites", preset: "business", package_manager: "pnpm", config: {}, scripts: { build: "vite build", "check-types": "tsc --noEmit" }, files: [], run_id: "scaffold-native", request_id: requestId }
const scaffold: WebsiteCheckpoint = { projectId: "project", requestId, threadId: "thread", providerProfileId: "provider", parentRoot: "C:/sites", name: "atlas", preset: "business", packageManager: "pnpm", status: "completed", attached: true, receipt, runId: "scaffold-native" }
function action(patch: Partial<WebsiteAction> = {}): WebsiteAction {
  return { requestId: crypto.randomUUID(), projectId: "project", threadId: "thread", providerProfileId: "provider", root: receipt.project_path, kind: "build", command: "pnpm run build", status: "completed", runId: "native", scaffoldRequestId: requestId, contextRevision: "a".repeat(64), observedAt: 100, ...patch }
}
beforeEach(() => {
  vi.resetModules(); storage = new Map()
  vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) })
})
afterEach(() => { vi.unstubAllGlobals(); vi.doUnmock("../src/lib/ipc"); vi.doUnmock("../src/lib/store"); vi.doUnmock("../src/lib/settings"); vi.doUnmock("../src/lib/ai") })
async function fixture() {
  const invoke = vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>().mockResolvedValue(null)
  const execute = vi.fn().mockResolvedValue({})
  vi.doMock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: invoke }))
  vi.doMock("../src/lib/store", () => ({ useFriday: { getState: () => ({ createThread: () => "thread" }) } }))
  vi.doMock("../src/lib/settings", () => ({ useSettings: { getState: () => ({ saved: { activeProfileId: "provider" } }) } }))
  vi.doMock("../src/lib/ai", () => ({ executeAiTurn: execute }))
  const projects = await import("../src/lib/projects"), builder = await import("../src/lib/better-tstack"), actions = await import("../src/lib/website-actions"), readiness = await import("../src/lib/website-readiness"), planner = await import("../src/lib/website-page-plan"), daily = await import("../src/lib/daily-work")
  const project = { ...projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "Café Atlas", directive: "Show the known menu.", responseLanguage: "French", tags: "builder:bts-business" }), id: "project", rootPath: receipt.project_path }
  projects.useProjects.setState({ projects: [project], ready: true, loadError: null })
  daily.useDailyWork.setState({ captures: [], ready: true, error: null })
  const draft = builder.newWebsiteDraft(project)
  builder.useWebsiteBuilder.setState({ runs: [scaffold], drafts: [draft], storageError: null, draftError: null })
  return { ...projects, ...builder, ...actions, ...readiness, ...planner, ...daily, project, draft, invoke, execute }
}
function record(saved: WebsiteAction, status = "completed", code = 0): RequestRun {
  return { run: { id: saved.runId || "native", request_id: saved.requestId, thread_id: saved.threadId, project_id: saved.projectId, provider_profile_id: saved.providerProfileId, utterance: "Check", status, created_at: 10, updated_at: 100 }, events: [{ run_id: saved.runId || "native", sequence: 2, timestamp: 100, step: null, status, detail: { result: { command: saved.command, exit_code: code, stdout: "Observed native output", stderr: code ? "Failed compilation" : "" } } }] }
}

describe("saved website evidence", () => {
  it("keeps each attempt and updates late results in place without displacing a newer request", async () => {
    const c = await fixture(), earlier = action({ kind: "install" }), newer = action({ status: "failed" })
    const history = c.retainWebsiteAction(c.retainWebsiteAction([], earlier), newer)
    expect(history.map(value => value.requestId)).toEqual([newer.requestId, earlier.requestId])
    const late = c.retainWebsiteAction(history, { ...earlier, status: "cancelled", observedAt: 101 })
    expect(late[0]).toEqual(newer)
    expect(late[1].status).toBe("cancelled")
    expect(c.retainWebsiteAction(late, { ...earlier, observedAt: 99 })).toEqual(late)
  })
  it("bounds terminal history while preserving unresolved native requests", async () => {
    const c = await fixture(), unresolved = action({ status: "running", runId: undefined })
    let history = [unresolved]
    for (let index = 0; index < 45; index += 1) history = c.retainWebsiteAction(history, action({ observedAt: index }))
    expect(history).toHaveLength(31)
    expect(history.at(-1)?.requestId).toBe(unresolved.requestId)
    expect(() => c.retainWebsiteAction(history, { ...history[0], projectId: "other" })).toThrow("another project")
  })
  it("migrates legacy records without inventing timestamps or context and preserves the old key", async () => {
    const legacy = action({ startedAt: undefined, observedAt: undefined, contextRevision: undefined, scaffoldRequestId: undefined })
    const original = JSON.stringify([legacy]); storage.set("friday-website-actions-v1", original)
    const c = await fixture()
    expect(c.useWebsiteActions.getState().actions).toEqual([legacy])
    c.useWebsiteActions.getState().invalidate("project")
    expect(storage.get("friday-website-actions-v1")).toBe(original)
    expect(JSON.parse(storage.get("friday-website-actions-v2") || "{}")).toMatchObject({ version: 2, actions: [{ requestId: legacy.requestId }], invalidations: [{ projectId: "project", revision: 1 }] })
    expect(c.useWebsiteActions.getState().actions[0].observedAt).toBeUndefined()
  })
  it("retains corrupted history and prevents native execution", async () => {
    storage.set("friday-website-actions-v2", "broken")
    const c = await fixture()
    await expect(c.useWebsiteActions.getState().start(c.project, "build")).rejects.toThrow("could not be read")
    expect(c.execute).not.toHaveBeenCalled()
    expect(storage.get("friday-website-actions-v2")).toBe("broken")
  })
  it("never submits an action or clears results when progress cannot be persisted", async () => {
    const c = await fixture(), old = action(); c.useWebsiteActions.setState({ actions: [old] })
    vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: () => { throw new Error("quota") } })
    await expect(c.useWebsiteActions.getState().start(c.project, "check")).rejects.toThrow("could not be saved")
    expect(c.execute).not.toHaveBeenCalled()
    expect(c.useWebsiteActions.getState().actions).toEqual([old])
    expect(() => c.useWebsiteActions.getState().invalidate(c.project.id)).toThrow("could not be saved")
    expect(c.useWebsiteActions.getState().invalidations).toEqual([{ projectId: c.project.id, revision: 1 }])
  })
  it("captures native times and keeps a late cancellation attached to its original request", async () => {
    const c = await fixture(), old = action({ kind: "install", command: "pnpm install", status: "running" }), newer = action()
    c.useWebsiteActions.setState({ actions: [old] })
    let resolveCancel: (() => void) | undefined
    c.invoke.mockImplementation(async command => {
      if (command === "cancel_request") await new Promise<void>(resolve => { resolveCancel = resolve })
      if (command === "get_request_run") return record(old, "cancelled")
      return null
    })
    const pending = c.useWebsiteActions.getState().cancel(c.project.id)
    c.useWebsiteActions.setState({ actions: [newer, old] })
    resolveCancel?.(); await pending
    expect(c.useWebsiteActions.getState().actions[0]).toEqual(newer)
    expect(c.useWebsiteActions.getState().actions[1]).toMatchObject({ requestId: old.requestId, status: "cancelled", startedAt: 10, observedAt: 100 })
  })
  it("preserves a failed file-change invalidation when action refresh restores storage", async () => {
    const c = await fixture()
    const originalContext = c.websiteActionContext(c.project.id)
    const old = action({ contextRevision: await c.websiteEvidenceRevision(originalContext || "") })
    c.useWebsiteActions.setState({ actions: [old] })
    c.invoke.mockResolvedValue(record(old))
    await c.useWebsiteActions.getState().refresh(c.project.id)
    const beforeFailure = storage.get("friday-website-actions-v2")
    vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: () => { throw new Error("quota") } })
    expect(() => c.useWebsiteActions.getState().invalidate(c.project.id)).toThrow("could not be saved")
    expect(c.websiteActionContext(c.project.id)).toBeUndefined()
    expect(storage.get("friday-website-actions-v2")).toBe(beforeFailure)
    vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) })
    await c.useWebsiteActions.getState().refresh(c.project.id)
    expect(c.useWebsiteActions.getState().saveError).toBeNull()
    const restoredContext = c.websiteActionContext(c.project.id)
    expect(restoredContext).not.toBe(originalContext)
    const progress = c.websiteReadiness({ project: c.project, scaffold, actions: c.useWebsiteActions.getState().actions, contextRevision: await c.websiteEvidenceRevision(restoredContext || ""), contentIssue: null, preview: { state: "stopped" } })
    expect(progress.steps.find(step => step.id === "build")).toMatchObject({ state: "stale", label: "Earlier context" })
    expect(JSON.parse(storage.get("friday-website-actions-v2") || "{}").invalidations).toEqual([{ projectId: c.project.id, revision: 1 }])
  })
  it("binds evidence to exact saved page/source/root context and explicit invalidation", async () => {
    const c = await fixture()
    const original = c.websiteActionContext(c.project.id)
    expect(original).toBeDefined()
    const digest = await c.websiteEvidenceRevision(original || "")
    expect(digest).toMatch(/^[a-f0-9]{64}$/)
    c.useWebsitePagePlans.getState().ensure(c.draft)
    expect(await c.websiteEvidenceRevision(c.websiteActionContext(c.project.id) || "")).not.toBe(digest)
    const planned = c.websiteActionContext(c.project.id)
    c.useWebsiteActions.getState().invalidate(c.project.id)
    expect(c.websiteActionContext(c.project.id)).not.toBe(planned)
    c.useProjects.setState({ projects: [{ ...c.project, rootPath: "C:/other" }] })
    expect(c.websiteActionContext(c.project.id)).toBeUndefined()
  })
  it("does not treat stale or legacy successes as checks of the current saved plan", async () => {
    const c = await fixture()
    const progress = c.websiteReadiness({ project: c.project, scaffold, actions: [action({ kind: "check", contextRevision: "b".repeat(64) }), action({ contextRevision: undefined })], contextRevision: "a".repeat(64), contentIssue: null, preview: { state: "stopped" } })
    expect(progress.steps.find(step => step.id === "check")).toMatchObject({ state: "stale", label: "Earlier context" })
    expect(progress.steps.find(step => step.id === "build")).toMatchObject({ state: "stale", label: "Older record" })
    expect(progress.next?.id).toBe("install")
  })
  it("makes failed retries visible and separates a successful past preview from a live server", async () => {
    const c = await fixture(), oldBuild = action(), failedBuild = action({ status: "failed", error: "Compilation failed" })
    const input = { project: c.project, scaffold, actions: [failedBuild, oldBuild, action({ kind: "preview" })], contextRevision: "a".repeat(64), contentIssue: null, preview: { state: "stopped" as const } }
    const progress = c.websiteReadiness(input)
    expect(progress.steps.find(step => step.id === "build")).toMatchObject({ state: "failed", detail: "Compilation failed" })
    expect(progress.steps.find(step => step.id === "preview")).toMatchObject({ state: "missing", label: "Stopped" })
    const running = c.websiteReadiness({ ...input, preview: { state: "ready", project_id: "other", project_root: c.project.rootPath } })
    expect(running.steps.find(step => step.id === "preview")?.label).not.toBe("Running now")
  })
  it("suppresses new suggestions while any saved action is unresolved", async () => {
    const c = await fixture()
    const progress = c.websiteReadiness({ project: c.project, scaffold, actions: [action({ status: "running", runId: undefined })], contextRevision: "a".repeat(64), contentIssue: null, preview: { state: "stopped" } })
    expect(progress.next).toBeUndefined()
  })
  it("suggests installation again when the installed framework has disappeared", async () => {
    const c = await fixture()
    const progress = c.websiteReadiness({ project: c.project, scaffold, actions: [action({ kind: "install" }), action({ kind: "check" }), action(), action({ kind: "preview" })], contextRevision: "a".repeat(64), contentIssue: null, preview: { state: "stopped", setup: { state: "needs_install", message: "The installed framework is missing." } } })
    expect(progress.steps.find(step => step.id === "install")).toMatchObject({ state: "missing", label: "Needs installation" })
    expect(progress.next).toMatchObject({ id: "install", action: "install" })
  })
  it("keeps an unavailable preview setup from suggesting an impossible launch", async () => {
    const c = await fixture()
    const progress = c.websiteReadiness({ project: c.project, scaffold, actions: [action({ kind: "install" }), action({ kind: "check" }), action(), action({ kind: "preview" })], contextRevision: "a".repeat(64), contentIssue: null, preview: { state: "stopped", setup: { state: "unavailable", message: "Install Node.js first." } } })
    expect(progress.next).toMatchObject({ id: "preview", state: "failed", label: "Setup needed", detail: "Install Node.js first." })
    expect(progress.next?.action).toBeUndefined()
  })
})
