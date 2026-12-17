import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { Box, Braces, Check, Clapperboard, Download, FileText, FolderPlus, GitBranch, PanelTop, Play, Redo2, Save, Trash2, Undo2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { artifactsForConversation, exportChatArtifact, openChatArtifactWorkflow, saveChatArtifactToWorkspace, useChatArtifacts, type ChatArtifact } from "@/lib/chat-artifacts"
import type { CreativeChatConversation, CreativeChatSelection } from "@/lib/creative-chat-contract"
import { useCreative } from "@/lib/creative/store"
import { creativeArchive, downloadBlob } from "@/lib/creative/archive"
import { useProjects } from "@/lib/projects"
import "@/styles/chat-artifacts.css"
import "@/styles/creative.css"

const Nodes = lazy(() => import("@/components/creative/NodeStudio").then(module => ({ default: module.NodeStudio })))
const Web = lazy(() => import("@/components/creative/WebStudio").then(module => ({ default: module.WebStudio })))
const Scene = lazy(() => import("@/components/creative/SceneStudio").then(module => ({ default: module.SceneStudio })))
const Motion = lazy(() => import("@/components/creative/MotionStudio").then(module => ({ default: module.MotionStudio })))
const Video = lazy(() => import("@/components/creative/VideoStudio").then(module => ({ default: module.VideoStudio })))
const Markdown = lazy(() => import("@/surfaces/console/Markdown").then(module => ({ default: module.Markdown })))

function ArtifactIcon({ artifact }: { artifact: ChatArtifact }) {
  if (artifact.payload.kind === "file") return artifact.payload.format === "markdown" || artifact.payload.format === "text" ? <FileText /> : <Braces />
  if (artifact.payload.kind === "tool") return <PanelTop />
  return artifact.payload.view === "scene" ? <Box /> : artifact.payload.view === "nodes" ? <GitBranch /> : artifact.payload.view === "web" ? <PanelTop /> : <Clapperboard />
}
function artifactKind(artifact: ChatArtifact) {
  return artifact.payload.kind === "studio" ? `${artifact.payload.view === "scene" ? "3D" : artifact.payload.view} project` : artifact.payload.kind === "tool" ? "Workflow brief" : `${artifact.payload.format} file`
}
export function ChatArtifactShelf({ conversation }: { conversation: CreativeChatConversation }) {
  const artifacts = useChatArtifacts(state => state.artifacts), storageError = useChatArtifacts(state => state.error)
  const [issue, setIssue] = useState<string | null>(null), [removeId, setRemoveId] = useState<string | null>(null)
  const cards = artifactsForConversation(artifacts, conversation)
  const act = (action: () => void | Promise<void>) => { setIssue(null); void Promise.resolve().then(action).catch(error => setIssue(String(error))) }
  if (!cards.length && !storageError && !issue) return null
  return <section className="chat-artifact-shelf" aria-label="Temporary chat artifacts">
    <header><span>On your worktable</span><small>Draft here. Save when ready.</small></header>
    <div className="chat-artifact-cards">{cards.map(artifact => <article className="chat-artifact-card" key={artifact.id} data-artifact-id={artifact.id}>
      <div className="chat-artifact-card-heading"><span className="chat-artifact-icon"><ArtifactIcon artifact={artifact} /></span><div><strong>{artifact.title}</strong><small>{artifactKind(artifact)} · Temporary draft</small></div></div>
      {artifact.payload.kind === "tool" ? <p>{artifact.payload.brief || "Add a brief, then choose where to work."}</p> : artifact.payload.kind === "file" ? <p>{artifact.payload.content.slice(0, 150) || "An empty page, ready for your ideas."}</p> : <p>Open the existing editor, experiment, and keep an editable copy.</p>}
      {artifact.saved && <small className="chat-artifact-receipt"><Check aria-hidden="true" />{artifact.saved.destinationChanged ? "Copy saved; destination changed. Inspect before saving again." : <>{artifact.saved.sourceRevision === artifact.revision ? "Copy saved" : "Earlier revision saved"}{artifact.saved.kind === "note" ? " as a workspace note" : " in Studio"}</>}</small>}
      <div className="chat-artifact-actions"><Button size="sm" variant="outline" onClick={() => act(() => useChatArtifacts.getState().open(artifact.id))}>Open draft</Button><Button size="icon-sm" variant="ghost" aria-label={`Export ${artifact.title}`} onClick={() => act(() => exportChatArtifact(artifact.id))}><Download /></Button><Button size="icon-sm" variant="ghost" aria-label={`Remove ${artifact.title}`} onClick={() => setRemoveId(artifact.id)}><Trash2 /></Button></div>
    </article>)}</div>
    {(issue || storageError) && <p className="chat-artifact-issue" role="alert">{issue || storageError}{storageError && <Button size="sm" variant="ghost" onClick={() => act(() => useChatArtifacts.getState().retry())}>Retry recovery save</Button>}</p>}
    <Dialog open={Boolean(removeId)} onOpenChange={open => { if (!open) setRemoveId(null) }}><DialogContent><DialogHeader><DialogTitle>Remove this temporary draft?</DialogTitle><DialogDescription>The card and its temporary edits will be removed. Copies already saved to a workspace or exported stay available.</DialogDescription></DialogHeader><DialogFooter><Button variant="ghost" onClick={() => setRemoveId(null)}>Keep draft</Button><Button variant="danger" onClick={() => { const id = removeId; if (id) act(() => { useChatArtifacts.getState().remove(id); setRemoveId(null) }) }}>Remove draft</Button></DialogFooter></DialogContent></Dialog>
  </section>
}

export function ChatArtifactHost() {
  const activeId = useChatArtifacts(state => state.activeId), artifact = useChatArtifacts(state => state.artifacts.find(value => value.id === state.activeId))
  return artifact && activeId ? <ArtifactDialog key={activeId} artifact={artifact} /> : null
}
function ArtifactDialog({ artifact }: { artifact: ChatArtifact }) {
  const projects = useProjects(state => state.projects), projectsReady = useProjects(state => state.ready), projectsError = useProjects(state => state.loadError)
  const storageError = useChatArtifacts(state => state.error)
  const studio = useCreative(), [issue, setIssue] = useState<string | null>(null), [status, setStatus] = useState("")
  const [busy, setBusy] = useState(false), [preview, setPreview] = useState(false)
  const [destination, setDestination] = useState<CreativeChatSelection | null>(() => artifact.projectId ? { projectId: artifact.projectId, expectedProjectRoot: artifact.expectedProjectRoot || "" } : null)
  const closing = useRef(false), hydrating = useRef(false)
  const ownsStudio = studio.temporary?.artifactId === artifact.id
  const blocked = busy || ownsStudio && studio.busy
  const destinations = projects.filter(project => project.status !== "archived")
  const selected = destinations.find(project => project.id === destination?.projectId && (project.rootPath || "") === destination.expectedProjectRoot)
  useEffect(() => {
    if (artifact.payload.kind !== "studio" || closing.current || useCreative.getState().temporary?.artifactId === artifact.id) return
    if (!useCreative.getState().ready) {
      if (hydrating.current) return
      hydrating.current = true
      void useCreative.getState().hydrate().then(() => { if (useChatArtifacts.getState().activeId === artifact.id && !useCreative.getState().ready) setIssue(useCreative.getState().error || "Studio could not load. Your card is kept.") }).catch(error => setIssue(String(error)))
      return
    }
    try {
      const current = useChatArtifacts.getState().artifacts.find(value => value.id === artifact.id)
      if (current?.payload.kind !== "studio") throw new Error("This creative draft is unavailable.")
      let revision = current.revision
      const origin = useCreative.getState()
      origin.openTemporary({ artifactId: artifact.id, document: current.payload.document, view: current.payload.view, onSave: document => {
        const live = useChatArtifacts.getState().artifacts.find(value => value.id === artifact.id)
        if (live?.payload.kind !== "studio" || live.revision !== revision) throw new Error("This chat card changed outside its editor. Keep the editor open and export the current draft before resolving the conflict.")
        try { useChatArtifacts.getState().update(artifact.id, revision, { title: document.name, payload: { ...live.payload, document } }) }
        finally { const next = useChatArtifacts.getState().artifacts.find(value => value.id === artifact.id); if (next?.revision === revision + 1) revision = next.revision }
      } }, { document: origin.document, activation: origin.activation })
      setIssue(null)
    } catch (error) { setIssue(String(error)) }
  }, [artifact.id, artifact.payload.kind, studio.ready])
  const act = async (action: () => void | Promise<void>) => { if (blocked) return; setBusy(true); setIssue(null); setStatus(""); try { await action() } catch (error) { setIssue(String(error)) } finally { setBusy(false) } }
  const checkpoint = async () => {
    if (artifact.payload.kind !== "studio") return
    const state = useCreative.getState()
    if (state.temporary?.artifactId !== artifact.id || state.busy) throw new Error("Wait for this temporary editor to be ready.")
    await state.save()
    if (useCreative.getState().temporary?.artifactId !== artifact.id || useCreative.getState().dirty) throw new Error("The draft changed while checkpointing. Try again with the current edits.")
  }
  const close = () => act(async () => {
    closing.current = true
    try { if (useCreative.getState().temporary?.artifactId === artifact.id) await useCreative.getState().closeTemporary(useCreative.getState().temporary!.id); useChatArtifacts.getState().close(artifact.id) }
    finally { closing.current = false }
  })
  const patch = (value: Partial<Pick<ChatArtifact, "title" | "payload">>) => {
    try { const current = useChatArtifacts.getState().artifacts.find(item => item.id === artifact.id); if (!current) throw new Error("This draft is unavailable."); useChatArtifacts.getState().update(artifact.id, current.revision, { title: current.title, payload: current.payload, ...value }); setIssue(null) }
    catch (error) { setIssue(String(error)) }
  }
  const save = () => act(async () => { if (!destination || !selected || !projectsReady || projectsError) throw new Error("Choose an available workspace first."); const captured = { ...destination }; await checkpoint(); const receipt = await saveChatArtifactToWorkspace(artifact.id, captured); setStatus(receipt.kind === "note" ? "Copy saved as a workspace note." : "Editable copy saved in this workspace’s Studio.") })
  const exportFile = () => act(async () => {
    if (artifact.payload.kind === "studio") {
      const current = useCreative.getState()
      if (current.temporary?.artifactId !== artifact.id || !current.document || current.busy) throw new Error("Wait for this temporary editor to be ready.")
      const snapshot = structuredClone(current.document)
      downloadBlob(await creativeArchive(snapshot), `${snapshot.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")}.friday.zip`)
      setStatus("Current editor snapshot handed to your browser’s download flow. Keep edits to checkpoint it in this chat.")
    } else { await exportChatArtifact(artifact.id); setStatus("File handed to your browser’s download flow.") }
  })
  let jsonIssue: string | null = null
  if (artifact.payload.kind === "file" && artifact.payload.format === "json") { try { JSON.parse(artifact.payload.content) } catch { jsonIssue = "JSON has a syntax error. You can keep editing or export the source as it is." } }
  return <Dialog open onOpenChange={open => { if (!open) void close() }}><DialogContent showCloseButton={false} className="chat-artifact-dialog">
    <DialogHeader className="chat-artifact-dialog-heading"><div><DialogTitle>{artifact.title}</DialogTitle><DialogDescription>Temporary {artifactKind(artifact)} · Kept in this conversation until you remove it.</DialogDescription></div><Button variant="ghost" size="icon" aria-label="Close temporary draft" disabled={blocked} onClick={() => void close()}><X /></Button></DialogHeader>
    <div className="chat-artifact-destination"><label>Save a copy to<select aria-label="Artifact destination workspace" value={selected?.id || ""} disabled={blocked || !projectsReady || Boolean(projectsError)} onChange={event => { const project = destinations.find(value => value.id === event.target.value); setDestination(project ? { projectId: project.id, expectedProjectRoot: project.rootPath || "" } : null); setStatus("") }}><option value="">Choose workspace…</option>{destinations.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label><Button size="sm" variant="primary" disabled={blocked || !selected || !projectsReady || Boolean(projectsError) || artifact.payload.kind === "studio" && !ownsStudio} onClick={() => void save()}><FolderPlus />{artifact.payload.kind === "studio" ? "Save Studio copy" : "Save as note"}</Button><Button size="sm" variant="outline" disabled={blocked || artifact.payload.kind === "studio" && !ownsStudio} onClick={() => void exportFile()}><Download />Export file</Button></div>
    {(issue || storageError || projectsError || studio.error && ownsStudio) && <p className="chat-artifact-issue" role="alert">{issue || storageError || projectsError || studio.error}</p>}{status && <p role="status" className="chat-artifact-status"><Check />{status}</p>}
    {artifact.payload.kind === "studio" ? <div className="creative-workspace chat-artifact-studio"><div className="chat-artifact-studio-bar"><span>{studio.dirty ? "Edits not checkpointed" : "Chat checkpoint retained"} · Workspace copy is separate</span><Button size="sm" variant="outline" disabled={blocked || !ownsStudio} onClick={() => void act(async () => { await checkpoint(); setStatus("Temporary edits checkpointed in this chat.") })}><Save />Keep edits</Button><Button size="icon-sm" variant="ghost" aria-label="Undo artifact edit" disabled={blocked || !ownsStudio || !studio.past.length} onClick={studio.undo}><Undo2 /></Button><Button size="icon-sm" variant="ghost" aria-label="Redo artifact edit" disabled={blocked || !ownsStudio || !studio.future.length} onClick={studio.redo}><Redo2 /></Button></div>{ownsStudio && studio.document ? <><label className="chat-artifact-name">Project name<input aria-label="Artifact project name" value={studio.document.name} maxLength={120} disabled={blocked} onChange={event => studio.edit(document => ({ ...document, name: event.target.value || "Untitled" }))} /></label><Suspense fallback={<p role="status">Opening existing editor…</p>}><div className="studio-editor-host" key={`${studio.document.id}:${studio.activation}`}>{studio.view === "nodes" && <Nodes />}{studio.view === "web" && <Web />}{studio.view === "scene" && <Scene />}{studio.view === "motion" && <Motion />}{studio.view === "video" && <Video />}</div></Suspense></> : <p role="status">{issue ? "Your draft is kept. Close and reopen after the current Studio operation finishes." : "Preparing temporary editor…"}</p>}</div>
      : <div className="chat-artifact-file"><label>Card title<input aria-label="Artifact title" value={artifact.title} maxLength={120} onChange={event => { if (event.target.value.trim()) patch({ title: event.target.value }) }} /></label>{artifact.payload.kind === "file" && <label>Export filename<input aria-label="Artifact filename" value={artifact.payload.filename} maxLength={160} onChange={event => { if (artifact.payload.kind === "file") patch({ payload: { ...artifact.payload, filename: event.target.value } }) }} /></label>}
        <div className="chat-artifact-file-toolbar"><span>{artifact.payload.kind === "tool" ? "Describe the work before opening its workspace tool." : "Source stays editable. Code and diagrams are saved as source files."}</span>{artifact.payload.kind === "file" && artifact.payload.format === "markdown" && <Button size="sm" variant="outline" aria-pressed={preview} onClick={() => setPreview(!preview)}>{preview ? "Edit source" : "Read preview"}</Button>}</div>
        {preview && artifact.payload.kind === "file" && artifact.payload.format === "markdown" ? <div className="chat-artifact-preview"><Suspense fallback={<p>Opening preview…</p>}><Markdown>{artifact.payload.content || "Your document is empty."}</Markdown></Suspense></div> : <textarea aria-label={artifact.payload.kind === "tool" ? "Workflow brief" : "Artifact source"} spellCheck={artifact.payload.kind === "tool" || artifact.payload.format === "markdown" || artifact.payload.format === "text"} value={artifact.payload.kind === "tool" ? artifact.payload.brief : artifact.payload.content} maxLength={artifact.payload.kind === "tool" ? 20_000 : 500_000} onChange={event => { const payload = artifact.payload; if (payload.kind === "file") patch({ payload: { ...payload, content: event.target.value } }); else if (payload.kind === "tool") patch({ payload: { ...payload, brief: event.target.value } }) }} />}
        {jsonIssue && <p role="status">{jsonIssue}</p>}{artifact.payload.kind === "tool" && <div className="chat-artifact-workflow-launch"><Button variant="outline" disabled={blocked || !selected || !projectsReady || Boolean(projectsError)} onClick={() => void act(() => { if (!destination) throw new Error("Choose a workspace first."); openChatArtifactWorkflow(artifact.id, { ...destination }); useChatArtifacts.getState().close(artifact.id) })}><Play />Open workspace workflow</Button><small>Your brief remains here. Opening the tool does not execute it.</small></div>}
      </div>}
    <DialogFooter><Button variant="ghost" disabled={blocked} onClick={() => void close()}>{blocked ? "Please wait…" : "Keep draft and close"}</Button></DialogFooter>
  </DialogContent></Dialog>
}
