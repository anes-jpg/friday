import { useEffect, useState } from "react"
import { Bookmark, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useProjects } from "@/lib/projects"
import { useWorkbench } from "@/lib/workbench"
import "@/styles/workspace-tools.css"

export function WorkspaceSnapshots() {
  const [open, setOpen] = useState(false), [name, setName] = useState(""), [error, setError] = useState("")
  const activeId = useProjects(state => state.activeId)
  const project = useProjects(state => state.projects.find(candidate => candidate.id === activeId))
  const snapshots = useWorkbench(state => state.snapshots)
  const projectId = project?.id || null, root = project?.rootPath || null
  useEffect(() => {
    const show = () => setOpen(true)
    window.addEventListener("friday:workspace-snapshots", show)
    return () => window.removeEventListener("friday:workspace-snapshots", show)
  }, [])
  useEffect(() => { setName(""); setError("") }, [projectId, root])
  return <>
    <Button variant="ghost" size="sm" type="button" className="workspace-snapshots-button" aria-label="Workspace snapshots" title="Workspace snapshots" onDoubleClick={event => event.stopPropagation()} onClick={() => setOpen(true)}><Bookmark aria-hidden="true" /><span>Snapshots</span></Button>
    <Dialog open={open} onOpenChange={setOpen}><DialogContent className="workspace-snapshots-dialog"><DialogHeader><DialogTitle>Workspace snapshots</DialogTitle><DialogDescription>Save the pane layout, open-tab positions and selected skills for {project?.name || "your personal workspace"}. Restore rearranges tabs that are still open and preserves every current draft.</DialogDescription></DialogHeader>
      <form className="workspace-snapshots-form" onSubmit={event => { event.preventDefault(); setError(""); try { useWorkbench.getState().saveSnapshot(name, projectId, root); setName("") } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) } }}>
        <Input aria-label="Snapshot name" maxLength={80} placeholder="Name this layout…" value={name} onChange={event => setName(event.target.value)} />
        <Button type="submit" disabled={!name.trim()}>Save snapshot</Button>
      </form>
      {error && <p role="alert" className="wb-error">{error}</p>}
      <div className="workspace-snapshots-list">{snapshots.filter(snapshot => snapshot.projectId === projectId).map(snapshot => <article key={snapshot.id}><div><strong>{snapshot.name}</strong><p>{snapshot.tabs.length} tabs · {new Date(snapshot.createdAt).toLocaleDateString()}</p>{snapshot.projectRoot !== root && <p>Project folder changed. This snapshot cannot be restored.</p>}</div><Button type="button" variant="outline" size="sm" disabled={snapshot.projectRoot !== root} onClick={() => { setError(""); try { useWorkbench.getState().restoreSnapshot(snapshot.id, projectId, root); setOpen(false) } catch (failure) { setError(String(failure)) } }}>Restore</Button><Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove snapshot ${snapshot.name}`} onClick={() => { setError(""); try { useWorkbench.getState().removeSnapshot(snapshot.id) } catch (failure) { setError(String(failure)) } }}><Trash2 aria-hidden="true" size={16} /></Button></article>)}</div>
      {!snapshots.some(snapshot => snapshot.projectId === projectId) && <p>No snapshots saved for this workspace yet.</p>}
    </DialogContent></Dialog>
  </>
}
