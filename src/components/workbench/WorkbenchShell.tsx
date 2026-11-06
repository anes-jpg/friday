import { useEffect, useRef, useState } from "react"
import { FolderOpen, PanelLeft, PanelRight, Columns2, Rows2, Search, Puzzle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useQuery } from "@tanstack/react-query"
import { useWorkbench } from "@/lib/workbench"
import { useProjects } from "@/lib/projects"
import { useFriday } from "@/lib/store"
import { useSettings } from "@/lib/settings"
import { invokeCommand, isDesktop } from "@/lib/ipc"
import { attachNativeFile, openBrowserFile, openNativeFile } from "@/lib/workbench-files"
import { FilePane } from "./FilePane"
import { WorkDock } from "./WorkDock"
import { ProjectExplorer, flattenFiles } from "./ProjectExplorer"
import type { ProjectFileNode } from "@/lib/types"
import { useExtensions } from "@/lib/extensions"
import { WorkspaceMenu } from "./WorkspaceMenu"

export function WorkbenchShell({ children }: { children: React.ReactNode }) {
  useEffect(() => { void useExtensions.getState().hydrate() }, [])
  useEffect(() => {
    const compact = window.matchMedia("(max-width: 980px)")
    const collapse = () => { if (compact.matches) useWorkbench.getState().configure({ dock: false, explorer: false }) }
    collapse(); compact.addEventListener("change", collapse)
    return () => compact.removeEventListener("change", collapse)
  }, [])
  const layout = useWorkbench(s => s.layout)
  const documents = useWorkbench(s => s.documents)
  const storageError = useWorkbench(s => s.storageError)
  const activeId = useProjects(s => s.activeId)
  const projects = useProjects(s => s.projects)
  const project = projects.find(p => p.id === activeId)
  const settings = useSettings(s => s.saved)
  const provider = settings.profiles.find(p => p.id === (project?.providerId || settings.activeProfileId))
  const orb = useFriday(s => s.orb)
  const [error, setError] = useState("")
  const [quickOpen, setQuickOpen] = useState(false)
  const [query, setQuery] = useState("")
  const fileInput = useRef<HTMLInputElement>(null)
  const split = useRef<HTMLDivElement>(null)
  const tree = useQuery({ queryKey: ["workbench-tree", project?.rootPath], enabled: isDesktop && quickOpen && Boolean(project?.rootPath), queryFn: () => invokeCommand<ProjectFileNode[]>("inspect_project_tree", { path: project?.rootPath, maxDepth: 5 }) })
  const openFiles = async () => {
    if (!isDesktop) { fileInput.current?.click(); return }
    setError("")
    try { for (const path of await invokeCommand<string[]>("workbench_choose_files")) await openNativeFile(path, "side", project?.id) } catch (failure) { setError(String(failure)) }
  }
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return
      if (event.key.toLowerCase() === "p") { event.preventDefault(); setQuickOpen(true) }
      if (event.shiftKey && event.key.toLowerCase() === "t") { event.preventDefault(); useWorkbench.getState().reopen() }
      if (event.key === "\\") { event.preventDefault(); useWorkbench.getState().configure({ direction: useWorkbench.getState().layout.direction === "horizontal" ? "vertical" : "horizontal" }) }
    }
    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  }, [])
  useEffect(() => {
    if (!isDesktop) return
    let disposed = false
    let unlisten: (() => void) | undefined
    void import("@tauri-apps/api/webviewWindow").then(async ({ getCurrentWebviewWindow }) => {
      const stop = await getCurrentWebviewWindow().onDragDropEvent(event => {
        if (event.payload.type !== "drop") return
        const paths = event.payload.paths
        // Tauri reports physical pixels; DOM hit testing uses CSS pixels.
        const hit = document.elementFromPoint(event.payload.position.x / window.devicePixelRatio, event.payload.position.y / window.devicePixelRatio)
        const attach = Boolean(hit?.closest("[data-workbench-attachment-drop]"))
        const pane = hit?.closest("[data-workbench-pane]")?.getAttribute("data-workbench-pane") === "main" ? "main" : "side"
        void (async () => { try { for (const path of paths) { if (attach) await attachNativeFile(path); else await openNativeFile(path, pane, useProjects.getState().activeId || undefined) } } catch (failure) { setError(String(failure)) } })()
      })
      if (disposed) stop(); else unlisten = stop
    }).catch(failure => setError(String(failure)))
    return () => { disposed = true; unlisten?.() }
  }, [])
  const hasSide = documents.some(d => d.pane === "side")
  const setRatio = (ratio: number) => useWorkbench.getState().configure({ ratio: Math.max(3, Math.min(7, ratio)) })
  const actions = [
    { title: "Open files", run: () => void openFiles() },
    { title: "Skills and plugin marketplace", run: () => useFriday.getState().setTab("skills") },
    { title: "Open all workspace commands", run: () => useFriday.getState().setPalette(true) },
    { title: "Show AI work", run: () => useWorkbench.getState().configure({ dock: true, dockTab: "activity" }) },
    { title: "Reopen closed tab", run: () => useWorkbench.getState().reopen() },
  ]
  return <div className="wb-shell">
    <div className="wb-toolbar" aria-label="Workspace controls">
      <div className="wb-tool-group" role="group" aria-label="Files and layout">
      <Button variant="ghost" size="icon-sm" aria-label="Toggle project explorer" aria-pressed={layout.explorer} onClick={() => useWorkbench.getState().configure({ explorer: !layout.explorer })}><PanelLeft /></Button>
      <Button variant="ghost" size="sm" onClick={() => void openFiles()}><FolderOpen />Open files</Button>
      <Button variant="ghost" size="icon-sm" aria-label="Quick open files and commands" title="Quick open (Ctrl+P)" onClick={() => setQuickOpen(true)}><Search /></Button>
      <Button variant="ghost" size="icon-sm" aria-label={layout.direction === "horizontal" ? "Split top and bottom" : "Split side by side"} onClick={() => useWorkbench.getState().configure({ direction: layout.direction === "horizontal" ? "vertical" : "horizontal" })}>{layout.direction === "horizontal" ? <Rows2 /> : <Columns2 />}</Button>
      <WorkspaceMenu />
      </div>
      <span className="wb-toolbar-spacer" />
      <div className="wb-tool-group" role="group" aria-label="Workspace assistance">
      <Button variant="ghost" size="sm" onClick={() => useFriday.getState().setTab("skills")}><Puzzle />Extensions</Button>
      <Button variant="ghost" size="sm" aria-pressed={layout.dock} onClick={() => useWorkbench.getState().configure({ dock: !layout.dock })}><PanelRight />AI work</Button>
      </div>
    </div>
    <input ref={fileInput} type="file" multiple className="sr-only" aria-label="Open workspace files" onChange={event => { const files = Array.from(event.target.files || []); void (async () => { try { for (const file of files) await openBrowserFile(file) } catch (failure) { setError(String(failure)) } })(); event.target.value = "" }} />
    {(error || storageError) && <p role="alert" className="wb-error">{error || storageError}<Button size="sm" variant="ghost" onClick={() => setError("")}>Dismiss</Button></p>}
    <div className="wb-body">
      {layout.explorer && <ProjectExplorer />}
      <div ref={split} className="wb-split" data-direction={layout.direction} data-ratio={layout.ratio} data-maximized={hasSide ? layout.maximized : "none"}>
        <div className="wb-main"><FilePane pane="main">{children}</FilePane></div>
        {hasSide && <><div className="wb-resizer" role="separator" tabIndex={0} aria-label="Resize file split" aria-orientation={layout.direction === "horizontal" ? "vertical" : "horizontal"} aria-valuemin={30} aria-valuemax={70} aria-valuenow={layout.ratio * 10} onKeyDown={event => { if (["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown", "Home", "End"].includes(event.key)) { event.preventDefault(); setRatio(event.key === "Home" ? 3 : event.key === "End" ? 7 : layout.ratio + (["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 1)) } }} onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)} onPointerMove={event => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId) || !split.current) return
          const bounds = split.current.getBoundingClientRect()
          const horizontal = getComputedStyle(split.current).flexDirection === "row"
          const ratio = Math.round(10 * (horizontal ? (event.clientX - bounds.left) / bounds.width : (event.clientY - bounds.top) / bounds.height))
          if (Math.max(3, Math.min(7, ratio)) !== layout.ratio) setRatio(ratio)
        }} onPointerUp={event => event.currentTarget.releasePointerCapture(event.pointerId)} /><div className="wb-side"><FilePane pane="side" /></div></>}
      </div>
      {layout.dock && <WorkDock />}
    </div>
    <footer className="wb-statusbar"><span>{project?.name || "Personal workspace"}</span><span title={provider?.baseUrl}>{provider ? `${provider.name} · ${provider.model}` : "Choose a model provider in Settings"}</span><span>{isDesktop ? "Windows" : "Browser preview"} · {orb === "idle" ? "Ready" : orb}</span><span>{documents.filter(d => d.content !== d.saved).length} drafts</span></footer>
    <Dialog open={quickOpen} onOpenChange={setQuickOpen}><DialogContent><DialogHeader><DialogTitle>Quick open</DialogTitle><DialogDescription>Files, open tabs, and workspace commands. Ctrl+P opens this menu.</DialogDescription></DialogHeader><Input aria-label="Search files and commands" value={query} onChange={event => setQuery(event.target.value)} autoFocus placeholder="Search…" /><div className="wb-quick-results">
      {actions.filter(a => a.title.toLowerCase().includes(query.toLowerCase())).map(action => <Button variant="ghost" key={action.title} onClick={() => { setQuickOpen(false); action.run() }}>{action.title}</Button>)}
      {documents.filter(d => d.title.toLowerCase().includes(query.toLowerCase())).map(d => <Button variant="ghost" key={d.id} onClick={() => { useWorkbench.getState().select(d.pane, d.id); setQuickOpen(false) }}>Open tab · {d.title}</Button>)}
      {tree.isError && <p role="alert">{tree.error.message}</p>}
      {flattenFiles(tree.data || []).filter(n => n.path.toLowerCase().includes(query.toLowerCase())).slice(0, 100).map(file => <Button variant="ghost" key={file.path} onClick={() => { setQuickOpen(false); void openNativeFile(file.path, "side", project?.id).catch(failure => setError(String(failure))) }}>{file.name}</Button>)}
    </div></DialogContent></Dialog>
  </div>
}
