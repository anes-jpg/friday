import { describe, expect, it } from "vitest"
import { creativeMcpOperationSchema, type CreativeMcpObservation } from "../src/lib/creative-mcp-contract"
import { resolveCreativeExportState, type CreativeExportStateInput } from "../src/lib/creative-export-state"
import { cancelTrackedOpenMotionExport, captureOpenMotionConnection, inspectTrackedOpenMotionExport, openMotionBindingSchema, openMotionCloudConfig, type OpenMotionExportJob } from "../src/lib/open-motion"
import type { CreativeServiceEntry, CreativeServiceLink } from "../src/lib/creative-services"

const sourceRevision = "a".repeat(64)
const laterRevision = "b".repeat(64)
const exportRequestId = "11111111-2222-4333-8444-555555555555"
const remoteRequestId = "remote-export-request"
const owner = { projectId: "launch-folder", expectedProjectRoot: "C:\\Work\\Launch" }

function setup(): CreativeExportStateInput {
  const config = openMotionCloudConfig("export-state-motion")
  const server = { config, status: { state: "connected", sessionId: "reconnected-session", tools: [
    { name: "openmotion_get_project", inputSchema: { type: "object" } },
    { name: "openmotion_export_cancel", inputSchema: { type: "object" } },
  ] } }
  const connection = captureOpenMotionConnection(server)
  const binding = openMotionBindingSchema.parse({
    version: 1, engine: "openmotion", id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", ...owner,
    serverId: config.id, destination: connection.destination, externalProjectId: "project",
    revision: laterRevision, currentVersionId: "linked-version-two", currentVersionNumber: 2,
    title: "Launch film", boundAt: "2026-12-03T12:00:00.000Z",
  })
  const link: Extract<CreativeServiceLink, { service: "motion" }> = { service: "motion", connection: config, binding }
  const operation = creativeMcpOperationSchema.parse({
    requestId: exportRequestId, threadId: "export-thread", projectId: owner.projectId,
    expectedProjectRoot: owner.expectedProjectRoot, providerProfileId: "provider-one", serviceGeneration: 10,
    connection: config, sessionId: "original-session", label: "Render the saved first version",
    tool: "openmotion_export_request", arguments: {
      action: "request", projectId: "project", requestId: remoteRequestId,
      expectedRevision: sourceRevision, versionId: "requested-version-one",
    },
  })
  const exportEntry: CreativeServiceEntry = {
    service: "motion", kind: "export", externalProjectId: "project", operation,
    attempted: true, status: "completed", acknowledged: false, createdAt: 1000,
  }
  return { owner: { ...owner }, link, server, exportEntry, entries: [exportEntry], observations: {
    [exportRequestId]: completed(exportEntry, { job: job(), snapshotVersionId: "frozen-export-version", replayed: false }),
  } }
}

function job(changes: Partial<OpenMotionExportJob> = {}): OpenMotionExportJob {
  return {
    id: "export-job-one", jobId: "export-job-one", projectId: "project", versionId: "frozen-export-version",
    revision: sourceRevision, state: "queued", stage: "queued", progress: 0, requestId: remoteRequestId,
    outputName: "launch.mp4", format: "mp4", errorCode: null, errorMessage: null, ...changes,
  }
}

function completedJob(changes: Partial<OpenMotionExportJob> = {}): OpenMotionExportJob {
  return job({ state: "completed", stage: "complete", progress: 100, sizeBytes: 1234, sha256: "c".repeat(64),
    mimeType: "video/mp4", downloadUrl: "https://media.example.invalid/launch.mp4", ...changes })
}

function completed(entry: CreativeServiceEntry, data: Record<string, unknown>): Extract<CreativeMcpObservation, { status: "completed" }> {
  return { status: "completed", requestId: entry.operation.requestId, runId: `run-${entry.operation.requestId}`,
    actionId: `action-${entry.operation.requestId}`, output: { structuredContent: data } }
}

