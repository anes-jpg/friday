import type { WorkspaceProject } from "./projects"
import { serviceCatalog } from "./service-catalog"

export const workspaceViewIds = ["directory", "today", "overview", "tasks", "notes", "email", "code", "terminal", "git", "conversations", "history", "preview", "builder", "studios", "clients", "knowledge", "care", "creator", "services", "brand", "feedback", "delivery"] as const
export type WorkspaceView = typeof workspaceViewIds[number]
export type ProjectWorkspaceView = Exclude<WorkspaceView, "directory" | "today">
export type WorkspaceActionIcon = "tasks" | "notes" | "conversations" | "history" | "builder" | "brand" | "email" | "clients" | "creator" | "knowledge" | "care" | "studios" | "services" | "files" | "terminal" | "changes" | "preview"
type WorkspaceActionMetadata = {
  id: string
  label: string
  description: string
  section?: "Plan" | "Create" | "Workspace tools"
  icon?: WorkspaceActionIcon
  native?: "desktop" | "folder"
  website?: boolean
  slash: { name: string; group: "Create" | "Navigate"; description?: string }
}
export type WorkspaceAction = WorkspaceActionMetadata & (
  { scope: "global"; view: "directory" | "today"; entry: "navigate" }
  | { scope: "project"; view: ProjectWorkspaceView; entry: "workflow" }
)

/** Existing workspace views only. Project commands stage briefs; opening a view never starts work. */
export const workspaceActions: readonly WorkspaceAction[] = [
  { id: "folders", view: "directory", label: "Folders", description: "Open your workspace folders.", scope: "global", entry: "navigate", slash: { name: "/folders", group: "Navigate" } },
  { id: "today", view: "today", label: "Today", description: "See today's work across your folders.", scope: "global", entry: "navigate", slash: { name: "/today", group: "Navigate" } },
  { id: "workspace", view: "overview", label: "Workspace", description: "Return to the current project's workspace board.", scope: "project", entry: "workflow", slash: { name: "/workspace", group: "Navigate" } },
  { id: "tasks", view: "tasks", label: "Tasks", description: "Plan next steps and track their state.", scope: "project", entry: "workflow", section: "Plan", icon: "tasks", slash: { name: "/tasks", group: "Navigate" } },
  { id: "notes", view: "notes", label: "Notes", description: "Keep decisions and context with this work.", scope: "project", entry: "workflow", section: "Plan", icon: "notes", slash: { name: "/notes", group: "Navigate" } },
  { id: "conversations", view: "conversations", label: "Conversations", description: "Return to discussions about this project.", scope: "project", entry: "workflow", section: "Plan", icon: "conversations", slash: { name: "/conversations", group: "Navigate" } },
  { id: "history", view: "history", label: "Run history", description: "Review work FRIDAY has recorded here.", scope: "project", entry: "workflow", section: "Plan", icon: "history", native: "desktop", slash: { name: "/history", group: "Navigate" } },
  { id: "builder", view: "builder", label: "Builder", description: "Create or revise this project's deliverable.", scope: "project", entry: "workflow", section: "Create", icon: "builder", slash: { name: "/builder", group: "Create", description: "Build a real website from an approved page plan" } },
  { id: "brand", view: "brand", label: "Brand kit", description: "Work on identity, assets and mockups.", scope: "project", entry: "workflow", section: "Create", icon: "brand", slash: { name: "/brand", group: "Navigate", description: "Save and reuse reviewed client brand facts" } },
  { id: "email", view: "email", label: "Email", description: "Draft and review project outreach.", scope: "project", entry: "workflow", section: "Create", icon: "email", slash: { name: "/email", group: "Navigate" } },
  { id: "clients", view: "clients", label: "Clients", description: "Manage clients and quotations here.", scope: "project", entry: "workflow", section: "Create", icon: "clients", slash: { name: "/clients", group: "Navigate", description: "Track leads, proposals and delivery" } },
  { id: "creator", view: "creator", label: "Creator", description: "Plan content for the channels you use.", scope: "project", entry: "workflow", section: "Create", icon: "creator", slash: { name: "/creator", group: "Create", description: "Plan scripts, videos and a content calendar" } },
  { id: "feedback", view: "feedback", label: "Feedback", description: "Review page feedback and before / after evidence.", scope: "project", entry: "workflow", section: "Create", icon: "preview", slash: { name: "/feedback", group: "Navigate", description: "Page feedback and before / after evidence" } },
  { id: "delivery", view: "delivery", label: "Delivery", description: "Review checks, client acceptance and the handoff package.", scope: "project", entry: "workflow", section: "Create", icon: "files", slash: { name: "/delivery", group: "Navigate", description: "Browser checks, client acceptance and handoff ZIP" } },
  { id: "knowledge", view: "knowledge", label: "Knowledge", description: "Search notes and sources saved here.", scope: "project", entry: "workflow", section: "Workspace tools", icon: "knowledge", slash: { name: "/knowledge", group: "Navigate", description: "Search project files, notes and research" } },
  { id: "care", view: "care", label: "Website care", description: "Review website status and maintenance.", scope: "project", entry: "workflow", section: "Workspace tools", icon: "care", slash: { name: "/care", group: "Navigate", description: "Check a saved website and review reports" } },
  { id: "studios", view: "studios", label: "Design & motion", description: "Connect Open Design and OpenMotion projects to this folder.", scope: "project", entry: "workflow", section: "Workspace tools", icon: "studios", slash: { name: "/studios", group: "Navigate" } },
  { id: "preview", view: "preview", label: "Website preview", description: "Review the current site at desktop and mobile sizes.", scope: "project", entry: "workflow", section: "Workspace tools", icon: "preview", website: true, slash: { name: "/preview", group: "Navigate" } },
  { id: "services", view: "services", label: "Services", description: "Track offers, delivery and invoices.", scope: "project", entry: "workflow", section: "Workspace tools", icon: "services", slash: { name: "/services", group: "Create", description: "Seven guided client services for Algeria" } },
  { id: "files", view: "code", label: "Files", description: "Browse the folder attached to this project.", scope: "project", entry: "workflow", section: "Workspace tools", icon: "files", native: "folder", slash: { name: "/files", group: "Navigate" } },
  { id: "terminal", view: "terminal", label: "Terminal", description: "Open the terminal for the attached folder. Commands still require review.", scope: "project", entry: "workflow", section: "Workspace tools", icon: "terminal", native: "folder", slash: { name: "/terminal", group: "Navigate" } },
  { id: "changes", view: "git", label: "Changes", description: "Review local version-control changes.", scope: "project", entry: "workflow", section: "Workspace tools", icon: "changes", native: "folder", slash: { name: "/changes", group: "Navigate" } },
]

