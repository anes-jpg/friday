import { useState } from "react"
import { motion } from "motion/react"
import { useQuery } from "@tanstack/react-query"
import { useAppMotion } from "@/components/motion/useAppMotion"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import { Activity, Files, FileDiff, Terminal, X, ArrowRight, BrainCircuit } from "lucide-react"
import { AssistantTabList } from "./AssistantTabList"
import { WorkspaceCard, WorkspaceCardHeader, WorkspaceCardContent } from "./WorkspaceCard"
import { VoiceContract } from "@/components/voice/VoiceContract"
import { useFriday, useActiveThread, cancelActiveExecution } from "@/lib/store"
import { useDailyWork } from "@/lib/daily-work"
import { useProjects } from "@/lib/projects"
import { useWorkbench, type DockTab } from "@/lib/workbench"
import { invokeCommand, isDesktop } from "@/lib/ipc"
import { downloadDocument } from "@/lib/workbench-files"
import { InteractiveTerminal } from "./InteractiveTerminal"
import { InteractivePlanCard } from "@/surfaces/console/ChatTab"
import { ToolCallCard } from "@/surfaces/console/ToolCallCard"
import { RunHistoryView } from "@/surfaces/console/RunHistoryView"
import type { RunRecord } from "@/lib/workspace-native"
import { useExtensions } from "@/lib/extensions"
import { HarnessPanel } from "./HarnessPanel"
import { WorkContextInspector } from "@/components/memory/WorkContextInspector"

function ContextPanel() {
  const packages = useExtensions(s => s.packages)
  const selectedSkills = useWorkbench(s => s.selectedSkills)
  const captures = useDailyWork(s => s.captures)
  const selected = useDailyWork(s => s.selectedSourceIds)
  const items = useProjects(s => s.items)
  const projectId = useDailyWork(s => s.contextProjectId)
  const projects = useProjects(s => s.projects)
  const project = projects.find(p => p.id === projectId)
  const thread = useActiveThread()
  const heard = useFriday(s => s.utterance.heard)
  const query = heard || thread?.messages.filter(message => message.role === "user").at(-1)?.content || ""
  return <div className="wb-panel-stack"><h3>Next request context</h3><p>{project ? `Project: ${project.name}` : "No project context selected"}</p>
    {selected.length === 0 && <p>Attach a file or select a saved source to include it in your next request.</p>}
    {selected.map(id => { const capture = captures.find(c => c.id === id); const note = items.find(i => i.id === id); return <article key={id}><header><strong>{capture?.title || note?.title || "Missing source"}</strong><Button size="sm" variant="ghost" onClick={() => useDailyWork.getState().selectSource(id, false)}>Remove</Button></header><p>{(capture?.text || note?.description || "Source no longer available").slice(0, 400)}</p></article> })}
    {project?.instructions && <details><summary>Project instructions</summary><p>{project.instructions}</p></details>}
    <WorkContextInspector compact request={{ scope: { projectId: projectId || null, expectedProjectRoot: project?.rootPath || null }, query, selectedNodeIds: [], threadId: thread?.id || null, harnessSessionId: null }} />
    {selectedSkills.map(id => <article key={id}><header><strong>{packages.find(p => p.id === id)?.name || "Missing skill"}</strong><Button size="sm" variant="ghost" onClick={() => useWorkbench.getState().selectSkill(id, false)}>Remove</Button></header><p>Selected skill instructions</p></article>)}
    <Button variant="outline" onClick={() => useFriday.getState().setTab("skills")}>Choose skills and plugins</Button>
  </div>
}

function ChangesPanel() {
  const dirty = useWorkbench(s => s.documents).filter(d => d.content !== d.saved)
  return <div className="wb-panel-stack"><h3>Draft changes</h3>{!dirty.length && <p>No unsaved file edits. Proposed AI changes appear in AI work before execution.</p>}{dirty.map(document => <article key={document.id}><header><strong>{document.title}</strong><Button size="sm" variant="ghost" onClick={() => useWorkbench.getState().select(document.pane, document.id)}>Open</Button></header><div className="wb-diff"><div><small>Saved</small><pre>{document.saved}</pre></div><div><small>Draft</small><pre>{document.content}</pre></div></div><Button size="sm" variant="outline" onClick={() => downloadDocument(document)}>Download draft</Button></article>)}</div>
}

const dockTabs = [
  { value: "activity", label: "Activity", icon: Activity },
  { value: "context", label: "Context", icon: Files },
  { value: "changes", label: "Changes", icon: FileDiff },
  { value: "terminal", label: "Terminal", icon: Terminal },
  { value: "harness", label: "Harness", icon: BrainCircuit },
] as const