function statusEntry(input: CreativeExportStateInput, sequence: number): CreativeServiceEntry {
  if (!input.exportEntry) throw new Error("Test export missing")
  const operation = creativeMcpOperationSchema.parse({ ...input.exportEntry.operation,
    requestId: `20000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`,
    serviceGeneration: 10 + sequence, sessionId: "reconnected-session", tool: "openmotion_get_project",
    label: `Check export ${sequence}`, arguments: { projectId: "project", exportJobId: "export-job-one" },
  })
  return { service: "motion", kind: "observe", externalProjectId: "project", operation,
    attempted: true, status: "completed", acknowledged: false, createdAt: 1000 + sequence }
}

function addStatus(input: CreativeExportStateInput, entry: CreativeServiceEntry, value: OpenMotionExportJob): void {
  input.entries = [entry, ...input.entries]
  input.observations = { ...input.observations, [entry.operation.requestId]: completed(entry, { projectId: "project", exportJob: value }) }
}

describe("export-owned creative studio state", () => {
  it("honors a newer originless workspace poll for a conversation-owned export", () => {
    const input = setup()
    if (!input.exportEntry) throw new Error("Test export missing")
    input.exportEntry.origin = { kind: "chat", conversationId: "video-chat" }
    const chatStatus = statusEntry(input, 1)
    chatStatus.origin = { kind: "chat", conversationId: "video-chat" }
    addStatus(input, chatStatus, completedJob())
    expect(resolveCreativeExportState(input).artifact).not.toBeNull()
    const workspaceStatus = statusEntry(input, 2)
    expect(workspaceStatus.origin).toBeUndefined()
    addStatus(input, workspaceStatus, completedJob({ id: "foreign-workspace-job", jobId: "foreign-workspace-job" }))
    const state = resolveCreativeExportState(input)
    expect(state.latestStatusEntry?.operation.requestId).toBe(workspaceStatus.operation.requestId)
    expect(state).toMatchObject({ status: "unavailable", job: null, artifact: null })
    expect(state.error).toMatch(/another export/)
  })

  it("keeps a queued R1 export pinned after the same external project is relinked to R2", () => {
    const input = setup()
    const before = JSON.stringify(input)
    const state = resolveCreativeExportState(input)
    expect(state.status).toBe("ready")
    if (state.status !== "ready") throw new Error(state.error ?? "Export unavailable")
    expect(state.tracking.binding).toMatchObject({ id: exportRequestId, revision: sourceRevision, currentVersionId: "requested-version-one", ...owner })
    expect(state.tracking.binding.id).not.toBe(input.link?.binding.id)
    expect(state.tracking.checkpoint).toMatchObject({ bindingId: exportRequestId, sourceRevision,
      requestedVersionId: "requested-version-one", exportedVersionId: "frozen-export-version", requestId: remoteRequestId })
    expect(state.job.state).toBe("queued")
    expect(state.artifact).toBeNull()
    const inspected = inspectTrackedOpenMotionExport(state.tracking.connection, state.tracking.binding, state.tracking.checkpoint)
    expect(inspected.args.arguments).toEqual({ projectId: "project", exportJobId: "export-job-one" })
    const cancelled = cancelTrackedOpenMotionExport(state.tracking.connection, state.tracking.binding, state.tracking.checkpoint, "cancel-this-export")
    expect(cancelled.args.arguments).toEqual({ projectId: "project", jobId: "export-job-one", requestId: "cancel-this-export" })
    expect(input.link?.binding.revision).toBe(laterRevision)
    expect(JSON.stringify(input)).toBe(before)
  })

  it("folds completed status receipts in request order rather than observation or array order", () => {
    const input = setup()
    const running = { ...statusEntry(input, 1), observedAt: 9000 }
    const finished = { ...statusEntry(input, 2), observedAt: 2000 }
    addStatus(input, finished, completedJob())
    addStatus(input, running, job({ state: "running", stage: "rendering", progress: 70 }))
    const state = resolveCreativeExportState(input)
    expect(state.status).toBe("ready")
    expect(state.job?.state).toBe("completed")
    expect(state.latestStatusEntry?.operation.requestId).toBe(finished.operation.requestId)
    expect(state.artifact?.url).toBe("https://media.example.invalid/launch.mp4")
  })

  it("cannot regress a completed export to running through a newer completed MCP check", () => {
    const input = setup()
    const finished = statusEntry(input, 1), regressed = statusEntry(input, 2)
    addStatus(input, regressed, job({ state: "running", stage: "rendering", progress: 25 }))
    addStatus(input, finished, completedJob())
    const state = resolveCreativeExportState(input)
    expect(state.status).toBe("unavailable")
    expect(state.error).toMatch(/terminal export receipt/)
    expect(state.tracking?.checkpoint.jobId).toBe("export-job-one")
    expect(state.job).toBeNull()
    expect(state.artifact).toBeNull()
  })

  it("also protects a terminal initial export receipt from later regression", () => {
    const input = setup()
    if (!input.exportEntry) throw new Error("Test export missing")
    input.observations = { [exportRequestId]: completed(input.exportEntry, { job: completedJob(), snapshotVersionId: "frozen-export-version", replayed: true }) }
    addStatus(input, statusEntry(input, 1), job({ state: "running", stage: "rendering", progress: 10 }))
    const state = resolveCreativeExportState(input)
    expect(state.status).toBe("unavailable")
    expect(state.error).toMatch(/terminal export receipt/)
    expect(state.artifact).toBeNull()
  })

  it("hides an earlier valid artifact when a newer receipt identifies another job", () => {
    const input = setup()
    addStatus(input, statusEntry(input, 1), completedJob())
    expect(resolveCreativeExportState(input).artifact).not.toBeNull()
    addStatus(input, statusEntry(input, 2), completedJob({ id: "foreign-job", jobId: "foreign-job" }))
    const state = resolveCreativeExportState(input)
    expect(state.status).toBe("unavailable")
    expect(state.error).toMatch(/another export/)
    expect(state.job).toBeNull()
    expect(state.artifact).toBeNull()
    expect(state.recoverRequestIds).toEqual([])
  })

  it("fails closed on a malformed newer status instead of restoring the previous URL", () => {
    const input = setup()
    addStatus(input, statusEntry(input, 1), completedJob())
    const invalid = statusEntry(input, 2)
    input.entries = [invalid, ...input.entries]
    input.observations = { ...input.observations, [invalid.operation.requestId]: completed(invalid, { projectId: "project", exportJob: { state: "completed" } }) }
    const state = resolveCreativeExportState(input)
    expect(state.status).toBe("unavailable")
    expect(state.latestStatusEntry?.operation.requestId).toBe(invalid.operation.requestId)
    expect(state.artifact).toBeNull()
    expect(state.job).toBeNull()
  })

  it("recovers from a known-invalid older payload only through a fresh valid receipt", () => {
    const input = setup()
    addStatus(input, statusEntry(input, 1), completedJob())
    const invalid = statusEntry(input, 2)
    input.entries = [invalid, ...input.entries]
    input.observations = { ...input.observations, [invalid.operation.requestId]: completed(invalid, { projectId: "project", exportJob: { state: "completed" } }) }
    expect(resolveCreativeExportState(input)).toMatchObject({ status: "unavailable", job: null, artifact: null })
    const fresh = statusEntry(input, 3)
    addStatus(input, fresh, completedJob({ downloadUrl: "https://media.example.invalid/fresh-launch.mp4" }))
    const recovered = resolveCreativeExportState(input)
    expect(recovered.status).toBe("ready")
    expect(recovered.error).toBeNull()
    expect(recovered.latestStatusEntry?.operation.requestId).toBe(fresh.operation.requestId)
    expect(recovered.artifact?.url).toBe("https://media.example.invalid/fresh-launch.mp4")
  })

  it("retains the terminal guard through rejected running receipts and recovers on fresh completion", () => {
    const input = setup()
    addStatus(input, statusEntry(input, 1), completedJob())
    addStatus(input, statusEntry(input, 2), job({ state: "running", stage: "rendering", progress: 25 }))
    expect(resolveCreativeExportState(input)).toMatchObject({ status: "unavailable", job: null, artifact: null })
    addStatus(input, statusEntry(input, 3), job({ state: "running", stage: "rendering", progress: 80 }))
    const stillGuarded = resolveCreativeExportState(input)
    expect(stillGuarded.status).toBe("unavailable")
    expect(stillGuarded.error).toMatch(/terminal export receipt/)
    addStatus(input, statusEntry(input, 4), completedJob({ downloadUrl: "https://media.example.invalid/refreshed-completion.mp4" }))
    const recovered = resolveCreativeExportState(input)
    expect(recovered.status).toBe("ready")
    expect(recovered.job?.state).toBe("completed")
    expect(recovered.artifact?.url).toBe("https://media.example.invalid/refreshed-completion.mp4")
  })

  it("rejects a changed current folder root even when its project ID is unchanged", () => {
    const input = setup()
    input.owner.expectedProjectRoot = "C:\\Work\\Moved"
    const state = resolveCreativeExportState(input)
    expect(state.status).toBe("unavailable")
    expect(state.tracking).toBeNull()
    expect(state.error).toMatch(/original folder, root or external project/)
  })

  it("rejects a changed saved-link root", () => {
    const input = setup()
    if (!input.link) throw new Error("Test link missing")
    input.link.binding.expectedProjectRoot = "C:\\Work\\Moved"
    expect(resolveCreativeExportState(input)).toMatchObject({ status: "unavailable", tracking: null, job: null, artifact: null })
  })

  it("rejects a folder link switched to another external project", () => {
    const input = setup()
    if (!input.link) throw new Error("Test link missing")
    input.link.binding.externalProjectId = "aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb"
    expect(resolveCreativeExportState(input)).toMatchObject({ status: "unavailable", tracking: null, job: null, artifact: null })
  })

  it("requires the complete captured connection config, even if its destination is unchanged", () => {
    const input = setup()
    if (!input.link) throw new Error("Test link missing")
    const changed = { ...input.link.connection, source: "A different saved registration" }
    input.link.connection = changed
    input.server = { config: changed, status: { state: "connected", sessionId: "reconnected-session", tools: [{ name: "openmotion_get_project", inputSchema: {} }] } }
    const state = resolveCreativeExportState(input)
    expect(state.status).toBe("unavailable")
    expect(state.error).toMatch(/captured connection configuration changed/)
    expect(state.tracking).toBeNull()
  })

  it("rejects a live config change that was not made to the saved link", () => {
    const input = setup()
    if (!input.link) throw new Error("Test link missing")
    input.server = { config: { ...input.link.connection, name: "Changed registration" }, status: {
      state: "connected", sessionId: "reconnected-session", tools: [{ name: "openmotion_get_project", inputSchema: {} }],
    } }
    expect(resolveCreativeExportState(input)).toMatchObject({ status: "unavailable", tracking: null, job: null, artifact: null })
  })

  it("rejects a newer status whose captured root or config changed", () => {
    for (const changed of ["root", "config"] as const) {
      const input = setup()
      addStatus(input, statusEntry(input, 1), completedJob())
      const invalid = statusEntry(input, 2)
      if (changed === "root") invalid.operation.expectedProjectRoot = "C:\\Work\\Other"
      else invalid.operation.connection.source = "Changed status connection"
      addStatus(input, invalid, completedJob())
      const state = resolveCreativeExportState(input)
      expect(state.status).toBe("unavailable")
      expect(state.error).toMatch(/another root, external project or captured connection/)
      expect(state.artifact).toBeNull()
      addStatus(input, statusEntry(input, 3), completedJob())
      expect(resolveCreativeExportState(input)).toMatchObject({ status: "unavailable", job: null, artifact: null })
    }
  })

  it("requires missing predecessor receipts before evaluating a later potentially regressed result", () => {
    const input = setup()
    const missing = statusEntry(input, 1), later = statusEntry(input, 2)
    input.entries = [missing, ...input.entries]
    addStatus(input, later, job({ state: "running", stage: "rendering", progress: 20 }))
    const blocked = resolveCreativeExportState(input)
    expect(blocked.status).toBe("unavailable")
    expect(blocked.recoverRequestIds).toEqual([missing.operation.requestId])
    expect(blocked.tracking?.checkpoint.jobId).toBe("export-job-one")
    expect(blocked.job).toBeNull()
    expect(blocked.artifact).toBeNull()
    input.observations = { ...input.observations, [missing.operation.requestId]: completed(missing, { projectId: "project", exportJob: completedJob() }) }
    const restored = resolveCreativeExportState(input)
    expect(restored.status).toBe("unavailable")
    expect(restored.error).toMatch(/terminal export receipt/)
    expect(restored.recoverRequestIds).toEqual([])
  })

  it("returns every missing status request in original request order", () => {
    const input = setup()
    const first = statusEntry(input, 1), second = statusEntry(input, 2)
    input.entries = [second, first, ...input.entries]
    input.observations = { ...input.observations, [second.operation.requestId]: { status: "missing" } }
    const state = resolveCreativeExportState(input)
    expect(state.status).toBe("unavailable")
    expect(state.recoverRequestIds).toEqual([first.operation.requestId, second.operation.requestId])
  })

  it("does not skip an unresolved native status predecessor when a newer valid receipt arrives", () => {
    const input = setup()
    const unresolved = { ...statusEntry(input, 1), status: "running" as const }
    input.entries = [unresolved, ...input.entries]
    input.observations = { ...input.observations, [unresolved.operation.requestId]: { status: "running", runId: "pending-native-check" } }
    addStatus(input, statusEntry(input, 2), completedJob())
    const state = resolveCreativeExportState(input)
    expect(state.status).toBe("unavailable")
    expect(state.recoverRequestIds).toEqual([unresolved.operation.requestId])
    expect(state.job).toBeNull()
    expect(state.artifact).toBeNull()
  })

  it("rejects ambiguous status generations instead of guessing the terminal order", () => {
    const input = setup()
    const first = statusEntry(input, 1), second = statusEntry(input, 2)
    second.operation.serviceGeneration = first.operation.serviceGeneration
    addStatus(input, first, completedJob())
    addStatus(input, second, job({ state: "running", progress: 10 }))
    const state = resolveCreativeExportState(input)
    expect(state.status).toBe("unavailable")
    expect(state.error).toMatch(/request order is ambiguous/)
    expect(state.artifact).toBeNull()
  })

  it("requests recovery of the original export receipt without inventing a job checkpoint", () => {
    const input = setup()
    input.observations = {}
    const state = resolveCreativeExportState(input)
    expect(state).toMatchObject({ status: "unavailable", tracking: null, job: null, artifact: null, recoverRequestIds: [exportRequestId] })
  })

  it("rejects an observation attached to the wrong native request", () => {
    const input = setup()
    const status = statusEntry(input, 1)
    addStatus(input, status, completedJob())
    input.observations = { ...input.observations, [status.operation.requestId]: { ...completed(status, { exportJob: completedJob() }), requestId: exportRequestId } }
    expect(resolveCreativeExportState(input)).toMatchObject({ status: "unavailable", job: null, artifact: null })
    addStatus(input, statusEntry(input, 2), completedJob())
    expect(resolveCreativeExportState(input)).toMatchObject({ status: "unavailable", job: null, artifact: null })
  })

  it("does not claim an export when no request has been selected", () => {
    expect(resolveCreativeExportState({ ...setup(), exportEntry: null })).toMatchObject({ status: "none", tracking: null, job: null, artifact: null, error: null })
  })
})
