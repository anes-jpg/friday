import { useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { McpServer } from "../../src/lib/mcp"
import type { WorkspaceProject } from "../../src/lib/projects"
import type { CreativeServiceEntry, CreativeServiceLink } from "../../src/lib/creative-services"
import type { CreativeMcpObservation, CreativeMcpOperation, CreativeMcpPreview } from "../../src/lib/creative-mcp-contract"
import type { CreativeChatBrief, CreativeChatConversation } from "../../src/lib/creative-chat-contract"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/frosted-shell.css"
import "./open-motion-chat.css"

// Production chat panel/composer/stores with synthetic service and IPC receipts.
// No provider, account, process, network media or native action is used here.
const calls: Array<{ command: string; args: unknown }> = []
const unexpected: string[] = []
mockIPC((command, payload) => {
  calls.push({ command: `ipc:${command}`, args: structuredClone(payload ?? {}) })
  if (command === "get_active_thread") return null
  if (command === "mcp_oauth_status") return { state: "idle", attemptId: null, authorizationUrl: null, issuer: null, scopes: [], error: null }
  unexpected.push(command)
  throw new Error(`Unexpected OpenMotion chat fixture IPC: ${command}`)
})
const params = new URLSearchParams(location.search)
const theme = params.get("theme") === "light" ? "light" : "dark"
document.documentElement.dataset.theme = theme
document.documentElement.classList.add("reduce-motion")
// Keep the mocked desktop prerequisites above store initialization. Loading the
// pure seed first avoids the compiled fixture's shared seed/store chunk cycle;
// the actual panel, composer and service fixtures below remain unchanged.
await import("../../src/lib/seed")
await import("../../src/lib/store")
const [{ OpenMotionChat }, { FridayComposer }, { Button }, { useMcp }, { useCreativeServices, parseCreativeServices }, { useProjects }, motion, contract, chatContract, slash] = await Promise.all([
  import("../../src/components/creative/OpenMotionChat"), import("../../src/components/chat/FridayComposer"), import("../../src/components/ui/button"),
  import("../../src/lib/mcp"), import("../../src/lib/creative-services"), import("../../src/lib/projects"), import("../../src/lib/open-motion"),
  import("../../src/lib/creative-mcp-contract"), import("../../src/lib/creative-chat-contract"), import("../../src/lib/slash-commands"),
])
const owner: WorkspaceProject = { id: "video-folder-1", name: "Product launch", rootPath: "C:/Fixture/Product", threadId: "chat-1", directive: "", kind: "design", status: "active", tags: [], instructions: "", responseLanguage: "en", contextLinks: [], providerId: "fixture-provider", expanded: true, created_at: "2026-12-03T00:00:00.000Z", updated_at: "2026-12-03T00:00:00.000Z" }
const other: WorkspaceProject = { ...owner, id: "video-folder-2", name: "Another project", rootPath: "C:/Fixture/Other", threadId: "chat-2" }
const config = motion.openMotionCloudConfig("fixture-motion")
const liveServer: McpServer = { config, hasCredentials: false, status: { state: "connected", sessionId: "fixture-mcp-session", tools: ["openmotion_get_project", "openmotion_create_project", "openmotion_edit_project", "openmotion_export_request", "openmotion_export_cancel"].map(name => ({ name, inputSchema: { type: "object", properties: {}, additionalProperties: true } })), error: null, serverVersion: "synthetic-fixture", resources: [], prompts: [], resourceTemplates: [] } }
const connection = motion.captureOpenMotionConnection(liveServer)
const revision = "a".repeat(64)
const exportRequestId = "11111111-2222-4333-8444-555555555555"
const reviewRequestId = "21111111-2222-4333-8444-555555555555"
const statusRequestId = "31111111-2222-4333-8444-555555555555"
const binding = motion.openMotionBindingSchema.parse({ version: 1, engine: "openmotion", id: "41111111-2222-4333-8444-555555555555", projectId: owner.id, expectedProjectRoot: owner.rootPath, serverId: config.id, destination: connection.destination, externalProjectId: "61111111-2222-4333-8444-555555555555", revision, currentVersionId: "video-version-1", currentVersionNumber: 4, title: "The launch film", boundAt: "2026-12-03T00:00:00.000Z" })
const linked: CreativeServiceLink = { service: "motion", connection: config, binding }
function entry(requestId: string, kind: CreativeServiceEntry["kind"], tool: string, arguments_: Record<string, unknown>, status: CreativeServiceEntry["status"], generation: number): CreativeServiceEntry {
  return { service: "motion", kind, externalProjectId: binding.externalProjectId, origin: { kind: "chat", conversationId: "chat-1" }, operation: contract.creativeMcpOperationSchema.parse({ requestId, threadId: `native-${requestId}`, projectId: owner.id, expectedProjectRoot: owner.rootPath, providerProfileId: owner.providerId, serviceGeneration: generation, connection: config, sessionId: liveServer.status.sessionId, label: kind === "export" ? "Render the reviewed launch video" : kind === "observe" ? "Inspect the original video export" : "Refine the launch film source", tool, arguments: arguments_ }), attempted: true, status, acknowledged: false, createdAt: generation }
}
const reviewEntry = entry(reviewRequestId, "advanced", "openmotion_edit_project", { projectId: binding.externalProjectId, requestId: reviewRequestId, expectedRevision: revision, expectedVersionId: binding.currentVersionId, files: [{ path: "src/Launch.tsx", content: "export const headline = 'Our launch'\n" }], presentation: "background" }, "approval", 1000)
function preview(operation: CreativeMcpOperation): CreativeMcpPreview {
  return { id: `preview-${operation.requestId}`, run_id: `run-${operation.requestId}`, heard: operation.label, tier: "Red", status: "awaiting_confirm", diff: "--- a/src/Launch.tsx\n+++ b/src/Launch.tsx\n+Reviewed source change", expires_at: null, steps: [{ description: "Inspect the exact OpenMotion arguments", completed: false, tier: "Red" }, { description: "Call only this reviewed external operation", completed: false, tier: "Red" }], pending_tools: [{ id: `tool-${operation.requestId}`, function: { name: "mcp.call", arguments: contract.creativeMcpCall(operation).args } }] }
}
function completed(operation: CreativeMcpOperation, data: Record<string, unknown>): CreativeMcpObservation {
  return { status: "completed", requestId: operation.requestId, runId: `run-${operation.requestId}`, actionId: `action-${operation.requestId}`, output: { structuredContent: data } }
}
const exportEntry = entry(exportRequestId, "export", "openmotion_export_request", { action: "request", requestId: exportRequestId, projectId: binding.externalProjectId, expectedRevision: revision, versionId: binding.currentVersionId }, "completed", 2000)
const statusEntry = entry(statusRequestId, "observe", "openmotion_get_project", { projectId: binding.externalProjectId, exportJobId: "fixture-export" }, "completed", 3000)
const readyJob = { id: "fixture-export", jobId: "fixture-export", projectId: binding.externalProjectId, versionId: binding.currentVersionId, revision, state: "completed" as const, stage: "complete", progress: 100, requestId: exportRequestId, outputName: "launch.mp4", format: "mp4" as const, sizeBytes: 125600, sha256: "b".repeat(64), mimeType: "video/mp4", durationMs: 9000, verification: { syntheticFixture: true }, downloadUrl: "https://media.fixture.invalid/launch.mp4", errorCode: null, errorMessage: null }
const exportStart = { job: { ...readyJob, state: "queued", stage: "queued", progress: 0, downloadUrl: undefined, sizeBytes: undefined, sha256: undefined, mimeType: undefined }, replayed: false, snapshotVersionId: binding.currentVersionId }
motion.captureOpenMotionExport(connection, binding, exportRequestId, exportStart)
let scenario = params.get("scenario") || "empty"
let ready = false, epoch = 0, draft = ""
let activeConversation: CreativeChatConversation = { kind: "chat", id: "chat-1" }
let render: () => void = () => {}
let chooseConversation: (value: CreativeChatConversation) => void = () => {}
let deferNext = false
let releaseDeferred: (() => void) | null = null
function install(next: string) {
  scenario = next; calls.splice(0); epoch += 1; activeConversation = next === "goal" ? { kind: "harness", id: "goal-session", projectId: owner.id, root: owner.rootPath! } : { kind: "chat", id: "chat-1" }; draft = ""; deferNext = false; releaseDeferred = null
  useProjects.setState({ projects: structuredClone([owner, other]), items: [], activeId: other.id, ready: true, loadError: null })
  useMcp.setState({ servers: [structuredClone(liveServer)], ready: true, busy: false, error: null })
  const seeded = next === "review" ? [reviewEntry] : next === "queued" ? [exportEntry] : next === "completed" ? [statusEntry, exportEntry] : []
  const saved = parseCreativeServices({ version: 1, entries: structuredClone(seeded), links: next === "empty" ? [] : [structuredClone(linked)] })
  const observations: Record<string, CreativeMcpObservation> = next === "review" ? { [reviewRequestId]: { status: "approval", runId: preview(reviewEntry.operation).run_id, preview: preview(reviewEntry.operation) } } : next === "queued" || next === "completed" ? { [exportRequestId]: completed(exportEntry.operation, exportStart), ...(next === "completed" ? { [statusRequestId]: completed(statusEntry.operation, { projectId: binding.externalProjectId, exportJob: readyJob }) } : {}) } : {}
  useCreativeServices.setState({ ...saved, observations, busy: [], error: null, storageError: null, saveError: null })
  render()
}
useMcp.setState({ hydrate: async () => { calls.push({ command: "mcp:hydrate", args: {} }) } })
useCreativeServices.setState({
  start: async intent => {
    calls.push({ command: "studio:start", args: structuredClone(intent) })
    const project = useProjects.getState().projects.find(candidate => candidate.id === intent.projectId)
    if (!project) throw new Error("Synthetic owning folder is unavailable")
    const operation = contract.creativeMcpOperationSchema.parse({ requestId: crypto.randomUUID(), threadId: crypto.randomUUID(), projectId: project.id, expectedProjectRoot: project.rootPath, providerProfileId: project.providerId, serviceGeneration: Date.now(), connection: config, sessionId: liveServer.status.sessionId, tool: intent.tool, arguments: intent.arguments, label: intent.label })
    const pending: CreativeServiceEntry = { service: intent.service, kind: intent.kind, externalProjectId: intent.externalProjectId, operation, origin: intent.origin, attempted: true, status: "approval", acknowledged: false, createdAt: Date.now() }
    useCreativeServices.setState(state => ({ entries: [pending, ...state.entries], observations: { ...state.observations, [operation.requestId]: { status: "approval", runId: preview(operation).run_id, preview: preview(operation) } } }))
    if (deferNext) { deferNext = false; await new Promise<void>(resolve => { releaseDeferred = resolve }) }
  },
  refresh: async requestId => { calls.push({ command: "studio:refresh", args: { requestId } }) },
  confirm: async (requestId, supplied, confirmation) => {
    calls.push({ command: "studio:confirm", args: { requestId, preview: structuredClone(supplied), confirmation } })
    const state = useCreativeServices.getState(), current = state.observations[requestId], saved = state.entries.find(candidate => candidate.operation.requestId === requestId)
    if (!saved || confirmation !== "confirm" || current?.status !== "approval" || !contract.sameCreativeMcpValue(current.preview, supplied)) throw new Error("Synthetic exact review changed")
    const data = saved.kind === "create" ? { projectId: "71111111-2222-4333-8444-555555555555", title: saved.operation.arguments.title } : saved.kind === "inspect" ? { projectId: saved.externalProjectId, title: "Inspected video", revision, currentVersionId: binding.currentVersionId } : { applied: true }
    useCreativeServices.setState({ entries: state.entries.map(candidate => candidate === saved ? { ...candidate, status: "completed" } : candidate), observations: { ...state.observations, [requestId]: completed(saved.operation, data) } })
  },
  cancel: async requestId => { calls.push({ command: "studio:cancel", args: { requestId } }) },
})
install(scenario)
const fixture = {
  snapshot: () => ({ ready, scenario, theme, epoch, draft, conversation: activeConversation, calls: structuredClone(calls), unexpected: [...unexpected], entries: structuredClone(useCreativeServices.getState().entries) }),
  scenario(next: "empty" | "linked" | "review" | "queued" | "completed" | "goal") { install(next) },
  deferNext() { deferNext = true },
  release() { releaseDeferred?.(); releaseDeferred = null },
  moveOwnerRoot() { useProjects.setState(state => ({ projects: state.projects.map(project => project.id === owner.id ? { ...project, rootPath: "D:/Moved/Product" } : project) })) },
  replacePreview() { const observation = useCreativeServices.getState().observations[reviewRequestId]; if (observation?.status !== "approval") throw new Error("Review fixture is unavailable"); useCreativeServices.setState(state => ({ observations: { ...state.observations, [reviewRequestId]: { ...observation, preview: { ...observation.preview, id: "replacement-preview", heard: "A newer review replaced the captured preview" } } } })) },
  completeExport() { useCreativeServices.setState(state => ({ entries: [statusEntry, ...state.entries.filter(candidate => candidate.operation.requestId !== statusRequestId)], observations: { ...state.observations, [statusRequestId]: completed(statusEntry.operation, { projectId: binding.externalProjectId, exportJob: readyJob }) } })) },
  malformedExport() { const invalid = entry("51111111-2222-4333-8444-555555555555", "observe", "openmotion_get_project", { projectId: binding.externalProjectId, exportJobId: readyJob.id }, "completed", 4000); invalid.origin = undefined; useCreativeServices.setState(state => ({ entries: [invalid, ...state.entries], observations: { ...state.observations, [invalid.operation.requestId]: completed(invalid.operation, { projectId: binding.externalProjectId, exportJob: { ...readyJob, id: "another-job", jobId: "another-job" } }) } })) },
  conversation(value: "first" | "second" | "harness") { chooseConversation(value === "harness" ? { kind: "harness", id: "chat-1", projectId: owner.id, root: owner.rootPath! } : { kind: "chat", id: value === "first" ? "chat-1" : "chat-2" }) },
}
declare global { interface Window { openMotionChatFixture: typeof fixture } }
window.openMotionChatFixture = fixture
function Fixture() {
  const [, redraw] = useState(0)
  render = () => redraw(value => value + 1)
  useEffect(() => { ready = true; return () => { ready = false } }, [])
  return <Conversation key={epoch} />
}
function Conversation() {
  const [conversation, setConversation] = useState<CreativeChatConversation>(activeConversation)
  const [value, setValue] = useState(draft)
  const [request, setRequest] = useState<CreativeChatBrief>()
  chooseConversation = next => { activeConversation = next; setConversation(next); setRequest(undefined); setValue(""); draft = "" }
  function change(value: string) { draft = value; setValue(value) }
  function open(text = "") { setRequest({ id: crypto.randomUUID(), conversationId: conversation.id, text }); change("") }
  function submit() { const parsed = chatContract.openMotionChatCommand(value); if (parsed !== null) open(parsed); else calls.push({ command: "fixture:ordinary-chat", args: { text: value } }) }
  return <main className="motion-chat-fixture"><header><h1>Video work inside the conversation</h1><p>Production OpenMotionChat and FridayComposer with synthetic service state. No external or native work is performed.</p><div className="motion-chat-fixture-nav"><Button type="button" variant="outline" size="sm" onClick={() => fixture.conversation("first")}>First conversation</Button><Button type="button" variant="outline" size="sm" onClick={() => fixture.conversation("second")}>Second conversation</Button><Button type="button" variant="outline" size="sm" onClick={() => fixture.conversation("harness")}>Harness session</Button></div></header>
    <OpenMotionChat key={`${conversation.kind}:${conversation.id}`} conversation={conversation} request={request} followUpIssue={scenario === "goal" ? chatContract.harnessVideoDraftIssue("goal") : null} onUseContext={text => { change([value.trim(), text].filter(Boolean).join("\n\n")); return true }} />
    <FridayComposer value={value} onValueChange={change} onSubmit={submit} onVoice={() => {}} onStop={() => {}} busy={false} commands={slash.slashCommands([])} onCommand={command => { if (command.action.kind === "openmotion") open() }} />
  </main>
}
const root = document.getElementById("root")
if (!root) throw new Error("Fixture root is unavailable")
createRoot(root).render(<Fixture />)
