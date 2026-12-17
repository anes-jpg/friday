import type { DshSession, DshStatus } from "../../src/lib/dsh-harness"
import { dshGoalSessionIdentity, dshGoalViewIdentity } from "../../src/lib/dsh-goals"
import { dshGoalInputTextHash, type DshGoalInputContext, type DshGoalInputOwner, type DshGoalInputProgress, type DshGoalInputTicket } from "../../src/lib/dsh-goal-inputs"

export const inputId = "f25841e9-5998-4619-9dbe-88280a050ec1"
export const anotherInputId = "76906f91-194a-4c99-a724-e2e1a27e2fc8"
export const inputText = "Please review the outline."
export const inputSession: DshSession = { id: "session-a", sdkSessionId: "sdk-a", projectId: "project-a", root: "C:/original", profile: "sdk", provider: "provider-a", providerFingerprint: "fixture-route", model: "exact-model", name: "Original work", status: "running", createdAt: 1, updatedAt: 1, revision: 1 }
export const inputRuntime: DshStatus = { runtimeId: "runtime-a", providerId: "provider-a", model: "exact-model", running: true, initialized: true, profile: "sdk", cwd: "C:/original", pendingRequests: 0, diagnostics: [], eventCount: 0 }
export const inputOwner: DshGoalInputOwner = Object.freeze({ runtimeId: "runtime-a", runtimeGeneration: "generation-a", sessionId: "session-a", sdkSessionId: "sdk-a", projectId: "project-a", runId: "goal-run-a" })
export function inputContext(kind: "goal" | "independent" | "blocked" = "goal", session = inputSession, runtime = inputRuntime): DshGoalInputContext {
  return { sessionKey: dshGoalSessionIdentity(session), viewKey: dshGoalViewIdentity(session, runtime), capturedAt: Date.now(), runtimeId: runtime.runtimeId ?? "", runtimeGeneration: "generation-a", kind, owner: kind === "goal" ? { ...inputOwner, runtimeId: runtime.runtimeId ?? "", sessionId: session.id, sdkSessionId: session.sdkSessionId, projectId: session.projectId } : null, reason: "Fixture captured destination." }
}
export function inputProgress(overrides: Partial<DshGoalInputProgress> = {}): DshGoalInputProgress {
  return { association: "exact", batchTicketIds: [inputId], batchMessageIds: ["message-a"], turn: 7, firstStep: 3, throughStep: 5, closedAtStep: null, segmentClosed: false, responseText: "The exact input response.", responseTruncated: false, calls: [], actionIds: [], unconfirmedReason: null, ...overrides }
}
export async function inputTicket(overrides: Partial<DshGoalInputTicket> = {}, text = inputText): Promise<DshGoalInputTicket> {
  return { ...inputOwner, ticketId: inputId, laneId: "input-lane-a", requestedMode: "followup", origin: { kind: "desktop" }, contentSha256: await dshGoalInputTextHash(text), state: "saved", messageId: null, actualFrame: null, delivered: false, inserted: false, accepted: false, turnEnded: false, senderClosed: false, uncertainty: {}, progress: null, ...overrides }
}
export function admittedInput(overrides: Partial<DshGoalInputTicket> = {}) {
  return inputTicket({ state: "used", messageId: "message-a", actualFrame: { turn: 7, step: 3 }, delivered: true, inserted: true, accepted: true, ...overrides })
}
