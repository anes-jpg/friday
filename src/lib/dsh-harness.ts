import { invokeCommand, isDesktop } from "./ipc"
import { canonicalHarnessRuntimeConfig, sameHarnessRuntimeConfig, savedHarnessRuntimeConfig, type HarnessRuntimeConfig } from "./harness-runtime-config"

export const DSH_PROMPT_LIMIT = 10_000

/** Add explicitly selected reference text without replacing or truncating a user's draft. */
export function appendDshPromptContext(draft: string, context: string): string {
  if (!context.trim()) throw new Error("No linked work was selected for this prompt.")
  const combined = draft ? `${draft}\n\n${context}` : context
  if (combined.length > DSH_PROMPT_LIMIT) throw new Error("The draft and linked work exceed 10,000 characters. Shorten the draft or select fewer context records.")
  return combined
}

export type DshApprovalOutcome = "allowed-once" | "rejected" | "cancelled"
/** FRIDAY IPC wrapper preserves JSON-RPC identity through JavaScript without numeric rounding. */
export type DshRpcId = { kind: "string" | "number"; value: string }
export type DshSessionStatus = "created" | "idle" | "running" | "awaiting_approval" | "awaiting_input" | "completed" | "failed" | "stopped" | "archived"

export interface DshCapability {
  area: string
  friday: "real" | "partial" | "missing"
  harness: "real" | "partial" | "missing"
  provenance: string
}

export const DSH_CAPABILITIES: readonly DshCapability[] = [
  { area: "Runtime and sessions", friday: "partial", harness: "partial", provenance: "Pinned runtime provisioning and saved-session startup are wired. The actual native bridge passed isolated startup, prompt, restart and resume checks; packaged release and installed-app verification remain pending." },
  { area: "Conversation history", friday: "real", harness: "real", provenance: "Session-owned public messages are saved, deduplicated and paginated. Actual pinned-runtime replies survived restart in an isolated local-provider check; the conversation UI also has compiled browser coverage." },
  { area: "Provider and model routing", friday: "real", harness: "partial", provenance: "Startup binds the saved endpoint, API dialect and exact model; isolated local-provider turns passed, while configured live-provider compatibility remains separate." },
  { area: "Personal capture and tasks", friday: "real", harness: "partial", provenance: "Tasks, captures, routines and saved checkpoints can be linked to their owning session and explicitly added as quoted prompt context. Native and browser checks cover routine/checkpoint inspection and draft preservation; unlinking retains the original record." },
  { area: "Folders, files, and code", friday: "real", harness: "partial", provenance: "Sessions retain their saved folder and provider. FRIDAY tools expose file work through native review and action history, with receipt-backed undo where supported; full runtime restart verification is still in progress." },
  { area: "Research and connected sources", friday: "real", harness: "partial", provenance: "Sessions can use FRIDAY's web, browser and connected MCP tools through native review. Answer controls connect recorded replies and explicitly selected saved research receipts to captures, optional follow-ups and prompt drafts. Selected receipts do not prove they informed the answer; complete installed-app acceptance remains pending." },
  { area: "Documents and Office", friday: "partial", harness: "partial", provenance: "Reviewed Office actions support conversion, workbook recalculation, rendering, saved-output preview and receipt-backed undo when the required local resources are available. Isolated native engine checks passed; the complete installed-app workflow still needs verification." },
  { area: "MCP, plugins, and skills", friday: "real", harness: "partial", provenance: "The native bridge exposes connected MCP tools, resources and prompts, plus revision-checked reading of enabled installed skills and their declared commands. Actions retain FRIDAY's review controls. Arbitrary upstream executable plugin installation is unavailable." },
  { area: "Plans, reminders, and routines", friday: "real", harness: "partial", provenance: "The editor supports seven timing forms and three conversation destinations, with all 21 combinations and active scheduled Stop covered by isolated native checks. Linked routines and checkpoints have native/browser coverage as quoted context. Desktop lifecycle and notifications remain unverified; arbitrary upstream workflow execution is unavailable." },
  { area: "Background jobs and teams", friday: "partial", harness: "partial", provenance: "Session-owned Team controls, actual child members and reviewed background jobs have durable views, output and cancellation. Pinned-runtime checks cover member execution and a background producer; complete installed-app restart and recovery still need verification." },
  { area: "Review, cancellation, and undo", friday: "real", harness: "partial", provenance: "FRIDAY-owned actions retain exact-plan confirmation, saved results and receipt-specific undo where supported. Native checks cover owned process cleanup, generation-bound Stop and active scheduled interruption/reopen. Complete installed-app restart and recovery remain unverified; opaque upstream executors remain disabled." },
  { area: "Questions and plan review", friday: "partial", harness: "partial", provenance: "Session-owned structured questions, choices, custom answers and dismissal are connected and have isolated runtime coverage. Native action plans use FRIDAY's separate review controls; unrestricted SDK permission grants remain blocked." },
  { area: "Voice and spoken turns", friday: "real", harness: "partial", provenance: "Harness turns are connected to Heard, Plan, Doing and Result with session-owned voice controls. Browser checks cover the interface; microphone, speech output, barge-in and end-to-end latency still need native hardware verification." },
] as const

