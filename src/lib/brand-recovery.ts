import { z } from "zod"
import { BRAND_TAG, brandDraftSchema, type BrandKit } from "./brand-kit"
import { designProfileRecoverySchema } from "./brand-design-profile"
import type { ProjectItem } from "./projects"
import { recordFingerprint } from "./workspace-record"

const recoveryKey = (projectId: string) => `friday-brand-recovery-v1:${projectId}`
const recoverySchema = z.object({
  version: z.literal(1).optional(),
  projectId: z.string().min(1).optional(),
  draft: brandDraftSchema.extend({ designProfile: designProfileRecoverySchema.optional() }),
  fingerprint: z.string().optional(),
}).strict()

export function rawBrandRecovery(projectId: string): string | null {
  return localStorage.getItem(recoveryKey(projectId))
}

/** Read the original recovery shape as well as project-bound records written by this editor. */
export function readBrandRecovery(projectId: string) {
  const raw = rawBrandRecovery(projectId)
  if (raw === null) return null
  if (new TextEncoder().encode(raw).byteLength > 900_000) throw new Error("The brand recovery is too large to open. Export it before discarding it.")
  const value = recoverySchema.parse(JSON.parse(raw))
  if ((value.projectId && value.projectId !== projectId) || (value.draft.board && value.draft.board.projectId !== projectId)) throw new Error("This recovered brand belongs to another project. Its original recovery is retained.")
  return { ...value, raw }
}

export function assertBrandRecoveryCurrent(projectId: string, expected: string | null) {
  if (rawBrandRecovery(projectId) !== expected) throw new Error("Another editor changed this brand recovery. Your edits are kept here. Export this draft, then reopen Brand kit to open the newer recovery.")
}

export function writeBrandRecovery(projectId: string, draft: BrandKit, original: ProjectItem | undefined, expected: string | null): string {
  if (original && (original.projectId !== projectId || original.tag !== BRAND_TAG || original.type !== "note")) throw new Error("This brand recovery belongs to another workspace.")
  if (draft.board && draft.board.projectId !== projectId) throw new Error("This recovered brand belongs to another project.")
  const value = recoverySchema.parse({ version: 1, projectId, draft, fingerprint: original ? recordFingerprint(original) : undefined })
  const text = JSON.stringify(value)
  if (new TextEncoder().encode(text).byteLength > 900_000) throw new Error("This brand recovery exceeds its storage limit.")
  assertBrandRecoveryCurrent(projectId, expected)
  localStorage.setItem(recoveryKey(projectId), text)
  return text
}

/** Removing a stale editor's draft must never remove a newer editor's recovery. */
export function clearBrandRecovery(projectId: string, expected: string | null): void {
  assertBrandRecoveryCurrent(projectId, expected)
  localStorage.removeItem(recoveryKey(projectId))
}
