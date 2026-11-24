import { useEffect, useId, useRef, useState } from "react"
import { ArrowUpRight, Check, Circle, Copy, Download, FileText, Mail, Plus, Save } from "lucide-react"
import { useAnimate } from "motion/react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { WorkspaceCard, WorkspaceCardContent, WorkspaceCardHeader } from "@/components/workbench/WorkspaceCard"
import { useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation"
import { copySharedText } from "@/lib/capture-input"
import { useProjects, type ProjectItem, type WorkspaceProject } from "@/lib/projects"
import { EMAIL_DRAFT_TAG, clearEmailRecovery, downloadEmailBlob, downloadEmailDraft, emailDraftContent, emailDraftFilename, emailDraftText,
  emailRecordFingerprint, emailRefinementRequest, emptyEmailDraft, rawEmailRecovery, readEmailRecovery, saveEmailDraft, writeEmailRecovery, type EmailDraft } from "@/lib/email-draft"
import "@/styles/email-composer.css"

export interface EmailComposerProps {
  project: WorkspaceProject
  initialItemId?: string
  onPrepare?: (request: string, sourceIds: string[], projectId: string) => void
}
interface Editor { draft: EmailDraft; original?: ProjectItem; dirty: boolean; blocked: boolean; error: string }
function initialEditor(projectId: string, initialItemId?: string): Editor {
  try {
    const recovery = readEmailRecovery(projectId)
    if (recovery) {
      const original = useProjects.getState().items.find(item => item.id === recovery.originalId && item.projectId === projectId && item.tag === EMAIL_DRAFT_TAG && item.type === "note")
      const stale = Boolean(recovery.originalId && (!original || emailRecordFingerprint(original) !== recovery.originalFingerprint))
      return { draft: recovery.draft, original: stale ? undefined : original, dirty: true, blocked: false,
        error: stale ? "The saved email changed or was removed. Your recovered text is retained; save it as a new email or open a saved draft." : "" }
    }
    const original = initialItemId ? useProjects.getState().items.find(item => item.id === initialItemId && item.projectId === projectId && item.tag === EMAIL_DRAFT_TAG && item.type === "note") : undefined
    if (initialItemId && !original) return { draft: emptyEmailDraft(), dirty: false, blocked: false, error: "This email is no longer available in its originating project." }
    return { draft: original ? emailDraftContent(original) : emptyEmailDraft(), original, dirty: false, blocked: false, error: "" }
  } catch (failure) {
    return { draft: emptyEmailDraft(), dirty: false, blocked: true, error: `Saved email recovery could not be opened. Its original bytes are retained. ${failure instanceof Error ? failure.message : String(failure)}` }
  }
}
/** Watermelon Bento 1 + Compose Email Card hierarchy, backed by real local drafts. */
export function EmailComposer({ project, initialItemId, onPrepare }: EmailComposerProps) {
  const id = useId(), projects = useProjects()
  const [scope, animate] = useAnimate<HTMLElement>()
  const { reduced } = useWorkspaceMotion()
  const [editor, setEditor] = useState<Editor>(() => initialEditor(project.id, initialItemId))
  const [notice, setNotice] = useState("")
  const [busy, setBusy] = useState(false)
  const [replacement, setReplacement] = useState<{ item?: ProjectItem; discardRecovery?: boolean; recovery?: boolean } | null>(null)
  const [query, setQuery] = useState("")
  const alive = useRef(true), running = useRef(false), generation = useRef(0), currentProject = useRef(project.id), appliedItem = useRef<string | undefined>(editor.dirty || editor.blocked ? undefined : initialItemId)
  const recoveryVersion = useRef<string | null>((() => { try { return rawEmailRecovery(project.id) } catch { return null } })())
  if (currentProject.current !== project.id) { currentProject.current = project.id; generation.current++ }
  const saved = projects.items.filter(item => item.projectId === project.id && item.type === "note" && item.tag === EMAIL_DRAFT_TAG)
  const available = projects.ready && !projects.loadError && projects.projects.some(value => value.id === project.id)
  const currentOriginal = editor.original ? saved.find(item => item.id === editor.original?.id) : undefined
  const conflict = Boolean(editor.original && (!currentOriginal || emailRecordFingerprint(currentOriginal) !== emailRecordFingerprint(editor.original)))
  const changedRecovery = (() => { try { return rawEmailRecovery(project.id) !== recoveryVersion.current } catch { return false } })()
  const disabled = busy || editor.blocked || !available
  const essentials = [
    { label: "Sender", complete: Boolean(editor.draft.from.trim()) },
    { label: "Recipient", complete: Boolean([editor.draft.to, editor.draft.cc, editor.draft.bcc].some(value => value.trim())) },
    { label: "Subject", complete: Boolean(editor.draft.subject.trim()) },
    { label: "Message", complete: Boolean(editor.draft.body.trim()) },
  ]
  const completed = essentials.filter(item => item.complete).length
  const words = editor.draft.body.trim() ? editor.draft.body.trim().split(/\s+/u).length : 0
  const viewKey = `${project.id}:${editor.original?.id ?? "new"}:${generation.current}`
  useEffect(() => {
    if (!scope.current) return
    const controls = animate(".email-message-title", { opacity: reduced ? 1 : [0, 1], transform: reduced ? "none" : ["translateY(8px)", "translateY(0)"] },
      { duration: reduced ? 0 : .18, ease: [.22, 1, .36, 1] })
    return () => controls.stop()
  }, [animate, reduced, viewKey])
  useEffect(() => { alive.current = true; return () => { alive.current = false; generation.current++ } }, [])
  useEffect(() => {
    if (appliedItem.current === initialItemId) return
    appliedItem.current = initialItemId
    if (!initialItemId) return
    if (editor.original?.id === initialItemId && editor.original.projectId === project.id) return
    const item = useProjects.getState().items.find(value => value.id === initialItemId && value.projectId === project.id && value.type === "note" && value.tag === EMAIL_DRAFT_TAG)
    if (!item) { setEditor(state => ({ ...state, error: "This email is no longer available in its originating project." })); return }
    setReplacement({ item })
  }, [initialItemId, project.id, editor.original])
  useEffect(() => {
    if (!editor.dirty && !editor.blocked) return
    const warn = (event: BeforeUnloadEvent) => { if (editor.blocked || editor.error) { event.preventDefault(); event.returnValue = "" } }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [editor.dirty, editor.blocked, editor.error])
  const report = (failure: unknown) => setEditor(state => ({ ...state, error: failure instanceof Error ? failure.message : String(failure) }))
  const edit = (patch: Partial<EmailDraft>) => {
    if (disabled) return
    const next = { ...editor.draft, ...patch }
    try { recoveryVersion.current = writeEmailRecovery(project.id, next, editor.original, recoveryVersion.current); setEditor({ ...editor, draft: next, dirty: true, error: "" }); setNotice("") }
    catch (failure) { setEditor({ ...editor, draft: next, dirty: true, error: `Your edits are kept here, but recovery could not be saved: ${failure instanceof Error ? failure.message : String(failure)}` }) }
  }
  const replace = (item?: ProjectItem, discardRecovery = false, recovery = false) => {
    if (busy) return
    try {
      if (recovery) {
        const restored = initialEditor(project.id, initialItemId)
        recoveryVersion.current = rawEmailRecovery(project.id)
        generation.current++; setEditor(restored); setNotice(""); setReplacement(null); return
      }
      const workspace = useProjects.getState()
      if (!workspace.ready || workspace.loadError || !workspace.projects.some(value => value.id === project.id)) throw new Error(workspace.loadError || "The originating project is no longer available. Your draft is retained.")
      const latest = item ? workspace.items.find(value => value.id === item.id && value.projectId === project.id && value.tag === EMAIL_DRAFT_TAG && value.type === "note") : undefined
      if (item && !latest) throw new Error("This email is no longer available in its originating project. Your draft and recovery are retained.")
      const draft = latest ? emailDraftContent(latest) : emptyEmailDraft()
      if (editor.dirty || editor.blocked || discardRecovery) clearEmailRecovery(project.id, recoveryVersion.current)
      recoveryVersion.current = null
      generation.current++
      setEditor({ draft, original: latest, dirty: false, blocked: false, error: "" }); setNotice(""); setReplacement(null)
    } catch (failure) { report(failure); setReplacement(null) }
  }
  const choose = (item?: ProjectItem) => {
    if (editor.dirty || editor.blocked) setReplacement({ item })
    else replace(item)
  }
  const save = async (asNew = false) => {
    if (running.current || disabled || (conflict && !asNew)) return
    const origin = { projectId: project.id, generation: generation.current }, snapshot = editor
    const owns = () => alive.current && generation.current === origin.generation && currentProject.current === origin.projectId
    running.current = true; setBusy(true); setNotice("")
    try {
      const raw = recoveryVersion.current
      if (rawEmailRecovery(origin.projectId) !== raw) throw new Error("Another editor changed this email recovery. Your draft is retained here.")
      const item = await saveEmailDraft(origin.projectId, snapshot.draft, asNew ? undefined : snapshot.original)
      try { clearEmailRecovery(origin.projectId, raw) }
      catch (failure) { if (owns()) setEditor({ draft: emailDraftContent(item), original: item, dirty: false, blocked: true, error: `The email was saved. ${failure instanceof Error ? failure.message : String(failure)}` }); return }
      if (!owns()) return
      recoveryVersion.current = null
      setEditor({ draft: emailDraftContent(item), original: item, dirty: false, blocked: false, error: "" }); setNotice("Email draft saved on this device.")
    } catch (failure) { if (owns()) report(failure) }
    finally { running.current = false; if (alive.current) setBusy(false) }
  }
  const copy = async () => {
    if (running.current || disabled) return
    const version = generation.current
    running.current = true; setBusy(true); setNotice("")
    try { await copySharedText(emailDraftText(editor.draft)); if (alive.current && generation.current === version) setNotice("Email draft copied as plain text.") }
    catch (failure) { if (alive.current && generation.current === version) report(failure) }
    finally { running.current = false; if (alive.current) setBusy(false) }
  }
  const download = () => {
    try { downloadEmailDraft(editor.draft); setNotice("Email file export requested. Open the file in your email app to review it."); setEditor(state => ({ ...state, error: "" })) }
    catch (failure) { report(failure) }
  }
  const refine = () => {
    if (!onPrepare || disabled || !editor.draft.body.trim()) return
    try { onPrepare(emailRefinementRequest(editor.draft, project), [], project.id); setNotice("Refinement request prepared for review. This draft is retained.") }
    catch (failure) { report(failure) }
  }
  const field = (key: "from" | "to" | "cc" | "bcc" | "subject", label: string, maximum: number, description?: string) => <Field>
    <FieldLabel htmlFor={`${id}-${key}`}>{label}</FieldLabel>
    <Input id={`${id}-${key}`} value={editor.draft[key]} maxLength={maximum} disabled={disabled} dir={key === "subject" ? "auto" : "ltr"}
      type={key === "from" ? "email" : "text"} inputMode={key === "subject" ? "text" : "email"} autoComplete="off" onChange={event => edit({ [key]: event.target.value })} />
    {description && <FieldDescription>{description}</FieldDescription>}
  </Field>
  return <section ref={scope} className="email-composer" data-reduced={reduced} aria-busy={busy} aria-label="Project email composer">
    <header className="email-heading"><div><span className="instrument-label">Email / {project.name}</span><h2>Compose email</h2><p>A clear message. The right people. Everything kept with your project.</p></div><Button variant="outline" disabled={busy || !available} onClick={() => choose()}><Plus data-icon="inline-start" />New email</Button></header>
    {(projects.loadError || changedRecovery || editor.blocked || conflict || editor.error) && <div className="email-recovery-panel">
      {projects.loadError && <p role="alert" className="email-error">{projects.loadError}</p>}
      {changedRecovery && <div className="email-actions"><Button variant="outline" disabled={busy} onClick={() => setReplacement({ recovery: true })}>Open latest recovery</Button></div>}
      {editor.blocked && <div className="email-actions"><Button variant="outline" onClick={() => { try { downloadEmailBlob(new Blob([rawEmailRecovery(project.id) ?? ""], { type: "application/json" }), "email-recovery.json") } catch (failure) { report(failure) } }}>Export recovery</Button><Button variant="outline" disabled={busy} onClick={() => setReplacement({ discardRecovery: true })}>Discard recovery</Button></div>}
      {conflict && <p role="alert" className="email-error">This email changed elsewhere. Your edits are retained; save as a new email or open the latest saved draft.</p>}
      {editor.error && <p role="alert" className="email-error">{editor.error}</p>}
    </div>}
    <div className="email-bento-grid">
      <WorkspaceCard className="email-envelope-card"><WorkspaceCardHeader><div className="email-card-heading"><span className="email-card-icon"><Mail size={18} aria-hidden="true" /></span><div><span className="email-eyebrow">01 / Envelope</span><h3>Who’s it for?</h3></div></div></WorkspaceCardHeader><WorkspaceCardContent>
        <div className="email-envelope"><FieldGroup>
          {field("from", "From", 320, "Your sender address for the exported file.")}
          {field("to", "To", 4000, "Separate addresses with commas.")}
          <div className="email-recipient-pair">{field("cc", "Cc", 4000)}{field("bcc", "Bcc", 4000)}</div>
        </FieldGroup></div>
        <p className="email-caption">No account connection. Bcc stays in your private draft, copied text and email file.</p>
      </WorkspaceCardContent></WorkspaceCard>
      <WorkspaceCard className="email-editor email-message-card"><WorkspaceCardHeader><div className="email-message-title"><span className="email-eyebrow">02 / Message</span><h3>Make your point.</h3></div><span className="email-draft-state" data-working={busy}>{busy && <span className="email-working-dot" aria-hidden="true" />}{busy ? "Working" : editor.dirty ? "Unsaved edits" : editor.original ? "Saved draft" : "Local draft"}</span></WorkspaceCardHeader><WorkspaceCardContent>
        {field("subject", "Subject", 320)}
        <Field className="email-body-field"><div className="email-body-heading"><FieldLabel htmlFor={`${id}-body`}>Message</FieldLabel><span className="email-word-count">{words} {words === 1 ? "word" : "words"}</span></div><Textarea id={`${id}-body`} rows={16} maxLength={50000} disabled={disabled} value={editor.draft.body} dir="auto" placeholder="Start with why you’re writing. Finish with what happens next." onChange={event => edit({ body: event.target.value })} /><FieldDescription>Plain text, ready for your own voice.</FieldDescription></Field>
        <div className="email-save-row"><p className="email-caption">{editor.original ? "This draft belongs to this project." : "Keep the first version. You can refine it later."}</p><Button variant="primary" disabled={disabled || conflict || (!editor.dirty && Boolean(editor.original))} onClick={() => void save()}><Save data-icon="inline-start" />Save draft</Button></div>
        {(conflict || (editor.dirty && !editor.original && editor.error)) && <Button variant="outline" disabled={disabled} onClick={() => void save(true)}>Save as new email</Button>}
      </WorkspaceCardContent></WorkspaceCard>
      <WorkspaceCard className="email-insight-card"><WorkspaceCardHeader><span className="email-eyebrow">At a glance</span><div className="email-essentials-heading"><h3>Draft essentials</h3><span className="email-essentials-count">{completed}<small> / 4</small></span></div></WorkspaceCardHeader><WorkspaceCardContent>
        <div className="email-readiness-meter" role="meter" aria-label="Draft essentials" aria-valuemin={0} aria-valuemax={4} aria-valuenow={completed} aria-valuetext={`${completed} of 4 essentials filled`}>
          {essentials.map(item => <span key={item.label} className="email-readiness-segment" data-complete={item.complete}><span className="email-readiness-fill" /></span>)}
        </div>
        <ul className="email-readiness-list">{essentials.map(item => <li key={item.label} className="email-readiness-check" data-complete={item.complete}>{item.complete ? <Check size={14} aria-hidden="true" /> : <Circle size={14} aria-hidden="true" />}<span>{item.label}</span><small>{item.complete ? "Added" : "Still empty"}</small></li>)}</ul>
        <p className="email-caption">Save at any stage. Address format is checked when you export.</p>
      </WorkspaceCardContent></WorkspaceCard>
      <WorkspaceCard className="email-output-card"><WorkspaceCardHeader><div><span className="email-eyebrow">03 / Next move</span><h3>Put your draft to work.</h3></div></WorkspaceCardHeader><WorkspaceCardContent>
        <div className="email-output-tools"><div className="email-output-group"><span className="email-output-label">Take it with you</span><div className="email-actions"><Button variant="outline" disabled={disabled || !editor.draft.body} onClick={() => void copy()}><Copy data-icon="inline-start" />Copy draft</Button><Button variant="outline" disabled={disabled || !editor.draft.body} onClick={download}><Download data-icon="inline-start" />Download email file</Button></div><p className="email-caption">Review the exported file in your email app before sending.</p></div>{onPrepare && <div className="email-output-group email-refine-group"><span className="email-output-label">Find a sharper version</span><Button variant="outline" disabled={disabled || !editor.draft.body.trim()} onClick={refine}>Refine with FRIDAY<ArrowUpRight data-icon="inline-end" /></Button><p className="email-caption">Prepare a request for your review.</p></div>}</div>
        {notice && <p key={notice} role="status" className="email-notice"><Check size={16} aria-hidden="true" />{notice}</p>}
      </WorkspaceCardContent></WorkspaceCard>
      <WorkspaceCard className="email-list"><WorkspaceCardHeader><div><span className="email-eyebrow">Project shelf</span><h3>Saved drafts</h3></div><span className="email-shelf-count">{saved.length}</span></WorkspaceCardHeader><WorkspaceCardContent>
        <Input aria-label="Search email drafts" value={query} onChange={event => setQuery(event.target.value)} placeholder="Find a subject…" />
        <ul>{saved.filter(item => `${item.title} ${item.description ?? ""}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map(item => <li key={item.id}><button type="button" aria-pressed={editor.original?.id === item.id} disabled={busy || editor.blocked} onClick={() => choose(item)}><FileText size={16} aria-hidden="true" /><span><strong dir="auto">{item.title}</strong><small>{(() => { try { const draft = emailDraftContent(item); return draft.to || draft.cc || draft.bcc || "Recipient not set" } catch { return "Needs recovery" } })()}</small></span><ArrowUpRight size={16} aria-hidden="true" /></button></li>)}</ul>
        {!saved.length && <div className="email-shelf-empty"><FileText size={20} aria-hidden="true" /><p>Your next good message starts here.<small>Saved drafts stay on this device.</small></p></div>}
        {saved.length > 0 && !saved.some(item => `${item.title} ${item.description ?? ""}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())) && <p className="email-caption">No drafts match this search.</p>}
      </WorkspaceCardContent></WorkspaceCard>
    </div>
    <Dialog open={Boolean(replacement)} onOpenChange={open => { if (!open) setReplacement(null) }}><DialogContent className="email-dialog"><DialogHeader><DialogTitle>{replacement?.discardRecovery ? "Discard email recovery?" : "Discard these draft edits?"}</DialogTitle><DialogDescription>The saved email is kept. Your current unsaved text will be replaced when you continue. Copy or export it first if you want to keep it.</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" onClick={() => setReplacement(null)}>Keep editing</Button><Button onClick={() => replace(replacement?.item, replacement?.discardRecovery, replacement?.recovery)}>Discard and continue</Button></DialogFooter></DialogContent></Dialog>
  </section>
}
