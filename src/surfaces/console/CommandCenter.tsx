import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { ArrowRight, ArrowUpRight, Bookmark, CircleHelp, Clock3, FileText, Files, FolderOpen, Globe, Mail, PackageCheck, Palette, Plus, RotateCcw, Search, LayoutGrid, List, ChevronDown, ChevronRight, Check, History, MessageSquareText } from "lucide-react"
import { Button } from "@/components/ui/button"
import { FridayComposer } from "@/components/chat/FridayComposer"
import { SpeechReadiness } from "@/components/voice/SpeechReadiness"
import { useFriday, sendChatMessage, cancelActiveExecution } from "@/lib/store"
import { defaultProjectIcon, useProjects } from "@/lib/projects"
import { useWorkbench } from "@/lib/workbench"
import { useDailyWork } from "@/lib/daily-work"
import { useHomeConversation, selectHomeWorkspace } from "@/lib/home-conversation"
import { clearSubmittedDraft } from "@/lib/chat-draft"
import { invokeCommand, isDesktop } from "@/lib/ipc"
import { openBrandStudio, openConsoleApp, openOrigin, openWorkRecord } from "@/lib/work-navigation"
import { activeCommandRuns, commandPreview, commandResults, COMMAND_WORKFLOWS, folderTones, workflowNames, type CommandResult, type CommandWorkflow } from "@/lib/command-center"
import type { RunRecord } from "@/lib/workspace-native"
import { HQFolder } from "@/components/work/HQFolder"
import { slashQuery, type SlashCommand } from "@/lib/slash-commands"
import "@/styles/command-center.css"

const workflowIcons = { brand: Palette, website: Globe, email: Mail, delivery: PackageCheck }

const workflowDetails = { brand: "Boards and mockups", website: "Pages and previews", email: "Draft and export", delivery: "Files and feedback" }
const workspaceCommands: SlashCommand[] = COMMAND_WORKFLOWS.map(workflow => ({
  id: workflow.id, name: "/" + workflow.id, group: "Navigate", description: workflowNames[workflow.id],
  action: { kind: "work", view: workflow.view },
}))
function countLabel(count: number, noun: string) {
  return count + " " + noun + (count === 1 ? "" : "s")
}

