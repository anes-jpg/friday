import { beforeEach, describe, expect, it, vi } from "vitest"
import { canCommitCreativeMcpObservation, type CreativeMcpOperation, type CreativeMcpObservation } from "../src/lib/creative-mcp-contract"
import type { CreativeMcpDispatchFence, CreativeMcpServiceStateCallbacks } from "../src/lib/creative-mcp-reviewed"
import type { CreativeServiceEntry } from "../src/lib/creative-services"
import { openDesignConfig } from "../src/lib/open-design"

const mocks = vi.hoisted(() => ({
  projectState: { projects: [] as unknown[], ready: true, loadError: null },
  mcpState: { ready: true, busy: false, servers: [] as unknown[] },
  settingsState: { saved: { activeProfileId: "provider-1" } },
  submit: vi.fn(), inspect: vi.fn(), confirm: vi.fn(), cancel: vi.fn(),
  flush: vi.fn(async () => {}),
}))

vi.mock("../src/lib/creative-mcp-reviewed", () => ({
  submitCreativeMcpOperation: mocks.submit,
  inspectCreativeMcpOperation: mocks.inspect,
  confirmCreativeMcpOperation: mocks.confirm,
  cancelCreativeMcpOperation: mocks.cancel,
}))
vi.mock("../src/lib/projects", () => ({ useProjects: { getState: () => mocks.projectState }, flushProjects: mocks.flush }))
vi.mock("../src/lib/settings", () => ({ useSettings: { getState: () => mocks.settingsState } }))
vi.mock("../src/lib/mcp", () => ({ useMcp: { getState: () => mocks.mcpState } }))
vi.mock("../src/lib/ipc", () => ({ isDesktop: true }))
vi.mock("../src/lib/execution-stop", () => ({ registerBackgroundStop: vi.fn() }))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(finish => { resolve = finish })
  return { promise, resolve }
}

const project = { id: "folder-1", name: "Studio folder", rootPath: "C:/studio", providerId: "", created_at: "2026-01-01", updated_at: "2026-01-01" }
const config = { id: "design-server", name: "Open Design", transport: "http" as const, url: "https://design.example/mcp", program: "", args: [], source: "test", version: "" }
const server = { config, hasCredentials: false, status: { state: "connected" as const, sessionId: "session-1", tools: [{ name: "create_project", inputSchema: { type: "object", properties: {}, additionalProperties: true } }], error: null, serverVersion: null, protocolVersion: null, capabilities: null } }

async function loadStore() {
  vi.resetModules()
  const values = new Map<string, string>()
  vi.stubGlobal("localStorage", { getItem: (name: string) => values.get(name) ?? null, setItem: (name: string, value: string) => values.set(name, value) })
  let id = 0
  vi.stubGlobal("crypto", { randomUUID: () => `00000000-0000-4000-8000-${String(++id).padStart(12, "0")}` })
  mocks.projectState.projects = [project]
  mocks.projectState.ready = true
  mocks.projectState.loadError = null
  mocks.mcpState.servers = [server]
  mocks.mcpState.ready = true
  mocks.mcpState.busy = false
  mocks.settingsState.saved.activeProfileId = "provider-1"
  mocks.inspect.mockResolvedValue({ status: "missing" })
  mocks.confirm.mockResolvedValue({ status: "completed", requestId: "unused", runId: "run", actionId: "action", output: "done" })
  const { useCreativeServices } = await import("../src/lib/creative-services")
  return useCreativeServices
}

function createIntent() {
  return { service: "design" as const, kind: "create" as const, projectId: project.id, connectionId: config.id,
    externalProjectId: "unlinked", tool: "create_project", arguments: {}, label: "Create design project" }
}

function completedObservation(requestId: string): CreativeMcpObservation {
  return { status: "completed", requestId, runId: "run-1", actionId: "action-1", output: { project: { id: "design-1" } } }
}
function cancelledObservation(): CreativeMcpObservation {
  return { status: "cancelled", runId: "run-1", error: "The native request was cancelled." }
}