export type DshRuntimePhase = "notInstalled" | "installed" | "downloading" | "verifying" | "extracting" | "ready" | "error" | "unavailable"

export interface DshRuntimeInstallation {
  phase: DshRuntimePhase
  version: string
  installed: boolean
  integrityVerified: boolean
  downloadedBytes: number
  totalBytes: number
  message: string
}

export interface DshStatus {
  runtimeId: string | null
  providerId: string | null
  model: string | null
  running: boolean
  initialized: boolean
  profile: string | null
  cwd: string | null
  pendingRequests: number
  diagnostics: string[]
  eventCount: number
  providerFingerprint?: string | null
  runtimeConfig?: HarnessRuntimeConfig | null
}

/** UI preflight only: native commands also verify the saved endpoint, root and composition. */
export function dshRuntimeMatchesSession(runtime: DshStatus | undefined, session: Pick<DshSession, "profile" | "provider" | "model" | "providerFingerprint" | "runtimeConfig"> | undefined): boolean {
  if (!runtime?.runtimeId || !runtime.running || !runtime.initialized || !session
    || runtime.profile !== session.profile || runtime.providerId !== session.provider || runtime.model !== session.model) return false
  try {
    const saved = savedHarnessRuntimeConfig(session.runtimeConfig), active = savedHarnessRuntimeConfig(runtime.runtimeConfig)
    if (!sameHarnessRuntimeConfig(saved, active)) return false
    if (saved !== null) return Boolean(session.providerFingerprint && /^[a-f0-9]{64}$/i.test(session.providerFingerprint) && runtime.providerFingerprint === session.providerFingerprint)
    // Old native/browser records may omit identity fields only for standard limits.
    return runtime.providerFingerprint == null || session.providerFingerprint == null || runtime.providerFingerprint === session.providerFingerprint
  } catch { return false }
}

export interface DshEvent {
  runtimeId: string
  sequence: number
  method: string
  sessionId: string | null
  state: string | null
  toolName: string | null
}

export interface DshRequest {
  runtimeId: string
  requestId: DshRpcId
  method: string
  params: unknown
}

export interface DshSession {
  id: string
  sdkSessionId: string
  projectId: string | null
  root: string | null
  profile: string
  provider: string
  model: string
  providerFingerprint?: string | null
  runtimeConfig?: HarnessRuntimeConfig | null
  name: string
  status: DshSessionStatus
  createdAt: number
  updatedAt: number
  revision: number
}

export interface DshSessionCreateParams {
  projectId: string | null
  name: string
  provider: string
  model: string
  runtimeConfig?: HarnessRuntimeConfig | null
}

export interface DshPromptTurn {
  id: string
  runtimeId: string
  sdkSessionId: string
  messageId: string | null
  turn: number | null
  status: "submitting" | "queued" | "running" | "completed" | "failed" | "interrupted"
  reason: string | null
  response: string
  callIds: string[]
}

