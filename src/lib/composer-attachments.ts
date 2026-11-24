import type { AttachmentItem } from "../components/ui/attachments"
import type { Capture } from "./daily-work"
import type { ProjectItem } from "./projects"

function sourceFileKind(name: string): AttachmentItem["kind"] {
  if (/\.pdf$/i.test(name)) return "pdf"
  if (/\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i.test(name)) return "image"
  return "document"
}

/** Display only saved source records; file reading and ownership stay in their existing pipeline. */
export function composerAttachmentItems(selectedIds: string[], captures: Capture[], savedItems: ProjectItem[]): AttachmentItem[] {
  const records = new Map(captures.map(record => [record.id, record]))
  const items = new Map(savedItems.map(record => [record.id, record]))
  return selectedIds.map(id => {
    const capture = records.get(id)
    if (capture) {
      const empty = !capture.text.trim()
      return { id, name: capture.title, kind: capture.sourceKind === "file" ? sourceFileKind(capture.path || capture.title) : "document",
        status: capture.extractionError || empty ? "error" : "ready",
        message: capture.extractionError || (empty ? "No readable text. Open this source to review it." : capture.sourceKind === "file" ? "Saved file text" : capture.sourceKind === "url" ? "Saved web excerpt" : "Saved source text") }
    }
    const item = items.get(id)
    if (item) return { id, name: item.title, kind: "document", status: item.description?.trim() ? "ready" : "error", message: item.description?.trim() ? `Saved ${item.type}` : "No source text. Open this record to review it." }
    return { id, name: "Missing source", kind: "file", status: "error", message: "This saved source is no longer available." }
  })
}
