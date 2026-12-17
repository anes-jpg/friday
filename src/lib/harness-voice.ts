import { DSH_PROMPT_LIMIT, dshRuntimeMatchesSession, getDshPromptTurn, getDshSession, getDshStatus, promptDshSession, stopDsh, type DshPromptTurn, type DshSession, type DshStatus } from "./dsh-harness"
import { cancelDshHostAction, confirmDshHostAction, dshHostActionBelongsTo, dshHostActionIdentity, dshHostUndoReceipt, getDshHostActions, undoDshHostAction, type DshHostAction } from "./dsh-host-actions"
import { freezeHarnessVoiceDestination, sameHarnessVoiceDestination, useHarnessWorkspace, type HarnessVoiceDestination } from "./harness-workspace"
import { dshGoalSessionIdentity } from "./dsh-goals"
import { decodeDshGoalInputTicket, dshGoalInputOwnerKey, getDshGoalInput, loadDshGoalInputContext, submitDshGoalVoiceInput, type DshGoalInputOwner, type DshGoalInputSubmit, type DshGoalInputTicket } from "./dsh-goal-inputs"
import { dshGoalInputEntryLabel, dshGoalInputEntryUncertain, getDshGoalInputJournal, type DshGoalInputEntry, type DshGoalInputJournal } from "./dsh-goal-input-journal"
import { dshGoalInputStopConfirmed, dshGoalInputStopSummary, getDshGoalInputStopJournal, type DshGoalInputStopEntry } from "./dsh-goal-input-stop"
import { dshGoalInputStopAcceptance } from "./dsh-goal-input-stop-capability"
import { registerBackgroundStop } from "./execution-stop"
import { speakWithNativeVoice, useFriday, type UtteranceOwner } from "./store"
import type { PlanStep, TurnOutput } from "./types"

interface VoiceOperation {
  id: string; text: string; destination: HarnessVoiceDestination; owner: UtteranceOwner
  cancelled: boolean; observing: boolean; reviewing: boolean; publishedReviewSignature: string | null; stopNotice: string | null
  messageId?: string; turnId?: string; actions: DshHostAction[]
  input?: { journal: DshGoalInputJournal; request: DshGoalInputSubmit; owner: DshGoalInputOwner }
  observerVersion: number; observationReads: number; observationState: "checking" | "limited" | "settled" | "stopped"
  observationNotice: string | null; wakeObservation: (() => void) | null
  stopBusy: boolean; stopConfirmedSpoken: boolean
}
const operations = new Map<string, VoiceOperation>()
const goalObservationLimit = 120
const goalObservationBackground = () => typeof document !== "undefined" && document.visibilityState === "hidden"
const terminal = new Set<DshPromptTurn["status"]>(["completed", "failed", "interrupted"])
const delivery: TurnOutput["delivery"] = { emotion: "focused", pace: 1, energy: 0.4, pause_before_ms: 0, emphasis: [] }

function visible(operation: VoiceOperation): boolean {
  const owner = useFriday.getState().utteranceOwner
  return !operation.cancelled && owner === operation.owner && owner?.requestId === operation.id && owner.destination?.kind === "harness"
    && sameHarnessVoiceDestination(owner.destination, operation.destination)
}

function checkSession(session: DshSession, destination: HarnessVoiceDestination, allowArchived = false) {
  if (session.id !== destination.sessionId || session.sdkSessionId !== destination.sdkSessionId
    || session.projectId !== destination.projectId || session.root !== destination.root
    || session.provider !== destination.providerProfileId || session.model !== destination.model || dshGoalSessionIdentity(session) !== destination.sessionKey || (!allowArchived && session.status === "archived")) {
    throw new Error("The recorded Harness destination changed. Reopen the original session before starting another recording.")
  }
}

function requireOriginalOwner(operation: VoiceOperation) {
  if (!visible(operation) || operations.get(operation.id) !== operation) throw new Error("The instruction changed while its original voice owner was checked. No new command was sent.")
}

async function checkLiveDestination(operation: VoiceOperation, session: DshSession, runtime: DshStatus) {
  checkSession(session, operation.destination)
  const context = await loadDshGoalInputContext(session, runtime)
  const destination = operation.destination
  if (context.runtimeId !== destination.runtimeId || context.runtimeGeneration !== destination.runtimeGeneration || context.sessionKey !== destination.sessionKey
    || (destination.goalInput ? context.kind !== "goal" || context.owner?.runId !== destination.goalInput.runId : context.kind !== "independent")) {
    throw new Error("The captured goal or runtime generation changed. The original input is retained and was not moved to another destination.")
  }
}

function goalEntry(operation: VoiceOperation): DshGoalInputEntry | undefined { return operation.input?.journal.entryFor(operation.id) }
function goalUncertainty(entry: DshGoalInputEntry | undefined): string | null {
  if (!entry) return "The original retained input is unavailable."
  if (!dshGoalInputEntryUncertain(entry) && !entry.lastReadError) return null
  return [entry.evidenceConflict, entry.progressUncertainty, ...Object.entries(entry.uncertainty).map(([stage, reason]) => `${stage}: ${reason}`), !entry.ticket && entry.transportError, entry.lastReadError, entry.ticket?.state === "unconfirmed" ? "Native input remains unconfirmed." : null].filter(Boolean).join("\n") || "Input attribution remains unconfirmed."
}