async function connectCancellation(operation: unknown, callbacks: unknown) {
  const captured = operation as CreativeMcpOperation
  const serviceState = callbacks as CreativeMcpServiceStateCallbacks
  await serviceState.requestCancellation?.(captured)
  const observation = cancelledObservation()
  await serviceState.observeIfCurrent?.(captured, observation, current => canCommitCreativeMcpObservation(captured, current, observation))
  return observation
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.flush.mockReset().mockResolvedValue(undefined)
  mocks.projectState.projects = []
  mocks.mcpState.servers = []
})

describe("creative studio dispatch and cancellation", () => {
  it.each(["chat", "harness"] as const)("persists the %s conversation origin without changing native operation arguments", async kind => {
    const store = await loadStore()
    mocks.submit.mockResolvedValue({ status: "running", runId: "origin-fixture-run" })
    const origin = { kind, conversationId: "conversation-1", sourceMessageId: "reply-1" }
    await store.getState().start({ ...createIntent(), origin })
    const saved = store.getState().entries[0]
    expect(saved.origin).toEqual(origin)
    expect(saved.operation).not.toHaveProperty("origin")
    const { parseCreativeServices, CREATIVE_SERVICES_STORAGE_KEY } = await import("../src/lib/creative-services")
    const retained = parseCreativeServices(JSON.parse(localStorage.getItem(CREATIVE_SERVICES_STORAGE_KEY) || "null"))
    expect(retained.entries[0].origin).toEqual(origin)
    expect(retained.entries[0].operation).toEqual(saved.operation)
  })

  it("allows cancellation while submission is busy and ignores the stale completion", async () => {
    const store = await loadStore(), dispatching = deferred<void>(), completeSubmission = deferred<void>()
    mocks.submit.mockImplementation(async (operation: unknown, rawFence: unknown, rawCallbacks: unknown) => {
      const captured = operation as CreativeMcpOperation, fence = rawFence as CreativeMcpDispatchFence, callbacks = rawCallbacks as CreativeMcpServiceStateCallbacks
      await fence.beginDispatch(captured)
      fence.assertStillDispatchable(captured)
      dispatching.resolve()
      await completeSubmission.promise
      const observation = completedObservation(captured.requestId)
      await callbacks.observeIfCurrent?.(captured, observation, current => canCommitCreativeMcpObservation(captured, current, observation))
      return observation
    })
    mocks.cancel.mockImplementation(connectCancellation)

    const starting = store.getState().start(createIntent())
    await dispatching.promise
    const requestId = store.getState().entries[0].operation.requestId
    expect(store.getState().entries[0]).toMatchObject({ status: "dispatching", attempted: true })
    await store.getState().cancel(requestId)
    expect(store.getState().entries[0].status).toBe("cancelled")
    completeSubmission.resolve()
    await starting

    expect(store.getState().entries[0].status).toBe("cancelled")
    expect(store.getState().observations[requestId]?.status).toBe("cancelled")
    expect(store.getState().busy).toEqual([])
  })

  it("checks the synchronous fence after the cancellation tombstone and never dispatches stale work", async () => {
    const store = await loadStore(), dispatching = deferred<void>(), releaseFence = deferred<void>()
    const dispatch = vi.fn()
    mocks.submit.mockImplementation(async (operation: unknown, rawFence: unknown) => {
      const captured = operation as CreativeMcpOperation, fence = rawFence as CreativeMcpDispatchFence
      await fence.beginDispatch(captured)
      dispatching.resolve()
      await releaseFence.promise
      fence.assertStillDispatchable(captured)
      dispatch()
      return { status: "running", runId: "run-1" } satisfies CreativeMcpObservation
    })
    mocks.cancel.mockImplementation(connectCancellation)

    const starting = store.getState().start(createIntent())
    await dispatching.promise
    const requestId = store.getState().entries[0].operation.requestId
    await store.getState().cancel(requestId)
    releaseFence.resolve()
    await expect(starting).rejects.toThrow(/cancelled or changed before dispatch/)

    expect(dispatch).not.toHaveBeenCalled()
    expect(store.getState().entries[0]).toMatchObject({ attempted: true, status: "cancelled" })
  })
})

