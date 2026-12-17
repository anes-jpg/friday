import { useEffect, useState } from "react"
import { motion } from "motion/react"
import { useQuery } from "@tanstack/react-query"
import { useAppMotion } from "@/components/motion/useAppMotion"
import { Folder, File, RefreshCw, Plus } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { useProjects } from "@/lib/projects"
import { invokeCommand, isDesktop } from "@/lib/ipc"
import { openNativeFile, requestFileAction } from "@/lib/workbench-files"
import type { ProjectFileNode } from "@/lib/types"

interface ExplorerRequest {
  kind: "file" | "folder" | "move-file"
  path: string
  projectId: string
}

function isExplorerRequest(value: unknown): value is ExplorerRequest {
  if (typeof value !== "object" || value === null) return false
  const detail = value as Record<string, unknown>
  return (detail.kind === "file" || detail.kind === "folder" || detail.kind === "move-file") && typeof detail.path === "string" && typeof detail.projectId === "string"
}

export function flattenFiles(nodes: ProjectFileNode[]): ProjectFileNode[] { return nodes.flatMap(node => node.is_dir ? flattenFiles(node.children || []) : [node]) }
export function ProjectExplorer({ projectId, animatePanel = false }: { projectId?: string; animatePanel?: boolean }) {
  const { reduced, transition } = useAppMotion()
  const activeId = useProjects(s => s.activeId)
  const projects = useProjects(s => s.projects)
  const project = projects.find(p => p.id === (projectId ?? activeId))
  const [query, setQuery] = useState("")
  const [error, setError] = useState("")
  const [action, setAction] = useState<"file" | "folder" | "move" | null>(null)
  const [target, setTarget] = useState("")
  const [source, setSource] = useState("")
  const panelMotion = animatePanel ? {
    initial: reduced ? false : { x: -8, opacity: 0 },
    animate: { x: 0, opacity: 1 },
    exit: reduced ? { opacity: 0 } : { x: -8, opacity: 0 },
    transition,
  } : {}
  useEffect(() => { setSource(""); setQuery(""); setError(""); setAction(null); setTarget("") }, [project?.id])
  useEffect(() => {
    const handleCreate = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail
      if (!isExplorerRequest(detail) || !project?.rootPath || detail.projectId !== project.id) return
      const normalize = (path: string) => path.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase()
      const root = project.rootPath.replaceAll("\\", "/").replace(/\/+$/, "")
      const parent = detail.path.replaceAll("\\", "/").replace(/\/+$/, "")
      const normalizedRoot = normalize(root)
      const normalizedParent = normalize(parent)
      if (normalizedParent !== normalizedRoot && !normalizedParent.startsWith(`${normalizedRoot}/`)) return
      if (detail.kind === "move-file") {
        setSource(detail.path)
        setTarget("")
        setError("")
        setAction("move")
        return
      }
      const relativeParent = normalizedParent === normalizedRoot ? "" : parent.slice(root.length).replace(/^\/+/, "")
      setTarget(relativeParent ? `${relativeParent}/` : "")
      setError("")
      setAction(detail.kind)
    }
    window.addEventListener("friday:explorer-action", handleCreate)
    return () => window.removeEventListener("friday:explorer-action", handleCreate)
  }, [project?.id, project?.rootPath])
  const tree = useQuery({ queryKey: ["workbench-tree", project?.rootPath], enabled: isDesktop && Boolean(project?.rootPath), queryFn: () => invokeCommand<ProjectFileNode[]>("inspect_project_tree", { path: project?.rootPath, maxDepth: 5 }) })
  useEffect(() => {
    const refresh = () => { void tree.refetch() }
    window.addEventListener("friday:explorer-refresh", refresh)
    return () => window.removeEventListener("friday:explorer-refresh", refresh)
  }, [tree.refetch])
  const open = async (node: ProjectFileNode) => { try { await openNativeFile(node.path, "side", project?.id); setSource(node.path); setError("") } catch (failure) { setError(String(failure)) } }
  const renderNodes = (nodes: ProjectFileNode[]): React.ReactNode => nodes.map(node => node.is_dir ? <details key={node.path} data-friday-context-kind="folder" data-friday-context-name={node.name} data-friday-context-path={node.path} data-friday-context-project-id={project?.id}><summary><Folder size={14} />{node.name}</summary><div className="wb-tree-children">{renderNodes(node.children || [])}</div></details> : <button type="button" key={node.path} title={node.path} data-friday-context-kind="file" data-friday-context-name={node.name} data-friday-context-path={node.path} data-friday-context-project-id={project?.id} onClick={() => void open(node)}><File size={14} /><span>{node.name}</span></button>)
  const submit = async () => {
    try {
      if (!project?.rootPath) throw new Error("Attach a project folder first.")
      const relative = target.trim().replaceAll("\\", "/").replace(/\/+$/, "")
      if (!relative || relative.startsWith("/") || relative.includes(":") || relative.split("/").some(part => !part || part === "." || part === "..")) throw new Error("Use a relative path inside the project folder.")
      const path = `${project.rootPath}/${relative}`
      const name = action === "folder" ? "fs.mkdir" : action === "move" ? "fs.move" : "fs.write"
      const args = action === "move" ? { source, destination: path } : action === "folder" ? { path } : { path, content: "" }
      setAction(null)
      await requestFileAction(`${action === "move" ? "Move" : "Create"} ${relative}`, name, args, project.id)
      await tree.refetch()
    } catch (failure) { setError(String(failure)) }
  }
  return <motion.aside {...panelMotion} className="wb-explorer" aria-label="Project explorer">
    <header><strong>Explorer</strong><Button size="icon-sm" variant="ghost" aria-label="Refresh project files" onClick={() => void tree.refetch()}><RefreshCw /></Button></header>
    <p>{project?.name || "No project selected"}</p>
    <Input aria-label="Search project files" placeholder="Find a file…" value={query} onChange={event => setQuery(event.target.value)} />
    <div className="wb-explorer-actions"><Button size="sm" variant="ghost" disabled={!project?.rootPath || !isDesktop} onClick={() => { setTarget(""); setAction("file") }}><Plus />File</Button><Button size="sm" variant="ghost" disabled={!project?.rootPath || !isDesktop} onClick={() => { setTarget(""); setAction("folder") }}>Folder</Button><Button size="sm" variant="ghost" disabled={!source} onClick={() => { setTarget(""); setAction("move") }}>Move</Button></div>
    {error && <p role="alert" className="wb-error">{error}</p>}
    {tree.isError && <p role="alert" className="wb-error">{tree.error.message}</p>}
    <div className="wb-tree">{tree.isFetching ? <p role="status">Reading files…</p> : query ? renderNodes(flattenFiles(tree.data || []).filter(node => node.path.toLowerCase().includes(query.toLowerCase()))) : renderNodes(tree.data || [])}</div>
    {!project?.rootPath && <p>Attach a folder in project customization to browse files. Press Ctrl+P to open individual files.</p>}
    {!isDesktop && <p>Project folders require Windows. Open or drop individual files to preview them here.</p>}
    <Dialog open={Boolean(action)} onOpenChange={open => { if (!open) setAction(null) }}><DialogContent><DialogHeader><DialogTitle>{action === "move" ? "Move or rename file" : `New ${action}`}</DialogTitle><DialogDescription>{action === "move" ? source : "Enter a path relative to the project folder. Review the resulting action in AI work."}</DialogDescription></DialogHeader><FieldGroup><Field><FieldLabel htmlFor="wb-new-path">Project-relative path</FieldLabel><Input id="wb-new-path" value={target} onChange={event => setTarget(event.target.value)} placeholder="notes/brief.md" /></Field></FieldGroup><Button disabled={!target.trim() || /[\\/]$/.test(target.trim())} onClick={() => void submit()}>Prepare action</Button></DialogContent></Dialog>
  </motion.aside>
}