/** Native actionIds provide goal-run attribution; action.runId is the separate action execution run. */
export function goalInputActionBelongsTo(ticket: DshGoalInputTicket, action: DshHostAction, session: DshSession, destination: HarnessVoiceDestination): boolean {
  return !Object.keys(ticket.uncertainty).length && ticket.state !== "unconfirmed" && !ticket.progress?.unconfirmedReason
    && ticket.runId === destination.goalInput?.runId && ticket.runtimeGeneration === destination.runtimeGeneration
    && ticket.runtimeId === destination.runtimeId && ticket.sessionId === destination.sessionId && ticket.sdkSessionId === destination.sdkSessionId
    && ticket.projectId === destination.projectId && dshHostActionBelongsTo(action, session)
    && action.runtimeId === destination.runtimeId && action.root === destination.root && action.providerProfileId === destination.providerProfileId
    && (session.providerFingerprint == null || action.providerFingerprint === session.providerFingerprint)
    && Boolean(ticket.progress?.actionIds.includes(action.id) && ticket.progress.calls.some(call => call.sdkSessionId === action.sdkSessionId && call.callId === action.callId))
}

async function readGoalActions(operation: VoiceOperation, session: DshSession): Promise<DshHostAction[]> {
  const entry = goalEntry(operation)
  if (!entry?.ticket || goalUncertainty(entry) || !entry.ticket.progress?.actionIds.length) return []
  const ticket = entry.ticket
  const actions = (await getDshHostActions(session)).filter(action => goalInputActionBelongsTo(ticket, action, session, operation.destination))
  if (actions.length !== ticket.progress?.actionIds.length) throw new Error("An associated native action is unavailable or changed its captured source. No substitute action was selected.")
  return actions
}

function checkTurn(turn: DshPromptTurn, operation: VoiceOperation, turnId: string, messageId: string) {
  if (turn.id !== turnId || turn.runtimeId !== operation.destination.runtimeId || turn.sdkSessionId !== operation.destination.sdkSessionId
    || turn.messageId !== messageId || !Array.isArray(turn.callIds) || turn.callIds.some(id => typeof id !== "string" || !id)
    || typeof turn.response !== "string" || !["submitting", "queued", "running", "completed", "failed", "interrupted"].includes(turn.status)) {
    throw new Error("Harness returned a different prompt's completion. Inspect the original session; this instruction was not resubmitted.")
  }
}

/** Speak at most two short prose sentences; paths, links, code and markup stay on screen. */
export function harnessSpokenResponse(response: string): string {
  const prose = response.replace(/```[\s\S]*?(?:```|$)/g, " ").replace(/`[^`]*`/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:#{1,6}\s*|[-*+]\s+|\d+[.)]\s+)/gm, "").replace(/[*_~>|]/g, " ")
  const sentences = prose.split(/(?<=[.!?])\s+|\n+/)
  const safe = sentences.map(value => value.trim()).filter(value => value && value.length <= 220
    && !/(?:https?:|www\.|[A-Za-z]:[\\/]|(?:^|\s)[/~\\][\w.]|\w[\\/]\w|\.(?:com|org|net|io|ai|dev|rs|tsx?|py|json|md|txt|docx|xlsx|pptx)\b|[`{}\[\]#])/i.test(value))
    .slice(0, 2).join(" ")
  return safe || "The session finished. Its response is on your screen."
}

function actionSteps(actions: DshHostAction[], status: DshPromptTurn["status"]): PlanStep[] {
  const steps: PlanStep[] = actions.map(action => ({ id: action.id, label: action.plan?.steps[action.plan.current_step_index]?.description || action.tool,
    tier: action.plan?.tier === "Red" || action.result?.tier === "Red" ? "red" : action.plan?.tier === "Amber" || action.result?.tier === "Amber" ? "amber" : "green",
    status: action.status === "completed" ? "done" : ["failed", "refused"].includes(action.status) ? "failed" : ["cancelled", "interrupted"].includes(action.status) ? "skipped" : action.status === "awaiting_review" ? "waiting" : "active" }))
  steps.push({ id: "harness-response", label: "Prepare the session response", tier: "green", status: status === "completed" ? "done" : status === "failed" ? "failed" : status === "interrupted" ? "skipped" : actions.some(action => action.status === "awaiting_review") ? "waiting" : "active" })
  return steps
}

/** Retain the exact authority and complete change preview shown before approval. */
function reviewSignature(action: DshHostAction): string {
  return JSON.stringify({ identity: dshHostActionIdentity(action), id: action.id, runtimeId: action.runtimeId, sessionId: action.sessionId, sdkSessionId: action.sdkSessionId,
    callId: action.callId, requestId: action.requestId, threadId: action.threadId, projectId: action.projectId, root: action.root,
    providerProfileId: action.providerProfileId, providerFingerprint: action.providerFingerprint, tool: action.tool,
    args: action.args, status: action.status, runId: action.runId, plan: action.plan })
}

function reviewDetails(action: DshHostAction): string {
  const plan = action.plan
  return [`${plan?.tier ?? "Review"} · ${action.tool}`, plan?.steps.map(step => `${step.tier}: ${step.description}`).join("\n"),
    plan?.filename ? `File: ${plan.filename}` : null, plan?.diff ? `Exact change preview\n${plan.diff}` : null,
    `Exact action arguments\n${JSON.stringify(action.args, null, 2) ?? "No arguments"}`].filter(Boolean).join("\n\n")
}

function reviewPreview(actions: DshHostAction[]): { text: string; complete: boolean } {
  const single = actions.length === 1 && actions[0].plan
  const instruction = !single ? "Open the original Harness session and choose the exact action to review. Voice approval is unavailable while several actions need review."
    : single.tier === "Red" ? "Say confirm to approve this exact change, or say cancel action."
      : "Say go ahead to approve this exact change, or say cancel action."
  const preview = actions.map(reviewDetails).join("\n\n---\n\n")
  const limit = 24_000
  if (instruction.length + preview.length + 2 <= limit) return { text: `${instruction}\n\n${preview}`, complete: Boolean(single) }
  const warning = "Voice approval is unavailable because this full preview is too large. Open the original Harness session to review and confirm this action.\n\n"
  const ending = "\n\n[Preview shortened. Open the original session for the complete change.]"
  return { text: warning + preview.slice(0, limit - warning.length - ending.length) + ending, complete: false }
}

