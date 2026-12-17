import { create } from "zustand"
import { dshRuntimeMatchesSession, type DshSession, type DshStatus } from "./dsh-harness"
import type { VoiceDestination } from "./voice-recording"
import type { DshPromptTurn } from "./dsh-harness"
import type { DshHostAction } from "./dsh-host-actions"
import { isCurrentDshGoalInputContext, type DshGoalInputContext, type DshGoalInputMode, type DshGoalInputSubmit, type DshGoalInputTicket } from "./dsh-goal-inputs"

export type HarnessVoiceDestination = Extract<VoiceDestination, { kind: "harness" }>
export interface HarnessGoalVoiceObservation {
  state: "checking" | "limited" | "settled" | "stopped"
  reads: number
  limit: number
  background: boolean
  notice: string | null
}

/** A deliberate voice target survives panel unmounting, without following later selection. */
export function captureHarnessVoiceDestination(session: DshSession, runtime: DshStatus | undefined, context: DshGoalInputContext | null = null, mode: DshGoalInputMode = "followup"): HarnessVoiceDestination {
  if (session.status === "archived" || !dshRuntimeMatchesSession(runtime, session) || !runtime?.runtimeId) {
    throw new Error("Start this saved session's runtime before using Harness voice.")
  }
  if (!isCurrentDshGoalInputContext(context, session, runtime) || context.kind === "blocked" || context.kind === "goal" && !context.owner) throw new Error("Refresh this session's exact goal and runtime destination before starting voice.")
  if (context.kind === "goal" && context.owner && (context.owner.runtimeId !== runtime.runtimeId || context.owner.runtimeGeneration !== context.runtimeGeneration
    || context.owner.sessionId !== session.id || context.owner.sdkSessionId !== session.sdkSessionId || context.owner.projectId !== session.projectId)) throw new Error("This goal owner does not match the exact saved session and runtime destination.")
  return freezeHarnessVoiceDestination({ kind: "harness", sessionId: session.id, sdkSessionId: session.sdkSessionId,
    projectId: session.projectId, root: session.root, runtimeId: runtime.runtimeId,
    runtimeGeneration: context.runtimeGeneration, sessionKey: context.sessionKey, providerProfileId: session.provider, model: session.model,
    ...(context.kind === "goal" && context.owner ? { goalInput: { runId: context.owner.runId, mode } } : {}) })
}

export function freezeHarnessVoiceDestination(destination: HarnessVoiceDestination): HarnessVoiceDestination {
  return Object.freeze({ ...destination, ...(destination.goalInput ? { goalInput: Object.freeze({ ...destination.goalInput }) } : {}) })
}

export function sameHarnessVoiceDestination(a: HarnessVoiceDestination, b: HarnessVoiceDestination): boolean {
  return a.sessionId === b.sessionId && a.sdkSessionId === b.sdkSessionId && a.projectId === b.projectId
    && a.root === b.root && a.runtimeId === b.runtimeId && a.runtimeGeneration === b.runtimeGeneration && a.sessionKey === b.sessionKey && a.providerProfileId === b.providerProfileId && a.model === b.model
    && a.goalInput?.runId === b.goalInput?.runId && a.goalInput?.mode === b.goalInput?.mode
}

interface HarnessWorkspace {
  selectedSessionId: string | null
  voiceTarget: { destination: HarnessVoiceDestination; name: string } | null
  voiceTurn: { requestId: string; destination: HarnessVoiceDestination; turn: DshPromptTurn | null; actions: DshHostAction[]; input?: { request: DshGoalInputSubmit; ticket: DshGoalInputTicket | null; uncertainty: string | null; stopNotice?: string; observation?: HarnessGoalVoiceObservation } } | null
  selectSession: (sessionId: string | null) => void
  setVoiceTarget: (session: DshSession, runtime: DshStatus | undefined, context?: DshGoalInputContext | null, mode?: DshGoalInputMode) => HarnessVoiceDestination
  clearVoiceTarget: () => void
}

// Runtime authority is intentionally memory-only. A restart requires a fresh explicit target.
export const useHarnessWorkspace = create<HarnessWorkspace>((set) => ({
  selectedSessionId: null,
  voiceTarget: null,
  voiceTurn: null,
  selectSession: selectedSessionId => set({ selectedSessionId }),
  setVoiceTarget: (session, runtime, context, mode) => {
    const destination = captureHarnessVoiceDestination(session, runtime, context, mode)
    set({ voiceTarget: { destination, name: session.name } })
    return destination
  },
  clearVoiceTarget: () => set({ voiceTarget: null }),
}))
