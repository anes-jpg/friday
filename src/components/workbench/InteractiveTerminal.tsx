import { lazy, Suspense, useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { useProjects } from "@/lib/projects"
import { requestFileAction } from "@/lib/workbench-files"
import { listWorkspaceTerminals, stopWorkspaceTerminal } from "@/lib/workspace-terminal"
import { isDesktop } from "@/lib/ipc"
import { ReviewedCommandSession } from "./ReviewedCommandSession"
import "@/styles/workspace-tools.css"

const TerminalScreen = lazy(() => import("./TerminalScreen"))
export function InteractiveTerminal({ active }: { active: boolean }) {
  const activeId = useProjects(state => state.activeId)
  const project = useProjects(state => state.projects.find(item => item.id === activeId))
  const [selected, setSelected] = useState<string | null>(null), [error, setError] = useState(""), [pending, setPending] = useState(false)
  useEffect(() => { setSelected(null); setError("") }, [activeId, project?.rootPath])
  const sessions = useQuery({ queryKey: ["workspace-terminals", activeId, project?.rootPath], enabled: active && isDesktop && Boolean(project?.rootPath),
    queryFn: () => listWorkspaceTerminals(project?.id || ""), refetchInterval: active ? 1500 : false, refetchIntervalInBackground: false })
  const current = sessions.data?.find(session => session.session_id === selected) || sessions.data?.[0]
  const start = async () => {
    if (!project?.rootPath) return
    setPending(true); setError("")
    try { await requestFileAction("Open interactive project terminal", "project.terminal", { cols: 80, rows: 24 }, project.id) }
    catch (failure) { setError(String(failure)) }
    finally { setPending(false) }
  }
  return <div className="wb-panel-stack workspace-terminal-panel"><h3>Interactive terminal</h3><p className="wb-path">{project?.rootPath || "Select a project with an attached folder"}</p>
    <p>Review opening PowerShell once. After confirmation, typing and pasting execute directly in that session. Your shell and its working directory stay alive until you stop them.</p>
    <div className="workspace-terminal-actions"><Button type="button" variant="outline" disabled={!isDesktop || !project?.rootPath || pending} onClick={() => void start()}>{pending ? "Preparing…" : "Review new terminal"}</Button>
      {current?.state === "running" && <Button type="button" variant="outline" onClick={() => { setError(""); void stopWorkspaceTerminal(current).then(() => sessions.refetch()).catch(failure => setError(String(failure))) }}>Stop terminal</Button>}
    </div>
    {!isDesktop && <p>Interactive shells are available in the Windows app.</p>}
    {(error || sessions.error) && <p className="wb-error" role="alert">{error || sessions.error?.message}</p>}
    <div className="workspace-terminal-tabs">{sessions.data?.map((session, index) => <Button key={session.session_id} type="button" variant="ghost" size="sm" aria-pressed={session.session_id === current?.session_id} onClick={() => { setSelected(session.session_id); setError("") }}>Shell {sessions.data.length - index} · {session.state}</Button>)}</div>
    {current && <><p>{current.state}{current.exit_code !== null ? ` · exit ${current.exit_code}` : ""}</p>{active && <Suspense fallback={<p>Opening terminal…</p>}><TerminalScreen session={current} onError={setError} /></Suspense>}
      <details><summary>Saved terminal evidence</summary><p className="wb-path">{current.evidence_path}</p><p>The first 256 KiB of output is retained. Sessions from a previous app launch stay stopped; review a new session to continue.</p></details></>}
    <ReviewedCommandSession />
  </div>
}