function publishProgress(operation: VoiceOperation, turn: DshPromptTurn, actions: DshHostAction[]) {
  if (operation.cancelled) return
  if (useHarnessWorkspace.getState().voiceTurn?.requestId === operation.id) {
    useHarnessWorkspace.setState({ voiceTurn: { requestId: operation.id, destination: operation.destination, turn, actions } })
  }
  if (!visible(operation)) return
  const plan = actionSteps(actions, turn.status)
  const pending = actions.filter(action => action.status === "awaiting_review")
  const review = pending.length === 1 && pending[0].plan ? pending[0] : null
  const preview = pending.length ? reviewPreview(pending) : null
  operation.publishedReviewSignature = review && preview?.complete ? reviewSignature(review) : null
  useFriday.setState(state => ({ utterance: { ...state.utterance, plan, doing: pending.length || terminal.has(turn.status) ? null : Math.max(0, plan.findIndex(step => step.status === "active")),
    awaiting: preview ? { tier: pending.some(action => action.plan?.tier === "Red") ? "red" : "amber", preview: preview.text, voiceApprovalAvailable: preview.complete } : null } }))
}

/** No DshPromptTurn or latest-session response is synthesized for occupied-goal input. */
function publishGoalProgress(operation: VoiceOperation, actions = operation.actions, stopped = false) {
  if (!operation.input || operation.cancelled && !stopped || useFriday.getState().utteranceOwner !== operation.owner) return
  const entry = goalEntry(operation), ticket = entry?.ticket ?? null, uncertainty = goalUncertainty(entry)
  operation.actions = actions
  const state = useHarnessWorkspace.getState().voiceTurn
  if (state?.requestId === operation.id && sameHarnessVoiceDestination(state.destination, operation.destination)) {
    useHarnessWorkspace.setState({ voiceTurn: { requestId: operation.id, destination: operation.destination, turn: null, actions,
      input: { request: operation.input.request, ticket, uncertainty, ...(operation.stopNotice ? { stopNotice: operation.stopNotice } : {}),
        observation: { state: operation.observationState, reads: operation.observationReads, limit: goalObservationLimit, background: goalObservationBackground(), notice: operation.observationNotice } } } })
  }
  if (!visible(operation)) return
  const progress = ticket?.progress, pending = uncertainty ? [] : actions.filter(action => action.status === "awaiting_review")
  const preview = pending.length ? reviewPreview(pending) : null
  operation.publishedReviewSignature = pending.length === 1 && preview?.complete ? reviewSignature(pending[0]) : null
  const plan: PlanStep[] = [
    { id: "goal-input-retained", label: "Keep the original voice input and destination", tier: "green", status: "done" },
    { id: "goal-input-admission", label: entry ? dshGoalInputEntryLabel(entry) : "Original input unavailable", tier: "green", status: uncertainty ? "waiting" : ticket?.actualFrame ? "done" : "active" },
    ...actionSteps(actions, "running").slice(0, -1),
    { id: "goal-input-response", label: progress?.association === "shared_batch" ? `Follow the shared native response for ${progress.batchTicketIds.length} inputs` : "Follow the native response associated with this input", tier: "green", status: uncertainty ? "waiting" : progress?.segmentClosed ? "done" : ticket?.actualFrame ? "active" : "waiting" },
    ...(operation.observationState === "limited" ? [{ id: "goal-input-observer", label: operation.observationNotice || "Automatic checks paused; this goal may still be working. Resume checking the original input in its workspace.", tier: "green" as const, status: "waiting" as const }] : []),
  ]
  useFriday.setState(state => ({ utterance: { ...state.utterance, partial: "", plan, doing: operation.observationState === "limited" || uncertainty || pending.length || progress?.segmentClosed || ticket?.senderClosed && !ticket.actualFrame ? null : Math.max(0, plan.findIndex(step => step.status === "active")),
    awaiting: preview ? { tier: pending.some(action => action.plan?.tier === "Red") ? "red" : "amber", preview: preview.text, voiceApprovalAvailable: preview.complete } : null } }))
}

function parkGoalInput(operation: VoiceOperation) {
  if (operation.cancelled) return
  publishGoalProgress(operation)
  if (visible(operation)) useFriday.setState(state => ({ orb: "idle", utterance: { ...state.utterance, doing: null, result: null } }))
}

/** One timer/listener pair per active observer; visibility never creates a second reader. */
function waitForGoalObservation(operation: VoiceOperation, version: number): Promise<void> {
  return new Promise(resolve => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", becameVisible)
      if (operation.wakeObservation === done) operation.wakeObservation = null
      resolve()
    }
    const becameVisible = () => { if (!goalObservationBackground()) done() }
    const timer = setTimeout(done, goalObservationBackground() ? 1800 : 400)
    operation.wakeObservation = done
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", becameVisible)
    if (operation.cancelled || operation.observerVersion !== version) done()
  })
}

function cancelOperationObservation(operation: VoiceOperation) {
  operation.cancelled = true
  operation.observerVersion += 1
  operation.observationState = "stopped"
  operation.wakeObservation?.()
}