const inspectionRequestId = "00000000-0000-4000-8000-000000000041"
const designConfig = openDesignConfig("design-server", "C:/Program Files/nodejs/node.exe", "C:/OpenDesign/apps/daemon/bin/od.mjs")
const motionConfig = { ...config, id: "motion-server", name: "OpenMotion", url: "https://apps.open-design.ai/mcp" }

function inspectionEntry(service: "design" | "motion", connection: CreativeMcpOperation["connection"], output: unknown) {
  const externalProjectId = service === "design" ? "design-1" : "project"
  const entry: CreativeServiceEntry = {
    service, kind: "inspect", externalProjectId, attempted: true, status: "completed", acknowledged: false, createdAt: 1,
    operation: { requestId: inspectionRequestId, threadId: "thread-1", projectId: project.id, expectedProjectRoot: project.rootPath,
      providerProfileId: "provider-1", serviceGeneration: 1, connection, sessionId: "session-1", label: "Inspect creative project",
      tool: service === "design" ? "get_project" : "openmotion_get_project",
      arguments: service === "design" ? { project: externalProjectId } : { projectId: externalProjectId } },
  }
  const observation: Extract<CreativeMcpObservation, { status: "completed" }> = {
    status: "completed", requestId: inspectionRequestId, runId: "run-inspection", actionId: "action-inspection", output,
  }
  return { entry, observation }
}

function designInspection() {
  return { ...inspectionEntry("design", designConfig, { structuredContent: {
    id: "design-1", name: "Landing page", workspaceId: "workspace-1", entryFile: "index.html",
    previewUrl: "http://127.0.0.1:7456/projects/design-1/index.html", studioUrl: "http://127.0.0.1:65321/projects/design-1",
  } }), link: { service: "design" as const, connection: designConfig, binding: {
    version: 1 as const, projectId: project.id, expectedProjectRoot: project.rootPath, connectionId: designConfig.id,
    externalProjectId: "design-1", daemonOrigin: "http://127.0.0.1:7456", webOrigin: "http://127.0.0.1:65321", externalWorkspaceId: "workspace-1",
  } } }
}

function motionInspection() {
  return { ...inspectionEntry("motion", motionConfig, { structuredContent: {
    projectId: "project", title: "Launch reel", sessionId: "external-session-1", revision: "a".repeat(64), currentVersionId: "version-1", currentVersionNumber: 1,
  } }), link: { service: "motion" as const, connection: motionConfig, binding: {
    version: 1 as const, engine: "openmotion" as const, id: "00000000-0000-4000-8000-000000000051",
    projectId: project.id, expectedProjectRoot: project.rootPath, serverId: motionConfig.id,
    destination: JSON.stringify(["http", motionConfig.url]), externalProjectId: "project", externalSessionId: "external-session-1",
    revision: "a".repeat(64), currentVersionId: "version-1", currentVersionNumber: 1, title: "Launch reel", boundAt: "2026-12-03T12:00:00.000Z",
  } } }
}

async function loadInspectedStore(fixture: ReturnType<typeof inspectionEntry>) {
  const store = await loadStore()
  mocks.mcpState.servers = [{ ...server, config: fixture.entry.operation.connection, status: {
    ...server.status, tools: [{ name: fixture.entry.operation.tool, inputSchema: { type: "object", properties: {}, additionalProperties: true } }],
  } }]
  store.setState({ entries: [fixture.entry], observations: { [inspectionRequestId]: fixture.observation } })
  return store
}

