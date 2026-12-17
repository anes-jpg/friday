import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState } from "react"
import { ProjectSetup } from "@/components/project/ProjectSetup"
import { ProjectMark } from "@/components/project/ProjectIdentity"
import { useQuery } from "@tanstack/react-query"
import { createColumnHelper, tableFeatures, useTable, columnFilteringFeature, globalFilteringFeature, rowSortingFeature, createFilteredRowModel, createSortedRowModel } from "@tanstack/react-table"
import { ArrowDownUp, ArrowLeft, ArrowUpRight, BookOpen, BrainCircuit, BriefcaseBusiness, Code2, Eye, Film, FolderOpen, GitCompareArrows, History, LayoutDashboard, Mail, MessagesSquare, Palette, Plus, RefreshCw, Settings2, Sparkles, StickyNote, Terminal as TerminalIcon, Trash2, Users, Wrench } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Field, FieldGroup, FieldLabel, FieldDescription } from "@/components/ui/field"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectTrigger, SelectValue, SelectContent, SelectGroup, SelectItem } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription, EmptyContent, EmptyMedia } from "@/components/ui/empty"
import { useProjects, emptyProjectDraft, projectDraftError, projectFromDraft, projectPresets, presetItems, flushProjects, type ProjectPreset, type ProjectDraft, type WorkspaceProject, type ProjectItem } from "@/lib/projects"
import { CheckpointEditor } from "@/components/work/CheckpointEditor"
import { RecordSources, SavedNoteContent } from "@/components/work/RecordSources"
import { useDailyWork, newCapture, type Capture } from "@/lib/daily-work"
import { WebsitePreview } from "@/components/project/WebsitePreview"
import { BuilderStudio } from "@/components/project/BuilderStudio"
import { websiteBuildRequest, websiteSourceIds, websiteImplementationSourceIds } from "@/lib/business-workflow"
import { AsciiLoader } from "@/components/ui/ascii-loader"
import { saveDurableItem } from "@/lib/projects"
import { brandStudioTarget, openConsoleApp, openSavedSource, resumeProject, type BrandStudioLaunch, type WorkRecordRequest } from "@/lib/work-navigation"
import { COMMAND_WORKFLOWS, type CommandWorkflow } from "@/lib/command-center"
import { BRAND_TAG, serviceRecordView } from "@/lib/service-catalog"
import { EMAIL_DRAFT_TAG } from "@/lib/email-draft"
import { TodayView } from "./TodayView"
import { RunHistoryView } from "./RunHistoryView"
import type { RunRecord } from "@/lib/workspace-native"
import { useSettings } from "@/lib/settings"
import { useFriday, sendChatMessage } from "@/lib/store"
import { invokeCommand, isDesktop } from "@/lib/ipc"
import type { ProjectMetadata } from "@/lib/types"
import { assertPreparedProject, captureProjectRequest, sendPreparedProjectRequest, type PreparedProjectRequest } from "@/lib/project-request"
import type { PreparedBrandGeneration } from "@/lib/brand-generation"
import { FolderDirectory } from "./FolderDirectory"
import type { LucideIcon } from "lucide-react"
import { useWorkbench, type WorkbenchDocument } from "@/lib/workbench"
import { workspaceActions, type WorkspaceActionIcon } from "@/lib/workspace-actions"

const ConnectedStudios = lazy(() => import("@/components/creative/ConnectedStudios").then(module => ({ default: module.ConnectedStudios })))
const CodeStudio = lazy(() => import("@/components/project/InAppCodeStudio").then(module => ({ default: module.InAppCodeStudio })))
const Terminal = lazy(() => import("@/components/project/InAppTerminal").then(module => ({ default: module.InAppTerminal })))
const GitViewer = lazy(() => import("@/components/project/InAppGitViewer").then(module => ({ default: module.InAppGitViewer })))
const ProjectKnowledge = lazy(() => import("@/components/project/ProjectKnowledge").then(module => ({ default: module.ProjectKnowledge })))
const ClientAcquisition = lazy(() => import("@/components/project/ClientAcquisition").then(module => ({ default: module.ClientAcquisition })))
const WebsiteCaretaker = lazy(() => import("@/components/project/WebsiteCaretaker").then(module => ({ default: module.WebsiteCaretaker })))
const CreatorPipeline = lazy(() => import("@/components/project/CreatorPipeline").then(module => ({ default: module.CreatorPipeline })))
const ServiceWorkspace = lazy(() => import("@/components/project/ServiceWorkspace").then(module => ({ default: module.ServiceWorkspace })))
const BrandKit = lazy(() => import("@/components/project/BrandKit").then(module => ({ default: module.BrandKit })))
const EmailComposer = lazy(() => import("@/components/project/EmailComposer").then(module => ({ default: module.EmailComposer })))
const taskFeatures = tableFeatures({ columnFilteringFeature, globalFilteringFeature, rowSortingFeature, filteredRowModel: createFilteredRowModel(), sortedRowModel: createSortedRowModel() })
const columnHelper = createColumnHelper<typeof taskFeatures, ProjectItem>()
const taskColumns = columnHelper.columns([
  columnHelper.accessor("title", { header: "Task" }),
  columnHelper.accessor("status", { header: "Status", cell: info => info.getValue().replaceAll("-", " ") }),
  columnHelper.accessor("priority", { header: "Priority", cell: info => info.getValue() || "medium" }),
  columnHelper.accessor("dueDate", { header: "Due", cell: info => info.getValue() || "Not set" }),
])

type WorkspaceTool = { value: string; label: string; description: string; icon: LucideIcon; meta?: string }
type WorkspaceToolGroup = { label: string; tools: WorkspaceTool[] }
type WorkspaceRecentEntry = { id: string; title: string; kind: string; detail: string; state: string; icon: LucideIcon; previewText: string; previewImage?: string; open: () => void }

function primaryWorkspaceToolValues(project: WorkspaceProject) {
  if (project.tags.includes("business-website")) return ["tasks", "builder", "studios", "preview", "clients", "notes", "code", "care", "history"]
  if (project.kind === "code") return ["tasks", "builder", "studios", "code", "terminal", "git", "notes", "knowledge", "history"]
  if (project.kind === "research") return ["tasks", "knowledge", "studios", "notes", "conversations", "builder", "code", "history", "creator"]
  if (project.kind === "design") return ["tasks", "studios", "builder", "brand", "creator", "notes", "code", "knowledge", "history"]
  return ["tasks", "studios", "builder", "notes", "knowledge", "code", "conversations", "brand", "history"]
}

function workspaceExcerpt(value: string | undefined) {
  return value?.replace(/\s+/g, " ").trim().slice(0, 180) || ""
}

function workspaceDocumentKind(kind: WorkbenchDocument["kind"]) {
  if (kind === "markdown") return "Markdown"
  if (kind === "openui") return "OpenUI"
  return kind.charAt(0).toUpperCase() + kind.slice(1)
}

