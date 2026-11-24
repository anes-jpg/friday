import { useId, type ComponentProps } from "react"
import { File, FileText, Image, RotateCcw, X } from "lucide-react"
import { Button } from "./button"
import { cn } from "@/lib/utils"
import "@/styles/attachments.css"

export interface AttachmentItem {
  id: string
  kind?: "document" | "file" | "image" | "pdf"
  name: string
  size?: string
  status?: "error" | "ready" | "reading"
  message?: string
  url?: string
}

export interface AttachmentsProps extends ComponentProps<"ul"> {
  items: AttachmentItem[]
  onOpen?: (id: string) => void
  onRemove?: (id: string) => void
  onRetry?: (id: string) => void
  removeLabel?: (item: AttachmentItem) => string
  openLabel?: (item: AttachmentItem) => string
}

/** FRIDAY adaptation of the user's supplied Attachments source.
 * https://21st.dev/@syeddhasnainn/components/attachments
 * Local file states stay truthful; retry appears only with a real handler.
 */
export function Attachments({ className, items, onOpen, onRemove, onRetry, removeLabel, openLabel, ...props }: AttachmentsProps) {
  const labelId = useId()
  if (!items.length) return null
  return <ul aria-label="Attachments" data-slot="attachments" className={cn("friday-attachments", className)} {...props}>{items.map((item, index) => {
    const status = item.status || "ready"
    const message = item.message || (status === "reading" ? "Reading file…" : status === "error" ? "Could not read this file" : item.size || "Ready")
    const descriptionId = `${labelId}-${index}-status`
    const content = <><AttachmentPreview item={item} /><span className="friday-attachment-copy"><span className="friday-attachment-name" dir="auto">{item.name}</span><span className="friday-attachment-message" id={descriptionId} dir="auto">{message}</span></span></>
    return <li className="friday-attachment" data-status={status} aria-busy={status === "reading" || undefined} key={item.id}>
      {onOpen ? <button className="friday-attachment-open" type="button" aria-label={openLabel?.(item) || `Open ${item.name}`} aria-describedby={descriptionId} title={`${item.name}\n${message}`} onClick={() => onOpen(item.id)}>{content}</button> : <div className="friday-attachment-open">{content}</div>}
      <span className="friday-attachment-actions">
        {status === "error" && onRetry && <Button aria-label={`Retry ${item.name}`} type="button" onClick={() => onRetry(item.id)} size="icon-sm" variant="ghost"><RotateCcw size={14} /></Button>}
        {onRemove && <Button aria-label={removeLabel?.(item) || `Remove ${item.name}`} type="button" onClick={() => onRemove(item.id)} size="icon-sm" variant="ghost"><X size={14} /></Button>}
      </span>
    </li>
  })}</ul>
}

function AttachmentPreview({ item }: { item: AttachmentItem }) {
  if (item.kind === "image" && item.url) return <img alt="" className="friday-attachment-preview" height={40} src={item.url} width={40} loading="lazy" referrerPolicy="no-referrer" />
  const kind = item.kind === "pdf" || /\.pdf$/i.test(item.name) ? "pdf" : item.kind || "file"
  const Icon = kind === "image" ? Image : kind === "document" || kind === "pdf" ? FileText : File
  return <span aria-hidden="true" className="friday-attachment-preview" data-kind={kind}><Icon size={18} />{kind === "pdf" && <span>PDF</span>}</span>
}

export default Attachments