describe("creative project links require authoritative inspection receipts", () => {
  it("saves Open Design's exact captured origins and external workspace", async () => {
    const fixture = designInspection(), store = await loadInspectedStore(fixture)
    store.getState().saveLink(fixture.link, inspectionRequestId)
    expect(store.getState().links).toEqual([fixture.link])
  })

  it("saves OpenMotion's inspected revision and version while preserving the local binding identity", async () => {
    const fixture = motionInspection(), store = await loadInspectedStore(fixture)
    store.getState().saveLink(fixture.link, inspectionRequestId)
    expect(store.getState().links).toEqual([fixture.link])
  })

  it.each([
    ["daemonOrigin", "http://127.0.0.1:9000"],
    ["webOrigin", "https://other-studio.example"],
    ["externalWorkspaceId", "another-workspace"],
    ["connectionId", "another-connection"],
  ] as const)("rejects forged Open Design %s", async (field, value) => {
    const fixture = designInspection(), store = await loadInspectedStore(fixture)
    fixture.link.binding[field] = value
    expect(() => store.getState().saveLink(fixture.link, inspectionRequestId)).toThrow()
    expect(store.getState().links).toEqual([])
  })

  it.each([
    ["revision", "b".repeat(64)],
    ["currentVersionId", "another-version"],
    ["externalSessionId", "another-session"],
    ["title", "Invented title"],
    ["destination", JSON.stringify(["http", "https://other-motion.example/mcp"])],
    ["serverId", "another-connection"],
  ] as const)("rejects forged OpenMotion %s", async (field, value) => {
    const fixture = motionInspection(), store = await loadInspectedStore(fixture)
    fixture.link.binding[field] = value
    expect(() => store.getState().saveLink(fixture.link, inspectionRequestId)).toThrow()
    expect(store.getState().links).toEqual([])
  })

  it("rejects a forged OpenMotion version number", async () => {
    const fixture = motionInspection(), store = await loadInspectedStore(fixture)
    fixture.link.binding.currentVersionNumber = 99
    expect(() => store.getState().saveLink(fixture.link, inspectionRequestId)).toThrow()
    expect(store.getState().links).toEqual([])
  })

  it.each([designInspection, motionInspection])("rejects a different tool merely labelled as an inspection (%#)", async makeFixture => {
    const fixture = makeFixture()
    fixture.entry.operation.tool = "create_project"
    const store = await loadInspectedStore(fixture)
    expect(() => store.getState().saveLink(fixture.link, inspectionRequestId)).toThrow(/inspection/)
    expect(store.getState().links).toEqual([])
  })

  it.each([
    [designInspection, {}], [designInspection, { project: "another-project" }], [designInspection, { project: "design-1", workspace: "another-workspace" }],
    [motionInspection, {}], [motionInspection, { projectId: "another-project" }], [motionInspection, { projectId: "project", exportJobId: "export-1" }],
  ] as const)("rejects missing, different or extra project-selection arguments (%#)", async (makeFixture, arguments_) => {
    const fixture = makeFixture()
    fixture.entry.operation.arguments = arguments_
    const store = await loadInspectedStore(fixture)
    expect(() => store.getState().saveLink(fixture.link, inspectionRequestId)).toThrow(/inspection/)
    expect(store.getState().links).toEqual([])
  })

  it.each([designInspection, motionInspection])("rejects a completed observation for a different request (%#)", async makeFixture => {
    const fixture = makeFixture()
    fixture.observation.requestId = "another-request"
    const store = await loadInspectedStore(fixture)
    expect(() => store.getState().saveLink(fixture.link, inspectionRequestId)).toThrow(/inspection/)
    expect(store.getState().links).toEqual([])
  })

  it.each([designInspection, motionInspection])("rejects an error output even when the native operation completed (%#)", async makeFixture => {
    const fixture = makeFixture()
    fixture.observation.output = { isError: true, structuredContent: { message: "Project access denied" } }
    const store = await loadInspectedStore(fixture)
    expect(() => store.getState().saveLink(fixture.link, inspectionRequestId)).toThrow()
    expect(store.getState().links).toEqual([])
  })

  it.each([designInspection, motionInspection])("retains an existing link when the receipt returns another project (%#)", async makeFixture => {
    const fixture = makeFixture(), store = await loadInspectedStore(fixture)
    store.getState().saveLink(fixture.link, inspectionRequestId)
    const before = structuredClone(store.getState().links)
    fixture.observation.output = { structuredContent: fixture.entry.service === "design"
      ? { id: "another-design", name: "Another project" }
      : { projectId: "11111111-1111-4111-8111-111111111111", title: "Another project", revision: "a".repeat(64), currentVersionId: "version-1" } }
    expect(() => store.getState().saveLink(fixture.link, inspectionRequestId)).toThrow(/another project|different project/)
    expect(store.getState().links).toEqual(before)
  })

  it("rejects OpenMotion discovery whose destination changed after the inspection", async () => {
    const fixture = motionInspection(), store = await loadInspectedStore(fixture)
    mocks.mcpState.servers = [{ ...server, config: { ...motionConfig, url: "https://another-motion.example/mcp" } }]
    expect(() => store.getState().saveLink(fixture.link, inspectionRequestId)).toThrow(/connection changed/)
    expect(store.getState().links).toEqual([])
  })

  it.each([designInspection, motionInspection])("checks the captured folder root, even when the caller supplies the new root (%#)", async makeFixture => {
    const fixture = makeFixture(), store = await loadInspectedStore(fixture)
    mocks.projectState.projects = [{ ...project, rootPath: "C:/moved-studio" }]
    fixture.link.binding.expectedProjectRoot = "C:/moved-studio"
    expect(() => store.getState().saveLink(fixture.link, inspectionRequestId)).toThrow(/folder changed/)
    expect(store.getState().links).toEqual([])
  })

  it("cannot save a link after cancellation replaced its completed state", async () => {
    const fixture = designInspection()
    fixture.entry.status = "cancelled"
    const store = await loadInspectedStore(fixture)
    expect(() => store.getState().saveLink(fixture.link, inspectionRequestId)).toThrow(/inspection/)
    expect(store.getState().links).toEqual([])
  })
})

