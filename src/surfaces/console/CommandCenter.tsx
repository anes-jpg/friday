import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { ArrowUpRight, Check, CircleHelp, Clock3, FileText, FolderOpen, Globe, Mail, Mic, MicOff, PackageCheck, Palette, Plus, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { FridayComposer } from "@/components/chat/FridayComposer"
import { SpeechReadiness } from "@/components/voice/SpeechReadiness"
import { useFriday, useActiveThread, sendChatMessage, cancelActiveExecution } from "@/lib/store"
import { useProjects } from "@/lib/projects"
import { useDailyWork } from "@/lib/daily-work"
import { useChatDraft } from "@/lib/chat-draft"
import { invokeCommand, isDesktop } from "@/lib/ipc"
import { openConsoleApp, openOrigin, openWorkRecord } from "@/lib/work-navigation"
import { activeCommandRuns, commandPreview, commandRequestContext, commandResults, COMMAND_WORKFLOWS, type CommandResult, type CommandWorkflow } from "@/lib/command-center"
import type { RunRecord } from "@/lib/workspace-native"
import "@/styles/command-center.css"

const workflowIcons = { brand: Palette, website: Globe, email: Mail, delivery: PackageCheck }

function CommandContract() {
  const utterance = useFriday(state => state.utterance)
  const owner = useFriday(state => state.utteranceOwner)
  const orb = useFriday(state => state.orb)
  const activeThreadId = useFriday(state => state.activeThreadId)
  const threads = useFriday(state => state.threads)
  const projects = useProjects(state => state.projects)
  const [elapsed, setElapsed] = useState(0)
  const [actionError, setActionError] = useState("")
  const [undoing, setUndoing] = useState(false)
  const ownerKey = JSON.stringify(owner)
  const currentOwner = useRef(ownerKey); currentOwner.current = ownerKey
  const message = owner?.messageId ? threads.find(thread => thread.id === owner.threadId)?.messages.find(record => record.id === owner.messageId) : undefined
  const receipt = useQuery({ queryKey: ["command-center-receipt", owner?.runId, owner?.messageId, message?.pendingPlan?.id, message?.pending_plan?.id], enabled: isDesktop && Boolean(owner?.runId) && Boolean(utterance.result) && orb === "idle", queryFn: () => invokeCommand<string | null>("get_run_receipt", { runId: owner?.runId }), retry: false })
  useEffect(() => {
    setElapsed(0)
    if (utterance.doing === null) return
    const start = performance.now()
    const timer = setInterval(() => { if (document.visibilityState === "visible") setElapsed(performance.now() - start) }, 500)
    return () => clearInterval(timer)
  }, [utterance.doing, utterance.heard])
  useEffect(() => { setActionError("") }, [ownerKey])
  if (!utterance.heard && !utterance.partial && !utterance.plan.length && !utterance.result && orb !== "listening") return null
  const doing = utterance.doing === null ? null : utterance.plan[utterance.doing]
  const scopedProject = owner?.projectId ? projects.find(project => project.id === owner.projectId) : undefined
  const ownerAvailable = Boolean(owner?.threadId && threads.some(thread => thread.id === owner.threadId) && (!owner.projectId || scopedProject))
  const sameThread = Boolean(owner?.threadId && owner.threadId === activeThreadId)
  const busy = orb === "thinking" || orb === "speaking" || orb === "listening"
  const pendingReview = Boolean(utterance.awaiting || ["awaiting_confirm", "awaiting_confirmation"].includes((message?.pendingPlan || message?.pending_plan)?.status || ""))
  const openResult = () => {
    if (currentOwner.current !== ownerKey || !ownerAvailable || !owner?.threadId || !owner.messageId) return
    openOrigin({ threadId: owner.threadId, messageId: owner.messageId })
  }
  const undo = async () => {
    if (!receipt.data || !sameThread || currentOwner.current !== ownerKey || undoing) return
    setUndoing(true); setActionError("")
    try {
      const capturedReceipt = receipt.data
      const confirmed = await invokeCommand<string | null>("get_run_receipt", { runId: owner?.runId })
      if (currentOwner.current !== ownerKey || confirmed !== capturedReceipt || useFriday.getState().activeThreadId !== owner?.threadId) throw new Error("This result changed. Open the original request before undoing its file action.")
      await invokeCommand("undo_action", { receiptId: capturedReceipt })
      await receipt.refetch()
    } catch (failure) { if (currentOwner.current === ownerKey) setActionError(failure instanceof Error ? failure.message : String(failure)) }
    finally { setUndoing(false) }
  }
  return <section className="command-contract" aria-label="Current instruction" data-active={busy}>
    <header><span>{orb === "listening" ? "Listening" : pendingReview ? "Review required" : utterance.result ? "Last instruction" : "Current instruction"}</span><small>{scopedProject?.name || (owner?.projectId ? "Project unavailable" : "Personal workspace")}</small></header>
    <div className="command-contract-row"><span>Heard</span><div><input aria-label="Edit heard instruction" value={utterance.partial || utterance.heard} disabled={busy || pendingReview} onChange={event => useFriday.getState().setHeard(event.target.value)} /><Button type="button" variant="ghost" size="sm" disabled={busy || pendingReview || !ownerAvailable || !utterance.heard.trim()} onClick={() => {
      if (pendingReview || currentOwner.current !== ownerKey || !ownerAvailable || !owner?.threadId) return
      useFriday.getState().setActiveThread(owner.threadId)
      void sendChatMessage(useFriday.getState().utterance.heard, false, { projectId: owner.projectId, threadId: owner.threadId, providerProfileId: owner.providerProfileId, sourceIds: [...(owner.sourceIds || [])], taskId: owner.taskId }).catch(failure => setActionError(String(failure)))
    }}>Send edited instruction</Button></div></div>
    <div className="command-contract-row"><span>Plan</span><ol>{utterance.plan.length ? utterance.plan.map(step => <li key={step.id}><i className={`risk-point is-${step.tier}`} aria-hidden="true" /><span>{step.label}</span><small>{step.tier} · {step.status}</small></li>) : <li>Waiting for the plan</li>}</ol></div>
    <div className="command-contract-row"><span>Doing</span><div>{doing ? <><span>{doing.label}</span><small className="command-elapsed">{((doing.elapsed_ms || 0) + elapsed) / 1000 < 60 ? `${(((doing.elapsed_ms || 0) + elapsed) / 1000).toFixed(1)}s` : `${Math.floor(((doing.elapsed_ms || 0) + elapsed) / 60_000)}m`}</small></> : <span>{pendingReview ? "Waiting for your confirmation" : utterance.result ? "Work finished" : "No action running"}</span>}</div></div>
    <div className="command-contract-row"><span>Result</span><div><p>{utterance.result?.say || "Waiting for the result"}</p>{message?.show && <p className="command-result-summary">{commandPreview(message.show, 260)}</p>}<div className="command-contract-actions">{owner?.messageId && <Button type="button" variant="outline" size="sm" disabled={!ownerAvailable} onClick={openResult}>{pendingReview ? "Review planned actions" : "Open full result"}<ArrowUpRight size={13} /></Button>}{receipt.data && <Button type="button" variant="ghost" size="sm" disabled={undoing || !sameThread || busy || pendingReview} onClick={() => void undo()}><RotateCcw size={13} />{undoing ? "Undoing…" : "Undo file action"}</Button>}</div>{receipt.data && !sameThread && <small>Open the original conversation to undo this action.</small>}</div></div>
    {actionError && <p className="command-error" role="alert">{actionError}</p>}
  </section>
}

function ResultRow({ result, onOpen }: { result: CommandResult; onOpen: () => void }) {
  return <li><button type="button" className="command-result-row" onClick={onOpen}><span className="command-row-icon"><FileText size={17} aria-hidden="true" /></span><span className="command-row-copy"><small>{result.kind}{result.at > 0 ? ` · ${new Date(result.at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}` : ""}</small><strong dir="auto">{result.title}</strong><span dir="auto">{result.detail}</span></span><ArrowUpRight size={15} aria-hidden="true" /></button></li>
}

/** Watermelon Agndex grouping and Command Search actions adapted to FRIDAY's real work. */
export function CommandCenter({ attention, onCreateProject }: { attention?: ReactNode; onCreateProject: () => void }) {
  const { projects, items, activeId, ready, loadError } = useProjects()
  const thread = useActiveThread()
  const threads = useFriday(state => state.threads)
  const orb = useFriday(state => state.orb)
  const work = useFriday(state => state.chatWork)
  const provider = useFriday(state => state.activeModelId)
  const [draft, setDraft] = useChatDraft(thread?.id)
  const [error, setError] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const current = useRef({ threadId: thread?.id, draft }); current.current = { threadId: thread?.id, draft }
  const textarea = useRef<HTMLTextAreaElement>(null)
  const project = projects.find(record => record.id === activeId)
  const busy = submitting || orb === "thinking" || orb === "speaking"
  const listening = orb === "listening"
  useEffect(() => {
    if (ready && !loadError && !busy && !listening && !performance.getEntriesByName("friday-home-controls-ready").length) {
      performance.mark("friday-home-controls-ready")
    }
  }, [ready, loadError, busy, listening])
  const history = useQuery({ queryKey: ["run-history", "command-center"], enabled: isDesktop, queryFn: () => invokeCommand<RunRecord[]>("get_run_history"), refetchInterval: 10_000, refetchIntervalInBackground: false, retry: false })
  const active = useMemo(() => activeCommandRuns(history.data || []), [history.data])
  const results = useMemo(() => commandResults(history.data || [], threads, items), [history.data, threads, items])
  const ownWork = work && (orb === "thinking" || orb === "speaking") && !active.some(run => run.thread_id === work.threadId)
  const openThread = (threadId: string) => {
    if (!useFriday.getState().threads.some(record => record.id === threadId)) { openConsoleApp("history"); return }
    useFriday.getState().setActiveThread(threadId); openConsoleApp("chat")
  }
  const openResult = (result: CommandResult) => {
    if (result.itemId && result.projectId && projects.some(record => record.id === result.projectId)) { openWorkRecord(result.projectId, result.view, result.itemId); return }
    if (result.threadId && result.messageId) { openOrigin({ threadId: result.threadId, messageId: result.messageId }); return }
    if (result.threadId) { openThread(result.threadId); return }
    openConsoleApp("history")
  }
  const selectProject = (id: string) => {
    if (!ready || loadError || busy || listening) return
    if (id) useProjects.getState().select(id)
    else useProjects.setState({ activeId: null })
    const selected = projects.find(record => record.id === id)
    useDailyWork.setState({ contextProjectId: selected?.id, selectedSourceIds: [], selectedTaskId: undefined })
    if (selected?.threadId && threads.some(record => record.id === selected.threadId)) useFriday.getState().setActiveThread(selected.threadId)
    setError("")
  }
  const voice = () => {
    if (!isDesktop) return
    if (listening) { void useFriday.getState().stopVoiceCapture().catch(failure => setError(String(failure))); return }
    if (!ready || loadError || busy) return
    useDailyWork.setState({ contextProjectId: project?.id, selectedSourceIds: [], selectedTaskId: undefined })
    void useFriday.getState().startVoiceCapture(commandRequestContext(project, thread?.id || null, provider)).catch(failure => setError(String(failure)))
  }
  const submit = async () => {
    if (!draft.trim() || busy || listening || !ready || loadError) return
    const capturedText = draft, capturedThread = thread?.id
    const context = commandRequestContext(project, capturedThread || null, provider)
    setSubmitting(true); setError("")
    try {
      await sendChatMessage(capturedText, false, context)
      if (current.current.threadId === capturedThread && current.current.draft === capturedText) setDraft("")
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
    finally { setSubmitting(false) }
  }
  const launch = (workflow: CommandWorkflow) => {
    if (!ready || loadError) return
    if (!project) { onCreateProject(); return }
    openWorkRecord(project.id, workflow.view)
  }
  return <div className="friday-command-center" aria-label="FRIDAY Home">
    <div className="command-center-content">
      <header className="command-home-heading"><div><span className="instrument-label">Your desktop operator</span><h1>What should I take care of?</h1><p>Speak or type a task. Follow the work. Keep the result.</p></div><Button type="button" variant="ghost" onClick={() => useDailyWork.setState({ searchOpen: true })}><FolderOpen size={15} />Find saved work</Button></header>
      <div className="command-primary-grid">
        <section className="command-instruction" aria-label="Give FRIDAY an instruction">
          <div className="command-input-heading"><span><Mic size={16} aria-hidden="true" />Voice first. Type whenever you prefer.</span><Button type="button" variant="outline" disabled={!isDesktop || busy || !ready || Boolean(loadError)} onClick={voice}>{listening ? <MicOff size={16} /> : <Mic size={16} />}{listening ? "Stop listening" : "Speak a command"}</Button></div>
          <FridayComposer value={draft} onValueChange={setDraft} onSubmit={() => void submit()} onVoice={voice} onStop={() => void cancelActiveExecution().catch(failure => setError(String(failure)))} busy={busy} isListening={listening} textareaRef={textarea} context={<span className="command-composer-scope"><FolderOpen size={13} />{project?.name || "Personal workspace"}</span>} />
          <SpeechReadiness />
          {(!isDesktop || !ready || loadError || error) && <p className={error || loadError ? "command-error" : "command-input-note"} role={error || loadError ? "alert" : "status"}>{error || loadError || (!ready ? "Opening your saved workspace…" : "Voice and Windows actions are available in the desktop app.")}</p>}
          <CommandContract />
        </section>
        <aside className="command-workspace" aria-label="Instruction workspace"><div><span className="instrument-label">Working in</span><label htmlFor="command-workspace">Choose a workspace</label><select id="command-workspace" value={project?.id || ""} disabled={!ready || Boolean(loadError) || busy || listening} onChange={event => selectProject(event.target.value)}><option value="">Personal workspace</option>{projects.filter(record => record.status !== "archived").map(record => <option key={record.id} value={record.id}>{record.name}</option>)}</select><p>{project?.directive || "Your command goes to the current conversation. Choose a project when its files and brief belong to the task."}</p></div><div className="command-workspace-context"><span><FolderOpen size={15} />{project?.rootPath ? "Project folder connected" : "Planning workspace"}</span><span><FileText size={15} />{thread?.title || "New conversation"}</span><Button type="button" variant="ghost" size="sm" disabled={!ready || Boolean(loadError)} onClick={() => project ? openWorkRecord(project.id, "overview") : onCreateProject()}>{project ? "Open workspace" : "Create a project"}<ArrowUpRight size={13} /></Button></div></aside>
      </div>
      {attention && <div className="command-attention">{attention}</div>}
      <section className="command-workflows" aria-label="Complete workflows"><header><div><span className="instrument-label">Start with an outcome</span><h2>From an idea to something useful</h2></div><Button type="button" variant="ghost" size="sm" onClick={() => openConsoleApp("map")}>Find a local business<Globe size={14} /></Button></header><div className="command-workflow-grid">{COMMAND_WORKFLOWS.map(workflow => { const Icon = workflowIcons[workflow.id]; return <button key={workflow.id} type="button" className="command-workflow" disabled={!ready || Boolean(loadError)} onClick={() => launch(workflow)} aria-label={workflow.action}><span className={`command-workflow-icon is-${workflow.id}`}><Icon size={20} aria-hidden="true" /></span><strong>{workflow.title}</strong><span>{workflow.description}</span><small>{project ? "Open workflow" : "Choose a project to begin"}<ArrowUpRight size={14} aria-hidden="true" /></small></button> })}</div></section>
      <div className="command-evidence-grid"><section className="command-active" aria-label="Active work"><header><div><span className="instrument-label">Right now</span><h2>FRIDAY is working</h2></div>{active.length > 0 && <span className="command-count">{active.length}</span>}</header>{history.isError && <p role="alert" className="command-error">Execution history is unavailable. {history.error.message}</p>}{active.length || ownWork ? <ul>{active.map(run => <li key={run.id}><button type="button" className="command-active-row" data-status={run.status} onClick={() => openThread(run.thread_id)}>{run.status === "running" ? <span className="command-active-indicator" aria-hidden="true" /> : run.status === "awaiting_confirmation" ? <CircleHelp size={16} className="command-waiting-icon" aria-hidden="true" /> : <Clock3 size={16} className="command-queued-icon" aria-hidden="true" />}<span><strong dir="auto">{commandPreview(run.utterance, 120)}</strong><small>{projects.find(record => record.id === run.project_id)?.name || "Personal workspace"} · {run.status === "awaiting_confirmation" ? "Waiting for your confirmation" : run.status === "queued" ? "Queued" : "Running"}</small></span><ArrowUpRight size={15} aria-hidden="true" /></button></li>)}{ownWork && work && <li><button type="button" className="command-active-row" data-status="running" onClick={() => openThread(work.threadId)}><span className="command-active-indicator" aria-hidden="true" /><span><strong>{work.label}</strong><small>Current request · {orb === "speaking" ? "Speaking the result" : "In progress"}</small></span><ArrowUpRight size={15} aria-hidden="true" /></button></li>}</ul> : <div className="command-idle"><Clock3 size={19} /><div><strong>{history.isFetching ? "Reading current work…" : "Ready for your next instruction"}</strong><p>{history.isFetching ? "Checking your recorded runs." : "Active requests will appear here as FRIDAY works."}</p></div></div>}</section>
      <section className="command-results" aria-label="Recent results"><header><div><span className="instrument-label">Keep what matters</span><h2>Recent results</h2></div><Button type="button" variant="ghost" size="sm" onClick={() => openConsoleApp("history")}>History<ArrowUpRight size={14} /></Button></header>{results.length ? <ul>{results.map(result => <ResultRow key={result.id} result={result} onOpen={() => openResult(result)} />)}</ul> : <div className="command-idle"><Check size={19} /><div><strong>Your finished work lands here</strong><p>Completed requests, answers and saved work stay connected to their original workspace.</p></div></div>}</section></div>
      <footer className="command-home-footer"><span><CircleHelp size={14} />You stay in control of reviewed actions.</span><Button type="button" variant="ghost" size="sm" disabled={!ready || Boolean(loadError)} onClick={onCreateProject}><Plus size={14} />New project</Button></footer>
    </div>
  </div>
}