function workspaceToolGroups(project: WorkspaceProject, tasks: ProjectItem[], noteCount: number, captureCount: number): WorkspaceToolGroup[] {
  const openTaskCount = tasks.filter(task => task.status !== "done").length
  const icons: Record<WorkspaceActionIcon, LucideIcon> = { tasks: BriefcaseBusiness, notes: StickyNote, conversations: MessagesSquare, history: History, builder: Wrench, brand: Palette, email: Mail, clients: Users, creator: LayoutDashboard, knowledge: BrainCircuit, care: Eye, studios: Palette, services: BriefcaseBusiness, files: Code2, terminal: TerminalIcon, changes: GitCompareArrows, preview: Eye }
  const meta: Partial<Record<string, string>> = { tasks: `${openTaskCount} open · ${tasks.length} total`, notes: `${noteCount} saved`, knowledge: `${noteCount} notes · ${captureCount} captures`, studios: "External studios · reviewed changes" }
  return ["Plan", "Create", "Workspace tools"].map(label => ({ label, tools: workspaceActions.flatMap(action => {
    if (action.scope !== "project" || action.section !== label || !action.icon || (action.website && project.kind !== "code" && !project.tags.includes("business-website"))) return []
    return [{ value: action.view, label: action.label, description: action.description, icon: icons[action.icon], meta: action.native === "folder" ? isDesktop ? project.rootPath ? "Folder connected" : "Attach a folder" : "Requires Windows" : action.native === "desktop" && !isDesktop ? "Requires Windows" : meta[action.view] }]
  }) }))
}


function TaskTable({ items, onEdit, onDelete, onAsk }: { items: ProjectItem[]; onEdit: (item: ProjectItem) => void; onDelete: (item: ProjectItem) => void; onAsk: (item: ProjectItem) => void }) {
  const table = useTable({ features: taskFeatures, columns: taskColumns, data: items, getRowId: row => row.id })
  return <div className="project-task-table"><Input aria-label="Search project tasks" placeholder="Find a task…" value={table.state.globalFilter ?? ""} onChange={event => table.setGlobalFilter(event.target.value)} /><Table><TableHeader>{table.getHeaderGroups().map(group => <TableRow key={group.id}>{group.headers.map(header => <TableHead key={header.id}><button type="button" onClick={header.column.getToggleSortingHandler()} aria-label={`Sort by ${header.column.id}`}><table.FlexRender header={header} /><ArrowDownUp size={13} /></button></TableHead>)}<TableHead><span className="sr-only">Task actions</span></TableHead></TableRow>)}</TableHeader><TableBody>{table.getRowModel().rows.map(row => <TableRow key={row.id}>{row.getAllCells().map(cell => <TableCell key={cell.id}><table.FlexRender cell={cell} /></TableCell>)}<TableCell><div className="project-row-actions"><Button variant="ghost" size="icon" aria-label={`Edit ${row.original.title}`} onClick={() => onEdit(row.original)}><Settings2 data-icon="inline-start" /></Button><Button variant="ghost" size="icon" aria-label={`Ask FRIDAY about ${row.original.title}`} onClick={() => onAsk(row.original)}><ArrowUpRight data-icon="inline-start" /></Button><Button variant="ghost" size="icon" aria-label={`Delete ${row.original.title}`} onClick={() => onDelete(row.original)}><Trash2 data-icon="inline-start" /></Button></div></TableCell></TableRow>)}{!table.getRowModel().rows.length && <TableRow><TableCell colSpan={5}>No tasks match this search.</TableCell></TableRow>}</TableBody></Table></div>
}

