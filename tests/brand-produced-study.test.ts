import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatTurnOwner } from "../src/lib/chat-turn-lifecycle"
import type { ProviderProfile } from "../src/lib/settings"

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(), desktop: true, send: vi.fn(),
  chat: { threads: [] as { id: string }[], createThread: vi.fn(), setActiveThread: vi.fn(), setTab: vi.fn() },
}))
vi.mock("../src/lib/ipc", async original => ({
  ...await original<typeof import("../src/lib/ipc")>(), get isDesktop() { return mocks.desktop }, invokeCommand: mocks.invoke,
}))
vi.mock("../src/lib/store", () => ({ useFriday: { getState: () => mocks.chat }, sendChatMessage: mocks.send }))
const stored = new Map<string, string>()
beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks(); stored.clear(); mocks.desktop = true
  mocks.invoke.mockReset().mockResolvedValue(undefined); mocks.send.mockReset().mockResolvedValue(undefined)
  mocks.chat.threads = [{ id: "thread-a" }]
  mocks.chat.createThread.mockImplementation(() => { mocks.chat.threads.push({ id: "created-originating-thread" }); return "created-originating-thread" })
  vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value) }, removeItem: (key: string) => stored.delete(key) })
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

async function setup(options: { saved?: boolean; newThread?: boolean; baseUrl?: string } = {}) {
  const [projects, brand, settings, generation, receipt, recovery] = await Promise.all([
    import("../src/lib/projects"), import("../src/lib/brand-kit"), import("../src/lib/settings"),
    import("../src/lib/brand-generation"), import("../src/lib/brand-produced-study"), import("../src/lib/brand-recovery"),
  ])
  const profile: ProviderProfile = { id: "provider-a", name: "Selected provider", baseUrl: options.baseUrl || "http://127.0.0.1:1234/v1", model: "exact-owner/model-name", lightModel: "exact-light", apiMode: "chat", hasKey: true, fallback: false }
  const project = { ...projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "Original client", rootPath: "C:/client/studies" }), id: "project-a", providerId: profile.id, threadId: options.newThread ? undefined : "thread-a" }
  const other = { ...projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "Other client" }), id: "project-b" }
  const draft = { ...brand.emptyBrand(), name: "Northstar" }
  const original = options.saved ? { id: "brand-a", projectId: project.id, type: "note" as const, tag: brand.BRAND_TAG, title: "Brand · Northstar", description: JSON.stringify(draft), status: "todo" as const } : undefined
  projects.useProjects.setState({ ready: true, loadError: null, projects: [project, other], items: original ? [original] : [], activeId: project.id })
  settings.useSettings.setState(state => ({ loaded: true, saved: { ...state.saved, activeProfileId: profile.id, profiles: [profile] } }))
  const prepared = generation.captureBrandGeneration(project, draft, original)
  const actualThread = options.newThread ? "new-originating-thread" : "thread-a"
  if (options.newThread) projects.useProjects.setState({ projects: [{ ...project, threadId: actualThread }, other] })
  const capturedProject = { projectId: project.id, expectedProjectRoot: project.rootPath!, projectProviderId: profile.id, projectThreadId: actualThread, provider: profile }
  recovery.writeBrandRecovery(project.id, draft, original, null)
  const record = receipt.createBrandGenerationReceipt(prepared, capturedProject)
  const owner: ChatTurnOwner = { requestId: "actual-dispatched-request", projectId: project.id, threadId: actualThread, providerProfileId: profile.id, expectedProjectRoot: project.rootPath }
  const dispatch = () => receipt.acceptBrandGenerationUpdate(record.id, { kind: "dispatched", owner })
  const run = (status: "queued" | "running" | "awaiting_confirmation" | "completed" | "failed" | "cancelled" | "interrupted" = "completed") => receipt.acceptBrandGenerationUpdate(record.id, { kind: "run", owner, runId: "actual-run", status })
  return { ...receipt, ...projects, ...brand, ...recovery, ...generation, settings, project, other, draft, profile, original, prepared, capturedProject, record, owner, dispatch, run }
}
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
async function result(owner: ChatTurnOwner) {
  const content = [
    { name: "identity-study.json", mime: "application/json", text: "{\"format\":\"friday-identity-study\",\"version\":1}" },
    ...["symbol.svg", "wordmark.svg", "lockup.svg"].map(name => ({ name, mime: "image/svg+xml", text: `<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h10v10z"/></svg><!--${name}-->` })),
  ]
  const files = await Promise.all(content.map(async file => {
    const bytes = new TextEncoder().encode(file.text)
    const sha256 = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(value => value.toString(16).padStart(2, "0")).join("")
    return { name: file.name, mime: file.mime, bytes: [...bytes], sha256 }
  }))
  return { runId: "actual-run", requestId: owner.requestId, projectId: owner.projectId!, threadId: owner.threadId, providerProfileId: owner.providerProfileId ?? null, projectRoot: owner.expectedProjectRoot!, canonicalProjectRoot: "\\\\?\\C:\\client\\studies", manifestActionId: "manifest-action", manifestPath: "C:\\client\\studies\\output\\identity-study.json", files }
}
const candidate = { manifestActionId: "manifest-action", relativePath: "output/identity-study.json" }

