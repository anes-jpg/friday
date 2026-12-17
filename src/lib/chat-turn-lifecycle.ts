import type { RunEvent } from "./workspace-native"

/** Captured by the actual dispatcher; prepared-request IDs are never run IDs. */
export interface ChatTurnOwner {
  requestId: string
  threadId: string
  projectId?: string
  providerProfileId?: string
  expectedProjectRoot?: string
}

export type ChatTurnStatus = "completed" | "failed" | "cancelled" | "awaiting_confirmation" | "interrupted"
export type ChatTurnUpdate =
  | { kind: "dispatched"; owner: ChatTurnOwner }
  | { kind: "run"; owner: ChatTurnOwner; runId: string; status: RunEvent["status"] }
  | { kind: "settled"; owner: ChatTurnOwner; runId?: string; status: ChatTurnStatus; error?: string }
export type ChatTurnObserver = (update: ChatTurnUpdate) => void
