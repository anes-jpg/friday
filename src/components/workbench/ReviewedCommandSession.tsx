import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useProjects } from "@/lib/projects"
import { useFriday } from "@/lib/store"
import { isDesktop } from "@/lib/ipc"
import { requestFileAction } from "@/lib/workbench-files"
import { ToolCallCard } from "@/surfaces/console/ToolCallCard"

/** Keep the original reviewed command workflow alongside interactive shells. */
export function ReviewedCommandSession() {
  const activeId = useProjects(state => state.activeId)
  const project = useProjects(state => state.projects.find(candidate => candidate.id === activeId))
  const threads = useFriday(state => state.threads)
  const [drafts, setDrafts] = useState<Record<string, string>>({}), [pending, setPending] = useState(false), [error, setError] = useState("")
  const [selected, setSelected] = useState<string | null>(null)
  const key = project?.id || "personal", command = drafts[key] || ""
  const sessions = threads.filter(thread => thread.title.startsWith("Command: ") && thread.messages.some(message => message.projectId === activeId))
  const current = sessions.find(session => session.id === selected) || sessions[0]
  useEffect(() => { setError(""); setSelected(null) }, [activeId])
  const run = async () => {
    if (!project?.rootPath || !command.trim()) return
    const captured = command, capturedKey = key, projectId = project.id
    setPending(true); setError("")
    try {
      await requestFileAction(`Command: ${captured.trim()}`, "project.command", { command: captured.trim() }, projectId)
      setDrafts(state => state[capturedKey] === captured ? { ...state, [capturedKey]: "" } : state)
    } catch (failure) { setError(String(failure)) }
    finally { setPending(false) }
  }
  return <section className="workspace-reviewed-command"><h3>One command with review</h3><p>Run an individual command after reviewing its exact text. The draft stays here while you use other AI work tabs.</p>
    <form onSubmit={event => { event.preventDefault(); void run() }}><Input aria-label="Project command" placeholder="Enter a command…" value={command} onChange={event => setDrafts(state => ({ ...state, [key]: event.target.value }))} /><Button type="submit" variant="outline" disabled={pending || !isDesktop || !project?.rootPath || !command.trim()}>{pending ? "Preparing…" : "Review command"}</Button></form>
    {error && <p role="alert" className="wb-error">{error}</p>}
    {sessions.length > 0 && <details><summary>Reviewed command history</summary><div className="wb-session-tabs">{sessions.map(session => <Button type="button" key={session.id} size="sm" variant="ghost" aria-pressed={current?.id === session.id} onClick={() => setSelected(session.id)}>{session.title.slice(9)}</Button>)}</div>
      {current?.messages.filter(message => message.role === "assistant").map(message => <article key={message.id}><pre>{message.show || message.content}</pre>{(message.tool_calls || message.toolCalls || []).map(call => <ToolCallCard key={call.id} call={call} />)}</article>)}
    </details>}
  </section>
}
