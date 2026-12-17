import { useRef, useState, type ReactNode } from "react"
import { ChevronDown, Copy, FileText } from "lucide-react"
import { useQuery } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useDailyWork, newCapture } from "@/lib/daily-work"
import { saveDurableItem, useProjects } from "@/lib/projects"
import { useFriday } from "@/lib/store"
import { invokeCommand, isDesktop } from "@/lib/ipc"
import { copySharedText } from "@/lib/capture-input"
import type { Message } from "@/lib/types"

export function AnswerActions({ message, threadId, children }: { message: Message; threadId: string; children?: ReactNode }) {
  const saveTrigger = useRef<HTMLButtonElement>(null)
  const [action, setAction] = useState<"note" | "task" | "preference" | null>(null)
  const [title, setTitle] = useState("")
  const [text, setText] = useState("")
  const [projectId, setProjectId] = useState(message.projectId || "")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [draftId, setDraftId] = useState(() => crypto.randomUUID())
  const projects = useProjects(state => state.projects)
  const runId = message.runId || (message.id.startsWith("msg-") && message.id.endsWith("-assistant") ? message.id.slice(4, -10) : undefined)
  const receipt = useQuery({ queryKey: ["answer-receipt", runId, message.pendingPlan?.id], enabled: isDesktop && Boolean(runId), queryFn: () => invokeCommand<string | null>("get_run_receipt", { runId }) })
  const begin = (kind: NonNullable<typeof action>) => { setDraftId(crypto.randomUUID()); setAction(kind); setText(kind === "preference" ? "" : message.show || message.content || message.say || ""); setTitle(""); setError(null); setSaved(false) }
  const save = async () => {
    if (!action) return
    setBusy(true); setError(null)
    try {
      const context = isDesktop ? await invokeCommand<{ sourceIds: string[]; projectId?: string | null }>("get_message_context", { messageId: message.id }) : { sourceIds: message.sourceIds || [], projectId: message.projectId }
      const origin = { threadId, messageId: message.id }
      if (action === "preference") {
        if (!isDesktop) {
          await saveDurableItem({ id: draftId, type: "note", projectId, title: `Preference: ${title || text.slice(0, 80)}`, description: text, status: "todo", origin, sourceIds: [] })
        } else { await invokeCommand("save_explicit_preference", { text, origin }); await useFriday.getState().loadFactsFromBackend() }
      } else await saveDurableItem({ id: draftId, type: action, projectId, title: title || text.split("\n")[0].replace(/^#+\s*/, "").slice(0, 120) || "Saved answer", description: text, status: "todo", origin, sourceIds: context.sourceIds, sourceLinks: context.sourceIds.flatMap(id => { const source = useDailyWork.getState().captures.find(record => record.id === id); return source?.url ? [source.url] : [] }) })
      setAction(null); setSaved(true)
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
    finally { setBusy(false) }
  }
  return <><div className="work-actions work-answer-actions" role="group" aria-label="Answer actions">
    <DropdownMenu><DropdownMenuTrigger asChild><Button ref={saveTrigger} type="button" variant="ghost" size="sm" aria-label="Save answer"><FileText aria-hidden="true" />Save<ChevronDown aria-hidden="true" /></Button></DropdownMenuTrigger><DropdownMenuContent align="start"><DropdownMenuItem onSelect={() => begin("note")}>Save as note</DropdownMenuItem><DropdownMenuItem onSelect={() => begin("task")}>Create task</DropdownMenuItem><DropdownMenuItem onSelect={() => begin("preference")}>Remember preference</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
    <Button type="button" variant="ghost" size="icon-sm" aria-label="Copy answer" title="Copy answer" onClick={() => void copySharedText(message.show || message.content || message.say || "").catch(failure => setError(String(failure)))}><Copy aria-hidden="true" /></Button>
    {children}
    {receipt.data && <Button variant="outline" size="sm" onClick={() => { void invokeCommand("undo_action", { receiptId: receipt.data }).then(() => receipt.refetch()).catch(failure => setError(String(failure))) }}>Undo file action</Button>}{saved && <span role="status">Saved</span>}
  </div>{error && !action && <p role="alert">{error}</p>}<Dialog open={Boolean(action)} onOpenChange={open => { if (!open && !busy) setAction(null) }}><DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0" onCloseAutoFocus={event => { if (saveTrigger.current?.isConnected) { event.preventDefault(); saveTrigger.current.focus() } }}><DialogHeader className="shrink-0 border-b border-[var(--control-edge)] px-6 py-4 pr-12 text-left"><DialogTitle>{action === "preference" ? "Remember an explicit preference" : `Save answer as ${action}`}</DialogTitle><DialogDescription>{action === "preference" ? "Write the preference you want FRIDAY to remember." : "Review the answer before saving. Its sources and originating message stay linked."}</DialogDescription></DialogHeader><div className="grid min-h-0 gap-4 overflow-y-auto overscroll-contain px-6 py-4"><FieldGroup><Field><FieldLabel htmlFor={`answer-title-${message.id}`}>Title</FieldLabel><Input id={`answer-title-${message.id}`} value={title} onChange={event => setTitle(event.target.value)} /></Field><Field><FieldLabel htmlFor={`answer-text-${message.id}`}>{action === "preference" ? "Your preference" : "Content"}</FieldLabel><Textarea className="max-h-64 min-h-32 resize-y overflow-y-auto" id={`answer-text-${message.id}`} rows={6} value={text} onChange={event => setText(event.target.value)} /></Field><Field><FieldLabel htmlFor={`answer-project-${message.id}`}>Project (optional)</FieldLabel><select id={`answer-project-${message.id}`} className="work-select" value={projectId} onChange={event => setProjectId(event.target.value)}><option value="">No project</option>{projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}</select></Field></FieldGroup>{error && <p role="alert">{error}</p>}</div><DialogFooter className="grid shrink-0 grid-cols-2 border-t border-[var(--control-edge)] px-6 py-4 [&_button]:min-h-11 sm:flex sm:flex-row sm:[&_button]:min-h-9"><Button variant="ghost" disabled={busy} onClick={() => setAction(null)}>Cancel</Button><Button variant="outline" disabled={busy || !text.trim()} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</Button></DialogFooter></DialogContent></Dialog></>
}