type InspectionFixture = ReturnType<typeof designInspection> | ReturnType<typeof motionInspection>
function linkedIntent(fixture: InspectionFixture) {
  return { service: fixture.entry.service, kind: fixture.entry.service === "design" ? "generate" as const : "export" as const,
    projectId: project.id, connectionId: fixture.link.connection.id, externalProjectId: fixture.link.binding.externalProjectId,
    tool: fixture.entry.service === "design" ? "start_run" : "openmotion_export_request",
    arguments: fixture.entry.service === "design"
      ? { project: fixture.link.binding.externalProjectId, prompt: "Build a landing page", requestId: "00000000-0000-4000-8000-000000000061" }
      : { projectId: fixture.link.binding.externalProjectId, action: "request", requestId: "request-export", expectedRevision: "a".repeat(64), versionId: "version-1" },
    label: "Prepare linked studio work" }
}
function linkedServer(fixture: InspectionFixture) {
  return { ...server, config: fixture.link.connection, status: { ...server.status, tools: [
    fixture.entry.operation.tool, linkedIntent(fixture).tool,
    fixture.entry.service === "design" ? "create_project" : "openmotion_create_project",
  ].map(name => ({ name, inputSchema: { type: "object", properties: {}, additionalProperties: true } })) } }
}
function changedConnection(fixture: InspectionFixture) {
  return fixture.entry.service === "design"
    ? { ...fixture.link.connection, args: [...fixture.link.connection.args.slice(0, 3), "http://127.0.0.1:9000"] }
    : { ...fixture.link.connection, url: "https://other-motion.example/mcp" }
}
async function completeSubmission(operation: unknown, rawFence: unknown, rawCallbacks: unknown) {
  const captured = operation as CreativeMcpOperation, fence = rawFence as CreativeMcpDispatchFence, callbacks = rawCallbacks as CreativeMcpServiceStateCallbacks
  await fence.beginDispatch(captured)
  fence.assertStillDispatchable(captured)
  const observation = completedObservation(captured.requestId)
  await callbacks.observeIfCurrent?.(captured, observation, current => canCommitCreativeMcpObservation(captured, current, observation))
  return observation
}
async function loadLinkedStore(fixture: InspectionFixture) {
  const store = await loadInspectedStore(fixture)
  store.getState().saveLink(fixture.link, inspectionRequestId)
  mocks.mcpState.servers = [linkedServer(fixture)]
  mocks.submit.mockImplementation(completeSubmission)
  return store
}