async function observeGoalInput(operation: VoiceOperation, session: DshSession): Promise<boolean> {
  const input = operation.input, owner = operation.owner
  if (!input || operation.cancelled) return false
  const version = ++operation.observerVersion
  const ownsObserver = () => !operation.cancelled && operations.get(operation.id) === operation && operation.observerVersion === version && operation.input === input && operation.owner === owner
  operation.observationReads = 0; operation.observationState = "checking"; operation.observationNotice = null
  for (; operation.observationReads < goalObservationLimit;) {
    if (!ownsObserver()) return false
    operation.observationReads += 1
    try {
      const ticket = await getDshGoalInput(input.owner, operation.id)
      if (!ownsObserver()) return false
      await input.journal.accept(ticket)
      if (!ownsObserver()) return false
      const actions = await readGoalActions(operation, session)
      if (!ownsObserver()) return false
      operation.actions = actions
    } catch (failure) { if (!ownsObserver()) return false; input.journal.readFailed(operation.id, failure) }
    if (!ownsObserver()) return false
    publishGoalProgress(operation)
    const entry = goalEntry(operation), progress = entry?.ticket?.progress
    if (progress?.segmentClosed && !goalUncertainty(entry) && !operation.actions.some(action => action.status === "awaiting_review")) {
      operation.observationState = "settled"
      publishGoalProgress(operation)
      const shared = progress.association === "shared_batch"
      finish(operation, { say: shared ? "The shared response for your inputs is ready to review. The goal may still have more work to do." : "The response to your input is ready to review. The goal may still have more work to do.",
        show: `${shared ? `Shared response for ${progress.batchTicketIds.length} inputs` : "Native response associated with this input"}\nInput ${operation.id}\nGoal run ${input.request.runId}\nTurn ${progress.turn}, starting at step ${progress.firstStep}\n\n${progress.responseText || "This closed source segment contains no assistant text."}${progress.responseTruncated ? "\n\n[Native response preview is truncated.]" : ""}\n\nThe response segment ended. This does not establish task success, goal completion, tool approval, or cleanup completion.`, delivery })
      return true
    }
    if (entry?.ticket?.senderClosed && !entry.ticket.actualFrame) { operation.observationState = "settled"; parkGoalInput(operation); return false }
    if (operation.observationReads < goalObservationLimit) await waitForGoalObservation(operation, version)
  }
  if (!ownsObserver()) return false
  operation.observationState = "limited"
  operation.observationNotice = "Automatic checks reached their limit. The goal and its native actions may still be running. Resume checking this same original input in its workspace; it will not be resent."
  parkGoalInput(operation)
  return false
}

/** Explicitly resume bounded reads of the same original ticket; no text or new UUID is submitted. */
export async function resumeHarnessGoalVoiceObservation(owner: UtteranceOwner): Promise<boolean> {
  const operation = owner.requestId ? operations.get(owner.requestId) : undefined
  if (!operation?.input || operation.owner !== owner || !visible(operation)) throw new Error("Open the original voice input before resuming its saved-ticket checks.")
  if (operation.observing) throw new Error("This original input is already being checked.")
  if (operation.observationState !== "limited") throw new Error("This original input has no expired observation window to resume.")
  operation.observing = true
  operation.observationState = "checking"; operation.observationNotice = null
  useFriday.setState({ orb: "thinking" })
  publishGoalProgress(operation)
  try {
    const session = await getDshSession(operation.destination.sessionId, operation.destination.projectId)
    requireOriginalOwner(operation)
    checkSession(session, operation.destination, true)
    return await observeGoalInput(operation, session)
  } catch (failure) {
    if (!operation.cancelled) {
      operation.observationState = "limited"
      operation.observationNotice = `The original input could not be checked: ${String(failure)}. Its saved UUID was kept and no message was resent.`
      parkGoalInput(operation)
    }
    throw failure
  } finally { operation.observing = false }
}

/** Explicit Stop retains its original displayed input; generic barge-in remains observer-only. */
function requireGoalStopOwner(owner: UtteranceOwner): VoiceOperation & { input: NonNullable<VoiceOperation["input"]> } {
  const operation = owner.requestId ? operations.get(owner.requestId) : undefined
  const input = operation?.input, destination = owner.destination, voice = useHarnessWorkspace.getState().voiceTurn
  if (!operation || !input || !Object.isFrozen(owner) || !Object.isFrozen(input.owner) || !Object.isFrozen(input.request) || operation.owner !== owner
    || useFriday.getState().utteranceOwner !== owner || destination?.kind !== "harness" || !Object.isFrozen(destination)
    || !sameHarnessVoiceDestination(operation.destination, destination) || !destination.goalInput || !Object.isFrozen(destination.goalInput)
    || owner.runId !== input.request.runId || owner.requestId !== input.request.requestId || operation.id !== input.request.requestId
    || dshGoalInputOwnerKey(input.owner) !== dshGoalInputOwnerKey(input.request)
    || destination.runtimeId !== input.owner.runtimeId || destination.runtimeGeneration !== input.owner.runtimeGeneration
    || destination.sessionId !== input.owner.sessionId || destination.sdkSessionId !== input.owner.sdkSessionId
    || destination.projectId !== input.owner.projectId || destination.goalInput.runId !== input.owner.runId
    || voice?.requestId !== operation.id || !sameHarnessVoiceDestination(voice.destination, destination) || voice.input?.request !== input.request) {
    throw new Error("Open the exact original voice input before stopping or inspecting its captured goal work. No new Stop was sent.")
  }
  return operation as VoiceOperation & { input: NonNullable<VoiceOperation["input"]> }
}

