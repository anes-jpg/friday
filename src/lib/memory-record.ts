import type { BackendFact } from "./ipc"
import type { Fact } from "./types"

export function memoryFromBackend(record: BackendFact): Fact {
  const separator = record.content.includes("—") ? "—" : ":"
  const parts = record.content.split(separator)
  return {
    id: record.id, content: record.content,
    subject: parts.length > 1 ? parts[0].trim() : "Saved fact",
    value: parts.length > 1 ? parts.slice(1).join(separator).trim() : record.content,
    tier: "semantic", confidence: record.confidence,
    source_message_id: record.source_message_id ?? "Saved context",
    created_at: new Date(record.created_at * 1000).toISOString(), pinned: record.pinned ?? false,
  }
}