export function workspaceAction(id: string): WorkspaceAction | undefined {
  return workspaceActions.find(action => action.id === id)
}

export function isWorkspaceView(value: string): value is WorkspaceView {
  return workspaceViewIds.some(view => view === value)
}

export function workspaceActionIssue(action: WorkspaceAction, context: {
  desktop: boolean
  ready: boolean
  loadError?: string | null
  project?: Pick<WorkspaceProject, "rootPath" | "kind" | "tags" | "status">
}): string | undefined {
  if (action.scope === "global") return undefined
  if (!context.ready || context.loadError) return "Wait for your workspace folders to load before opening this tool."
  if (!context.project) return "Choose a workspace folder before opening this tool."
  if (context.project.status === "archived") return "This workspace is archived. Choose an active workspace before opening this tool."
  if (action.native && !context.desktop) return `${action.label} requires the Windows app.`
  if (action.native === "folder" && !context.project.rootPath?.trim()) return "Attach a folder in project customization before opening this tool."
  if (action.website && context.project.kind !== "code" && !context.project.tags.includes("business-website")) return "Website preview is available in code and business website workspaces."
}

/** Recovered tool cards resolve stable IDs without depending on a slash picker or its labels. */
export function workspaceWorkflow(id: string, brief: string): { action: WorkspaceAction; request: string } | undefined {
  const action = workspaceAction(id)
  if (action?.entry === "workflow") return { action, request: brief }
  const service = serviceCatalog.find(candidate => `service-${candidate.id}` === id)
  const services = workspaceAction("services")
  if (service && services) return { action: services, request: `Service: ${service.id}\n\n${brief}` }
}