function publishGoalStopProgress(operation: VoiceOperation, entry?: DshGoalInputStopEntry, failure?: string) {
  try { if (requireGoalStopOwner(operation.owner) !== operation) return } catch { return }
  const confirmed = Boolean(!failure && entry && dshGoalInputStopConfirmed(entry)), receipt = entry?.receipt
  const unconfirmed = Boolean(failure || entry && (entry.phase === "unconfirmed" || entry.lastError || entry.evidenceError || entry.nativeUncertainty || receipt?.unconfirmedReason || receipt?.request.error))
  const checking = !failure && (!entry || entry.phase === "checking")
  const summary = failure ? `Stop is unconfirmed: ${failure}. The original goal or its native actions may still be running.`
    : entry ? dshGoalInputStopSummary(entry) : "Checking the exact original input before retaining a Stop. Its goal may still be running."
  operation.stopNotice = summary
  operation.publishedReviewSignature = null
  useHarnessWorkspace.setState(state => ({ voiceTurn: state.voiceTurn?.requestId === operation.id && state.voiceTurn.input && state.voiceTurn.input.request === operation.input?.request ? { ...state.voiceTurn, input: { ...state.voiceTurn.input,
    stopNotice: summary, observation: { state: "stopped", reads: operation.observationReads, limit: goalObservationLimit, background: goalObservationBackground(), notice: "Input response checks paused for this explicit Stop request." } } } : state.voiceTurn }))
  const plan: PlanStep[] = [
    { id: "goal-stop-request", label: receipt ? `Original Stop request: ${receipt.request.status}` : "Retain and check the original captured-goal Stop", tier: "green", status: confirmed ? "done" : checking ? "active" : "waiting" },
    { id: "goal-stop-sender", label: receipt?.senderClosed ? "Original input sender closed" : "Input sender closure is not confirmed", tier: "green", status: receipt?.senderClosed ? "done" : "waiting" },
    { id: "goal-stop-work", label: receipt?.workJoined ? "Native work joined" : "Native work completion is not confirmed", tier: "green", status: receipt?.workJoined ? "done" : "waiting" },
    ...(unconfirmed ? [{ id: "goal-stop-unconfirmed", label: summary, tier: "amber" as const, status: "waiting" as const }] : []),
    ...(confirmed ? [{ id: "goal-stop-confirmed", label: "Captured goal work stopped; saved changes were not undone", tier: "green" as const, status: "done" as const }] : []),
  ]
  useFriday.setState(state => {
    if (state.utteranceOwner !== operation.owner) return {}
    return { orb: checking ? "thinking" : "idle", utterance: { ...state.utterance, partial: "", plan, doing: checking ? 0 : null, awaiting: null,
      result: confirmed ? { say: "The captured goal work stopped. Saved changes were not undone.",
        show: `${summary}\nOriginal input ${operation.id}\nOriginal goal run ${operation.input?.owner.runId}\nOriginal Stop ${entry?.capture.requestId}\nRequest: ${receipt?.request.status}\nInput sender closed: ${receipt?.senderClosed ? "yes" : "unconfirmed"}\nNative work joined: ${receipt?.workJoined ? "yes" : "unconfirmed"}\n\nStopping is not task success and does not undo saved changes.`, delivery } : null } }
  })
}

async function performHarnessGoalVoiceStop(owner: UtteranceOwner, inspectOnly: boolean): Promise<DshGoalInputStopEntry> {
  if (!dshGoalInputStopAcceptance.available) throw new Error(dshGoalInputStopAcceptance.reason)
  const operation = requireGoalStopOwner(owner), originalInput = operation.input
  if (operation.stopBusy) throw new Error("This original captured-goal Stop is already being checked.")
  operation.stopBusy = true
  // Invalidate before the first await so an old response cannot replace Stop state.
  cancelOperationObservation(operation)
  const journal = getDshGoalInputStopJournal()
  let stop = journal.entryForTicket(originalInput.owner, operation.id)
  const publish = () => publishGoalStopProgress(operation, journal.entryForTicket(originalInput.owner, operation.id))
  const unsubscribe = journal.subscribe(publish)
  const beforeCommand = () => {
    if (requireGoalStopOwner(owner) !== operation || operation.input !== originalInput) throw new Error("The original Stop owner changed. No command was sent to a new destination.")
  }
  try {
    publishGoalStopProgress(operation, stop)
    if (!stop) {
      if (inspectOnly) throw new Error("There is no retained original Stop to inspect. No replacement Stop was created.")
      let entry = goalEntry(operation)
      if (!entry?.ticket) {
        const ticket = await getDshGoalInput(originalInput.owner, operation.id)
        // Preserve this original receipt even if a newer owner took over during IPC.
        await originalInput.journal.accept(ticket)
        beforeCommand()
        entry = goalEntry(operation)
      }
      beforeCommand()
      if (!entry?.ticket || entry.request !== originalInput.request || entry.evidenceConflict) throw new Error("The exact original input receipt is unavailable or conflicts with its saved identity. Nothing was stopped.")
      const ticket = decodeDshGoalInputTicket(entry.ticket, originalInput.owner, operation.id, Object.hasOwn(entry.ticket, "text"))
      if (ticket.origin.kind !== "voice" || ticket.origin.utteranceId !== operation.id || ticket.requestedMode !== originalInput.request.mode
        || !entry.contentSha256 || ticket.contentSha256 !== entry.contentSha256) throw new Error("The original input changed its voice source, mode or saved bytes. Nothing was stopped.")
      stop = journal.prepare(ticket)
      publishGoalStopProgress(operation, stop)
      stop = await journal.submit(stop.capture.requestId, beforeCommand)
    } else stop = await journal.inspect(stop.capture.requestId, beforeCommand)
    publishGoalStopProgress(operation, stop)
    if (dshGoalInputStopConfirmed(stop) && !operation.stopConfirmedSpoken) {
      try {
        beforeCommand()
        operation.stopConfirmedSpoken = true
        speakWithNativeVoice("The captured goal work stopped. Saved changes were not undone.")
      } catch { /* A late original receipt stays in its journal without speaking into a newer turn. */ }
    }
    return stop
  } catch (failure) {
    publishGoalStopProgress(operation, journal.entryForTicket(originalInput.owner, operation.id), String(failure))
    throw failure
  } finally { unsubscribe(); operation.stopBusy = false }
}

