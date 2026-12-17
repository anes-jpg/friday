import { useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { McpConfig, McpServer } from "../../src/lib/mcp"
import type { WorkspaceProject } from "../../src/lib/projects"
import type { CreativeServiceEntry, CreativeServiceLink } from "../../src/lib/creative-services"
import type { CreativeMcpObservation, CreativeMcpOperation, CreativeMcpPreview } from "../../src/lib/creative-mcp-contract"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/frosted-shell.css"
import "./connected-studios.css"

// Actual production component, stores, adapter validators and styles. Every
// service method and IPC response below is synthetic. No provider, account,
// process, external endpoint, export download or native action is accessed.
const calls: Array<{ command: string; args: unknown }> = []
const unexpected: string[] = []
mockIPC((command, payload) => {
  calls.push({ command: `ipc:${command}`, args: structuredClone(payload ?? {}) })
  if (command === "get_active_thread") return null
  if (command === "mcp_oauth_status") return { state: "idle", attemptId: null, authorizationUrl: null, issuer: null, scopes: [], error: null }
  unexpected.push(command)
  throw new Error(`Unexpected connected studios fixture IPC: ${command}`)
})

const [{ ConnectedStudios }, { useMcp }, { useCreativeServices, parseCreativeServices }, { useProjects }, design, motion, contract] = await Promise.all([
  import("../../src/components/creative/ConnectedStudios"),
  import("../../src/lib/mcp"),
  import("../../src/lib/creative-services"),
  import("../../src/lib/projects"),
  import("../../src/lib/open-design"),
  import("../../src/lib/open-motion"),
  import("../../src/lib/creative-mcp-contract"),
])

const params = new URLSearchParams(location.search)
const theme = params.get("theme") === "light" ? "light" : "dark"
document.documentElement.dataset.theme = theme
document.documentElement.classList.add("reduce-motion")
const project: WorkspaceProject = {
  id: "creative-fixture-project", name: "Product launch workspace", directive: "Design a launch page and its motion sequence.",
  rootPath: "C:\\Fixture\\Creative Project", kind: "design", status: "active", tags: [], instructions: "", responseLanguage: "en",
  contextLinks: [], providerId: "fixture-provider", expanded: true, created_at: "2026-12-03T10:00:00.000Z", updated_at: "2026-12-03T10:00:00.000Z",
}
const revision = "a".repeat(64)
const exportedVersionId = "export-version-1"
const exportRequestId = "11111111-2222-4333-8444-555555555555"
const reviewRequestId = "21111111-2222-4333-8444-555555555555"
const exportStatusRequestId = "31111111-2222-4333-8444-555555555555"
const exportJobId = "fixture-owned-export"
const designConfig = design.openDesignConfig("fixture-design", "C:\\Program Files\\nodejs\\node.exe", "C:\\Fixture\\Open Design\\od.mjs")
const motionConfig = motion.openMotionCloudConfig("fixture-motion")
const toolSchema = { type: "object", properties: {}, additionalProperties: true }
function server(config: McpConfig, names: string[]): McpServer {
  return { config, hasCredentials: false, status: { state: "connected", sessionId: `${config.id}-session`, tools: names.map(name => ({ name, inputSchema: structuredClone(toolSchema) })), error: null, serverVersion: "synthetic-fixture", resources: [], prompts: [], resourceTemplates: [] } }
}
const allServers = [
  server(designConfig, ["get_project", "create_project", "start_run", "get_run", "cancel_run"]),
  server(motionConfig, ["openmotion_get_project", "openmotion_create_project", "openmotion_edit_project", "openmotion_export_request", "openmotion_export_cancel"]),
]
const motionConnection = motion.captureOpenMotionConnection(allServers[1])
const motionBinding = motion.openMotionBindingSchema.parse({
  version: 1, engine: "openmotion", id: "41111111-2222-4333-8444-555555555555", projectId: project.id, expectedProjectRoot: project.rootPath,
  serverId: motionConfig.id, destination: motionConnection.destination, externalProjectId: "project", revision,
  currentVersionId: "saved-version-1", currentVersionNumber: 4, title: "Product launch film", boundAt: "2026-12-03T10:00:00.000Z",
})
const links: CreativeServiceLink[] = [
  { service: "design", connection: designConfig, binding: design.openDesignBindingSchema.parse({ version: 1, projectId: project.id, expectedProjectRoot: project.rootPath, connectionId: designConfig.id, externalProjectId: "launch-design", daemonOrigin: "http://127.0.0.1:7456" }) },
  { service: "motion", connection: motionConfig, binding: motionBinding },
]
const reviewedArguments = {
  projectId: motionBinding.externalProjectId, requestId: reviewRequestId, expectedRevision: revision, expectedVersionId: motionBinding.currentVersionId,
  files: [{ path: "src/LaunchFilm.tsx", content: "export const title = 'Reviewed launch sequence'\n" }], presentation: "background",
}
const reviewedDiff = "--- a/src/LaunchFilm.tsx\n+++ b/src/LaunchFilm.tsx\n-old launch sequence\n+Reviewed launch sequence"
function entry(requestId: string, kind: CreativeServiceEntry["kind"], tool: string, arguments_: Record<string, unknown>, status: CreativeServiceEntry["status"] = "completed", createdAt = 1000): CreativeServiceEntry {
  const operation = contract.creativeMcpOperationSchema.parse({ requestId, threadId: `thread-${requestId}`, projectId: project.id, expectedProjectRoot: project.rootPath,
    providerProfileId: project.providerId, serviceGeneration: createdAt, connection: motionConfig, sessionId: allServers[1].status.sessionId,
    label: kind === "advanced" ? "Review the launch film source change" : kind === "export" ? "Render the reviewed launch film" : "Check the original launch film export",
    tool, arguments: arguments_,
  })
  return { service: "motion", kind, externalProjectId: motionBinding.externalProjectId, operation, attempted: true, status, acknowledged: false, createdAt }
}
const reviewedEntry = entry(reviewRequestId, "advanced", "openmotion_edit_project", reviewedArguments, "approval")
const reviewedPreview: CreativeMcpPreview = {
  id: "fixture-plan-exact", run_id: "fixture-native-review-run", heard: "Update only the reviewed launch film source file.", tier: "Red", status: "awaiting_confirm",
  diff: reviewedDiff, expires_at: null,
  steps: [
    { description: "Inspect the exact launch source change", completed: false, tier: "Red" },
    { description: "Apply the reviewed OpenMotion file update", completed: false, tier: "Red" },
  ],
  pending_tools: [{ id: "fixture-native-tool-call", function: { name: "mcp.call", arguments: contract.creativeMcpCall(reviewedEntry.operation).args } }],
}
const completedExportJob = {
  id: exportJobId, jobId: exportJobId, projectId: motionBinding.externalProjectId, versionId: exportedVersionId, revision,
  state: "completed" as const, stage: "complete", progress: 100, requestId: exportRequestId, outputName: "product-launch.mp4", format: "mp4" as const,
  sizeBytes: 125_600, sha256: "b".repeat(64), mimeType: "video/mp4", durationMs: 9000, verification: { syntheticFixture: true },
  downloadUrl: "https://media.fixture.invalid/owned-export.mp4", errorCode: null, errorMessage: null,
}
const exportEntry = entry(exportRequestId, "export", "openmotion_export_request", { action: "request", requestId: exportRequestId, projectId: motionBinding.externalProjectId, expectedRevision: revision, versionId: motionBinding.currentVersionId })
const statusEntry = entry(exportStatusRequestId, "observe", "openmotion_get_project", { projectId: motionBinding.externalProjectId, exportJobId }, "completed", 2000)
function completed(operation: CreativeMcpOperation, data: Record<string, unknown>): CreativeMcpObservation {
  return { status: "completed", requestId: operation.requestId, runId: `native-${operation.requestId}`, actionId: `action-${operation.requestId}`, output: { structuredContent: data } }
}
const exportStartData = { job: { ...completedExportJob, state: "queued", stage: "queued", progress: 0, downloadUrl: undefined, sizeBytes: undefined, sha256: undefined, mimeType: undefined }, replayed: false, snapshotVersionId: exportedVersionId }
// Validate valid synthetic export shapes against the same adapters used by UI.
const capturedExport = motion.captureOpenMotionExport(motionConnection, motionBinding, exportRequestId, exportStartData)
motion.observeOpenMotionExport(capturedExport.checkpoint, { projectId: motionBinding.externalProjectId, exportJob: completedExportJob }, capturedExport.job)

let scenario = params.get("scenario") || "review"
let ready = false
let redraw: () => void = () => {}
let panel: "wide" | "narrow" = "wide"
function installScenario(next: string) {
  scenario = next
  calls.splice(0)
  const disconnected = next === "disconnected" || next === "linked-disconnected"
  const seededEntries = next === "export-completed" ? [statusEntry, exportEntry] : next === "review" ? [reviewedEntry] : []
  const seededLinks = next === "disconnected" || next === "empty" ? [] : links
  const validated = parseCreativeServices({ version: 1, links: structuredClone(seededLinks), entries: structuredClone(seededEntries) })
  const observations: Record<string, CreativeMcpObservation> = next === "export-completed" ? {
    [exportRequestId]: completed(exportEntry.operation, exportStartData),
    [exportStatusRequestId]: completed(statusEntry.operation, { projectId: motionBinding.externalProjectId, exportJob: completedExportJob }),
  } : next === "review" ? { [reviewRequestId]: { status: "approval", runId: reviewedPreview.run_id, preview: structuredClone(reviewedPreview) } } : {}
  useMcp.setState({ ready: true, busy: false, error: null, servers: allServers.map(value => disconnected ? { ...structuredClone(value), status: { ...structuredClone(value.status), state: "disconnected", sessionId: null, tools: [] } } : structuredClone(value)) })
  useCreativeServices.setState({ ...validated, observations, busy: [], error: null, storageError: null, saveError: null })
}

useProjects.setState({ projects: [project], items: [], activeId: project.id, ready: true, loadError: null })
useMcp.setState({
  hydrate: async () => { calls.push({ command: "mcp:hydrate", args: {} }) },
  save: async config => { calls.push({ command: "mcp:save", args: structuredClone(config) }) },
  connection: async (id, connect) => {
    calls.push({ command: "mcp:connection", args: { id, connect } })
    const original = allServers.find(value => value.config.id === id)
    if (!original) throw new Error("Synthetic connection not found")
    useMcp.setState(state => ({ servers: state.servers.map(value => value.config.id === id ? structuredClone(original) : value) }))
  },
})
useCreativeServices.setState({
  start: async intent => { calls.push({ command: "studio:start", args: structuredClone(intent) }) },
  refresh: async requestId => { calls.push({ command: "studio:refresh", args: { requestId } }) },
  confirm: async (requestId, preview, confirmation) => {
    calls.push({ command: "studio:confirm", args: { requestId, preview: structuredClone(preview), confirmation } })
    const current = useCreativeServices.getState().observations[requestId]
    if (confirmation !== "confirm" || current?.status !== "approval" || !contract.sameCreativeMcpValue(current.preview, preview)) throw new Error("Synthetic exact review changed")
    useCreativeServices.setState(state => ({ entries: state.entries.map(value => value.operation.requestId === requestId ? { ...value, status: "running" } : value), observations: { ...state.observations, [requestId]: { status: "running", runId: current.runId } } }))
  },
  cancel: async requestId => { calls.push({ command: "studio:cancel", args: { requestId } }) },
  saveLink: (link, requestId) => { calls.push({ command: "studio:saveLink", args: { link: structuredClone(link), requestId } }) },
})
installScenario(scenario)

const fixture = {
  snapshot: () => ({ ready, scenario, theme, panel, calls: structuredClone(calls), unexpected: [...unexpected], entryIds: useCreativeServices.getState().entries.map(value => value.operation.requestId), linkedConnections: useCreativeServices.getState().links.map(link => ({ service: link.service, connectionId: link.connection.id, bindingConnectionId: link.service === "design" ? link.binding.connectionId : link.binding.serverId })), reviewRequestId, reviewedArguments: structuredClone(reviewedArguments), reviewedPreview: structuredClone(reviewedPreview), exportJobId }),
  scenario(value: "review" | "disconnected" | "linked-disconnected" | "export-completed" | "empty") { installScenario(value) },
  panel(value: "wide" | "narrow") { panel = value; redraw() },
  replacePreview() {
    const current = useCreativeServices.getState().observations[reviewRequestId]
    if (current?.status !== "approval") throw new Error("The review scenario is not active")
    useCreativeServices.setState(state => ({ observations: { ...state.observations, [reviewRequestId]: { ...current, preview: { ...current.preview, id: "fixture-plan-replaced", heard: "A newer native review replaced the displayed one.", diff: "+Do not confirm the stale review" } } } }))
  },
  malformedExportStatus() {
    const newer = entry("51111111-2222-4333-8444-555555555555", "observe", "openmotion_get_project", { projectId: motionBinding.externalProjectId, exportJobId }, "completed", 3000)
    useCreativeServices.setState(state => ({ entries: [newer, ...state.entries], observations: { ...state.observations, [newer.operation.requestId]: completed(newer.operation, { projectId: motionBinding.externalProjectId, exportJob: { ...completedExportJob, id: "foreign-export", jobId: "foreign-export" } }) } }))
  },
}
declare global { interface Window { connectedStudiosFixture: typeof fixture } }
window.connectedStudiosFixture = fixture
function Fixture() {
  const [, update] = useState(0)
  redraw = () => update(value => value + 1)
  useEffect(() => { ready = true; return () => { ready = false } }, [])
  return <main className="connected-studios-fixture" data-pane={panel}><header><h1>Connected studios browser fixture</h1><p>Production interface with synthetic service state. No external or native actions are performed.</p></header><div className="connected-studios-fixture-pane"><ConnectedStudios project={project} /></div></main>
}
const root = document.getElementById("root")
if (!root) throw new Error("Fixture root is missing")
createRoot(root).render(<Fixture />)