export function WorkDock() {
  const { reduced, transition } = useAppMotion()
  const dockTab = useWorkbench(s => s.layout.dockTab)
  const orb = useFriday(s => s.orb)
  const threads = useFriday(s => s.threads)
  const thread = useActiveThread()
  const last = thread?.messages.filter(m => m.role === "assistant").at(-1)
  const [error, setError] = useState("")
  const history = useQuery({ queryKey: ["workbench-runs"], enabled: isDesktop, queryFn: () => invokeCommand<RunRecord[]>("get_run_history", { projectId: null, threadId: null }), refetchInterval: orb === "thinking" ? 1500 : 10000, refetchIntervalInBackground: false })
  const active = (history.data || []).filter(run => ["queued", "running", "awaiting_confirmation", "interrupted"].includes(run.status))
  const pending = threads.flatMap(t => t.messages.flatMap(m => { const plan = m.pending_plan || m.pendingPlan; return plan?.status === "awaiting_confirm" ? [{ threadId: t.id, plan }] : [] }))
  const act = async (threadId: string, planId: string, confirm: boolean) => {
    setError(""); useFriday.getState().setActiveThread(threadId)
    try { if (confirm) await useFriday.getState().confirmPendingPlan(planId); else await useFriday.getState().cancelPendingPlan(planId) }
    catch (failure) { setError(String(failure)) }
    await history.refetch()
  }
  return <motion.aside initial={reduced ? false : { x: 8, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={reduced ? { opacity: 0 } : { x: 8, opacity: 0 }} transition={transition} className="wb-dock" aria-label="AI work panel"><header><div><span className="instrument-label">Alongside your workspace</span><strong>AI work</strong></div><span data-active={orb !== "idle"}>{orb === "idle" ? "Ready" : orb}</span><Button variant="ghost" size="icon-sm" aria-label="Close AI work panel" onClick={() => useWorkbench.getState().configure({ dock: false })}><X size={16} /></Button></header>
    <Tabs className="wb-assistant-tabs" value={dockTab} onValueChange={value => useWorkbench.getState().configure({ dockTab: value as DockTab })}>
    <AssistantTabList items={dockTabs} value={dockTab} />
    <div className="wb-dock-content">
      <TabsContent value="activity" className="assistant-panel"><div className="wb-panel-stack"><VoiceContract />{orb !== "idle" && <Button variant="outline" onClick={() => void cancelActiveExecution()}>Stop active work</Button>}{error && <p role="alert" className="wb-error">{error}</p>}
        {pending.map(({ threadId, plan }) => <InteractivePlanCard key={plan.id} plan={plan} onConfirm={id => void act(threadId, id, true)} onCancel={id => void act(threadId, id, false)} />)}
        {(last?.tool_calls || last?.toolCalls || []).map(call => <ToolCallCard key={call.id} call={call} />)}
        {(last?.tool_calls || last?.toolCalls || []).some(call => call.name === "project.terminal" && call.status === "ok") && <Button type="button" variant="outline" onClick={() => useWorkbench.getState().configure({ dockTab: "terminal" })}>Open interactive terminal<Terminal size={14} /></Button>}
        {orb === "idle" && !active.length && !pending.length && !history.isFetching && !history.isError && !(last?.tool_calls || last?.toolCalls)?.length && <WorkspaceCard className="assistant-idle">
          <WorkspaceCardHeader><Activity size={24} /><h3>A clear view of the work.</h3><p>FRIDAY’s plan, progress, and results appear here as you work.</p></WorkspaceCardHeader>
          <WorkspaceCardContent><ol className="assistant-contract">{["Heard", "Plan", "Doing", "Result"].map(label => <li key={label}>{label}</li>)}</ol><Button variant="outline" onClick={() => useWorkbench.getState().configure({ dockTab: "context" })}>Prepare context<ArrowRight size={14} /></Button></WorkspaceCardContent>
        </WorkspaceCard>}
        {(active.length > 0 || (history.isLoading && isDesktop) || history.isError) && <RunHistoryView runs={active} pending={history.isLoading && isDesktop} error={history.error?.message} reload={async () => { await history.refetch() }} />}
        <Button variant="ghost" onClick={() => useFriday.getState().setTab("history")}>Open all run history</Button>
      </div></TabsContent>
      <TabsContent value="context" className="assistant-panel"><ContextPanel /></TabsContent>
      <TabsContent value="changes" className="assistant-panel"><ChangesPanel /></TabsContent>
      <TabsContent value="terminal" className="assistant-panel" forceMount hidden={dockTab !== "terminal"}><InteractiveTerminal active={dockTab === "terminal"} /></TabsContent>
      <TabsContent value="harness" className="assistant-panel" forceMount hidden={dockTab !== "harness"}><HarnessPanel /></TabsContent>
    </div>
    </Tabs>
  </motion.aside>
}