export const requestHarnessGoalVoiceStop = (owner: UtteranceOwner) => performHarnessGoalVoiceStop(owner, false)
export const inspectHarnessGoalVoiceStop = (owner: UtteranceOwner) => performHarnessGoalVoiceStop(owner, true)

function finish(operation: VoiceOperation, result: TurnOutput) {
  if (!visible(operation)) return
  useFriday.setState(state => ({ orb: "idle", utterance: { ...state.utterance, partial: "", doing: null, awaiting: null, result } }))
  speakWithNativeVoice(result.say)
}

// Global Stop invalidates observers immediately; its native stop_all owns process shutdown.
registerBackgroundStop("Harness voice", async () => { for (const operation of operations.values()) cancelOperationObservation(operation) })

const reviewCommand = (text: string) => {
  const words = text.toLowerCase().replace(/[.!?,;:]/g, "").trim()
  return words === "confirm" || words === "go ahead" ? words : words === "cancel action" || words === "reject action" ? "cancel" : null
}

/** Spoken approval must match the preview published before its async ownership checks. */
async function respondToVoiceReview(command: "confirm" | "go ahead" | "cancel", destination: HarnessVoiceDestination): Promise<boolean> {
  const turnState = useHarnessWorkspace.getState().voiceTurn
  const operation = turnState ? operations.get(turnState.requestId) : undefined
  if (!operation || operation.cancelled || !sameHarnessVoiceDestination(operation.destination, destination)
    || !operation.input && (!operation.turnId || !operation.messageId)) throw new Error("There is no original voice instruction with an action to review in this destination.")
  if (operation.reviewing) throw new Error("This exact action is already being reviewed. Wait before confirming again.")
  const capturedOwner = operation.owner, capturedPreview = operation.publishedReviewSignature
  const displayed = turnState?.actions.filter(action => action.status === "awaiting_review") ?? []
  const originalInput = operation.input
  const displayedTicket = originalInput ? goalEntry(operation)?.ticket : null
  if (!visible(operation) || !useFriday.getState().utterance.awaiting || !capturedPreview || displayed.length !== 1
    || reviewSignature(displayed[0]) !== capturedPreview || (originalInput
      ? goalUncertainty(goalEntry(operation)) || !displayedTicket?.progress?.actionIds.includes(displayed[0].id)
      : !turnState?.turn?.callIds.includes(displayed[0].callId))) throw new Error("Open this input's exact action preview, including its complete native change details, before confirming or cancelling it.")
  operation.reviewing = true
  try {
    const session = await getDshSession(destination.sessionId, destination.projectId)
    checkSession(session, destination)
    const runtime = await getDshStatus()
    await checkLiveDestination(operation, session, runtime)
    let turn: DshPromptTurn | null = null
    let actions: DshHostAction[]
    if (originalInput) {
      await originalInput.journal.accept(await getDshGoalInput(originalInput.owner, operation.id))
      if (goalUncertainty(goalEntry(operation))) throw new Error("This input's native attribution remains unconfirmed. No approval was sent.")
      actions = await readGoalActions(operation, session)
    } else {
      if (!operation.turnId || !operation.messageId) throw new Error("The original prompt receipt is unavailable.")
      turn = await getDshPromptTurn(session.id, session.projectId, destination.runtimeId, operation.turnId)
      checkTurn(turn, operation, operation.turnId, operation.messageId)
      actions = (await getDshHostActions(session)).filter(action => action.runtimeId === destination.runtimeId && turn?.callIds.includes(action.callId))
    }
    const pending = actions.filter(action => action.status === "awaiting_review")
    if (pending.length !== 1) throw new Error("The set of actions needing review changed. Open the session and review the exact updated action.")
    // A fresh scope read and object identity check protect every async review read.
    await checkLiveDestination(operation, session, await getDshStatus())
    requireOriginalOwner(operation)
    const current = useHarnessWorkspace.getState().voiceTurn
    const currentPending = current?.actions.filter(action => action.status === "awaiting_review") ?? []
    const action = pending[0]
    if (useFriday.getState().utteranceOwner !== capturedOwner || operation.input !== originalInput
      || reviewSignature(action) !== capturedPreview || operation.publishedReviewSignature !== capturedPreview
      || current?.requestId !== operation.id || !sameHarnessVoiceDestination(current.destination, destination)
      || currentPending.length !== 1 || reviewSignature(currentPending[0]) !== capturedPreview || !useFriday.getState().utterance.awaiting
      || originalInput && (current.input?.request !== originalInput.request || goalUncertainty(goalEntry(operation)))) throw new Error("The input owner or exact action preview changed during review. No approval was sent.")
    if (command === "go ahead" && action.plan?.tier === "Red") throw new Error("This Red action requires an explicit confirm for its exact preview.")
    useFriday.setState({ orb: "thinking" })
    useFriday.getState().setHeard(operation.text)
    const result = command === "cancel" ? await cancelDshHostAction(action, session, runtime) : await confirmDshHostAction(action, session, runtime, command === "confirm" ? "confirm" : "")
    operation.actions = actions.map(record => record.id === result.id ? result : record)
    if (originalInput) publishGoalProgress(operation)
    else if (turn) publishProgress(operation, turn, operation.actions)
    return true
  } finally { operation.reviewing = false }
}

