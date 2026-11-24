import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { Download, Upload, Save, Undo2, Redo2, Plus, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { WorkspaceNavigation } from "@/components/workbench/WorkspaceNavigation"
import { AsciiLoader } from "@/components/ui/ascii-loader"
import { MotionRegion } from "@/components/motion/MotionRegion"
import { useCreative, type CreativeOwner } from "@/lib/creative/store"
import { creativeArchive, downloadBlob } from "@/lib/creative/archive"
import { useProjects } from "@/lib/projects"
import type { CreativeView } from "@/lib/creative/schema"
import "@/styles/creative.css"
const Nodes = lazy(() => import("@/components/creative/NodeStudio").then(m => ({ default: m.NodeStudio })))
const Web = lazy(() => import("@/components/creative/WebStudio").then(m => ({ default: m.WebStudio })))
const Scene = lazy(() => import("@/components/creative/SceneStudio").then(m => ({ default: m.SceneStudio })))
const Motion = lazy(() => import("@/components/creative/MotionStudio").then(m => ({ default: m.MotionStudio })))
const Video = lazy(() => import("@/components/creative/VideoStudio").then(m => ({ default: m.VideoStudio })))
export function CreativeTab() {
  const s = useCreative(), file = useRef<HTMLInputElement>(null), [busy, setBusy] = useState(false), [issue, setIssue] = useState<string | null>(null)
  const [reloadTarget, setReloadTarget] = useState<CreativeOwner | null>(null)
  const projects = useProjects(p => p.projects), activeId = useProjects(p => p.activeId)
  useEffect(() => { if (!useCreative.getState().ready) void useCreative.getState().hydrate() }, [])
  const act = (fn: () => void) => { try { fn(); setIssue(null) } catch (e) { setIssue(String(e)) } }
  const exportProject = async () => { if (!s.document) return; setBusy(true); try { downloadBlob(await creativeArchive(s.document), `${s.document.name}.friday.zip`); setIssue(null) } catch (e) { setIssue(String(e)) } finally { setBusy(false) } }
  const importProject = async (file: File) => { try { await useCreative.getState().importProject(file); setIssue(null) } catch (e) { setIssue(String(e)) } }
  const reloadProject = async () => { if (!reloadTarget) return; try { await useCreative.getState().reloadProject(reloadTarget); setIssue(null) } catch (e) { setIssue(String(e)) } finally { setReloadTarget(null) } }
  const editorKey = `${s.document?.id}:${s.activation}`
  return <div className="creative-workspace"><header className="studio-header"><div><span className="instrument-label">Creative workspace</span><h2>Studio</h2></div><div className="studio-actions">
    <select aria-label="Creative project" value={s.document?.id ?? ""} disabled={s.workflowLocked || s.busy || s.importing || s.reloading || busy} onChange={e => act(() => s.open(e.target.value))}><option value="" disabled>Choose a saved project</option>{s.documents.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}{s.document && !s.documents.some(d => d.id === s.document?.id) && <option value={s.document.id}>{s.document.name} · draft</option>}</select>
    <Button size="sm" variant="outline" disabled={s.workflowLocked || !s.ready || s.busy || s.reloading} onClick={() => act(() => s.create(projects.find(p => p.id === activeId)?.name ?? "Untitled creative project", activeId ?? undefined))}><Plus size={14} />New</Button>
    <Button size="sm" variant="outline" disabled={s.workflowLocked || !s.document || !s.dirty || s.busy || s.reloading} onClick={() => void s.save().catch(e => setIssue(String(e)))}><Save size={14} />{s.busy ? "Saving…" : "Save"}</Button>
    <Button size="sm" variant="ghost" aria-label="Undo creative edit" disabled={s.workflowLocked || !s.past.length} onClick={s.undo}><Undo2 size={14} /></Button><Button size="sm" variant="ghost" aria-label="Redo creative edit" disabled={s.workflowLocked || !s.future.length} onClick={s.redo}><Redo2 size={14} /></Button>
    <Button size="sm" variant="ghost" disabled={!s.document || busy || s.importing || s.reloading} onClick={() => void exportProject()}><Download size={14} />Export project</Button><Button size="sm" variant="ghost" disabled={!s.document || !s.documents.some(d => d.id === s.document?.id) || s.busy || busy || s.importing || s.reloading} onClick={() => { if (s.document) { setReloadTarget({ document: s.document, activation: s.activation }); setIssue(null) } }}><RotateCcw size={14} />Reload saved</Button><Button size="sm" variant="ghost" disabled={!s.ready || s.busy || busy || s.importing || s.reloading} onClick={() => file.current?.click()}><Upload size={14} />Import</Button><input type="file" ref={file} hidden accept=".zip" onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importProject(f) }} /></div></header>
    {(issue || s.error) && <p role="alert" className="studio-error">{issue || s.error}</p>}
    <Dialog open={reloadTarget !== null} onOpenChange={open => { if (!open && !s.reloading) setReloadTarget(null) }}><DialogContent showCloseButton={!s.reloading}><DialogHeader><DialogTitle>Reload saved version?</DialogTitle><DialogDescription>This discards unsaved changes and undo history for “{reloadTarget?.document.name}”. Export the project first if you need a copy. FRIDAY will read the latest saved version.</DialogDescription></DialogHeader><DialogFooter><Button variant="ghost" disabled={s.reloading} onClick={() => setReloadTarget(null)}>Keep editing</Button><Button variant="danger" disabled={s.reloading} onClick={() => void reloadProject()}>{s.reloading ? "Reloading…" : "Discard draft and reload"}</Button></DialogFooter></DialogContent></Dialog>
    {s.document ? <><div className="studio-document-bar"><input aria-label="Creative project name" disabled={s.workflowLocked} value={s.document.name} maxLength={120} onChange={e => s.edit(d => ({ ...d, name: e.target.value || "Untitled" }))} /><span className="studio-hint">{s.dirty ? "Unsaved draft" : `Saved revision ${s.document.revision}`} · {s.document.projectId ? projects.find(p => p.id === s.document?.projectId)?.name ?? "Originating project unavailable" : "Independent project"}</span></div>
      {s.workflowLocked && s.view !== "nodes" && <div className="studio-toolbar" role="status"><span>Workflow in progress. Return to Nodes to review or cancel.</span><Button variant="outline" size="sm" onClick={() => useCreative.setState({ view: "nodes" })}>Open workflow</Button></div>}
      <WorkspaceNavigation items={[{ id: "nodes", label: "Nodes" }, { id: "web", label: "Web Studio" }, { id: "scene", label: "3D Studio" }, { id: "motion", label: "Motion Studio" }, {id:"video",label:"Video Studio"}]} value={s.view} label="Creative editors" onChange={(view: CreativeView) => useCreative.setState({ view })} />
      <Suspense fallback={<AsciiLoader label="Opening editor" />}><MotionRegion changeKey={s.view} className="studio-editor-host">{s.view === "nodes" && <Nodes key={editorKey} />}{s.view === "web" && <Web key={editorKey} />}{s.view === "scene" && <Scene key={editorKey} />}{s.view === "motion" && <Motion key={editorKey} />}{s.view === "video" && <Video key={editorKey}/>}</MotionRegion></Suspense></> : <div className="studio-empty"><h3>One project. Many ways to create.</h3><p>Connect a brief to a website, a scene, or a sequence. Save an editable project and export your work.</p><Button variant="outline" disabled={!s.ready} onClick={() => act(() => s.create())}>Create a project</Button></div>}
  </div>
}
