import { useEffect, useRef, useState, type ReactNode } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Button } from "../ui/button"
import { Checkbox } from "../ui/checkbox"
import { Input } from "../ui/input"
import { Textarea } from "../ui/textarea"
import { Field, FieldGroup, FieldLabel } from "../ui/field"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog"
import type { DshSession, DshSessionMessage } from "../../lib/dsh-harness"
import { isDesktop } from "../../lib/ipc"
import { useProjects } from "../../lib/projects"
import { addDshAnswerToDraft, captureDshAnswer, previewDshAnswer, sameDshAnswerOwner, saveDshAnswer,
  type DshAnswerPreview, type DshAnswerSelection } from "../../lib/dsh-result-continuity"

interface Props {
  session: DshSession
  message: DshSessionMessage
  onUseContext: (sessionId: string, projectId: string | null, text: string) => boolean | Promise<boolean>
  children?: ReactNode
}

function defaultTitle(text: string): string {
  return Array.from(text.trim().split("\n")[0].replace(/^#+\s*/, "")).slice(0, 120).join("") || "Saved Harness answer"
}

export function HarnessAnswerActions({ session, message, onUseContext, children }: Props) {
  const queryClient = useQueryClient()
  const captured = captureDshAnswer(session, message)
  const current = useRef(captured), ownerEpoch = useRef(0), generation = useRef(0), mounted = useRef(true)
  if (!sameDshAnswerOwner(current.current, captured)) { current.current = captured; ownerEpoch.current += 1; generation.current += 1 }
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current += 1 } }, [])
  const [open, setOpen] = useState(false)
  const [dialogOwner, setDialogOwner] = useState<{ selection: DshAnswerSelection; epoch: number } | null>(null)
  const [review, setReview] = useState<DshAnswerPreview | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [title, setTitle] = useState("")
  const titleTouched = useRef(false)
  const [createFollowUp, setCreateFollowUp] = useState(false)
  const [followUpTitle, setFollowUpTitle] = useState("")
  const [followUpText, setFollowUpText] = useState("")
  const [linkToSession, setLinkToSession] = useState(true)
  const [operationId, setOperationId] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ selection: DshAnswerSelection; epoch: number; text: string } | null>(null)
  const project = useProjects(state => state.projects.find(project => project.id === session.projectId))
  const visible = open && dialogOwner?.epoch === ownerEpoch.current && sameDshAnswerOwner(dialogOwner.selection, captured)
  const dirty = !review || JSON.stringify(review.selection.actionIds) !== JSON.stringify(selected)
  const id = `harness-answer-${session.id}-${message.sequence}`
  const visibleNotice = notice && notice.epoch === ownerEpoch.current && sameDshAnswerOwner(notice.selection, captured) ? notice.text : null

  function guard(selection: DshAnswerSelection, epoch: number, token: number) {
    return () => mounted.current && ownerEpoch.current === epoch && generation.current === token && sameDshAnswerOwner(current.current, selection)
  }

  function close() {
    generation.current += 1
    setOpen(false)
    setBusy(false)
  }

  async function load(selection: DshAnswerSelection, ids: string[], epoch: number, token: number) {
    const isCurrent = guard(selection, epoch, token)
    setBusy(true); setError(null)
    try {
      const value = await previewDshAnswer({ ...selection, actionIds: [...ids] }, isCurrent)
      if (!value || !isCurrent()) return
      setReview(value)
      if (!titleTouched.current) setTitle(defaultTitle(value.message.text))
      if (!value.canLink) setLinkToSession(false)
    } catch (failure) { if (isCurrent()) setError(failure instanceof Error ? failure.message : String(failure)) }
    finally { if (isCurrent()) setBusy(false) }
  }

  function begin() {
    const selection = captureDshAnswer(session, message), epoch = ownerEpoch.current
    const token = ++generation.current
    setDialogOwner({ selection, epoch }); setOpen(true); setReview(null); setSelected([])
    setTitle(""); titleTouched.current = false; setCreateFollowUp(false); setFollowUpTitle(""); setFollowUpText("")
    setLinkToSession(session.status !== "archived"); setOperationId(crypto.randomUUID()); setNotice(null)
    void load(selection, [], epoch, token)
  }

  function selectAction(actionId: string, checked: boolean) {
    generation.current += 1
    setSelected(ids => checked ? [...new Set([...ids, actionId])].sort() : ids.filter(id => id !== actionId))
    setError(null)
  }

  async function save() {
    if (!dialogOwner || !review || dirty || busy) return
    const selection = dialogOwner.selection, epoch = dialogOwner.epoch, token = ++generation.current
    const isCurrent = guard(selection, epoch, token)
    setBusy(true); setError(null)
    try {
      const saved = await saveDshAnswer(review, { operationId, title,
        followUp: createFollowUp ? { title: followUpTitle, text: followUpText } : null, linkToSession }, isCurrent)
      await queryClient.invalidateQueries({ queryKey: ["dsh-work-links", selection.sessionId, selection.projectId] })
      await queryClient.invalidateQueries({ queryKey: ["dsh-work-candidates", selection.sessionId, selection.projectId] })
      if (!saved || !isCurrent()) return
      setNotice({ selection, epoch, text: `${saved.alreadySaved ? "Already saved" : "Saved"}: answer${saved.sources.length ? ` and ${saved.sources.length} source capture${saved.sources.length === 1 ? "" : "s"}` : ""}${saved.followUp ? ", with a follow-up task" : ""}.` })
      close()
    } catch (failure) { if (isCurrent()) setError(failure instanceof Error ? failure.message : String(failure)) }
    finally { if (isCurrent()) setBusy(false) }
  }

  async function addToDraft() {
    if (!dialogOwner || !review || dirty || busy) return
    const selection = dialogOwner.selection, epoch = dialogOwner.epoch, token = ++generation.current
    const isCurrent = guard(selection, epoch, token)
    setBusy(true); setError(null)
    try {
      const added = await addDshAnswerToDraft(review, isCurrent, onUseContext)
      if (!isCurrent()) return
      if (!added) { setError("The draft could not accept this answer. Keep this review open and try again."); return }
      setNotice({ selection, epoch, text: "Recorded answer added to the draft. Review it before sending." })
      close()
    } catch (failure) { if (isCurrent()) setError(failure instanceof Error ? failure.message : String(failure)) }
    finally { if (isCurrent()) setBusy(false) }
  }

  return <>
    <div className="work-actions work-answer-actions" role="group" aria-label="Answer actions"><Button type="button" variant="ghost" size="sm" disabled={!isDesktop} onClick={begin}>Save or reuse answer</Button>{children}{visibleNotice && <span className="text-xs" role="status">{visibleNotice}</span>}</div>
    <Dialog open={Boolean(visible)} onOpenChange={value => { if (!value) close() }}><DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
      <DialogHeader className="shrink-0 border-b border-[var(--control-edge)] px-6 py-4 pr-12 text-left">
        <DialogTitle>Save or reuse this recorded answer</DialogTitle>
        <DialogDescription>Save a capture, create a follow-up, or add this answer to your draft.</DialogDescription>
      </DialogHeader>
      <div data-slot="answer-review-body" role="region" aria-label="Recorded answer review" tabIndex={0} className="grid min-h-0 gap-4 overflow-y-auto overscroll-contain px-6 py-4">
        <p className="text-xs text-[hsl(var(--muted))]">Saved under {captured.projectId ? project?.name || "this session’s captured project" : "Personal work"}. Session: {session.name}</p>
        <p className="text-xs">The answer comes from this session’s saved message. Selected research receipts are supporting session evidence; their selection does not prove they informed the answer. Saving creates captures and an optional task.</p>
        {!review && <p className="text-xs" role="status">{busy ? "Reading the saved answer and research receipts…" : "The saved answer has not been reviewed."}</p>}
        {review && <>
          <section className="grid gap-1"><h3 className="text-xs font-semibold">Recorded answer</h3><pre tabIndex={0} aria-label="Recorded answer text" className="m-0 max-h-64 overflow-y-auto whitespace-pre-wrap break-words rounded-2xl border border-[var(--control-edge)] bg-[var(--content-plate)] p-3 font-sans text-xs">{review.message.text}</pre>{review.message.truncated && <p className="text-xs">The native message was recorded as a shortened excerpt. Saving retains that excerpt and its truncation flag.</p>}</section>
          <fieldset className="grid min-w-0 gap-2"><legend className="mb-2 text-xs font-semibold">Select recorded research receipts (optional, up to six)</legend>
            {review.candidates.length === 0 && <p className="text-xs text-[hsl(var(--muted))]">No admissible recorded research excerpts are available in the bounded recent receipt list.</p>}
            {review.candidates.map(candidate => <label key={candidate.action.id} className="flex items-start gap-2 text-xs"><Checkbox checked={selected.includes(candidate.action.id)} disabled={busy || (!selected.includes(candidate.action.id) && selected.length >= 6)} onCheckedChange={value => selectAction(candidate.action.id, value === true)} /><span className="min-w-0 break-words">{candidate.action.tool} · {candidate.sourceCount} source excerpt{candidate.sourceCount === 1 ? "" : "s"}{candidate.sourcesLimited ? " (more omitted)" : ""}<br /><span className="font-mono">{candidate.action.id}</span><br />{new Date(candidate.action.completedAt).toLocaleString()}</span></label>)}
            {selected.filter(actionId => !review.candidates.some(candidate => candidate.action.id === actionId)).map(actionId => <label key={actionId} className="flex items-start gap-2 break-words text-xs"><Checkbox checked disabled={busy} onCheckedChange={() => selectAction(actionId, false)} /><span>Selected recorded receipt: {actionId}</span></label>)}
            {review.candidatesLimited && <p className="text-xs">Only a bounded recent list is shown. Omitted receipts are not inferred or selected.</p>}
          </fieldset>
          {dirty && <p className="text-xs" role="status">Selection changed. Review selected sources before saving or adding context.</p>}
        </>}
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => { if (dialogOwner) void load(dialogOwner.selection, selected, dialogOwner.epoch, ++generation.current) }}>{busy ? "Reading…" : review ? "Review selected sources" : "Retry reading saved answer"}</Button>
        {review && <>
          {review.sources.length > 0 && <section className="grid min-w-0 gap-2"><h3 className="text-xs font-semibold">Reviewed source excerpts</h3>{review.sources.map((source, index) => <details key={`${source.actionId}:${source.url}:${index}`} className="min-w-0 rounded-2xl border border-[var(--control-edge)] bg-[var(--content-plate)] p-3 text-xs">
            <summary className="cursor-pointer"><span className="line-clamp-2 break-words font-medium">{source.title}</span><span>{source.kind === "search" ? "Search snippet" : "Captured page excerpt"}{source.partial ? " · Partial capture" : ""}</span></summary>
            <p className="mt-3 break-words font-medium">{source.title}</p><p className="break-all">{source.url}</p><p className="whitespace-pre-wrap break-words">{source.excerpt}</p>{source.excerptTruncated && <p>Excerpt shortened to the source capture limit.</p>}<p className="break-all font-mono">Receipt: {source.actionId}</p>
          </details>)}</section>}
          {review.origin.sourcesLimited && <p className="text-xs">Some source excerpts were omitted by the six-source bound. All selected receipt identities and this omission flag stay with the saved answer.</p>}
          <details className="min-w-0 text-xs"><summary className="cursor-pointer">Recorded identities and source relationship</summary><pre tabIndex={0} aria-label="Recorded source identities" className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words">{JSON.stringify(review.origin, null, 2)}</pre></details>
        </>}
        <FieldGroup><Field><FieldLabel htmlFor={`${id}-title`}>Saved answer title</FieldLabel><Input id={`${id}-title`} maxLength={240} disabled={busy} value={title} onChange={event => { titleTouched.current = true; setTitle(event.target.value) }} /></Field>
          <label className="flex items-center gap-2 text-xs"><Checkbox checked={createFollowUp} disabled={busy} onCheckedChange={value => setCreateFollowUp(value === true)} />Create a follow-up task in the captured workspace</label>
          {createFollowUp && <><Field><FieldLabel htmlFor={`${id}-follow-up-title`}>Follow-up title</FieldLabel><Input id={`${id}-follow-up-title`} maxLength={240} disabled={busy} value={followUpTitle} onChange={event => setFollowUpTitle(event.target.value)} /></Field><Field><FieldLabel htmlFor={`${id}-follow-up-text`}>Follow-up details</FieldLabel><Textarea id={`${id}-follow-up-text`} rows={4} maxLength={20_000} disabled={busy} value={followUpText} onChange={event => setFollowUpText(event.target.value)} /></Field></>}
          <label className="flex items-center gap-2 text-xs"><Checkbox checked={linkToSession} disabled={busy || !review?.canLink} onCheckedChange={value => setLinkToSession(value === true)} />Link the saved answer and optional task to this conversation</label>
          {review && !review.canLink && <p className="text-xs">This conversation is archived. You can save its recorded answer without new conversation links.</p>}
        </FieldGroup>
        {review?.draftContextIssue && <p className="text-xs">{review.draftContextIssue}</p>}
        {error && <p className="dsh-error text-xs" role="alert">{error}</p>}
      </div>
      <DialogFooter className="grid shrink-0 grid-cols-2 border-t border-[var(--control-edge)] px-6 py-4 [&_button]:min-h-11 sm:flex sm:flex-row sm:[&_button]:min-h-9">
        <Button type="button" variant="ghost" onClick={close}>Close</Button>
        <Button type="button" variant="outline" disabled={busy || dirty || !review?.draftContext || !review.canLink || session.status === "archived"} onClick={() => void addToDraft()}>Add answer to draft</Button>
        <Button type="button" className="col-span-2" disabled={busy || dirty || !title.trim() || (createFollowUp && !followUpTitle.trim())} onClick={() => void save()}>{busy ? "Working…" : createFollowUp ? "Save answer and task" : "Save answer"}</Button>
      </DialogFooter>
    </DialogContent></Dialog>
  </>
}