/** Original saved ticket/action/receipt lookup remains read only even after runtime stop. */
export async function undoHarnessVoiceAction(owner: UtteranceOwner, actionId: string, receiptId: string): Promise<string> {
  const destination = owner.destination
  const operation = owner.requestId ? operations.get(owner.requestId) : undefined
  if (destination?.kind !== "harness" || !operation || operation.owner !== owner || !sameHarnessVoiceDestination(operation.destination, destination)) throw new Error("Open the original voice input before undoing its action.")
  const isOwned = () => {
    const turn = useHarnessWorkspace.getState().voiceTurn
    return Boolean(turn && useFriday.getState().utteranceOwner === owner && turn.requestId === operation.id
      && sameHarnessVoiceDestination(turn.destination, destination) && (!operation.input || turn.input?.request === operation.input.request))
  }
  const displayed = useHarnessWorkspace.getState().voiceTurn?.actions.find(action => action.id === actionId)
  if (!isOwned() || !displayed || dshHostUndoReceipt(displayed) !== receiptId) throw new Error("The exact displayed action or receipt changed. No undo was sent.")
  const displayedIdentity = dshHostActionIdentity(displayed)
  const session = await getDshSession(destination.sessionId, destination.projectId)
  checkSession(session, destination, true)
  let ticket: DshGoalInputTicket | null = null
  if (operation.input) {
    await operation.input.journal.accept(await getDshGoalInput(operation.input.owner, operation.id))
    const entry = goalEntry(operation)
    if (!entry?.ticket || goalUncertainty(entry)) throw new Error("The original input association is unavailable or unconfirmed. No undo was sent.")
    ticket = entry.ticket
  }
  const records = await getDshHostActions(session)
  const voice = useHarnessWorkspace.getState().voiceTurn
  const action = records.find(record => record.id === actionId && dshHostActionIdentity(record) === displayedIdentity
    && (ticket ? goalInputActionBelongsTo(ticket, record, session, destination) : record.runtimeId === destination.runtimeId && voice?.turn?.callIds.includes(record.callId)))
  if (!action || dshHostUndoReceipt(action) !== receiptId || !isOwned()) throw new Error("The original native action, owner or undo receipt changed. No undo was sent.")
  const result = await undoDshHostAction(action, session)
  if (isOwned()) {
    operation.actions = operation.actions.map(record => record.id === action.id && record.result ? { ...record, result: { ...record.result, undoable: false } } : record)
    useHarnessWorkspace.setState(state => ({ voiceTurn: state.voiceTurn ? { ...state.voiceTurn, actions: operation.actions } : null }))
  }
  return result
}

function captureVoiceOwner(destination: HarnessVoiceDestination, capturedOwner?: UtteranceOwner): UtteranceOwner {
  if (capturedOwner) {
    if (!Object.isFrozen(capturedOwner) || capturedOwner.destination?.kind !== "harness" || !Object.isFrozen(capturedOwner.destination)
      || capturedOwner.destination.goalInput && !Object.isFrozen(capturedOwner.destination.goalInput)
      || !sameHarnessVoiceDestination(capturedOwner.destination, destination) || capturedOwner.threadId !== null
      || !capturedOwner.requestId || capturedOwner.runId !== destination.goalInput?.runId
      || capturedOwner.recordingId !== undefined && capturedOwner.recordingId !== capturedOwner.requestId
      || capturedOwner.projectId !== (destination.projectId ?? undefined) || capturedOwner.providerProfileId !== destination.providerProfileId
      || capturedOwner.expectedProjectRoot !== (destination.root ?? undefined) || useFriday.getState().utteranceOwner !== capturedOwner) throw new Error("The recording does not retain its exact frozen original owner. Start a new recording in its intended destination.")
    return capturedOwner
  }
  const frozen = freezeHarnessVoiceDestination(destination)
  return Object.freeze({ threadId: null, requestId: crypto.randomUUID(), runId: frozen.goalInput?.runId, projectId: frozen.projectId ?? undefined,
    providerProfileId: frozen.providerProfileId, expectedProjectRoot: frozen.root ?? undefined, destination: frozen })
}