export interface DshPromptReceipt {
  messageId: string
  fridayTurnId: string
  runtimeId: string
}

export interface DshSessionEvent {
  sessionId: string
  sequence: number
  occurredAt: number
  method: string
  state: string | null
  toolName: string | null
}

export interface DshSessionMessage {
  sessionId: string
  sequence: number
  sdkMessageId: string
  role: "user" | "assistant"
  text: string
  occurredAt: number
  truncated: boolean
}

export interface DshQuestionItem {
  id: string
  question: string
  detail?: string
  header?: string
  options: { label: string; description?: string }[]
  multiSelect: boolean
  intent?: { kind: "plan-review" | "approval"; approve?: string; reject?: string; always?: string }
}

export interface DshUserQuestion {
  runtimeId: string
  rpcId: DshRpcId
  fridaySessionId: string
  projectId: string | null
  requestId: string
  sessionId: string
  questions: DshQuestionItem[]
}

export interface DshQuestionAnswer {
  id: string
  selected: string[]
  custom?: string
}

/** Single-choice custom text overrides the option; multi-choice text supplements it. */
export function dshQuestionAnswers(questions: readonly DshQuestionItem[], draft: Readonly<Record<string, { selected: string[]; custom: string }>>): DshQuestionAnswer[] {
  return questions.map(question => {
    const answer = draft[question.id]
    const custom = answer?.custom.trim() || undefined
    return { id: question.id, selected: custom && !question.multiSelect ? [] : (answer?.selected || []), ...(custom ? { custom } : {}) }
  })
}

const browserStatus: DshStatus = {
  runtimeId: null,
  providerId: null,
  model: null,
  running: false,
  initialized: false,
  profile: null,
  cwd: null,
  pendingRequests: 0,
  diagnostics: [],
  eventCount: 0,
}

function requireDesktop(): void {
  if (!isDesktop) throw new Error("DeepSeek Harness requires the FRIDAY Windows app")
}

export const getDshStatus = async (): Promise<DshStatus> => isDesktop
  ? invokeCommand<DshStatus>("dsh_status")
  : browserStatus

export const getDshRuntimeInstallation = async (): Promise<DshRuntimeInstallation> => {
  requireDesktop()
  return invokeCommand<DshRuntimeInstallation>("dsh_runtime_status")
}

export const installDshRuntime = async (repair = false): Promise<DshRuntimeInstallation> => {
  requireDesktop()
  return invokeCommand<DshRuntimeInstallation>("dsh_runtime_install", { repair })
}

export const startDshSession = async (session: Pick<DshSession, "id" | "projectId">): Promise<DshStatus> => {
  requireDesktop()
  return invokeCommand<DshStatus>("dsh_session_start", { sessionId: session.id, projectId: session.projectId })
}

export const stopDsh = async (runtimeId?: string): Promise<void> => {
  requireDesktop()
  if (runtimeId !== undefined && !runtimeId) throw new Error("A captured Harness runtime identity is required.")
  if (runtimeId === undefined) await invokeCommand<void>("dsh_stop")
  else await invokeCommand<void>("dsh_stop", { runtimeId })
}

export const getDshEvents = async (): Promise<DshEvent[]> => {
  requireDesktop()
  return invokeCommand<DshEvent[]>("dsh_events")
}

export const getDshPendingRequests = async (): Promise<DshRequest[]> => {
  requireDesktop()
  return invokeCommand<DshRequest[]>("dsh_pending_requests")
}

export const getDshUserQuestions = async (): Promise<DshUserQuestion[]> => {
  requireDesktop()
  return invokeCommand<DshUserQuestion[]>("dsh_user_questions")
}

export const respondDshUserQuestion = async (question: DshUserQuestion, answers: DshQuestionAnswer[] | null): Promise<void> => {
  requireDesktop()
  await invokeCommand<void>("dsh_respond_user_question", {
    sessionId: question.fridaySessionId, projectId: question.projectId,
    runtimeId: question.runtimeId, rpcId: question.rpcId, requestId: question.requestId, answers,
  })
}

