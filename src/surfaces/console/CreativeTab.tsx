import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { Download, Upload, Save, Undo2, Redo2, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { WorkspaceNavigation } from "@/components/workbench/WorkspaceNavigation"
import { AsciiLoader } from "@/components/ui/ascii-loader"
import { useCreative } from "@/lib/creative/store"
import { creativeArchive, importCreativeArchive, downloadBlob } from "@/lib/creative/archive"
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
  const projects = useProjects(p => p.projects), activeId = useProjects(p => p.activeId)
  useEffect(() => { if (!useCreative.getState().ready) void useCreative.getState().hydrate() }, [])
  const act = (fn: () => void) => { try { fn(); setIssue(null) } catch (e) { setIssue(String(e)) } }
  const exportProject = async () => { if (!s.document) return; setBusy(true); try { downloadBlob(await creativeArchive(s.document), `${s.document.name}.friday.zip`); setIssue(null) } catch (e) { setIssue(String(e)) } finally { setBusy(false) } }
  const importProject = async (file: File) => { setBusy(true); try { if (s.dirty) throw new Error("Save your draft before importing another project"); const document = await importCreativeArchive(file); useCreative.setState({ document, dirty: true, past: [], future: [] }); await useCreative.getState().save(); setIssue(null) } catch (e) { setIssue(String(e)) } finally { setBusy(false) } }
  return <div className="creative-workspace"><header className="studio-header"><div><span className="instrument-label">Creative workspace</span><h2>Studio</h2></div><div className="studio-actions">
    <select aria-label="Creative project" value={s.document?.id ?? ""} disabled={s.busy || busy} onChange={e => act(() => s.open(e.target.value))}><option value="" disabled>Choose a saved project</option>{s.documents.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}{s.document && !s.documents.some(d => d.id === s.document?.id) && <option value={s.document.id}>{s.document.name} · draft</option>}</select>
    <Button size="sm" variant="outline" disabled={!s.ready || s.busy} onClick={() => act(() => s.create(projects.find(p => p.id === activeId)?.name ?? "Untitled creative project", activeId ?? undefined))}><Plus size={14} />New</Button>
    <Button size="sm" variant="outline" disabled={!s.document || !s.dirty || s.busy} onClick={() => void s.save().catch(e => setIssue(String(e)))}><Save size={14} />{s.busy ? "Saving…" : "Save"}</Button>
    <Button size="sm" variant="ghost" aria-label="Undo creative edit" disabled={!s.past.length} onClick={s.undo}><Undo2 size={14} /></Button><Button size="sm" variant="ghost" aria-label="Redo creative edit" disabled={!s.future.length} onClick={s.redo}><Redo2 size={14} /></Button>
    <Button size="sm" variant="ghost" disabled={!s.document || busy} onClick={() => void exportProject()}><Download size={14} />Export project</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => file.current?.click()}><Upload size={14} />Import</Button><input type="file" ref={file} hidden accept=".zip" onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importProject(f) }} /></div></header>
    {(issue || s.error) && <p role="alert" className="studio-error">{issue || s.error}</p>}
    {s.document ? <><div className="studio-document-bar"><input aria-label="Creative project name" value={s.document.name} maxLength={120} onChange={e => s.edit(d => ({ ...d, name: e.target.value || "Untitled" }))} /><span className="studio-hint">{s.dirty ? "Unsaved draft" : `Saved revision ${s.document.revision}`} · {s.document.projectId ? projects.find(p => p.id === s.document?.projectId)?.name ?? "Originating project unavailable" : "Independent project"}</span></div>
      <WorkspaceNavigation items={[{ id: "nodes", label: "Nodes" }, { id: "web", label: "Web Studio" }, { id: "scene", label: "3D Studio" }, { id: "motion", label: "Motion Studio" }, {id:"video",label:"Video Studio"}]} value={s.view} label="Creative editors" onChange={(view: CreativeView) => useCreative.setState({ view })} />
      <Suspense fallback={<AsciiLoader label="Opening editor" />}><div className="studio-editor-host">{s.view === "nodes" && <Nodes key={s.document.id} />}{s.view === "web" && <Web key={s.document.id} />}{s.view === "scene" && <Scene key={s.document.id} />}{s.view === "motion" && <Motion key={s.document.id} />}{s.view === "video" && <Video key={s.document.id}/>}</div></Suspense></> : <div className="studio-empty"><h3>One project. Many ways to create.</h3><p>Connect a brief to a website, a scene, or a sequence. Save an editable project and export your work.</p><Button variant="outline" disabled={!s.ready} onClick={() => act(() => s.create())}>Create a project</Button></div>}
  </div>
}