/** Goal and independent prompt routes are selected from the frozen recording, never from a failed reservation. */
export async function sendHarnessVoiceInstruction(text: string, destination: HarnessVoiceDestination, capturedOwner?: UtteranceOwner): Promise<boolean> {
  const review = reviewCommand(text.trim())
  if (review) return respondToVoiceReview(review, destination)
  const owner = captureVoiceOwner(destination, capturedOwner)
  const originalDestination = owner.destination
  if (originalDestination?.kind !== "harness" || !owner.requestId) throw new Error("The original voice request is unavailable.")
  destination = originalDestination
  if (operations.has(owner.requestId)) throw new Error("This original recording UUID was already handled. Inspect its existing record; it will not be submitted again.")
  if (operations.size >= 128) throw new Error("This view reached its retained voice request bound. Existing original IDs and receipts were preserved; no new voice request was sent.")
  const clean = destination.goalInput ? text : text.trim()
  if (!clean.trim() || !destination.goalInput && clean.length > DSH_PROMPT_LIMIT) throw new Error("An independent Harness voice instruction must contain between 1 and 10,000 characters.")
  if (!destination.goalInput && [...operations.values()].some(item => item.observing && !item.cancelled && item.destination.sessionKey === destination.sessionKey)) throw new Error("This independent Harness session is still working on its previous voice instruction. Review or stop it before sending another.")
  const operation: VoiceOperation = { id: owner.requestId, text: clean, destination, owner, cancelled: false, observing: true, reviewing: false, publishedReviewSignature: null, stopNotice: null, actions: [],
    observerVersion: 0, observationReads: 0, observationState: "checking", observationNotice: null, wakeObservation: null, stopBusy: false, stopConfirmedSpoken: false }
  if (destination.goalInput) {
    const inputOwner: DshGoalInputOwner = Object.freeze({ runtimeId: destination.runtimeId, runtimeGeneration: destination.runtimeGeneration,
      sessionId: destination.sessionId, sdkSessionId: destination.sdkSessionId, projectId: destination.projectId, runId: destination.goalInput.runId })
    const journal = getDshGoalInputJournal(destination.sessionKey)
    // This synchronous durable identity write precedes submission hashing and IPC.
    const entry = journal.prepare(inputOwner, destination.goalInput.mode, clean, "voice", operation.id)
    if (!entry.request) throw new Error("The original voice input could not be retained. Nothing was sent.")
    operation.input = { journal, request: entry.request, owner: inputOwner }
  }
  operations.set(operation.id, operation)
  useFriday.setState({ utteranceOwner: owner, orb: "thinking", utterance: { heard: clean, partial: "", plan: [{ id: "harness-submit", label: destination.goalInput ? "Keep and submit this original input to its captured goal" : "Send the instruction to its original independent Harness session", tier: "green", status: "active" }], doing: 0, result: null, awaiting: null } })
  useHarnessWorkspace.setState({ voiceTurn: { requestId: operation.id, destination, turn: null, actions: [],
    ...(operation.input ? { input: { request: operation.input.request, ticket: null, uncertainty: null } } : {}) } })
  let dispatched = false
  try {
    const session = await getDshSession(destination.sessionId, destination.projectId)
    checkSession(session, destination)
    const runtime = await getDshStatus()
    await checkLiveDestination(operation, session, runtime)
    requireOriginalOwner(operation)
    if (operation.input) {
      try {
        const ticket = await submitDshGoalVoiceInput(operation.input.request, () => { requireOriginalOwner(operation); dispatched = true })
        // Keep the original receipt even if a later recording took over the screen while IPC was pending.
        await operation.input.journal.accept(ticket)
      } catch (failure) {
        operation.input.journal.transportFailed(operation.id, failure, dispatched)
        if (!dispatched) { parkGoalInput(operation); return false }
      }
      return await observeGoalInput(operation, session)
    }
    dispatched = true
    const receipt = await promptDshSession(session.id, session.projectId, clean, destination.runtimeId)
    if (!receipt?.fridayTurnId || !receipt.messageId || receipt.runtimeId !== destination.runtimeId) throw new Error("No owned independent prompt receipt returned. Inspect the original request; it was not resubmitted as goal input.")
    operation.turnId = receipt.fridayTurnId
    operation.messageId = receipt.messageId
    // Receipt metadata belongs to the operation. The frozen utterance owner never changes.
    while (!operation.cancelled) {
      const turn = await getDshPromptTurn(session.id, session.projectId, destination.runtimeId, receipt.fridayTurnId)
      checkTurn(turn, operation, receipt.fridayTurnId, receipt.messageId)
      const all = turn.callIds.length ? await getDshHostActions(session) : []
      operation.actions = all.filter(action => action.runtimeId === destination.runtimeId && turn.callIds.includes(action.callId))
      publishProgress(operation, turn, operation.actions)
      if (operation.cancelled) return false
      if (terminal.has(turn.status)) {
        const failedAction = operation.actions.some(action => ["failed", "refused", "cancelled", "interrupted"].includes(action.status))
        const say = turn.status === "completed" ? failedAction ? "The session finished, but an action needs attention. Check its result on screen." : harnessSpokenResponse(turn.response)
          : turn.status === "interrupted" ? "The session was interrupted. Check its saved actions before continuing." : "The session could not finish this instruction. The details are on screen."
        finish(operation, { say, show: turn.response || `Harness prompt ${turn.status}${turn.reason ? ` (${turn.reason})` : ""}. Inspect its saved action records before continuing.`, delivery })
        return turn.status === "completed"
      }
      await new Promise<void>(resolve => setTimeout(resolve, 400))
    }
    return false
  } catch (failure) {
    if (operation.input) {
      operation.input.journal.transportFailed(operation.id, failure, dispatched)
      parkGoalInput(operation)
    } else finish(operation, { say: "I could not confirm this Harness instruction's result. Check its original session before trying again.", show: `${String(failure)}\nOriginal voice input ${operation.id}. No goal-input fallback or automatic resend was attempted.`, delivery: { ...delivery, emotion: "calm-concerned" } })
    return false
  } finally { operation.observing = false }
}

/** Barge-in never turns the recorded destination into an ambient/global runtime stop. */
export async function cancelHarnessVoiceInstruction(owner: UtteranceOwner): Promise<void> {
  if (owner.destination?.kind !== "harness" || !owner.requestId) return
  const operation = operations.get(owner.requestId)
  if (!operation || operation.owner !== owner || !sameHarnessVoiceDestination(operation.destination, owner.destination)) return
  cancelOperationObservation(operation)
  operation.publishedReviewSignature = null
  if (operation.input) {
    operation.stopNotice = `Only this local voice observer stopped. The goal and its native actions may still be running. ${dshGoalInputStopAcceptance.available ? "Use the separate captured-goal Stop control to request stopping the entire original goal run." : "Voice Stop for this exact captured goal run is unavailable until its native and plugin paths are verified."}`
    publishGoalProgress(operation, operation.actions, true)
    if (useFriday.getState().utteranceOwner === owner) useFriday.setState(state => ({ orb: "idle", utterance: { ...state.utterance, doing: null, awaiting: null } }))
    throw new Error(operation.stopNotice)
  }
  if (useFriday.getState().utteranceOwner !== owner) return
  const session = await getDshSession(operation.destination.sessionId, operation.destination.projectId)
  checkSession(session, operation.destination)
  const runtime = await getDshStatus()
  await checkLiveDestination(operation, session, runtime)
  if (operations.get(operation.id) !== operation || useFriday.getState().utteranceOwner !== owner) throw new Error("The original stopped voice owner changed. No runtime stop was sent.")
  // An independent prompt can only stop its original still-independent runtime destination.
  await stopDsh(operation.destination.runtimeId)
}