export const respondDshApproval = async (request: Pick<DshRequest, "runtimeId" | "requestId">, outcome: DshApprovalOutcome): Promise<void> => {
  requireDesktop()
  await invokeCommand<void>("dsh_respond_approval", { runtimeId: request.runtimeId, requestId: request.requestId, outcome })
}

export const rejectDshApproval = async (request: Pick<DshRequest, "runtimeId" | "requestId">): Promise<void> => respondDshApproval(request, "rejected")

export const createDshSession = async (params: DshSessionCreateParams): Promise<DshSession> => {
  requireDesktop()
  const runtimeConfig = canonicalHarnessRuntimeConfig(params.runtimeConfig)
  const captured = { projectId: params.projectId, name: params.name, provider: params.provider, model: params.model, ...(runtimeConfig ? { runtimeConfig } : {}) }
  return invokeCommand<DshSession>("dsh_session_create", { params: captured })
}

export const listDshSessions = async (projectId?: string | null, limit = 500): Promise<DshSession[]> => {
  requireDesktop()
  return invokeCommand<DshSession[]>("dsh_session_list", { projectId, limit })
}

export const getDshSession = async (sessionId: string, projectId?: string | null): Promise<DshSession> => {
  requireDesktop()
  return invokeCommand<DshSession>("dsh_session_get", { sessionId, projectId })
}

export const updateDshSession = async (sessionId: string, projectId: string | null, name: string, expectedRevision: number): Promise<DshSession> => {
  requireDesktop()
  return invokeCommand<DshSession>("dsh_session_update", { sessionId, projectId, name, expectedRevision })
}

export const archiveDshSession = async (sessionId: string, projectId: string | null, expectedRevision: number): Promise<DshSession> => {
  requireDesktop()
  return invokeCommand<DshSession>("dsh_session_archive", { sessionId, projectId, expectedRevision })
}

export const getDshSessionEvents = async (sessionId: string, projectId: string | null, afterSequence = 0, limit = 100): Promise<DshSessionEvent[]> => {
  requireDesktop()
  return invokeCommand<DshSessionEvent[]>("dsh_session_events", { sessionId, projectId, afterSequence, limit })
}

export const getDshSessionMessages = async (sessionId: string, projectId: string | null, beforeSequence: number | null = null, limit = 32): Promise<DshSessionMessage[]> => {
  requireDesktop()
  return invokeCommand<DshSessionMessage[]>("dsh_session_messages", { sessionId, projectId, beforeSequence, limit })
}

export const promptDshSession = async (sessionId: string, projectId: string | null, text: string, expectedRuntimeId?: string): Promise<DshPromptReceipt> => {
  requireDesktop()
  if (expectedRuntimeId !== undefined && !expectedRuntimeId) throw new Error("A captured Harness runtime identity is required.")
  return invokeCommand<DshPromptReceipt>("dsh_session_prompt", { sessionId, projectId, text, ...(expectedRuntimeId === undefined ? {} : { expectedRuntimeId }) })
}

export const getDshPromptTurn = async (sessionId: string, projectId: string | null, runtimeId: string, turnId: string): Promise<DshPromptTurn> => {
  requireDesktop()
  if (!runtimeId || !turnId) throw new Error("The captured Harness runtime and prompt identities are required.")
  return invokeCommand<DshPromptTurn>("dsh_session_turn", { sessionId, projectId, runtimeId, turnId })
}

export const resumeDshSession = async (sessionId: string, projectId: string | null): Promise<unknown> => {
  requireDesktop()
  return invokeCommand<unknown>("dsh_session_resume", { sessionId, projectId })
}

export const waitDshSession = async (sessionId: string, projectId: string | null): Promise<unknown> => {
  requireDesktop()
  return invokeCommand<unknown>("dsh_session_wait", { sessionId, projectId })
}

export const queryDshSession = async (sessionId: string, projectId: string | null, text: string): Promise<unknown> => {
  requireDesktop()
  return invokeCommand<unknown>("dsh_session_query", { sessionId, projectId, text })
}
