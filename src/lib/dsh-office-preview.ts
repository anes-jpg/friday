import type { DshSession, DshStatus } from "./dsh-harness"
import type { DshHostAction, DshOfficePreview } from "./dsh-host-actions"

export const DSH_OFFICE_PREVIEW_MAX_BYTES = 16 * 1024 * 1024
const MAX_BASE64_LENGTH = Math.ceil(DSH_OFFICE_PREVIEW_MAX_BYTES / 3) * 4
const officeBinaryTypes = new Set([
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.oasis.opendocument.text",
  "application/vnd.oasis.opendocument.spreadsheet",
  "application/vnd.oasis.opendocument.presentation",
])

export interface DshOfficePreviewContent {
  snapshot: DshOfficePreview
  data: Uint8Array<ArrayBuffer>
  kind: "pdf" | "png" | "text" | "binary"
  text: string | null
}

/** Decode only the bounded native snapshot; destinations are display text, never read paths. */
export async function decodeDshOfficePreview(value: unknown): Promise<DshOfficePreviewContent> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Office preview returned no saved snapshot.")
  const row = value as Record<string, unknown>
  if (typeof row.mediaType !== "string" || !["application/pdf", "image/png", "text/plain", "text/csv"].includes(row.mediaType) && !officeBinaryTypes.has(row.mediaType)) throw new Error("Office preview returned an unsupported media type.")
  if (typeof row.bytes !== "number" || !Number.isSafeInteger(row.bytes) || row.bytes < 0 || row.bytes > DSH_OFFICE_PREVIEW_MAX_BYTES) throw new Error("Office preview exceeds the 16 MiB snapshot limit.")
  if (typeof row.base64 !== "string" || row.base64.length > MAX_BASE64_LENGTH || row.base64.length !== Math.ceil(row.bytes / 3) * 4 || /[^A-Za-z0-9+/=]/.test(row.base64)) throw new Error("Office preview contains invalid bounded base64 data.")
  if (typeof row.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(row.sha256) || typeof row.destination !== "string" || !row.destination.length || row.destination.length > 4096 || typeof row.stage !== "string" || !["prepared", "published", "undone"].includes(row.stage)) throw new Error("Office preview is missing exact snapshot evidence.")
  let binary: string
  try { binary = atob(row.base64) } catch { throw new Error("Office preview contains invalid base64 data.") }
  if (binary.length !== row.bytes || btoa(binary) !== row.base64) throw new Error("Office preview bytes do not match their encoded size.")
  const data = Uint8Array.from(binary, character => character.charCodeAt(0))
  const kind = row.mediaType === "application/pdf" ? "pdf" : row.mediaType === "image/png" ? "png" : row.mediaType === "text/plain" || row.mediaType === "text/csv" ? "text" : "binary"
  const signature = kind === "pdf" ? [37, 80, 68, 70, 45] : kind === "png" ? [137, 80, 78, 71, 13, 10, 26, 10] : kind === "binary" ? [80, 75, 3, 4] : []
  if (signature.some((byte, index) => data[index] !== byte)) throw new Error("Office preview bytes do not match their media type.")
  let text: string | null = null
  if (kind === "text") {
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(data) } catch { throw new Error("Office preview is not valid UTF-8 text.") }
  }
  const sha256 = [...new Uint8Array(await crypto.subtle.digest("SHA-256", data.buffer))].map(byte => byte.toString(16).padStart(2, "0")).join("")
  if (sha256 !== row.sha256) throw new Error("Office preview does not match its exact saved SHA-256.")
  return { snapshot: { mediaType: row.mediaType, base64: row.base64, bytes: row.bytes, sha256: row.sha256, destination: row.destination, stage: row.stage as DshOfficePreview["stage"] }, data, kind, text }
}

export function dshOfficePreviewOwner(action: DshHostAction, session: DshSession, runtime: DshStatus | undefined, undone: boolean): string {
  return JSON.stringify([session.id, session.projectId, session.sdkSessionId, session.status, session.profile, session.provider, session.model, action.id, action.sessionId, action.projectId, action.sdkSessionId, action.runtimeId, action.runId, action.plan?.id, action.plan?.status, action.status, action.updatedAt, action.result?.receipt_id, runtime?.runtimeId, undone])
}

/** Shared response guard: switching away and back cannot revive an earlier request. */
export function createDshOfficePreviewGate() {
  let owner = ""
  let generation = 0
  return {
    setOwner(next: string) { if (owner !== next) { owner = next; generation += 1 } },
    begin(next: string) { owner = next; generation += 1; return { owner, generation } },
    invalidate(previous?: string) { if (previous === undefined || previous === owner) generation += 1 },
    accepts(request: { owner: string; generation: number }) { return request.owner === owner && request.generation === generation },
  }
}
