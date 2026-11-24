import { useEffect, useRef, useState } from "react"
import { CalendarDays, Film, Plus, Save, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { WorkspaceCard, WorkspaceCardContent, WorkspaceCardHeader } from "@/components/workbench/WorkspaceCard"
import { useProjects, type ProjectItem, type WorkspaceProject } from "@/lib/projects"
import { CREATOR_TAG, clearCreatorRecovery, creatorContent, creatorDraft, creatorRecordFingerprint, creatorScriptPrompt, emptyCreatorDraft, openCreatorVideo, readCreatorRecovery, recentCreatorAnswers, saveCreatorPlan, writeCreatorRecovery, type CreatorDraft } from "@/lib/creator-pipeline"
import "@/styles/creator-pipeline.css"

interface Props { project: WorkspaceProject; onPrepare: (request: string, sourceId: string) => void; onOpenStudio: () => void }
export function CreatorPipeline(props: Props) { return <CreatorEditor key={props.project.id} {...props} /> }

function CreatorEditor({ project, onPrepare, onOpenStudio }: Props) {
  const items = useProjects(state => state.items)
  const loadError = useProjects(state => state.loadError)
  const [initial] = useState(() => {
    try {
      const recovery = readCreatorRecovery(project.id)
      const original = recovery?.originalId ? useProjects.getState().items.find(item => item.id === recovery.originalId && item.projectId === project.id) : undefined
      const conflict = Boolean(recovery?.originalId && (!original || creatorRecordFingerprint(original) !== recovery.originalFingerprint))
      return { draft: recovery?.draft || emptyCreatorDraft(), original, dirty: Boolean(recovery), blocked: conflict, notice: conflict ? "The saved plan changed after this draft was recovered. Keep a copy of your text, then reopen the saved plan." : recovery ? "Recovered your unfinished content plan." : "" }
    } catch { return { draft: emptyCreatorDraft(), original: undefined, dirty: false, blocked: true, notice: "The recovery draft could not be read. Its original data is retained." } }
  })
  const [draft, setDraft] = useState<CreatorDraft>(initial.draft)
  const [original, setOriginal] = useState<ProjectItem | undefined>(initial.original)
  const [dirty, setDirty] = useState(initial.dirty)
  const [blocked, setBlocked] = useState(initial.blocked)
  const [notice, setNotice] = useState(initial.notice)
  const [busy, setBusy] = useState(false)
  const [choice, setChoice] = useState<{ item?: ProjectItem } | null>(null)
  const [answers, setAnswers] = useState<ReturnType<typeof recentCreatorAnswers>>([])
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const records = items.filter(item => item.projectId === project.id && item.tag === CREATOR_TAG).sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999") || a.title.localeCompare(b.title))
  const patch = (update: Partial<CreatorDraft>) => {
    const next = { ...draft, ...update }
    setDraft(next); setDirty(true)
    if (blocked) return
    try { writeCreatorRecovery(project.id, next, original); setNotice("") } catch { setNotice("Recovery storage is full. Keep this panel open and save your plan before leaving.") }
  }
  const load = (item?: ProjectItem) => {
    try {
      const next = item ? creatorDraft(item) : emptyCreatorDraft()
      clearCreatorRecovery(project.id); setDraft(next); setOriginal(item); setDirty(false); setBlocked(false); setNotice(""); setChoice(null); setAnswers([])
    } catch (error) { setNotice(String(error)); setChoice(null) }
  }
  const choose = (item?: ProjectItem) => { if (dirty || blocked) setChoice({ item }); else load(item) }
  const save = async (next = draft) => {
    const item = await saveCreatorPlan(project.id, next, original)
    if (alive.current) {
      setOriginal(item); setDraft(creatorDraft(item)); setDirty(false); setNotice("Content plan saved in this project.")
      try { clearCreatorRecovery(project.id) } catch { setNotice("Plan saved. Recovery storage could not be cleared.") }
    }
    return item
  }
  const perform = async (action: () => Promise<void>) => {
    if (busy || blocked) return
    setBusy(true); setNotice("")
    try { await action() } catch (error) { if (alive.current) setNotice(error instanceof Error ? error.message : String(error)) }
    finally { if (alive.current) setBusy(false) }
  }
  return <section className="creator-pipeline" aria-label="Creator pipeline">
    <header className="creator-heading"><div><span className="instrument-label">From brief to publish-ready files</span><h3>Creator pipeline</h3><p>Save the idea and script, edit its clip in Studio, then plan a publishing date. Publishing remains your action.</p></div><Button variant="outline" onClick={() => choose()} disabled={busy}><Plus />New plan</Button></header>
    {notice && <p className="creator-notice" role="status">{notice}</p>}
    {loadError && <p className="creator-notice" role="alert">{loadError}</p>}
    {choice && <div className="creator-notice"><p>Keep editing this recovered draft, or discard its unsaved edits and {choice.item ? "open the selected plan" : "start a new plan"}.</p><div className="creator-actions"><Button variant="outline" onClick={() => setChoice(null)}>Keep editing</Button><Button variant="ghost" onClick={() => load(choice.item)}>Discard draft and continue</Button></div></div>}
    <div className="creator-columns"><WorkspaceCard><WorkspaceCardHeader><h4>{original ? "Edit content plan" : "New content plan"}</h4><p>{dirty ? "Draft changes are kept on this device." : "Saved plans also appear in project Tasks."}</p></WorkspaceCardHeader><WorkspaceCardContent>
      <form className="creator-form" onSubmit={event => { event.preventDefault(); void perform(async () => { await save() }) }}><fieldset disabled={busy || Boolean(loadError)}>
        <label>Content title<Input aria-label="Content title" value={draft.title} maxLength={120} onChange={event => patch({ title: event.target.value })} /></label>
        <label>Idea or recording brief<Textarea aria-label="Creator brief" rows={3} value={draft.brief} maxLength={10_000} onChange={event => patch({ brief: event.target.value })} placeholder="Audience, key facts, intended message, and any recording notes…" /></label>
        <label>Script<Textarea aria-label="Creator script" rows={8} value={draft.script} maxLength={50_000} onChange={event => patch({ script: event.target.value })} placeholder="Write a script or bring in a reviewed FRIDAY answer." /></label>
        <div className="creator-actions"><Button type="button" variant="outline" disabled={blocked || !draft.brief.trim()} onClick={() => void perform(async () => { const item = await save(); if (alive.current && useProjects.getState().activeId === project.id) onPrepare(creatorScriptPrompt(draft, project.id), item.id) })}><Sparkles />Draft script with FRIDAY</Button><Button type="button" variant="ghost" onClick={() => { const recent = recentCreatorAnswers(project.id); setAnswers(recent); if (!recent.length) setNotice("No completed FRIDAY answers are saved for this project yet.") }}>Choose a FRIDAY answer</Button></div>
        {answers.length > 0 && <div className="creator-answer-list">{answers.map(answer => <button type="button" key={answer.id} onClick={() => { patch({ script: answer.text.slice(0, 50_000) }); setAnswers([]) }}>{answer.label}</button>)}</div>}
        <div className="creator-fields"><label>Channel<Input aria-label="Publishing channel" value={draft.channel} maxLength={80} onChange={event => patch({ channel: event.target.value })} placeholder="YouTube, Instagram, website…" /></label><label>Planned date<Input aria-label="Planned publishing date" type="date" value={draft.dueDate} onChange={event => patch({ dueDate: event.target.value })} /></label><label>Progress<select aria-label="Creator plan progress" value={draft.status} onChange={event => patch({ status: event.target.value as CreatorDraft["status"] })}><option value="todo">Planned</option><option value="in-progress">In production</option><option value="done">Delivered</option></select></label></div>
        <div className="creator-actions"><Button type="submit" variant="outline" disabled={blocked}><Save />{busy ? "Saving…" : "Save content plan"}</Button><Button type="button" variant="outline" disabled={blocked} onClick={() => void perform(async () => { const creativeId = await openCreatorVideo(project, draft); patch({ creativeId }); await save({ ...draft, creativeId }); if (alive.current && useProjects.getState().activeId === project.id) onOpenStudio() })}><Film />{draft.creativeId ? "Open linked clip" : "Create clip in Studio"}</Button>{draft.creativeId && <Button type="button" variant="ghost" onClick={() => patch({ creativeId: undefined })}>Clear clip link</Button>}</div>
      </fieldset></form>
      <p className="creator-caption-help">In Video Studio, import your recording and use More → Import captions (.srt). Caption text and timing stay editable; Export video includes captions. More → Export thumbnail saves the current frame as PNG.</p>
    </WorkspaceCardContent></WorkspaceCard>
    <WorkspaceCard><WorkspaceCardHeader><span className="creator-calendar-label"><CalendarDays size={18} />Content calendar</span><h4>{records.length} saved {records.length === 1 ? "plan" : "plans"}</h4><p>Planned dates are local calendar dates. Files are exported from Studio; nothing is uploaded automatically.</p></WorkspaceCardHeader><WorkspaceCardContent><div className="creator-calendar">{records.map(item => {
      let channel = "", readable = true
      try { channel = creatorContent(item).channel } catch { readable = false }
      return <button key={item.id} type="button" disabled={busy || !readable} aria-pressed={original?.id === item.id} onClick={() => choose(item)}><time>{item.dueDate || "Unscheduled"}</time><strong>{item.title}</strong><span>{readable ? [channel, item.status === "done" ? "Delivered" : item.status === "in-progress" ? "In production" : "Planned"].filter(Boolean).join(" · ") : "Unreadable saved plan; original record retained"}</span></button>
    })}{!records.length && <p>Save the first content plan to start a calendar for this project.</p>}</div></WorkspaceCardContent></WorkspaceCard></div>
  </section>
}