describe("linked studio work retains its original folder and connection", () => {
  it.each([designInspection, motionInspection])("prepares work when the saved link still matches the current owner (%#)", async makeFixture => {
    const fixture = makeFixture(), store = await loadLinkedStore(fixture)
    await store.getState().start(linkedIntent(fixture))
    expect(mocks.submit).toHaveBeenCalledOnce()
    expect(store.getState().entries[0]).toMatchObject({ attempted: true, status: "completed", operation: { expectedProjectRoot: project.rootPath, connection: fixture.link.connection } })
  })

  it.each([designInspection, motionInspection])("requires a saved link before preparing linked work (%#)", async makeFixture => {
    const fixture = makeFixture(), store = await loadInspectedStore(fixture)
    mocks.mcpState.servers = [linkedServer(fixture)]
    await expect(store.getState().start(linkedIntent(fixture))).rejects.toThrow(/Inspect and link/)
    expect(mocks.submit).not.toHaveBeenCalled()
    expect(mocks.flush).not.toHaveBeenCalled()
  })

  it("rejects a same-ID Open Design daemon destination change before preparing work", async () => {
    const fixture = designInspection(), store = await loadLinkedStore(fixture)
    mocks.mcpState.servers = [{ ...linkedServer(fixture), config: changedConnection(fixture) }]
    await expect(store.getState().start(linkedIntent(fixture))).rejects.toThrow(/connection changed/)
    expect(mocks.submit).not.toHaveBeenCalled()
    expect(mocks.flush).not.toHaveBeenCalled()
    expect(store.getState().entries).toHaveLength(1)
  })

  it.each([designInspection, motionInspection])("rejects a moved folder before preparing linked work (%#)", async makeFixture => {
    const fixture = makeFixture(), store = await loadLinkedStore(fixture)
    mocks.projectState.projects = [{ ...project, rootPath: "C:/moved-studio" }]
    await expect(store.getState().start(linkedIntent(fixture))).rejects.toThrow(/folder changed/)
    expect(mocks.submit).not.toHaveBeenCalled()
    expect(mocks.flush).not.toHaveBeenCalled()
    expect(store.getState().entries).toHaveLength(1)
  })

  it.each([
    [designInspection, "inspect"], [designInspection, "create"],
    [motionInspection, "inspect"], [motionInspection, "create"],
  ] as const)("allows an explicit inspection or creation to recover a changed link (%#)", async (makeFixture, kind) => {
    const fixture = makeFixture(), store = await loadLinkedStore(fixture)
    mocks.projectState.projects = [{ ...project, rootPath: "C:/moved-studio" }]
    mocks.mcpState.servers = [{ ...linkedServer(fixture), config: changedConnection(fixture) }]
    await store.getState().start({ service: fixture.entry.service, kind, projectId: project.id, connectionId: fixture.link.connection.id,
      externalProjectId: kind === "inspect" ? fixture.entry.externalProjectId : "unlinked",
      tool: kind === "inspect" ? fixture.entry.operation.tool : fixture.entry.service === "design" ? "create_project" : "openmotion_create_project",
      arguments: kind === "inspect" ? fixture.entry.operation.arguments : fixture.entry.service === "design"
        ? { name: "New project" }
        : { requestId: "create-request", projectType: "natural_language", title: "New project", requirements: "Create a launch sequence" },
      label: "Inspect or create after an owner change" })
    expect(mocks.submit).toHaveBeenCalledOnce()
    expect(store.getState().entries[0]).toMatchObject({ attempted: true, status: "completed", operation: { expectedProjectRoot: "C:/moved-studio", connection: changedConnection(fixture) } })
  })

  it("does not let a generation bypass link checks by calling itself an inspection", async () => {
    const fixture = designInspection(), store = await loadLinkedStore(fixture)
    mocks.mcpState.servers = [{ ...linkedServer(fixture), config: changedConnection(fixture) }]
    await expect(store.getState().start({ ...linkedIntent(fixture), kind: "inspect" })).rejects.toThrow(/connection changed/)
    expect(mocks.submit).not.toHaveBeenCalled()
  })

  it.each([
    [designInspection, "root"], [designInspection, "connection"], [designInspection, "link"],
    [motionInspection, "root"], [motionInspection, "connection"], [motionInspection, "link"],
  ] as const)("rejects an owner or link change while project persistence is pending (%#)", async (makeFixture, change) => {
    const fixture = makeFixture(), store = await loadLinkedStore(fixture), flushing = deferred<void>(), release = deferred<void>()
    mocks.flush.mockImplementationOnce(async () => { flushing.resolve(); await release.promise })
    const starting = store.getState().start(linkedIntent(fixture))
    const rejected = expect(starting).rejects.toThrow(/changed/)
    await flushing.promise
    if (change === "root") mocks.projectState.projects = [{ ...project, rootPath: "C:/moved-studio" }]
    if (change === "connection") mocks.mcpState.servers = [{ ...linkedServer(fixture), config: changedConnection(fixture) }]
    if (change === "link") {
      const replacement = structuredClone(fixture.link)
      replacement.binding.externalProjectId = fixture.entry.service === "design" ? "other-design" : "11111111-1111-4111-8111-111111111111"
      store.setState({ links: [replacement] })
    }
    release.resolve()
    await rejected
    expect(mocks.submit).not.toHaveBeenCalled()
    expect(store.getState().entries[0]).toMatchObject({ attempted: false, status: "failed" })
  })

  it.each([designInspection, motionInspection])("checks the captured link again at the final synchronous dispatch fence (%#)", async makeFixture => {
    const fixture = makeFixture(), store = await loadLinkedStore(fixture), claimed = deferred<void>(), release = deferred<void>(), dispatch = vi.fn()
    mocks.submit.mockImplementation(async (operation: unknown, rawFence: unknown) => {
      const captured = operation as CreativeMcpOperation, fence = rawFence as CreativeMcpDispatchFence
      await fence.beginDispatch(captured)
      claimed.resolve()
      await release.promise
      fence.assertStillDispatchable(captured)
      dispatch()
      return { status: "running", runId: "run-1" } satisfies CreativeMcpObservation
    })
    const starting = store.getState().start(linkedIntent(fixture))
    const rejected = expect(starting).rejects.toThrow(/linked studio project changed/)
    await claimed.promise
    store.setState({ links: [] })
    release.resolve()
    await rejected
    expect(dispatch).not.toHaveBeenCalled()
    expect(store.getState().entries[0]).toMatchObject({ attempted: true, status: "uncertain" })
  })

  it.each([designInspection, motionInspection])("keeps original-request refresh and cancellation available after ownership changes (%#)", async makeFixture => {
    const fixture = makeFixture(), store = await loadLinkedStore(fixture)
    store.setState({ entries: [{ ...fixture.entry, status: "running" }], links: [] })
    mocks.projectState.projects = [{ ...project, rootPath: "C:/moved-studio" }]
    mocks.mcpState.servers = []
    mocks.inspect.mockResolvedValue({ status: "running", runId: "run-1" })
    mocks.cancel.mockImplementation(connectCancellation)
    await store.getState().refresh(inspectionRequestId)
    expect(mocks.inspect).toHaveBeenLastCalledWith(fixture.entry.operation)
    await store.getState().cancel(inspectionRequestId)
    expect(mocks.cancel.mock.calls[0]?.[0]).toEqual(fixture.entry.operation)
    expect(store.getState().entries[0].status).toBe("cancelled")
  })
})
