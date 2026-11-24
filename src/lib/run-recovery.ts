import { z } from "zod"
import { invokeCommand, isDesktop } from "./ipc"

const runSchema = z.object({
  id: z.string().min(1), request_id: z.string().nullable(), thread_id: z.string().min(1),
  project_id: z.string().nullable(), provider_profile_id: z.string().nullable(),
  utterance: z.string(), status: z.string(), created_at: z.number(), updated_at: z.number(),
})
const verificationSchema = z.object({
  state: z.enum(["not_required", "matches_after", "matches_before", "unknown"]),
  message: z.string(), receiptId: z.string().nullable(), path: z.string().nullable(),
})
export const runRecoverySchema = z.object({
  run: runSchema,
  actions: z.array(z.object({
    id: z.string().min(1), tool: z.string(), args: z.record(z.unknown()), tier: z.string(), status: z.string(),
    outcome: z.unknown().nullable(), reconcileRequired: z.boolean(), startedAt: z.number().nullable(), verification: verificationSchema,
  })),
  events: z.array(z.object({
    run_id: z.string(), sequence: z.number(), timestamp: z.number(), step: z.string().nullable(),
    status: z.enum(["queued", "running", "awaiting_confirmation", "completed", "failed", "cancelled", "interrupted"]),
    detail: z.record(z.unknown()),
  })),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/), canContinue: z.boolean(),
  blockedReason: z.string().nullable(), continuationRunId: z.string().nullable(),
})
export type RunRecovery = z.infer<typeof runRecoverySchema>
export interface NativeRecoveryRequest { runId: string; expectedFingerprint: string }

function requireDesktop() {
  if (!isDesktop) throw new Error("Run recovery requires the Windows app and its saved execution journal.")
}
export async function inspectRunRecovery(runId: string): Promise<RunRecovery> {
  requireDesktop()
  return runRecoverySchema.parse(await invokeCommand<unknown>("inspect_run_recovery", { runId }))
}
export async function reconcileRunAction(recovery: RunRecovery, actionId: string): Promise<RunRecovery> {
  requireDesktop()
  if (!recovery.actions.some(action => action.id === actionId)) throw new Error("This action does not belong to the selected run.")
  return runRecoverySchema.parse(await invokeCommand<unknown>("reconcile_run_action", {
    runId: recovery.run.id, actionId, expectedFingerprint: recovery.fingerprint,
  }))
}
export function recoveryVerificationLabel(state: RunRecovery["actions"][number]["verification"]["state"]): string {
  switch (state) {
    case "matches_after": return "Matches saved result"
    case "matches_before": return "Matches state before action"
    case "unknown": return "Outcome uncertain"
    default: return "Recorded outcome"
  }
}