export function openCommandConversation(threadId: string, messageId?: string) {
  if (!useFriday.getState().threads.some(thread => thread.id === threadId)) { openConsoleApp("history"); return }
  const projectId = useProjects.getState().projects.find(project => project.threadId === threadId)?.id
  useDailyWork.setState({ contextProjectId: projectId, selectedSourceIds: [], selectedTaskId: undefined })
  if (messageId) { openOrigin({ threadId, messageId }); return }
  sessionStorage.removeItem("friday-open-message")
  useFriday.getState().setActiveThread(threadId)
  openConsoleApp("chat")
}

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
    openCommandConversation(owner.threadId, owner.messageId)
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
  const Icon = result.kind === "Saved work" ? FileText : MessageSquareText
  return <li><button type="button" className="command-result-row" onClick={onOpen} title={result.detail}>
    <span className="hq-file-icon"><Icon size={17} aria-hidden="true" /></span>
    <strong dir="auto">{result.title}</strong>
    <small>{result.kind}</small>
    <span className="hq-date">{result.at > 0 && new Date(result.at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
    <ArrowUpRight size={15} aria-hidden="true" />
  </button></li>
}

/** Workspace command surface backed by FRIDAY's owned requests and saved work. */
export function CommandCenter({ attention, onCreateProject }: { attention?: ReactNode; onCreateProject: (workflowId?: CommandWorkflow["id"]) => void }) {
  const { projects, items, activeId, ready: workspaceReady, loadError } = useProjects()
  const documents = useWorkbench(state => state.documents)
  const threads = useFriday(state => state.threads)
  const orb = useFriday(state => state.orb)
  const work = useFriday(state => state.chatWork)
  const { project, unavailable, draft, setDraft, beginRequest, conversationsReady } = useHomeConversation(activeId, projects, threads)
  const ready = workspaceReady && conversationsReady
  const canRequest = ready && !loadError && !unavailable
  const [error, setError] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const [workspaceView, setWorkspaceView] = useState<"recent" | "files" | "snapshots">("recent")
  const workspaceDocuments = documents.filter(document => (document.projectId ?? null) === activeId)
  const savedSnapshots = useWorkbench(state => state.snapshots)
  const workspaceSnapshots = useMemo(() => savedSnapshots.filter(snapshot => snapshot.projectId === activeId).sort((left, right) => right.createdAt.localeCompare(left.createdAt)), [savedSnapshots, activeId])
  const [expanded, setExpanded] = useState(false)
  const [layout, setLayout] = useState<"grid" | "list">("grid")
  const [showAll, setShowAll] = useState(false)
  const gallery = useRef<HTMLElement>(null)
  const [columns, setColumns] = useState(4)
  useEffect(() => {
    const node = gallery.current
    if (!node) return
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width
      setColumns(width >= 648 ? 4 : width >= 432 ? 3 : 2)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const folders = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of items) counts.set(item.projectId, (counts.get(item.projectId) || 0) + 1)
    for (const doc of documents) {
      const key = doc.projectId || ""
      counts.set(key, (counts.get(key) || 0) + 1)
    }
    return [{ id: "", name: "Personal", icon: undefined, tone: "slate" as const, count: counts.get("") || 0 },
      ...projects.filter(record => record.status !== "archived" || record.id === activeId).map(record => ({
        id: record.id, name: record.status === "archived" ? record.name + " (archived)" : record.name, count: counts.get(record.id) || 0,
        icon: record.projectIcon || defaultProjectIcon(record.kind),
        tone: record.folderColor && record.folderColor !== "auto" ? record.folderColor : folderTones[record.kind],
      })),
      ...(activeId !== null && !project ? [{ id: activeId, name: "Unavailable project", icon: undefined, tone: "slate" as const, count: counts.get(activeId) || 0 }] : [])]
  }, [documents, items, projects, activeId, project])
  const selected = folders.find(folder => folder.id === (activeId ?? ""))
  const visibleFolders = showAll ? folders : folders.slice(0, columns)
  if (!showAll && selected && !visibleFolders.includes(selected)) visibleFolders[columns - 1] = selected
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
  const recentDocuments = useMemo(() => documents.slice(-3).reverse(), [documents])
  const ownWork = work && (orb === "thinking" || orb === "speaking") && !active.some(run => run.thread_id === work.threadId)
  const openThread = (threadId: string) => {
    openCommandConversation(threadId)
  }
  const openResult = (result: CommandResult) => {
    if (result.itemId && result.projectId && projects.some(record => record.id === result.projectId)) { openWorkRecord(result.projectId, result.view, result.itemId); return }
    if (result.threadId && result.messageId) { openCommandConversation(result.threadId, result.messageId); return }
    if (result.threadId) { openThread(result.threadId); return }
    openConsoleApp("history")
  }
  const selectProject = (id: string) => {
    if (!ready || loadError || busy || listening) return
    try { selectHomeWorkspace(id || null); setError("") }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
  }
  const voice = () => {
    if (!isDesktop) return
    if (listening) { void useFriday.getState().stopVoiceCapture().catch(failure => setError(String(failure))); return }
    if (!canRequest || busy) return
    try {
      setError("")
      void useFriday.getState().startVoiceCapture(beginRequest()).catch(failure => setError(String(failure)))
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
  }
  const submit = async () => {
    if (!draft.trim() || busy || listening || !canRequest) return
    setSubmitting(true); setError("")
    try {
      const context = beginRequest()
      await sendChatMessage(draft, expanded, context)
      clearSubmittedDraft(context.threadId, draft)
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
    finally { setSubmitting(false) }
  }
  const launch = (workflow: CommandWorkflow) => {
    if (!canRequest) return
    if (!project) { onCreateProject(workflow.id); return }
    if (workflow.id === "brand") {
      if (!openBrandStudio(project.id)) setError("Open this project and check its saved brand records before starting Brand Studio.")
    } else openWorkRecord(project.id, workflow.view)
  }
  const chooseCommand = (command: SlashCommand) => {
    const workflow = COMMAND_WORKFLOWS.find(item => item.id === command.id)
    if (!workflow || !canRequest || busy || listening) return
    if (slashQuery(draft)) setDraft("")
    launch(workflow)
  }
  const openWorkspaceDocument = (document: typeof documents[number]) => {
    if (document.projectId) openWorkRecord(document.projectId, "code")
    else openConsoleApp("chat")
    useWorkbench.getState().select(document.pane, document.id)
  }
  const openSavedSnapshots = () => window.dispatchEvent(new Event("friday:workspace-snapshots"))
  const openFiles = () => window.dispatchEvent(new Event("friday:choose-workspace-files"))
  const activeWorkCount = active.length + (ownWork ? 1 : 0)
  const locked = !ready || Boolean(loadError) || busy || listening
  const workspaceName = selected?.name || "Unavailable project"
  const fileRow = (doc: typeof documents[number]) => {
    const owner = doc.projectId ? projects.find(record => record.id === doc.projectId)?.name || "Project unavailable" : "Personal"
    return <li key={doc.id}><button type="button" className="command-recent-file" title={doc.title} onClick={() => openWorkspaceDocument(doc)}>
      <span className="hq-file-icon"><FileText size={17} aria-hidden="true" /></span>
      <strong dir="auto">{doc.title}</strong><small dir="auto">{owner}</small>
      <span className="hq-date">{doc.content === doc.saved ? "Saved" : "Draft"}</span><ArrowUpRight size={15} aria-hidden="true" />
    </button></li>
  }
  return <div className="friday-command-center" aria-label="FRIDAY Home">
    <div className="hq-desk">
      <div className="hq-browser">
        <header className="hq-heading">
          <div className="hq-location">
            <h1>HQ</h1><ChevronRight size={16} aria-hidden="true" />
            <h2>{folders.length > columns ? <button type="button" className="hq-expand" aria-expanded={showAll}
              aria-controls="hq-folders" title={showAll ? "Show fewer workspaces" : "Show all " + folders.length + " workspaces"}
              onClick={() => setShowAll(value => !value)}>
              Workspaces <span>{folders.length}</span><ChevronDown size={16} aria-hidden="true" />
            </button> : "Workspaces"}</h2>
          </div>
          <div className="hq-controls">
            <button type="button" aria-label="Search saved work" title="Search saved work" onClick={() => useDailyWork.setState({ searchOpen: true })}><Search size={17} /></button>
            <div role="group" aria-label="Folder display">
              <button type="button" aria-label="Folder grid" title="Folder grid" aria-pressed={layout === "grid"} onClick={() => setLayout("grid")}><LayoutGrid size={16} /></button>
              <button type="button" aria-label="Folder list" title="Folder list" aria-pressed={layout === "list"} onClick={() => setLayout("list")}><List size={17} /></button>
            </div>
            <button type="button" className="hq-new" disabled={!ready || Boolean(loadError)} onClick={() => onCreateProject()} aria-label="New project" title="New project"><Plus size={16} /><span>New project</span></button>
          </div>
        </header>
        <section className="hq-gallery" id="hq-folders" ref={gallery} aria-label="Project folders" data-layout={layout} data-columns={columns}>
          {visibleFolders.map(folder => {
            const currentFolder = folder === selected
            return <button type="button" className="hq-folder-button" key={folder.id} disabled={locked || (currentFolder && Boolean(unavailable))} aria-pressed={currentFolder}
              title={folder.name} onClick={() => selectProject(folder.id)}>
              <HQFolder name={folder.name} icon={folder.icon} tone={folder.tone} personal={!folder.id} />
              <strong dir="auto">{folder.name}</strong><small>{countLabel(folder.count, "item")}</small>
              {currentFolder && <span className="hq-check"><Check size={12} strokeWidth={3} aria-hidden="true" /></span>}
            </button>
          })}
        </section>
        <div className="command-current">
          <CommandContract />
          {attention && <div className="command-attention">{attention}</div>}
        </div>
        {(activeWorkCount > 0 || history.isError) && <section className="command-active" aria-label="Active and review work">
          <h2>In progress{activeWorkCount > 0 && <span>{activeWorkCount}</span>}</h2>
          {history.isError && <p role="alert" className="command-error">Execution history is unavailable. {history.error.message}</p>}
    {active.length || ownWork ? <ul>{active.map(run => <li key={run.id}><button type="button" className="command-active-row" data-status={run.status} onClick={() => openThread(run.thread_id)}>{run.status === "running" ? <span className="command-active-indicator" aria-hidden="true" /> : run.status === "awaiting_confirmation" ? <CircleHelp size={16} className="command-waiting-icon" aria-hidden="true" /> : <Clock3 size={16} className="command-queued-icon" aria-hidden="true" />}<span><strong dir="auto">{commandPreview(run.utterance, 120)}</strong><small>{projects.find(record => record.id === run.project_id)?.name || "Personal workspace"} · {run.status === "awaiting_confirmation" ? "Waiting for your confirmation" : run.status === "queued" ? "Queued" : "Running"}</small></span><ArrowUpRight size={15} aria-hidden="true" /></button></li>)}{ownWork && work && <li><button type="button" className="command-active-row" data-status="running" onClick={() => openThread(work.threadId)}><span className="command-active-indicator" aria-hidden="true" /><span><strong>{work.label}</strong><small>Current request · {orb === "speaking" ? "Speaking the result" : "In progress"}</small></span><ArrowUpRight size={15} aria-hidden="true" /></button></li>}</ul> : null}
        </section>}
        <section className="hq-library" aria-label="Workspace contents">
          <header>
            <nav className="command-workspace-tabs" aria-label="Workspace views">
              <button type="button" aria-pressed={workspaceView === "recent"} onClick={() => setWorkspaceView("recent")}><Clock3 size={15} />Recent</button>
              <button type="button" aria-pressed={workspaceView === "files"} onClick={() => setWorkspaceView("files")}><Files size={15} />Files</button>
              <button type="button" aria-pressed={workspaceView === "snapshots"} onClick={() => setWorkspaceView("snapshots")}><Bookmark size={15} />Snapshots</button>
            </nav>
            <button type="button" className="hq-history" aria-label="History" title="Execution history" onClick={() => openConsoleApp("history")}><History size={15} /><span>History</span></button>
          </header>
          {workspaceView === "recent" && <section className="command-results" aria-label="Recent work across all workspaces">
            {recentDocuments.length || results.length ? <ul>{recentDocuments.map(fileRow)}
              {results.map(result => <ResultRow key={result.id} result={result} onOpen={() => openResult(result)} />)}
            </ul> : <p className="hq-empty">No recent files or completed requests.</p>}
          </section>}
          {workspaceView === "files" && <section className="command-workspace-view" aria-label="Open workspace files">
            <header><h3>Open files · <bdi>{workspaceName}</bdi></h3><button type="button" disabled={!canRequest} onClick={openFiles}><Plus size={14} />Open files</button></header>
            {workspaceDocuments.length ? <ul>{workspaceDocuments.slice().reverse().map(fileRow)}</ul> : <p className="hq-empty">No open files in this workspace.</p>}
          </section>}
          {workspaceView === "snapshots" && <section className="command-workspace-view" aria-label="Saved workspace snapshots">
            <header><h3>Saved snapshots · <bdi>{workspaceName}</bdi></h3><button type="button" disabled={!canRequest} onClick={openSavedSnapshots}><Bookmark size={14} />{workspaceSnapshots.length ? "Manage" : "Create snapshot"}</button></header>
            {workspaceSnapshots.length ? <ul>{workspaceSnapshots.map(snapshot => <li key={snapshot.id}>
              <button type="button" className="command-recent-file" onClick={openSavedSnapshots}>
                <span className="hq-file-icon"><Bookmark size={16} /></span><strong>{snapshot.name}</strong>
                <small>{countLabel(snapshot.tabs.length, "open tab")}</small><span className="hq-date">{new Date(snapshot.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span><ArrowUpRight size={15} />
              </button></li>)}</ul> : <p className="hq-empty">No saved snapshots yet.</p>}
          </section>}
        </section>
      </div>
      <aside className="hq-inspector" aria-label="Workspace tools">
        <div className="hq-project-info">
          <div className="hq-project-title">
            {selected && <HQFolder name={selected.name} icon={selected.icon} tone={selected.tone} personal={!selected.id} />}
            <h2 dir="auto">{workspaceName}</h2>
          </div>
          {project?.directive && <p dir="auto">{project.directive}</p>}
          <button type="button" className="hq-open" disabled={!ready || Boolean(loadError)}
            onClick={() => project ? openWorkRecord(project.id) : openConsoleApp("projects")}>
            {project ? "Open project" : "Browse projects"}<ArrowUpRight size={15} />
          </button>
        </div>
        <div className="hq-tools">
          <h3>Project tools</h3>
          {COMMAND_WORKFLOWS.map(workflow => {
            const Icon = workflowIcons[workflow.id]
            return <button key={workflow.id} type="button" disabled={!canRequest} onClick={() => launch(workflow)}
              aria-label={workflow.action} title={project ? workflow.description : "Create a project to use " + workflowNames[workflow.id]}>
              <span data-tool={workflow.id}><Icon size={16} aria-hidden="true" /></span>
              <span className="hq-tool-copy">{workflowNames[workflow.id]}<small>{workflowDetails[workflow.id]}</small></span>
              <ArrowRight className="hq-tool-arrow" size={28} aria-hidden="true" />
            </button>
          })}
          {activeId === null && <p>Choose or create a project to use these tools.</p>}
        </div>
        <button type="button" className="hq-all" onClick={() => openConsoleApp("map")}><LayoutGrid size={15} />Explore all tools<ArrowUpRight size={14} /></button>
      </aside>
    </div>
    <section className="command-instruction" aria-label="Give FRIDAY an instruction">
      {canRequest && <SpeechReadiness />}
      {(!isDesktop || !canRequest || error) && <p className={error || loadError ? "command-error" : "command-input-note"} role={error || loadError ? "alert" : "status"}>{error || loadError || (!ready ? "Opening your saved workspace…" : unavailable || "Voice and Windows actions are available in the desktop app.")}</p>}
      <div className="hq-input">
        <FridayComposer value={draft} onValueChange={setDraft} onSubmit={() => void submit()} onVoice={voice}
        onStop={() => void cancelActiveExecution().catch(failure => setError(String(failure)))} busy={busy} isListening={listening}
        disabled={!canRequest} textareaRef={textarea} commands={workspaceCommands} onCommand={chooseCommand}
        expanded={expanded} onToggleExpanded={() => setExpanded(value => !value)}
        scopeControl={<label className="hq-scope"><FolderOpen size={14} aria-hidden="true" />
          <select aria-label="Choose a workspace" value={activeId ?? ""} disabled={locked} onChange={event => selectProject(event.target.value)}>
            {folders.map(folder => <option key={folder.id} value={folder.id} disabled={folder === selected && Boolean(unavailable)}>{folder.name}</option>)}
          </select><ChevronDown size={13} aria-hidden="true" /></label>} />
      </div>
    </section>
  </div>
}
