import { useMemo, useState } from "react"
import { ArrowUpRight, Clock3, FileText, FolderOpen, GitBranch, Plus, Search, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { IconFolder, type FolderIcon } from "@/components/ui/icon-folder"
import { ProjectMark } from "@/components/project/ProjectIdentity"
import { useDailyWork } from "@/lib/daily-work"
import { defaultProjectIcon, useProjects, type ProjectItem, type WorkspaceProject } from "@/lib/projects"
import { useFriday } from "@/lib/store"
import { useWorkbench } from "@/lib/workbench"
import { resumeProject } from "@/lib/work-navigation"
import "@/styles/folder-directory.css"

interface FolderDirectoryProps {
  onCreate: () => void
  onOpen: (projectId: string) => void
}

interface RecentEntry {
  id: string
  title: string
  type: string
  location: string
  state: string
  open: () => void
}

function projectItems(items: ProjectItem[], projectId: string) {
  return items.filter(item => item.projectId === projectId)
}

function folderLabel(project: WorkspaceProject) {
  return project.rootPath || "No local folder attached"
}

function projectKindLabel(project: WorkspaceProject) {
  const labels: Record<WorkspaceProject["kind"], string> = {
    code: "Engineering",
    research: "Research",
    design: "Design",
    general: "General",
  }
  return labels[project.kind]
}

function itemTypeLabel(type: ProjectItem["type"]) {
  const labels: Record<ProjectItem["type"], string> = {
    project: "Project",
    task: "Task",
    note: "Note",
    goal: "Goal",
    milestone: "Milestone",
    reminder: "Reminder",
  }
  return labels[type]
}

function itemStatusLabel(status: ProjectItem["status"]) {
  return status === "in-progress" ? "In progress" : status === "done" ? "Done" : "To do"
}

function documentTypeLabel(kind: "text" | "markdown" | "image" | "pdf" | "openui" | "data") {
  const labels = { text: "Text", markdown: "Markdown", image: "Image", pdf: "PDF", openui: "OpenUI", data: "Data" }
  return labels[kind]
}

function dueDateLabel(value: string) {
  const isoDate = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value + "T12:00:00" : value
  const parsed = Date.parse(isoDate)
  return Number.isFinite(parsed) ? new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(parsed) : value
}

function taskPriorityLabel(priority: NonNullable<ProjectItem["priority"]>) {
  return priority[0].toUpperCase() + priority.slice(1) + " priority"
}

function folderBrandId(value: string) {
  const normalized = value.toLowerCase().replace(/[^a-z0-9]/g, "")
  const aliases: Record<string, string> = {
    github: "github",
    notion: "notion",
    figma: "figma",
    slack: "slack",
    dropbox: "dropbox",
    trello: "trello",
    supabase: "supabase",
    vercel: "vercel",
    linear: "linear",
    stripe: "stripe",
    sentry: "sentry",
    cloudflare: "cloudflare",
    higgsfield: "higgsfield",
    hotjar: "hotjar",
    aftereffects: "aftereffects",
    maze: "maze",
    mixpanel: "mixpanel",
  }
  return aliases[normalized]
}

export function FolderDirectory({ onCreate, onOpen }: FolderDirectoryProps) {
  const { projects, items, activeId, ready, loadError } = useProjects()
  const { resumes } = useDailyWork()
  const documents = useWorkbench(state => state.documents)
  const mainId = useWorkbench(state => state.mainId)
  const sideId = useWorkbench(state => state.sideId)
  const [query, setQuery] = useState("")
  const activeProject = projects.find(project => project.id === activeId)
  const visibleProjects = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    return projects.filter(project => !(normalized && !(project.name + " " + project.kind + " " + project.tags.join(" ") + " " + (project.rootPath || "")).toLowerCase().includes(normalized)))
  }, [projects, query])
  const recentRecords = useMemo(
    () => items.filter(item => item.projectId && projects.some(project => project.id === item.projectId)).slice(-3).reverse(),
    [items, projects],
  )
  const recentEntries = useMemo(() => {
    const entries: RecentEntry[] = []
    const recentDocuments = documents.slice().reverse().slice(0, 3)

    for (let index = 0; index < Math.max(recentDocuments.length, recentRecords.length); index++) {
      const document = recentDocuments[index]
      if (document) {
        const project = projects.find(item => item.id === document.projectId)
        const selected = document.id === mainId || document.id === sideId
        entries.push({
          id: "document:" + document.id,
          title: document.title,
          type: documentTypeLabel(document.kind),
          location: project?.name || "Personal workspace",
          state: document.error ? "Needs attention" : document.content !== document.saved ? "Unsaved draft" : selected ? "Active" : "Open",
          open: () => {
            useWorkbench.getState().select(document.pane, document.id)
            if (document.projectId) onOpen(document.projectId)
          },
        })
      }

      const record = recentRecords[index]
      if (record) {
        const project = projects.find(item => item.id === record.projectId)
        entries.push({
          id: "record:" + record.id,
          title: record.title,
          type: itemTypeLabel(record.type),
          location: project?.name || "Workspace",
          state: itemStatusLabel(record.status),
          open: () => onOpen(record.projectId),
        })
      }
    }

    return entries.slice(0, 4)
  }, [documents, mainId, onOpen, projects, recentRecords, sideId])

  const activeRecords = activeProject ? projectItems(items, activeProject.id) : []
  const allTasks = activeRecords.filter(item => item.type === "task")
  const openTasks = allTasks.filter(item => item.status !== "done")
  const inProgressTask = openTasks.find(item => item.status === "in-progress")
  const activeResume = activeProject ? resumes.slice().reverse().find(record => record.projectId === activeProject.id) : undefined

  return <div className="folder-directory" aria-busy={!ready}>
    <header className="folder-directory-heading">
      <div>
        <span className="folder-directory-breadcrumb">Work / {activeProject ? `Workspace: ${activeProject.name}` : "Your workspace"}</span>
        <h2>Workspace directory</h2>
        <p className="sr-only">Keep project folders, open files, tasks and checkpoints together.</p>
      </div>
      <div className="folder-directory-actions">
        <Button variant="ghost" onClick={() => { sessionStorage.setItem("friday-work-view", "today"); useFriday.getState().setTab("projects"); window.dispatchEvent(new CustomEvent("friday:open-work-record", { detail: { view: "today" } })) }}>Today</Button>
        <Button variant="outline" onClick={onCreate} disabled={!ready || Boolean(loadError)}><Plus size={15} />New folder</Button>
        <Button variant="ghost" onClick={() => useFriday.getState().setTab("history")}><Clock3 size={15} />Activity<ArrowUpRight size={14} /></Button>
      </div>
    </header>

    {(loadError || !ready) && <p className="project-error" role={loadError ? "alert" : "status"}>{loadError || "Opening saved folders…"}</p>}

    <div className="folder-directory-toolbar">
      <label className="folder-directory-search"><Search size={15} aria-hidden="true" /><Input aria-label="Search folders" placeholder="Search folders…" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <span className="folder-directory-count" aria-live="polite">{visibleProjects.length} {visibleProjects.length === 1 ? "folder" : "folders"}<span aria-hidden="true"> · </span>{items.length} saved records</span>
    </div>

    <div className="folder-directory-layout">
      <section className="folder-directory-main" aria-label="Folders and recent work">
        <section className="folder-section" aria-labelledby="folder-grid-title">
          <header className="folder-section-heading">
            <div><h3 id="folder-grid-title">Folders &amp; project hubs <span className="folder-heading-count">({visibleProjects.length})</span></h3></div>
            <span>{projects.filter(project => project.status === "active").length} active</span>
          </header>
          {visibleProjects.length ? <div className="folder-grid">{visibleProjects.map(project => {
            const records = projectItems(items, project.id)
            const tasks = records.filter(item => item.type === "task")
            const openTaskCount = tasks.filter(item => item.status !== "done").length
            const completedTaskCount = tasks.length - openTaskCount
            const selected = project.id === activeId
            const fileCount = documents.filter(document => document.projectId === project.id).length
            const folderIcons = project.tags.reduce<FolderIcon[]>((icons, tag) => {
              const brand = folderBrandId(tag)
              if (brand && !icons.some(icon => icon.brand === brand)) icons.push({ label: tag, brand })
              return icons
            }, []).slice(0, 4)

            return <button
              type="button"
              className={"folder-card" + (selected ? " is-selected" : "")}
              key={project.id}
              data-kind={project.kind}
              data-project-icon={project.projectIcon || defaultProjectIcon(project.kind)}
              data-folder-color={project.folderColor || "auto"}
              onClick={() => onOpen(project.id)}
              aria-label={"Open folder " + project.name}
              title={project.tags.length ? `${project.name} · ${project.tags.join(", ")}` : project.name}
              aria-pressed={selected}
            >
              <IconFolder title={project.name} tags={project.tags} icons={folderIcons} metadata={`${fileCount} open ${fileCount === 1 ? "file" : "files"} · ${records.length} ${records.length === 1 ? "record" : "records"}`} />
              <ProjectMark icon={project.projectIcon} color={project.folderColor} kind={project.kind} className="icon-folder-project-mark" size={16} />
              <span className="sr-only">{projectKindLabel(project)}. {project.status}. {folderLabel(project)}. {openTaskCount} open tasks, {completedTaskCount} done tasks, {fileCount} open files.</span>
            </button>
          })}
          </div> : <div className="folder-directory-empty"><FolderOpen size={24} /><h3>{projects.length ? "No folders match" : "Your workspace starts here"}</h3><p>{projects.length ? "Try a different folder or project name." : "Create a folder-backed workspace to keep its files, tasks and conversations together."}</p>{!projects.length && <Button variant="outline" onClick={onCreate}><Plus size={15} />Create a folder</Button>}</div>}
        </section>

        <section className="folder-section recent-records" aria-labelledby="recent-records-title">
          <header className="folder-section-heading">
            <div><h3 id="recent-records-title">Recent files &amp; records</h3></div>
            <span>{recentEntries.length} shown</span>
          </header>
          <div className="folder-record-table-wrap">
            <table className="folder-record-table">
              <thead><tr><th scope="col">Name</th><th scope="col">Type</th><th scope="col">Workspace</th><th scope="col">State</th></tr></thead>
              <tbody>{recentEntries.map(entry => <tr key={entry.id}>
                <td><button type="button" className="folder-record-name" onClick={entry.open}><FileText size={15} aria-hidden="true" /><span dir="auto" title={entry.title}>{entry.title}</span><ArrowUpRight size={13} aria-hidden="true" /></button></td>
                <td><span className="folder-record-type">{entry.type}</span></td>
                <td><span className="folder-record-location"><FolderOpen size={14} aria-hidden="true" /><span title={entry.location}>{entry.location}</span></span></td>
                <td><span className="folder-record-state">{entry.state}</span></td>
              </tr>)}{!recentEntries.length && <tr><td colSpan={4} className="folder-record-empty">Open a file or save a task or note inside a folder to see it here.</td></tr>}</tbody>
            </table>
          </div>
        </section>
      </section>

      <aside className="folder-context-panel folder-context-card" aria-label="Selected folder and task context">
        <section className="folder-context-active">
          <header>
            <div><span className="folder-context-label">Selected workspace</span><h3>{activeProject?.name || "No folder selected"}</h3></div>
            <FolderOpen size={18} aria-hidden="true" />
          </header>
          {activeProject ? <>
            <p className="folder-context-path" dir="auto" title={folderLabel(activeProject)}>{folderLabel(activeProject)}</p>
            <div className="folder-context-stats">
              <span><strong>{openTasks.length}</strong> open tasks</span>
              <span><strong>{allTasks.length - openTasks.length}</strong> done</span>
              <span><strong>{activeRecords.length}</strong> records</span>
            </div>
            {allTasks.length > 0 && <progress className="folder-task-progress" value={allTasks.length - openTasks.length} max={allTasks.length} aria-label={`${allTasks.length - openTasks.length} of ${allTasks.length} tasks complete`} />}
            {openTasks.length > 0 && <div className="folder-current-task">
              <span className="folder-context-label">{inProgressTask ? "In progress" : "Task status"}</span>
              {inProgressTask ? <><strong dir="auto" title={inProgressTask.title}>{inProgressTask.title}</strong>{inProgressTask.description && <p>{inProgressTask.description}</p>}{inProgressTask.dueDate && <small>Due {dueDateLabel(inProgressTask.dueDate)}</small>}</> : <p>{openTasks.length ? "No task is marked in progress." : "No open tasks are recorded for this folder."}</p>}
            </div>}
            {activeResume && <button type="button" className="folder-resume" onClick={() => resumeProject(activeResume)}><Sparkles size={15} aria-hidden="true" /><span><strong>Continue from checkpoint</strong><small>{activeResume.nextStep || activeResume.checkpoint}</small></span><ArrowUpRight size={14} aria-hidden="true" /></button>}
            <Button variant="outline" onClick={() => onOpen(activeProject.id)}>Open folder hub<ArrowUpRight size={14} /></Button>
          </> : <><p>Select a saved project folder to see its task status, files and next checkpoint.</p><Button variant="outline" onClick={onCreate} disabled={!ready || Boolean(loadError)}><Plus size={15} />Create a folder</Button></>}
        </section>

        <section className="folder-taskboard" aria-labelledby="folder-taskboard-title">
          <header><h3 id="folder-taskboard-title">My task boards</h3><GitBranch size={18} aria-hidden="true" /></header>
          {openTasks.length ? <>
            <ul className="folder-task-list">{openTasks.slice(0, 4).map(task => <li key={task.id}>
              <span className="folder-task-marker" data-state={task.status} aria-hidden="true" />
              <span className="folder-task-copy"><strong dir="auto" title={task.title}>{task.title}</strong><small>{itemStatusLabel(task.status)}{task.priority ? " · " + taskPriorityLabel(task.priority) : ""}{task.dueDate ? " · Due " + dueDateLabel(task.dueDate) : ""}</small></span>
            </li>)}</ul>
            {openTasks.length > 4 && <span className="folder-task-more">{openTasks.length - 4} more open tasks in this folder</span>}
          </> : <p>{activeProject ? "No open tasks are recorded for this folder." : "Choose a folder to see its open tasks."}</p>}
        </section>
      </aside>
    </div>
  </div>
}