describe("produced brand generation ownership and review bytes", () => {
  it("keeps the captured draft across remounts without storing the prompt or provider secrets", async () => {
    const s = await setup(); s.dispatch(); s.run()
    const first = s.readBrandGenerationReceipt(s.project.id)
    expect(s.readBrandGenerationReceipt(s.project.id)).toBe(first)
    const raw = stored.get(`friday-brand-produced-study-v1:${s.project.id}`)!
    expect(raw).not.toContain("Create actual client brand deliverable files")
    expect(raw).not.toContain("hasKey")
    s.useBrandGenerationReceipts.setState({ receipts: {} })
    const recovered = s.readBrandGenerationReceipt(s.project.id)
    expect(recovered).toMatchObject({ id: s.record.id, name: "Northstar", mode: "identity", runId: "actual-run", owner: s.owner, status: "completed" })
    expect(recovered?.draftFingerprint).toContain("Northstar")
  })
  it("guards pristine displayed defaults and the actual newly created conversation", async () => {
    const s = await setup({ newThread: true }); s.dispatch(); s.run()
    expect(s.prepared.expectedThreadId).toBeUndefined()
    expect(() => s.assertBrandGenerationReceiptCurrent(s.record, s.project.id, s.draft)).not.toThrow()
    expect(() => s.assertBrandGenerationReceiptCurrent(s.record, s.project.id, { ...s.draft, facts: "Changed after dispatch" })).toThrow(/draft changed/)
  })
  it.each(["http://127.0.0.1:11434/v1", "https://provider.example/v1"])("preserves an exact configurable provider route: %s", async baseUrl => {
    const s = await setup({ baseUrl }); s.dispatch(); s.run()
    expect(s.record.provider).toMatchObject({ baseUrl, model: "exact-owner/model-name" })
    mocks.invoke.mockResolvedValue([candidate])
    await expect(s.listProducedBrandStudies(s.record)).resolves.toEqual([candidate])
    expect(mocks.invoke).toHaveBeenCalledWith("list_produced_brand_studies", { input: { runId: "actual-run", requestId: s.owner.requestId, projectId: s.project.id, threadId: s.owner.threadId, providerProfileId: s.profile.id, projectRoot: s.project.rootPath } })
  })
  it("accepts an unchanged provider route with an explicitly empty header-name list", async () => {
    const s = await setup()
    s.settings.useSettings.setState(state => ({ saved: { ...state.saved, profiles: [{ ...s.profile, requestHeaders: [] }] } }))
    const receipt = s.createBrandGenerationReceipt(s.prepared, s.capturedProject)
    s.acceptBrandGenerationUpdate(receipt.id, { kind: "dispatched", owner: s.owner })
    s.acceptBrandGenerationUpdate(receipt.id, { kind: "run", owner: s.owner, runId: "actual-run", status: "completed" })
    mocks.invoke.mockResolvedValue([candidate])
    await expect(s.listProducedBrandStudies(receipt)).resolves.toEqual([candidate])
  })
  it("never follows a stale receipt into another project, saved brand, root, provider or conversation", async () => {
    const s = await setup({ saved: true }); s.dispatch(); s.run()
    const check = () => s.assertBrandGenerationReceiptCurrent(s.record, s.project.id, s.draft)
    s.useProjects.setState({ activeId: s.other.id }); expect(check).toThrow(/originating project/)
    s.useProjects.setState({ activeId: s.project.id })
    for (const patch of [{ rootPath: "C:/other" }, { providerId: "other-provider" }, { threadId: "other-thread" }]) {
      s.useProjects.setState({ projects: [{ ...s.project, ...patch }, s.other] }); expect(check).toThrow(/stale/)
    }
    s.useProjects.setState({ projects: [s.project, s.other], items: [{ ...s.original!, description: JSON.stringify({ ...s.draft, facts: "New saved revision" }) }] })
    expect(check).toThrow(/saved brand changed/)
  })
  it("rejects a changed provider endpoint even when its profile ID is unchanged", async () => {
    const s = await setup(); s.dispatch(); s.run()
    s.settings.useSettings.setState(state => ({ saved: { ...state.saved, profiles: [{ ...s.profile, baseUrl: "https://changed.example/v1" }] } }))
    await expect(s.listProducedBrandStudies(s.record)).rejects.toThrow(/provider destination changed/)
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
  it("ignores a late old generation and never revives a failed or cancelled request", async () => {
    const s = await setup(); s.dispatch(); s.run("cancelled"); s.run("completed")
    s.acceptBrandGenerationUpdate(s.record.id, { kind: "settled", owner: s.owner, runId: "actual-run", status: "completed" })
    expect(s.readBrandGenerationReceipt(s.project.id)?.status).toBe("cancelled")
    await expect(s.listProducedBrandStudies(s.record)).rejects.toThrow(/no inspectable/)
    const replacement = s.createBrandGenerationReceipt(s.prepared, s.capturedProject)
    s.run("failed")
    expect(s.readBrandGenerationReceipt(s.project.id)?.id).toBe(replacement.id)
    expect(s.readBrandGenerationReceipt(s.project.id)?.status).toBe("prepared")
  })
  it.each(["failed", "cancelled", "interrupted"] as const)("makes a later explicit %s transport result unreviewable even if a completed native event arrived first", async status => {
    const s = await setup(); s.dispatch(); s.run()
    s.acceptBrandGenerationUpdate(s.record.id, { kind: "settled", owner: s.owner, runId: "actual-run", status })
    s.run("completed")
    expect(s.readBrandGenerationReceipt(s.project.id)).toMatchObject({ status, nativeStatus: "completed" })
    await expect(s.listProducedBrandStudies(s.record)).rejects.toThrow(/no inspectable/)
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
  it("lets the native journal arbitrate a missed terminal event without claiming completion", async () => {
    const s = await setup(); s.dispatch(); s.run("awaiting_confirmation")
    mocks.invoke.mockResolvedValue([candidate])
    await expect(s.listProducedBrandStudies(s.record)).resolves.toEqual([candidate])
    expect(s.readBrandGenerationReceipt(s.project.id)?.status).toBe("awaiting_confirmation")
    mocks.invoke.mockRejectedValue(new Error("The producing run has not completed"))
    await expect(s.listProducedBrandStudies(s.record)).rejects.toThrow(/not completed/)
  })
  it("does not bind an unrelated request or replace an established native run", async () => {
    const s = await setup()
    expect(() => s.acceptBrandGenerationUpdate(s.record.id, { kind: "dispatched", owner: { ...s.owner, projectId: "other-project" } })).toThrow(/does not belong/)
    s.dispatch(); s.run()
    s.acceptBrandGenerationUpdate(s.record.id, { kind: "run", owner: s.owner, runId: "other-run", status: "completed" })
    expect(s.readBrandGenerationReceipt(s.project.id)).toMatchObject({ runId: "actual-run", persistenceError: expect.stringMatching(/different native run/) })
    await expect(s.listProducedBrandStudies(s.record)).rejects.toThrow(/could not be kept/)
  })
  it("blocks dispatch if its receipt cannot be persisted and retains a visible unverified late-update error", async () => {
    const s = await setup()
    vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("Storage full") })
    expect(() => s.dispatch()).toThrow(/Storage full/)
    vi.restoreAllMocks(); s.dispatch()
    vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("Storage full") })
    expect(() => s.run()).not.toThrow()
    expect(s.readBrandGenerationReceipt(s.project.id)?.persistenceError).toContain("Storage full")
    await expect(s.listProducedBrandStudies(s.record)).rejects.toThrow(/could not be kept/)
  })
  it("preserves an invalid recovery and refuses edits made while the generation preview was open", async () => {
    const s = await setup()
    expect(() => s.assertPreparedBrandStudyDispatch(s.prepared)).not.toThrow()
    const raw = s.rawBrandRecovery(s.project.id)
    s.writeBrandRecovery(s.project.id, { ...s.draft, facts: "New edit" }, undefined, raw)
    expect(() => s.assertPreparedBrandStudyDispatch(s.prepared)).toThrow(/draft changed/)
    stored.set(`friday-brand-recovery-v1:${s.project.id}`, "broken-json")
    expect(() => s.assertPreparedBrandStudyDispatch(s.prepared)).toThrow()
    expect(s.rawBrandRecovery(s.project.id)).toBe("broken-json")
  })
  it("rechecks a draft edited while the new originating conversation was being saved", async () => {
    const s = await setup({ newThread: true })
    s.writeBrandRecovery(s.project.id, { ...s.draft, facts: "Changed during the conversation save" }, undefined, s.rawBrandRecovery(s.project.id))
    expect(() => s.createBrandGenerationReceipt(s.prepared, s.capturedProject)).toThrow(/draft changed/)
    expect(s.readBrandGenerationReceipt(s.project.id)?.id).toBe(s.record.id)
  })
  it("stops the real prepared sender when the draft changes during its final new-conversation flush", async () => {
    const s = await setup(), request = await import("../src/lib/project-request")
    const project = { ...s.project, threadId: undefined }
    s.useProjects.setState({ projects: [project, s.other] })
    mocks.chat.threads = []
    const brandGeneration = s.captureBrandGeneration(project, s.draft)
    const prepared = { ...request.captureProjectRequest(project.id, brandGeneration.text), brandGeneration }
    const wait = deferred<void>(); mocks.invoke.mockReturnValueOnce(wait.promise)
    const operation = request.sendPreparedProjectRequest(prepared)
    const rejected = expect(operation).rejects.toThrow(/draft changed/)
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("workspace_save", expect.objectContaining({ kind: "project" })))
    s.writeBrandRecovery(project.id, { ...s.draft, facts: "Edited while saving the new conversation" }, undefined, s.rawBrandRecovery(project.id))
    wait.resolve(undefined); await rejected
    expect(mocks.chat.createThread).toHaveBeenCalledOnce()
    expect(mocks.send).not.toHaveBeenCalled()
    expect(mocks.chat.setTab).not.toHaveBeenCalled()
    expect(s.readBrandGenerationReceipt(project.id)?.id).toBe(s.record.id)
  })
  it.each([{ requestHeaders: ["x-new-auth-name"] }, { fallback: true }])("rechecks the full reviewed provider destination immediately before receipt creation", async patch => {
    const s = await setup()
    s.settings.useSettings.setState(state => ({ saved: { ...state.saved, profiles: [{ ...s.profile, ...patch }] } }))
    expect(() => s.createBrandGenerationReceipt(s.prepared, s.capturedProject)).toThrow(/provider destination changed/)
    expect(s.readBrandGenerationReceipt(s.project.id)?.id).toBe(s.record.id)
  })
  it("returns exact, hashed local files for the existing importer without writing assets", async () => {
    const s = await setup(); s.dispatch(); s.run()
    const resolved = await result(s.owner); mocks.invoke.mockResolvedValue(resolved)
    const files = await s.loadProducedBrandStudy(s.record, candidate)
    expect(files.map(file => [file.name, file.type])).toEqual(resolved.files.map(file => [file.name, file.mime]))
    expect([...new Uint8Array(await files[2].arrayBuffer())]).toEqual(resolved.files[2].bytes)
    expect(mocks.invoke).toHaveBeenCalledOnce()
    expect(mocks.invoke).toHaveBeenCalledWith("resolve_produced_brand_study", { input: { runId: "actual-run", requestId: s.owner.requestId, projectId: s.project.id, threadId: s.owner.threadId, providerProfileId: s.profile.id, projectRoot: s.project.rootPath, manifestActionId: candidate.manifestActionId } })
  })
  it.each(["cancelled", "replaced"])("invalidates a prepared review's source guard when its producing request is %s", async change => {
    const s = await setup(); s.dispatch(); s.run()
    const assertSourceCurrent = () => s.assertProducedBrandStudyCurrent(s.record, s.project.id, s.draft)
    expect(assertSourceCurrent).not.toThrow()
    if (change === "cancelled") s.acceptBrandGenerationUpdate(s.record.id, { kind: "settled", owner: s.owner, runId: "actual-run", status: "cancelled" })
    else s.createBrandGenerationReceipt(s.prepared, s.capturedProject)
    expect(assertSourceCurrent).toThrow(change === "cancelled" ? /no inspectable/ : /replaced/)
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
  it.each(["runId", "requestId", "projectId", "threadId", "providerProfileId", "projectRoot", "manifestActionId"] as const)("rejects resolved files with the wrong %s", async field => {
    const s = await setup(); s.dispatch(); s.run()
    mocks.invoke.mockResolvedValue({ ...await result(s.owner), [field]: "another-owner" })
    await expect(s.loadProducedBrandStudy(s.record, candidate)).rejects.toThrow(/do not belong/)
  })
  it.each(["bytes", "duplicate", "filename", "manifest"])("rejects corrupt or invalid produced originals: %s", async defect => {
    const s = await setup(); s.dispatch(); s.run()
    const resolved = await result(s.owner)
    if (defect === "bytes") resolved.files[1].bytes[0] = 0
    if (defect === "duplicate") resolved.files[1].name = resolved.files[2].name.toUpperCase()
    if (defect === "filename") resolved.files[1].name = "../symbol.svg"
    if (defect === "manifest") resolved.files[0].name = "other.json"
    mocks.invoke.mockResolvedValue(resolved)
    await expect(s.loadProducedBrandStudy(s.record, candidate)).rejects.toThrow(/hash|duplicate|invalid|identity-study.json/)
  })
  it("rejects a late native read after project selection or receipt replacement", async () => {
    const s = await setup(); s.dispatch(); s.run()
    const pending = deferred<unknown>(); mocks.invoke.mockReturnValue(pending.promise)
    const loading = s.loadProducedBrandStudy(s.record, candidate)
    s.useProjects.setState({ activeId: s.other.id }); pending.resolve(await result(s.owner))
    await expect(loading).rejects.toThrow(/originating project/)
    s.useProjects.setState({ activeId: s.project.id })
    const listing = deferred<unknown>(); mocks.invoke.mockReturnValue(listing.promise)
    const inspecting = s.listProducedBrandStudies(s.record)
    s.createBrandGenerationReceipt(s.prepared, s.capturedProject); listing.resolve([candidate])
    await expect(inspecting).rejects.toThrow(/replaced/)
  })
  it("does not claim a browser response is a native local producer", async () => {
    const s = await setup(); s.dispatch(); s.run(); mocks.desktop = false
    await expect(s.listProducedBrandStudies(s.record)).rejects.toThrow(/Windows app/)
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
})