export function ProjectWorkspace({ onViewChange }: { onViewChange?: (view: string) => void } = {}) {
  const { projects, items, activeId, loadError, ready } = useProjects()
  const [checkpointOpen, setCheckpointOpen] = useState(false)
  const [brandDetailsOpen, setBrandDetailsOpen] = useState(false)
  const [workspaceCategory, setWorkspaceCategory] = useState("Power tools")
  const [view, setView] = useState(() => {
    const saved = sessionStorage.getItem("friday-work-view")
    return !saved || saved === "today" ? "directory" : saved
  })
  const setupVersion = useRef(0)
  const [setup, showSetup] = useState<{ version: number; project?: WorkspaceProject; workflow?: CommandWorkflow } | null>(null)
  const setSetup = (target: "new" | WorkspaceProject | null, workflow?: CommandWorkflow) => {
    const version = ++setupVersion.current
    showSetup(target ? { version, project: target === "new" ? undefined : target, workflow } : null)
  }
  const [itemEditor, setItemEditor] = useState<Partial<ProjectItem> | null>(null)
  const [serviceRecordId,setServiceRecordId]=useState("")
  const [clientSelection, setClientSelection] = useState<{ projectId: string; clientId: string } | null>(null)
  const [emailSelection, setEmailSelection] = useState<{ projectId: string; itemId: string } | null>(null)
  const [studioLaunch, setStudioLaunch] = useState<BrandStudioLaunch>()
  const [itemTitle, setItemTitle] = useState("")
  const [itemDetails, setItemDetails] = useState("")
  const [itemStatus, setItemStatus] = useState<ProjectItem["status"]>("todo")
  const [itemPriority, setItemPriority] = useState<NonNullable<ProjectItem["priority"]>>("medium")
  const [itemDueDate, setItemDueDate] = useState("")
  const [instruction, setInstruction] = useState("")
  const [draftPrompt, setPreparedRequest] = useState<PreparedProjectRequest | null>(null)
  const preparedRequest = useRef<PreparedProjectRequest | null>(null)
  const stageVersion = useRef(0)
  const mounted = useRef(true)
  const sendingRequest = useRef(false)
  const setDraftPrompt = (next: PreparedProjectRequest | null) => { preparedRequest.current = next; setPreparedRequest(next) }
  const closePreparedRequest = () => { stageVersion.current++; setDraftPrompt(null) }
  const [pendingDelete, setPendingDelete] = useState<{ project?: WorkspaceProject; item?: ProjectItem } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const selectedNotes = useDailyWork(state => state.selectedSourceIds)
  const captures = useDailyWork(state => state.captures)
  const workbenchDocuments = useWorkbench(state => state.documents)
  const workbenchMainId = useWorkbench(state => state.mainId)
  const workbenchSideId = useWorkbench(state => state.sideId)
  const setSelectedNotes = (update: (ids: string[]) => string[]) => useDailyWork.setState(current => ({ selectedSourceIds: update(current.selectedSourceIds) }))
  const profiles = useSettings(state => state.saved.profiles)
  const activeProfileId = useSettings(state => state.saved.activeProfileId)
  const threads = useFriday(state => state.threads)
  const project = projects.find(record => record.id === activeId) ?? projects[0]
  useEffect(() => { setWorkspaceCategory("Power tools") }, [project?.id])
  const projectItems = useMemo(() => items.filter(item => item.projectId === project?.id), [items, project?.id])
  const tasks = useMemo(() => projectItems.filter(item => item.type === "task"), [projectItems])
  const notes = useMemo(() => projectItems.filter(item => item.type === "note" && item.tag !== BRAND_TAG), [projectItems])
  const metadata = useQuery({ queryKey: ["project-metadata", project?.id, project?.rootPath], enabled: isDesktop && Boolean(project?.rootPath), queryFn: () => invokeCommand<ProjectMetadata>("inspect_project_metadata", { path: project?.rootPath }) })
  const history = useQuery({ queryKey: ["run-history", project?.id], enabled: isDesktop && Boolean(project?.id) && ["history", "conversations"].includes(view), queryFn: () => invokeCommand<RunRecord[]>("get_run_history", { projectId: project?.id }), refetchInterval: view === "history" ? 10_000 : false })
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; stageVersion.current++ } }, [])
  useEffect(() => useFriday.subscribe((current, previous) => {
    if (current.tab !== previous.tab) setSetup(null)
  }), [])
  useEffect(() => {
    sessionStorage.setItem("friday-work-view", view)
    onViewChange?.(view)
    if (useDailyWork.getState().launchReady) void useDailyWork.getState().savePreferences({ previousWorkView: view as import("@/lib/daily-work").DailyPreferences["previousWorkView"] }).catch(failure => setError(String(failure)))
  }, [view, onViewChange])
  useEffect(() => {
    if (studioLaunch && (view !== "brand" || activeId !== studioLaunch.projectId)) setStudioLaunch(undefined)
  }, [view, activeId, studioLaunch])
  useEffect(() => {
    const open = (event: Event) => {
      if (!(event instanceof CustomEvent)) return
      const detail = event.detail as WorkRecordRequest
      sessionStorage.removeItem("friday-open-work-record")
      if (detail.brandStudio !== undefined) {
        // A delayed shortcut must not switch projects or open a replacement brand.
        const target = detail.projectId && brandStudioTarget(detail.projectId)
        if (!target || detail.view !== "brand" || useProjects.getState().activeId !== target.projectId ||
            detail.brandStudio?.projectId !== target.projectId || detail.brandStudio.recordId !== target.recordId) return
        setSetup(null)
        setStudioLaunch(target)
        setClientSelection(null)
        setView("brand")
        return
      }
      setStudioLaunch(undefined)
      if (detail.create === true) {
        const workflow = COMMAND_WORKFLOWS.find(candidate => candidate.id === detail.workflowId)
        setSetup("new", workflow)
        setView("directory")
        return
      }
      setSetup(null)
      if (detail.projectId) useProjects.getState().select(detail.projectId)
      setView(detail.view || "overview")
      if (detail.view === "clients" && typeof detail.projectId === "string" && typeof detail.clientId === "string") setClientSelection({ projectId: detail.projectId, clientId: detail.clientId })
      else setClientSelection(null)
      if (detail.request && !sendingRequest.current) {
        const workspace = useProjects.getState()
        const projectId = detail.projectId || workspace.activeId || workspace.projects[0]?.id
        if (projectId) {
          stageVersion.current++
          try { setDraftPrompt(captureProjectRequest(projectId, detail.request)); setError(null) }
          catch (failure) { setError(String(failure)) }
        }
      }
      if (detail.itemId) { const item = useProjects.getState().items.find(record => record.id === detail.itemId); if (item) editItem(item) }
    }
    const pending = sessionStorage.getItem("friday-open-work-record")
    if (pending) { try { open(new CustomEvent("friday:open-work-record", { detail: JSON.parse(pending) as unknown })) } catch { sessionStorage.removeItem("friday-open-work-record") } }
    window.addEventListener("friday:open-work-record", open)
    return () => window.removeEventListener("friday:open-work-record", open)
  }, [])
  const safeAction = (action: () => void) => { setError(null); try { action() } catch (failure) { setError(String(failure instanceof Error ? failure.message : failure)) } }
  const editItem = (item: Partial<ProjectItem>) => {
    if (item.tag === EMAIL_DRAFT_TAG && item.type === "note" && item.id && item.projectId) {
      useProjects.getState().select(item.projectId)
      setEmailSelection({ projectId: item.projectId, itemId: item.id }); setView("email"); setItemEditor(null); return
    }
    const editor=serviceRecordView(item)
    if(editor&&item.id&&item.projectId){
      try {
        if(editor==="services")sessionStorage.setItem(`friday-service-selected:${item.projectId}`,item.id)
        useProjects.getState().select(item.projectId)
        setServiceRecordId(item.id);setView(editor);setItemEditor(null);setError(null)
      }catch(failure){setError(String(failure))}
      return
    }
    setItemEditor(item); setItemTitle(item.title || ""); setItemDetails(item.description || ""); setItemStatus(item.status || "todo"); setItemPriority(item.priority || "medium"); setItemDueDate(item.dueDate || ""); setError(null)
  }
  const saveItem = async () => {
    if (!itemEditor || !itemTitle.trim()) { setError("Give this item a title."); return }
    setError(null)
    try { await saveDurableItem({ ...itemEditor, id: itemEditor.id ?? crypto.randomUUID(), projectId: itemEditor.projectId ?? project?.id ?? "", type: itemEditor.type || "task", title: itemTitle, description: itemDetails, status: itemStatus, priority: itemPriority, dueDate: itemDueDate || undefined }); setItemEditor(null) } catch (failure) { setError(String(failure)) }
  }
  const stageInstruction = async (text: string, source?: Partial<Capture>, expectedProjectRoot?: string, brandGeneration?: PreparedBrandGeneration) => {
    if (!project || !text.trim() || sendingRequest.current) return
    const version = ++stageVersion.current
    try {
      let request = captureProjectRequest(project.id, text, expectedProjectRoot)
      if (brandGeneration) {
        if (brandGeneration.projectId !== request.projectId || brandGeneration.expectedRoot !== request.expectedProjectRoot) throw new Error("The brand request belongs to another project folder. Prepare it again.")
        request = { ...request, brandGeneration }
      }
      if (source) {
        await flushProjects()
        if (!mounted.current || version !== stageVersion.current || useProjects.getState().activeId !== request.projectId) return
        assertPreparedProject(request)
        const record = newCapture({ ...source, projectId: request.projectId, inbox: false })
        await useDailyWork.getState().saveCapture(record)
        assertPreparedProject(request)
        if (!mounted.current || version !== stageVersion.current || useProjects.getState().activeId !== request.projectId) return
        request = { ...request, sourceIds: [...new Set([...request.sourceIds, record.id])] }
      }
      if (mounted.current && version === stageVersion.current) { setDraftPrompt(request); setError(null) }
    } catch (failure) { if (mounted.current && version === stageVersion.current) setError(String(failure)) }
  }
  const send = async () => {
    if (!draftPrompt || !draftPrompt.text.trim() || sendingRequest.current) return
    const request = draftPrompt
    sendingRequest.current = true
    setError(null); setSending(true)
    try {
      await sendPreparedProjectRequest(request, () => mounted.current && preparedRequest.current?.id === request.id, () => setDraftPrompt(null))
    } catch (failure) { if (mounted.current) setError(String(failure instanceof Error ? failure.message : failure)) }
    finally { sendingRequest.current = false; if (mounted.current) setSending(false) }
  }
  const folderReady = Boolean(project?.rootPath) && isDesktop && metadata.isSuccess
  const runProjectCommand = async (command: string) => {
    if (!project) return
    const capturedProject = project
    const threadId = useFriday.getState().createThread(`Check: ${command}`)
    useFriday.getState().setTab("chat")
    await sendChatMessage(`Run project command: ${command}`, false, { projectId: capturedProject.id, providerProfileId: capturedProject.providerId || activeProfileId, threadId, sourceIds: [], toolCall: { name: "project.command", args: { command } } })
  }
  const projectCaptures = project ? captures.filter(source => source.projectId === project.id) : []
  const toolGroups = project ? workspaceToolGroups(project, tasks, notes.length, projectCaptures.length) : []
  const allTools = toolGroups.flatMap(group => group.tools.map(tool => ({ ...tool, group: group.label })))
  const primaryToolValues = project ? primaryWorkspaceToolValues(project) : []
  const visibleTools = allTools.filter(tool => workspaceCategory === "All tools" || (workspaceCategory === "Power tools" ? primaryToolValues.includes(tool.value) : tool.group === workspaceCategory))
  const openTasks = tasks.filter(task => task.status !== "done").slice(0, 2)
  const isProjectView = view !== "directory" && view !== "today" && Boolean(project)
  const recentWork: WorkspaceRecentEntry[] = project ? [
    ...workbenchDocuments.filter(document => document.projectId === project.id).slice().reverse().map(document => {
      const isSelected = document.id === workbenchMainId || document.id === workbenchSideId
      return {
        id: `document:${document.id}`,
        title: document.title,
        kind: workspaceDocumentKind(document.kind),
        detail: document.path ? "Open from Files" : "Open in the workbench",
        state: document.error ? "Needs attention" : document.content !== document.saved ? "Unsaved draft" : isSelected ? "Open" : "Saved locally",
        icon: document.kind === "image" ? Eye : document.kind === "data" ? LayoutDashboard : BookOpen,
        previewText: document.kind === "image" || document.kind === "pdf" || document.kind === "openui" ? "" : workspaceExcerpt(document.content),
        previewImage: document.kind === "image" && document.content.startsWith("data:image/") ? document.content : undefined,
        open: () => useWorkbench.getState().select(document.pane, document.id),
      }
    }),
    ...projectCaptures.slice().sort((first, second) => second.capturedAt.localeCompare(first.capturedAt)).map(capture => ({
      id: `capture:${capture.id}`,
      title: capture.title,
      kind: `${capture.sourceKind.charAt(0).toUpperCase()}${capture.sourceKind.slice(1)} capture`,
      detail: capture.url ? new URL(capture.url).hostname : capture.path?.split(/[\\/]/).at(-1) || new Date(capture.capturedAt).toLocaleDateString(),
      state: capture.extractionError ? "Needs attention" : "Captured",
      icon: capture.sourceKind === "url" ? BookOpen : capture.sourceKind === "screen" ? Eye : FolderOpen,
      previewText: workspaceExcerpt(capture.text),
      open: () => openSavedSource(capture.id),
    })),
    ...projectItems.slice().reverse().map(item => ({
      id: `record:${item.id}`,
      title: item.title,
      kind: item.type.charAt(0).toUpperCase() + item.type.slice(1),
      detail: item.dueDate ? `Due ${item.dueDate}` : item.priority ? `${item.priority} priority` : "Saved in this folder",
      state: item.type === "note" ? "Saved" : item.status === "in-progress" ? "In progress" : item.status === "done" ? "Done" : "To do",
      icon: item.type === "note" ? StickyNote : BriefcaseBusiness,
      previewText: workspaceExcerpt(item.description),
      open: () => editItem(item),
    })),
  ].slice(0, 5) : []
  const projectHeading = project ? <header className={`project-heading${view === "overview" ? " project-home-heading" : ""}`} data-project-id={project.id} data-kind={project.kind}>
    <ProjectMark icon={project.projectIcon} color={project.folderColor} kind={project.kind} className="project-heading-mark" size={24} />
    <div className="project-heading-copy">
      {view !== "overview" && <div className="project-heading-meta"><span className="instrument-label">{project.kind} workspace</span><span className="project-heading-status">{project.status}</span></div>}
      <h2 dir="auto">{project.name}</h2>
      <p dir="auto">{project.directive || "Set a goal in project customization."}</p>
    </div>
    <div className="project-heading-actions"><Button variant="outline" onClick={() => setCheckpointOpen(true)}>Save checkpoint</Button><Button variant="outline" onClick={() => setSetup(project)}><Settings2 data-icon="inline-start" />Customize</Button></div>
  </header> : null
  return <div className={`project-workspace${view === "directory" ? " is-directory" : ""}${isProjectView ? " is-project-view" : ""}`}>
    {view !== "directory" && (!isProjectView || view === "today") && <aside className="project-switcher"><header><span className="instrument-label">Your workspaces</span><Button variant="ghost" size="icon" aria-label="Create project" onClick={() => setSetup("new")} disabled={!ready || Boolean(loadError)}><Plus data-icon="inline-start" /></Button></header><h1>Work<span>.</span></h1><div className="project-view-links"><Button variant="ghost" onClick={() => setView("directory")} aria-pressed={view === "directory"}>Folders</Button><Button variant="ghost" onClick={() => setView("today")} aria-pressed={view === "today"}>Today</Button></div><div className="project-list">{projects.map(record => <button type="button" className={record.id === project?.id ? "is-current" : undefined} key={record.id} onClick={() => safeAction(() => { useProjects.getState().select(record.id); setView("overview"); setInstruction(""); const resume = useDailyWork.getState().resumes.find(value => value.projectId === record.id); useDailyWork.setState({ contextProjectId: record.id, selectedSourceIds: resume?.sourceIds || [], selectedTaskId: resume?.taskId }) })}><ProjectMark icon={record.projectIcon} color={record.folderColor} kind={record.kind} className="project-monogram" size={16} /><span><strong dir="auto">{record.name}</strong><small>{record.kind} · {record.status}</small></span></button>)}</div><footer><span>{projects.length} saved workspaces</span><small>Stored on this device. Local files stay in your folder.</small></footer></aside>}
    <main className="project-main">
      {loadError && <p className="project-error" role="alert">{loadError}</p>}
      {checkpointOpen && project && <CheckpointEditor project={project} onClose={() => setCheckpointOpen(false)} />}
      {view === "directory" ? <FolderDirectory onCreate={() => setSetup("new")} onOpen={id => { useProjects.getState().select(id); setView("overview"); setInstruction(""); const resume = useDailyWork.getState().resumes.find(value => value.projectId === id); useDailyWork.setState({ contextProjectId: id, selectedSourceIds: resume?.sourceIds || [], selectedTaskId: resume?.taskId }) }} /> : view === "today" ? <TodayView onCreate={() => setSetup("new")} onOpen={(id, nextView, itemId) => { if (id) useProjects.getState().select(id); setView(nextView || "overview"); if (itemId) { const item = items.find(record => record.id === itemId); if (item) editItem(item) } }} /> : !project ? <div className="project-first-workspace"><span className="instrument-label">An idea needs a place.</span><h2>MAKE<br />SOMETHING<span>.</span></h2><p>Your code, research, references, tasks, and conversations — around a goal of your own.</p><Button variant="outline" onClick={() => setSetup("new")} disabled={Boolean(loadError)}><Plus data-icon="inline-start" />Create your first workspace</Button><div className="project-start-options"><span><Code2 size={18} />Build an app</span><span><BookOpen size={18} />Explore an idea</span><span><FolderOpen size={18} />Connect a folder</span></div></div> : <Fragment key={project.id}>
        {view === "brand" ? <nav className="brand-project-bar" aria-label="Breadcrumb">
          <Button variant="ghost" size="sm" onClick={() => setView("directory")} aria-label="Folders"><ArrowLeft size={14} aria-hidden="true" /><span>Folders</span></Button>
          <span aria-hidden="true">/</span>
          <Button variant="ghost" size="sm" aria-label="Back to workspace" title={project.name} onClick={() => setView("overview")}><span dir="auto">{project.name}</span></Button>
          <span aria-hidden="true">/</span>
          <h2 aria-current="page">Brand kit</h2>
          <Popover open={brandDetailsOpen} onOpenChange={setBrandDetailsOpen}>
            <PopoverTrigger asChild><Button variant="ghost" size="sm" aria-label="Project details"><Settings2 size={15} /><span>Project details</span></Button></PopoverTrigger>
            <PopoverContent align="end" aria-label="Project details" className="brand-project-details">
              <strong dir="auto">{project.name}</strong>
              <p dir="auto">{project.directive || "Set a goal in project customization."}</p>
              <p>{project.kind} workspace · {project.status}</p>
              <p>Provider: {profiles.find(profile => profile.id === (project.providerId || activeProfileId))?.name || "Choose a provider in Settings"}</p>
              <p>{selectedNotes.length} selected source{selectedNotes.length === 1 ? "" : "s"}</p>
              <div>
                <Button variant="outline" size="sm" onClick={() => { setBrandDetailsOpen(false); setCheckpointOpen(true) }}>Save checkpoint</Button>
                <Button variant="outline" size="sm" onClick={() => { setBrandDetailsOpen(false); setSetup(project) }}>Customize</Button>
              </div>
            </PopoverContent>
          </Popover>
        </nav> : <>
          <nav className="project-breadcrumb" aria-label="Breadcrumb"><Button variant="ghost" size="sm" onClick={() => setView("directory")}><ArrowLeft size={13} aria-hidden="true" />Folders</Button><span aria-hidden="true">/</span><span aria-current="page" dir="auto">{project.name}</span>{view !== "overview" && <><span aria-hidden="true">/</span><span className="project-breadcrumb-current" aria-current="page">{toolGroups.flatMap(group => group.tools).find(tool => tool.value === view)?.label || "Workspace"}</span></>}</nav>
          {view !== "overview" && projectHeading}
          {view !== "overview" && <div className="project-view-toolbar"><span><Wrench size={14} aria-hidden="true" />{toolGroups.flatMap(group => group.tools).find(tool => tool.value === view)?.label || "Workspace"}</span><Button variant="ghost" size="sm" onClick={() => setView("overview")}><LayoutDashboard size={14} />Back to workspace</Button></div>}
          {view !== "overview" && <div className="project-provider-context"><span>Project: {project.name}</span><span>Provider: {profiles.find(profile => profile.id === (project.providerId || activeProfileId))?.name || "Choose a provider in Settings"}</span><span>{selectedNotes.length} selected source{selectedNotes.length === 1 ? "" : "s"}</span></div>}
        </>}
        {error && !itemEditor && !draftPrompt && <p className="project-error" role="alert">{error}</p>}
        {view === "builder" && <BuilderStudio key={project.id} project={project} onPrepare={(request, sourceId, expectedProjectRoot, sourceScope) => { if (useProjects.getState().activeId !== project.id) return; useDailyWork.setState({ contextProjectId: project.id, selectedTaskId: undefined, selectedSourceIds: websiteImplementationSourceIds(project.id, sourceId, sourceScope) }); void stageInstruction(request, undefined, expectedProjectRoot) }} />}
        {view === "studios" && <Suspense fallback={<AsciiLoader label="Opening connected studios" />}><ConnectedStudios key={project.id} project={project} /></Suspense>}
        {["services","feedback","delivery"].includes(view) && <Suspense fallback={<p role="status">Opening client services…</p>}><ServiceWorkspace key={`${project.id}:${serviceRecordId}`} project={project} initialPanel={view === "feedback" ? "feedback" : view === "delivery" ? "delivery" : "brief"} onPrepare={(request, sourceId) => { if (useProjects.getState().activeId !== project.id) return; useDailyWork.setState({contextProjectId:project.id,selectedTaskId:undefined,selectedSourceIds:[sourceId]}); void stageInstruction(request) }} /></Suspense>}
        {view === "brand" && <Suspense fallback={<p role="status">Opening brand kit…</p>}><BrandKit key={project.id} project={project} studioLaunch={studioLaunch} onAsk={(text, sourceIds, projectId, brandGeneration) => { if (useProjects.getState().activeId !== projectId) return; useDailyWork.setState({contextProjectId:projectId,selectedTaskId:undefined,selectedSourceIds:sourceIds}); void stageInstruction(text, undefined, brandGeneration?.expectedRoot, brandGeneration) }} /></Suspense>}
        {view === "email" && <Suspense fallback={<p role="status">Opening email drafts…</p>}><EmailComposer key={project.id} project={project} initialItemId={emailSelection?.projectId === project.id ? emailSelection.itemId : undefined} onPrepare={(text, sourceIds, projectId) => { if (useProjects.getState().activeId !== projectId) return; useDailyWork.setState({contextProjectId:projectId,selectedTaskId:undefined,selectedSourceIds:sourceIds}); void stageInstruction(text) }} /></Suspense>}
        {view === "knowledge" && <Suspense fallback={<AsciiLoader label="Opening project knowledge" />}><ProjectKnowledge key={project.id} project={project} /></Suspense>}
        {view === "care" && <Suspense fallback={<AsciiLoader label="Opening website care" />}><WebsiteCaretaker key={project.id} project={project} /></Suspense>}
        {view === "creator" && <Suspense fallback={<AsciiLoader label="Opening creator plans" />}><CreatorPipeline key={project.id} project={project} onPrepare={(request, sourceId) => { if (useProjects.getState().activeId !== project.id) return; useDailyWork.setState({contextProjectId:project.id,selectedTaskId:sourceId,selectedSourceIds:[]}); void stageInstruction(request) }} onOpenStudio={() => useFriday.getState().setTab("studio")} /></Suspense>}
        {view === "clients" && <Suspense fallback={<AsciiLoader label="Opening client workspace" />}><ClientAcquisition key={project.id} project={project} initialClientId={clientSelection?.projectId === project.id ? clientSelection.clientId : undefined} onAsk={(text, sourceIds, projectId) => { if (useProjects.getState().activeId !== projectId) return; useDailyWork.setState({contextProjectId:projectId,selectedTaskId:undefined,selectedSourceIds:sourceIds}); void stageInstruction(text) }} onOpenPreview={projectId => {useProjects.getState().select(projectId);setView("preview")}} /></Suspense>}
        {view === "history" && <RunHistoryView runs={history.data || []} pending={history.isPending && isDesktop} error={history.isError ? history.error.message : undefined} reload={() => history.refetch().then(() => undefined)} />}
        {view === "conversations" && <section className="project-items-view"><header><div><h3>Project conversations</h3><p>Continue the project conversation with its recorded context.</p></div><Button variant="outline" onClick={() => { const threadId = useFriday.getState().createThread(project.name); useProjects.getState().saveProject({ ...project, threadId }); useFriday.getState().setTab("chat") }}>New conversation</Button></header>{[...new Set([project.threadId, ...(history.data || []).map(run => run.thread_id)].filter((id): id is string => Boolean(id)))].map(id => <Button key={id} variant="ghost" onClick={() => { useFriday.getState().setActiveThread(id); useFriday.getState().setTab("chat") }}>{threads.find(thread => thread.id === id)?.title || "Project conversation"}<ArrowUpRight data-icon="inline-end" /></Button>)}{!project.threadId && !history.data?.length && <p>No conversation yet. Send the first request from Overview.</p>}</section>}
        {view === "overview" && useDailyWork.getState().resumes.find(record => record.projectId === project.id) && <section className="project-checkpoint-card" data-state="ready"><div><span className="instrument-label">Last checkpoint</span><h3>{useDailyWork.getState().resumes.find(record => record.projectId === project.id)?.checkpoint}</h3></div><Button variant="outline" onClick={() => { const record = useDailyWork.getState().resumes.find(record => record.projectId === project.id); if (record) resumeProject(record) }}>Continue from checkpoint<ArrowUpRight size={14} /></Button></section>}
        {view === "overview" && <div key={`overview-${project.id}`} className="project-home-grid">
          {projectHeading}
          <section className="project-home-status" aria-label="Folder status"><div className="project-status-head"><h3>Workspace status</h3><span className="project-heading-status">{project.status}</span></div><div className="project-status-metrics"><div><strong>{tasks.filter(task => task.status !== "done").length}</strong><span>Open tasks</span></div><div><strong>{notes.length}</strong><span>Notes</span></div><div><strong>{project.contextLinks.length}</strong><span>References</span></div></div><p className="project-status-location"><FolderOpen size={14} aria-hidden="true" />{project.rootPath ? "Local folder connected" : "Planning workspace"}</p>{metadata.isPending && isDesktop && project.rootPath && <AsciiLoader label="Inspecting folder" />}{metadata.isError && <p className="project-status-error" role="alert">{metadata.error.message}</p>}{metadata.data && <p className="project-status-meta">{metadata.data.framework} · {metadata.data.totalFilesCount} files · {metadata.data.gitBranch || "No Git branch"}</p>}
            <section className="project-status-work" aria-label="Next up"><div><h4>Next up</h4><Button variant="ghost" size="sm" onClick={() => setView("tasks")}>All tasks<ArrowUpRight size={12} /></Button></div>{openTasks.length ? openTasks.map(task => <button type="button" className="project-status-task" key={task.id} onClick={() => editItem(task)}><span><strong dir="auto">{task.title}</strong><small>{task.status === "in-progress" ? "In progress" : "To do"} · {task.priority || "medium"} priority</small></span><ArrowUpRight size={13} aria-hidden="true" /></button>) : <p>No open tasks. Add one when there’s a next step.</p>}</section>
            <div className="project-quick-actions"><h4>Quick actions</h4><div><Button variant="ghost" size="sm" onClick={() => editItem({ type: "task" })}><Plus size={14} />New task</Button><Button variant="ghost" size="sm" onClick={() => editItem({ type: "note" })}><StickyNote size={14} />Add note</Button><Button variant="ghost" size="sm" onClick={() => setCheckpointOpen(true)}><History size={14} />Save checkpoint</Button>{project.rootPath && isDesktop ? <Button variant="ghost" size="sm" onClick={() => setView("code")}><FolderOpen size={14} />Open files</Button> : <Button variant="ghost" size="sm" onClick={() => setSetup(project)}><FolderOpen size={14} />Attach a folder</Button>}{project.tags.includes("business-website") && <><Button variant="ghost" size="sm" onClick={() => { useDailyWork.setState({ selectedSourceIds: websiteSourceIds(project.id), selectedTaskId: undefined }); void stageInstruction(websiteBuildRequest(project)) }}><Sparkles size={13} />Generate website draft</Button><Button variant="ghost" size="sm" onClick={() => setView("preview")}>Website preview<ArrowUpRight size={13} /></Button></>}</div></div></section>
          <section className="project-home-intro"><div><h3>What needs doing?</h3><p>FRIDAY will prepare a plan before making changes.</p></div>
            <form className="project-work-composer" onSubmit={event => { event.preventDefault(); void stageInstruction(instruction) }}><Input aria-label="Project request" id="project-request" value={instruction} onChange={event => setInstruction(event.target.value)} placeholder="Describe the work for this folder…" dir="auto" /><Button type="submit" variant="outline" disabled={!instruction.trim()}><Sparkles size={14} />Prepare</Button></form>
          </section>
           <section className="project-focus-panel" aria-labelledby="project-focus-title">
             <header><div><span className="instrument-label">Workspace board</span><h3 id="project-focus-title">Current focus</h3><p>Keep the next move and the useful context together.</p></div><Button variant="ghost" size="sm" onClick={() => setView("tasks")}>Open tasks<ArrowUpRight size={13} /></Button></header>
             <div className="project-focus-body">
               <div className="project-focus-next">
                 <span className="project-focus-label"><Sparkles size={14} />Next move</span>
                 {openTasks.length ? <div className="project-focus-task-list">{openTasks.map(task => <button type="button" key={task.id} onClick={() => editItem(task)}><span><strong dir="auto">{task.title}</strong><small>{task.status === "in-progress" ? "In progress" : "To do"} · {task.priority || "medium"} priority</small></span><ArrowUpRight size={14} aria-hidden="true" /></button>)}</div> : <div className="project-focus-empty"><strong>Give this folder a first move.</strong><p>Start with one concrete task, a note, or a request for FRIDAY to prepare.</p><div><Button variant="outline" size="sm" onClick={() => editItem({ type: "task" })}><Plus size={13} />Add task</Button><Button variant="ghost" size="sm" onClick={() => editItem({ type: "note" })}><StickyNote size={13} />Add note</Button></div></div>}
               </div>
               <div className="project-focus-lanes" aria-label="Folder work lanes">
                 <button type="button" className="project-focus-lane" onClick={() => setView("tasks")}><span className="project-focus-lane-icon"><BriefcaseBusiness size={16} /></span><span><strong>Tasks</strong><small>{tasks.filter(task => task.status !== "done").length} open · {tasks.length} total</small></span><ArrowUpRight size={13} /></button>
                 <button type="button" className="project-focus-lane" onClick={() => setView("notes")}><span className="project-focus-lane-icon"><StickyNote size={16} /></span><span><strong>Notes</strong><small>{notes.length ? `${notes.length} saved` : "Add the first decision"}</small></span><ArrowUpRight size={13} /></button>
                  <button type="button" className="project-focus-lane" onClick={() => setView(project.rootPath && isDesktop ? "code" : "knowledge")}><span className="project-focus-lane-icon"><FolderOpen size={16} /></span><span><strong>Artifacts</strong><small>{projectCaptures.length + workbenchDocuments.filter(document => document.projectId === project.id).length} saved here</small></span><ArrowUpRight size={13} /></button>
                  <button type="button" className="project-focus-lane project-focus-lane-studio" onClick={() => setView("studios")}><span className="project-focus-lane-icon"><Palette size={16} /></span><span><strong>Design studio</strong><small>Open Design · link this folder</small></span><ArrowUpRight size={13} /></button>
                  <button type="button" className="project-focus-lane project-focus-lane-studio" onClick={() => setView("studios")}><span className="project-focus-lane-icon"><Film size={16} /></span><span><strong>Motion studio</strong><small>OpenMotion · versioned exports</small></span><ArrowUpRight size={13} /></button>
               </div>
             </div>
           </section>
           <section className="project-activity-panel" aria-labelledby="project-activity-title">
             <header><div><span className="instrument-label">Folder pulse</span><h3 id="project-activity-title">Activity</h3></div><span className="project-activity-count">{recentWork.length} recent</span></header>
             {recentWork.length ? <div className="project-activity-list">{recentWork.slice(0, 3).map(entry => <button type="button" key={entry.id} onClick={entry.open}><span className="project-activity-icon"><entry.icon size={15} /></span><span><strong dir="auto">{entry.title}</strong><small>{entry.kind} · {entry.state}</small></span><ArrowUpRight size={13} /></button>)}</div> : <div className="project-activity-empty"><p>Saved tasks, notes, captures and files will collect here.</p><Button variant="ghost" size="sm" onClick={() => editItem({ type: "note" })}><Plus size={13} />Add context</Button></div>}
           </section>
          <section className="project-tools-section" aria-labelledby="project-tools-title">
            <header><div><h3 id="project-tools-title">{workspaceCategory === "All tools" ? "All tools" : workspaceCategory}</h3><p>Work that belongs to {project.name}.</p></div>
            <div className="project-tool-filters" aria-label="Filter workspace tools">{[{ value: "Power tools", label: "Power tools" }, ...toolGroups.map(group => ({ value: group.label, label: group.label })), { value: "All tools", label: `All tools · ${allTools.length}` }].map(category => <button type="button" key={category.value} aria-pressed={workspaceCategory === category.value} onClick={() => setWorkspaceCategory(category.value)}>{category.label}</button>)}</div>
            </header>
            <div className="project-tool-grid" data-count={visibleTools.length}>{visibleTools.map(tool => <button type="button" className="project-tool-card" data-tool-group={tool.group} data-tool-value={tool.value} key={tool.value} onClick={() => setView(tool.value)} aria-label={`${tool.label}${tool.meta ? `, ${tool.meta}` : ""}`}>
              <span className="project-tool-icon"><tool.icon size={18} aria-hidden="true" /></span><span className="project-tool-card-copy"><strong>{tool.label}</strong><small>{tool.description}</small>{tool.meta && <span className="project-tool-meta">{tool.meta}</span>}</span><ArrowUpRight className="project-tool-open" size={15} aria-hidden="true" />
            </button>)}</div>
          </section>
          <section className="project-recent-section" aria-labelledby="project-recent-title"><header><div><h3 id="project-recent-title">Recent work</h3><p>Files, notes, captures and tasks saved in {project.name}.</p></div><div className="project-recent-actions"><Button variant="ghost" size="sm" onClick={() => setView("tasks")}>All tasks<ArrowUpRight size={13} /></Button><Button variant="ghost" size="sm" onClick={() => setView("notes")}>All notes<ArrowUpRight size={13} /></Button></div></header>
            {recentWork.length ? <div className="project-recent-grid" data-count={recentWork.length}>{recentWork.map(entry => <button type="button" className="project-recent-card" data-kind={entry.kind.toLowerCase().replace(/\s+/g, "-")} key={entry.id} onClick={entry.open} aria-label={`${entry.title}, ${entry.kind}, ${entry.state}`}><span className="project-recent-preview">{entry.previewImage ? <img src={entry.previewImage} alt="" /> : <><span className="project-recent-preview-top"><entry.icon size={17} aria-hidden="true" /><small>{entry.kind}</small><span>{entry.state}</span></span><span className="project-recent-preview-text" dir="auto">{entry.previewText || entry.detail}</span></>}</span><span className="project-recent-copy"><strong dir="auto">{entry.title}</strong><span>{entry.detail}</span></span></button>)}</div> : <div className="project-recent-empty"><p>No work is saved here yet. Add a task, note, or file to give this folder a working history.</p><div><Button variant="outline" size="sm" onClick={() => editItem({ type: "task" })}><Plus size={13} />Add task</Button><Button variant="ghost" size="sm" onClick={() => editItem({ type: "note" })}><Plus size={13} />Add note</Button></div></div>}
          </section>
          </div>}
        {view === "preview" && <WebsitePreview key={project.id} project={project} onFiles={() => setView("code")} onGenerate={() => { useDailyWork.setState({ selectedSourceIds: websiteSourceIds(project.id), selectedTaskId: undefined, contextProjectId: project.id }); void stageInstruction(websiteBuildRequest(project)) }} />}
        {view === "tasks" && <section className="project-items-view"><header><div><h3>Tasks</h3><p>Track real tasks. Sending an instruction does not mark it complete.</p></div><Button variant="outline" onClick={() => editItem({ type: "task" })}><Plus data-icon="inline-start" />Add task</Button></header>{tasks.length ? <TaskTable items={tasks} onEdit={editItem} onDelete={item => setPendingDelete({ item })} onAsk={item => (() => { if(serviceRecordView(item)){editItem(item);return} useDailyWork.setState({ selectedTaskId: item.id, contextProjectId: item.projectId || undefined }); stageInstruction(`${item.title}\n${item.description || ""}`) })()} /> : <Empty><EmptyHeader><EmptyMedia variant="icon"><Code2 /></EmptyMedia><EmptyTitle>No tasks yet</EmptyTitle><EmptyDescription>Add a specific next step for this project.</EmptyDescription></EmptyHeader><EmptyContent><Button variant="outline" onClick={() => editItem({ type: "task" })}>Add the first task</Button></EmptyContent></Empty>}</section>}
        {view === "notes" && <section className="project-items-view"><header><div><h3>Notes</h3><p>Decisions, research, and notes for this project.</p></div><Button variant="outline" onClick={() => editItem({ type: "note" })}><Plus data-icon="inline-start" />Add note</Button></header><div className="project-notes">{notes.map(note => <article key={note.id}><h4 dir="auto">{note.title}</h4><SavedNoteContent item={note} /><RecordSources item={note} />{note.sourceLinks?.map(link => <a key={link} href={link} target="_blank" rel="noopener noreferrer">{new URL(link).hostname}</a>)}<div><Button variant="ghost" aria-pressed={selectedNotes.includes(note.id)} onClick={() => setSelectedNotes(current => current.includes(note.id) ? current.filter(id => id !== note.id) : [...current, note.id])}>{selectedNotes.includes(note.id) ? "Remove from AI context" : "Use as cited context"}</Button><Button variant="ghost" onClick={() => editItem(note)}>Edit</Button><Button variant="ghost" onClick={() => setPendingDelete({ item: note })}>Delete</Button></div></article>)}</div>{!notes.length && <Empty><EmptyHeader><EmptyTitle>No notes yet</EmptyTitle><EmptyDescription>Save a decision or reference so it is easy to find later.</EmptyDescription></EmptyHeader></Empty>}</section>}
        {["code", "terminal", "git"].includes(view) && <div className="project-native-view">{folderReady && project.rootPath ? <Suspense fallback={<AsciiLoader label="Opening project tools" />}>{view === "code" ? <CodeStudio key={project.id} projectId={project.id} projectPath={project.rootPath} projectName={project.name} onAskFriday={stageInstruction} /> : view === "terminal" ? <Terminal key={project.id} projectPath={project.rootPath} projectName={project.name} onRunCommand={runProjectCommand} onAskFriday={stageInstruction} /> : <GitViewer key={project.id} projectPath={project.rootPath} projectName={project.name} onAskFriday={stageInstruction} />}</Suspense> : <Empty><EmptyHeader><EmptyMedia variant="icon"><FolderOpen /></EmptyMedia><EmptyTitle>{isDesktop ? "Attach a project folder" : "Local tools require Windows"}</EmptyTitle><EmptyDescription>{isDesktop ? "Connect an existing folder in project customization to browse files, run commands, and review changes." : "Your planning workspace, tasks, and notes work here. Open the Windows app to attach a folder and use its local tools."}</EmptyDescription></EmptyHeader><EmptyContent><Button variant="outline" onClick={() => setSetup(project)}>Customize project</Button></EmptyContent></Empty>}</div>}
        <footer className="project-footer"><span>{project.rootPath ? "Folder connected" : "Planning workspace"} · Updated {new Date(project.updated_at).toLocaleDateString()}</span><Button variant="ghost" onClick={() => setPendingDelete({ project })}>Remove workspace</Button></footer>
      </Fragment>}
    </main>
    {setup && <ProjectSetup key={setup.version} project={setup.project} workflow={setup.workflow}
      ownsSetup={() => mounted.current && setup.version === setupVersion.current}
      onClose={() => {
        setSetup(null)
        if (setup.workflow) openConsoleApp("home")
      }}
      onSaved={projectId => {
        if (!mounted.current || setup.version !== setupVersion.current) return
        setSetup(null)
        const current = useProjects.getState()
        if (current.activeId !== projectId || current.loadError || !current.ready || !current.projects.some(record => record.id === projectId)) return
        if (!setup.project) useDailyWork.setState({ contextProjectId: projectId, selectedSourceIds: [], selectedTaskId: undefined })
        if (setup.workflow?.id === "brand") {
          const target = brandStudioTarget(projectId)
          if (!target) { setError("Check the saved brand records before opening Brand Studio."); setView("overview"); return }
          setStudioLaunch(target)
        }
        setView(setup.workflow?.view ?? "overview")
      }} />}
    {itemEditor && <Dialog open onOpenChange={open => { if (!open) setItemEditor(null) }}><DialogContent className="project-item-dialog"><DialogHeader><DialogTitle>{itemEditor.id ? "Edit" : "New"} {itemEditor.type || "task"}</DialogTitle><DialogDescription>Saved in this project on your device.</DialogDescription></DialogHeader><form onSubmit={event => { event.preventDefault(); void saveItem() }}><FieldGroup><Field><FieldLabel htmlFor="project-item-title">Title</FieldLabel><Input id="project-item-title" value={itemTitle} onChange={event => setItemTitle(event.target.value)} autoFocus dir="auto" /></Field><Field><FieldLabel htmlFor="project-item-description">Details</FieldLabel><Textarea id="project-item-description" value={itemDetails} onChange={event => setItemDetails(event.target.value)} rows={4} dir="auto" /></Field>{itemEditor.type !== "note" && <Field><FieldLabel>Status</FieldLabel><Select value={itemStatus} onValueChange={value => setItemStatus(value as ProjectItem["status"])}><SelectTrigger aria-label="Task status"><SelectValue /></SelectTrigger><SelectContent><SelectGroup><SelectItem value="todo">To do</SelectItem><SelectItem value="in-progress">In progress</SelectItem><SelectItem value="done">Done</SelectItem></SelectGroup></SelectContent></Select></Field>}
      {itemEditor.type !== "note" && <>
        <Field><FieldLabel>Priority</FieldLabel><Select value={itemPriority} onValueChange={value => setItemPriority(value as NonNullable<ProjectItem["priority"]>)}><SelectTrigger aria-label="Task priority"><SelectValue /></SelectTrigger><SelectContent><SelectGroup><SelectItem value="low">Low</SelectItem><SelectItem value="medium">Medium</SelectItem><SelectItem value="high">High</SelectItem><SelectItem value="critical">Critical</SelectItem></SelectGroup></SelectContent></Select></Field>
        <Field><FieldLabel htmlFor="project-item-due">Due date (optional)</FieldLabel><Input id="project-item-due" type="date" value={itemDueDate} onChange={event => setItemDueDate(event.target.value)} /></Field>
      </>}
    </FieldGroup>{error && <p className="project-error" role="alert">{error}</p>}<DialogFooter><Button type="button" variant="ghost" onClick={() => setItemEditor(null)}>Cancel</Button><Button type="submit" variant="outline">Save {itemEditor.type || "task"}</Button></DialogFooter></form></DialogContent></Dialog>}
    {draftPrompt && <Dialog open onOpenChange={open => { if (!open && !sending) closePreparedRequest() }}><DialogContent className="project-request-dialog"><DialogHeader><DialogTitle>Send with project context.</DialogTitle><DialogDescription>Review the project, provider, and selected sources. This request continues the captured project conversation.</DialogDescription></DialogHeader><p className="project-provider-context">{draftPrompt.projectName} · {draftPrompt.provider.name} · {draftPrompt.sourceIds.length} selected source{draftPrompt.sourceIds.length === 1 ? "" : "s"}</p><p className="project-folder" dir="auto">{draftPrompt.expectedProjectRoot || "Planning workspace without an attached folder"}</p><Field><FieldLabel htmlFor="project-prompt-preview">Request</FieldLabel><Textarea id="project-prompt-preview" value={draftPrompt.text} onChange={event => setDraftPrompt({ ...draftPrompt, text: event.target.value })} disabled={sending} rows={12} dir="auto" /></Field>{error && <p className="project-error" role="alert">{error}</p>}<DialogFooter><Button variant="ghost" onClick={closePreparedRequest} disabled={sending}>Cancel</Button><Button variant="outline" onClick={() => void send()} disabled={sending || !draftPrompt.text.trim()}>{sending ? "Sending…" : "Send & open conversation"}<ArrowUpRight data-icon="inline-end" /></Button></DialogFooter></DialogContent></Dialog>}
    {pendingDelete && <Dialog open onOpenChange={open => { if (!open) setPendingDelete(null) }}><DialogContent className="project-item-dialog"><DialogHeader><DialogTitle>Remove {pendingDelete.project ? "workspace" : pendingDelete.item?.type}?</DialogTitle><DialogDescription>{pendingDelete.project ? "This removes the saved workspace, tasks, and notes. Files in its local folder are kept." : `Remove “${pendingDelete.item?.title}” from this project.`}</DialogDescription></DialogHeader>{error && <p className="project-error" role="alert">{error}</p>}<DialogFooter><Button variant="ghost" onClick={() => setPendingDelete(null)}>Cancel</Button><Button variant="outline" onClick={() => safeAction(() => { if (pendingDelete.project) useProjects.getState().removeProject(pendingDelete.project.id); else if (pendingDelete.item) useProjects.getState().removeItem(pendingDelete.item.id); setPendingDelete(null) })}>Remove</Button></DialogFooter></DialogContent></Dialog>}
  </div>
}
