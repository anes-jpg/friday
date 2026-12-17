import { useCallback, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useQuery } from "@tanstack/react-query"
import { useWorkbench } from "@/lib/workbench"
import { useProjects } from "@/lib/projects"
import { useFriday } from "@/lib/store"
import { useSettings } from "@/lib/settings"
import { invokeCommand, isDesktop } from "@/lib/ipc"
import { attachNativeFile, captureAttachmentOwner, openBrowserFile, openNativeFile } from "@/lib/workbench-files"
import { FilePane } from "./FilePane"
import { WorkDock } from "./WorkDock"
import { ProjectExplorer, flattenFiles } from "./ProjectExplorer"
import type { ProjectFileNode } from "@/lib/types"
import { useExtensions } from "@/lib/extensions"
import { openConsoleApp } from "@/lib/work-navigation"
import { AnimatePresence } from "motion/react"

export function WorkbenchShell({ children, mode = "work" }: { children: React.ReactNode; mode?: "home" | "work" | "overview" }) {
  const isHome = mode === "home"
  const isLanding = mode !== "work"
  const revealFiles = useCallback(() => {
    const record = { view: "code" }
    sessionStorage.setItem("friday-work-view", "code")
    sessionStorage.setItem("friday-open-work-record", JSON.stringify(record))
    useFriday.getState().setTab("projects")
    window.dispatchEvent(new CustomEvent("friday:open-work-record", { detail: record }))
  }, [])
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
  const quickOpenOrigin = useRef<HTMLElement | null>(null)
  const split = useRef<HTMLDivElement>(null)
  const tree = useQuery({ queryKey: ["workbench-tree", project?.rootPath], enabled: isDesktop && quickOpen && Boolean(project?.rootPath), queryFn: () => invokeCommand<ProjectFileNode[]>("inspect_project_tree", { path: project?.rootPath, maxDepth: 5 }) })
  const openFiles = useCallback(async () => {
    if (!isDesktop) { fileInput.current?.click(); return }
    const origin = useFriday.getState().tab
    setError("")
    try {
      const paths = await invokeCommand<string[]>("workbench_choose_files")
      for (const path of paths) await openNativeFile(path, "side", project?.id)
      if (paths.length && isLanding && useFriday.getState().tab === origin) revealFiles()
    } catch (failure) { setError(String(failure)) }
  }, [project?.id, isLanding, revealFiles])
  useEffect(() => {
    const chooseFiles = () => { void openFiles() }
    window.addEventListener("friday:choose-workspace-files", chooseFiles)
    return () => window.removeEventListener("friday:choose-workspace-files", chooseFiles)
  }, [openFiles])
  useEffect(() => {
    const openQuick = () => {
      if (!quickOpen) quickOpenOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      setQuickOpen(true)
    }
    window.addEventListener("friday:quick-open", openQuick)
    return () => window.removeEventListener("friday:quick-open", openQuick)
  }, [quickOpen])
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return
      if (event.key.toLowerCase() === "p") {
        event.preventDefault()
        if (!quickOpen) quickOpenOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
        setQuickOpen(true)
      }
      if (event.shiftKey && event.key.toLowerCase() === "t") { event.preventDefault(); const canReopen = useWorkbench.getState().closed.length > 0; useWorkbench.getState().reopen(); if (canReopen && isLanding) revealFiles() }
      if (event.key === "\\") { event.preventDefault(); useWorkbench.getState().configure({ direction: useWorkbench.getState().layout.direction === "horizontal" ? "vertical" : "horizontal" }); if (isLanding) revealFiles() }
    }
    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  }, [quickOpen, isLanding, revealFiles])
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
        const owner = captureAttachmentOwner(), projectId = useProjects.getState().activeId || undefined, origin = useFriday.getState().tab
        void (async () => { try { for (const path of paths) { if (attach) await attachNativeFile(path, owner); else await openNativeFile(path, pane, projectId) } if (!attach && paths.length && isLanding && useFriday.getState().tab === origin) revealFiles() } catch (failure) { setError(String(failure)) } })()
      })
      if (disposed) stop(); else unlisten = stop
    }).catch(failure => setError(String(failure)))
    return () => { disposed = true; unlisten?.() }
  }, [isLanding, revealFiles])
  const hasSide = !isLanding && documents.some(d => d.pane === "side")
  const setRatio = (ratio: number) => useWorkbench.getState().configure({ ratio: Math.max(3, Math.min(7, ratio)) })
  const actions = [
    { title: "Open files", run: () => void openFiles() },
    { title: "Skills and plugin marketplace", run: () => openConsoleApp("skills") },
    { title: "Open all workspace commands", run: () => useFriday.getState().setPalette(true) },
    { title: "Show AI work", run: () => { if (isLanding) openConsoleApp("chat"); useWorkbench.getState().configure({ dock: true, dockTab: "activity" }) } },
    { title: !isLanding && layout.explorer ? "Hide project explorer" : "Show project explorer", run: () => { if (isLanding) revealFiles(); useWorkbench.getState().configure({ explorer: isLanding || !layout.explorer }) } },
    ...(!isLanding ? [
    { title: "Split side by side", run: () => useWorkbench.getState().configure({ direction: "horizontal", maximized: "none" }) },
    { title: "Split top and bottom", run: () => useWorkbench.getState().configure({ direction: "vertical", maximized: "none" }) },
    { title: "Save layout", run: () => useWorkbench.getState().saveLayout() },
    { title: "Restore layout", run: () => useWorkbench.getState().restoreLayout() },
    { title: "Named workspace snapshots", run: () => window.dispatchEvent(new Event("friday:workspace-snapshots")) },
    ] : []),
    { title: "Reopen closed tab", run: () => { const canReopen = useWorkbench.getState().closed.length > 0; useWorkbench.getState().reopen(); if (canReopen && isLanding) revealFiles() } },
  ]
  return <div className="wb-shell" data-workbench-mode={mode} data-friday-context-kind="workspace" data-friday-context-name={project?.name || "Personal workspace"} data-friday-context-project-id={project?.id} data-friday-context-root-path={project?.rootPath} data-friday-context-mode={mode} data-friday-context-explorer-open={Boolean(layout.explorer && !isLanding)}>
    <input ref={fileInput} type="file" multiple className="sr-only" aria-label="Open workspace files" onChange={event => { const files = Array.from(event.target.files || []), origin = useFriday.getState().tab; void (async () => { try { for (const file of files) await openBrowserFile(file); if (files.length && isLanding && useFriday.getState().tab === origin) revealFiles() } catch (failure) { setError(String(failure)) } })(); event.target.value = "" }} />
    {(error || storageError) && <p role="alert" className="wb-error">{error || storageError}<Button size="sm" variant="ghost" onClick={() => setError("")}>Dismiss</Button></p>}
    <div className="wb-body">
      <AnimatePresence initial={false}>{!isLanding && layout.explorer && <ProjectExplorer key="project-explorer" animatePanel />}</AnimatePresence>
      <div ref={split} className="wb-split" data-direction={layout.direction} data-ratio={layout.ratio} data-maximized={hasSide ? layout.maximized : "none"}>
        <div className="wb-main">{isHome ? children : <FilePane pane="main" overview={mode === "overview"}>{children}</FilePane>}</div>
        {hasSide && <><div className="wb-resizer" role="separator" tabIndex={0} aria-label="Resize file split" aria-orientation={layout.direction === "horizontal" ? "vertical" : "horizontal"} aria-valuemin={30} aria-valuemax={70} aria-valuenow={layout.ratio * 10} onKeyDown={event => { if (["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown", "Home", "End"].includes(event.key)) { event.preventDefault(); setRatio(event.key === "Home" ? 3 : event.key === "End" ? 7 : layout.ratio + (["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 1)) } }} onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)} onPointerMove={event => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId) || !split.current) return
          const bounds = split.current.getBoundingClientRect()
          const horizontal = getComputedStyle(split.current).flexDirection === "row"
          const ratio = Math.round(10 * (horizontal ? (event.clientX - bounds.left) / bounds.width : (event.clientY - bounds.top) / bounds.height))
          if (Math.max(3, Math.min(7, ratio)) !== layout.ratio) setRatio(ratio)
        }} onPointerUp={event => event.currentTarget.releasePointerCapture(event.pointerId)} /><div className="wb-side"><FilePane pane="side" /></div></>}
      </div>
      <AnimatePresence initial={false}>{!isLanding && layout.dock && <WorkDock key="ai-work-dock" />}</AnimatePresence>
    </div>
    {mode !== "home" && <footer className="wb-statusbar"><span>{project?.name || "Personal workspace"}</span><span title={provider?.baseUrl}>{provider ? `${provider.name} · ${provider.model}` : "Choose a model provider in Settings"}</span><span>{isDesktop ? "Windows" : "Browser preview"} · {orb === "idle" ? "Ready" : orb}</span><span>{documents.filter(d => d.content !== d.saved).length} drafts</span></footer>}
    <Dialog open={quickOpen} onOpenChange={setQuickOpen}><DialogContent onCloseAutoFocus={event => { if (quickOpenOrigin.current?.isConnected) { event.preventDefault(); quickOpenOrigin.current.focus() } }}><DialogHeader><DialogTitle>Quick open</DialogTitle><DialogDescription>Files, open tabs, and workspace commands. Ctrl+P opens this menu.</DialogDescription></DialogHeader><Input aria-label="Search files and commands" value={query} onChange={event => setQuery(event.target.value)} autoFocus placeholder="Search…" /><div className="wb-quick-results">
      {actions.filter(a => a.title.toLowerCase().includes(query.toLowerCase())).map(action => <Button variant="ghost" key={action.title} onClick={() => { setQuickOpen(false); action.run() }}>{action.title}</Button>)}
      {documents.filter(d => d.title.toLowerCase().includes(query.toLowerCase())).map(d => <Button variant="ghost" key={d.id} onClick={() => { useWorkbench.getState().select(d.pane, d.id); if (isLanding) revealFiles(); setQuickOpen(false) }}>Open tab · {d.title}</Button>)}
      {tree.isError && <p role="alert">{tree.error.message}</p>}
      {flattenFiles(tree.data || []).filter(n => n.path.toLowerCase().includes(query.toLowerCase())).slice(0, 100).map(file => <Button variant="ghost" key={file.path} onClick={() => { const origin = useFriday.getState().tab; setQuickOpen(false); void openNativeFile(file.path, "side", project?.id).then(() => { if (isLanding && useFriday.getState().tab === origin) revealFiles() }).catch(failure => setError(String(failure))) }}>{file.name}</Button>)}
    </div></DialogContent></Dialog>
  </div>
}
