import type { WebsiteAction, ManagedWebsitePreview } from "./website-actions"
import type { WebsiteDraft, WebsiteCheckpoint } from "./better-tstack"
import type { WorkspaceProject } from "./projects"
import type { Capture } from "./daily-work"
import { websitePlanContext, type WebsitePagePlan } from "./website-page-plan"

type EvidenceContext = {
  project: WorkspaceProject
  draft: WebsiteDraft
  plan?: WebsitePagePlan
  sources: Capture[]
  scaffoldRequestId: string
  invalidation: number
}
const pathIdentity = (path: string) => path.replaceAll("\\", "/").replace(/^\/\/\?\//, "").replace(/\/+$/, "").toLowerCase()

/** Describes the saved work only. It is deliberately not a filesystem fingerprint. */
export function websiteEvidenceContext({ project, draft, plan, sources, scaffoldRequestId, invalidation }: EvidenceContext): string {
  return JSON.stringify({ version: 1, projectId: project.id, root: pathIdentity(project.rootPath || ""), scaffoldRequestId, invalidation,
    brief: websitePlanContext(draft, sources), plan: plan ? { id: plan.id, revision: plan.revision, pages: plan.pages } : null })
}
export async function websiteEvidenceRevision(context: string): Promise<string> {
  const bytes = new TextEncoder().encode(context)
  const digest = await crypto.subtle.digest("SHA-256", bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("")
}
export type WebsiteReadinessState = "recorded" | "missing" | "stale" | "active" | "approval" | "failed"
export type WebsiteReadinessStep = {
  id: "foundation" | "content" | WebsiteAction["kind"]
  title: string
  state: WebsiteReadinessState
  label: string
  detail: string
  action?: WebsiteAction["kind"]
  requestId?: string
}
export const websiteActionLabels: Record<WebsiteAction["kind"], string> = {
  install: "Install dependencies", database: "Set up local database", check: "Run type checks", build: "Build website", preview: "Start local preview",
}
export function websiteReadiness({ project, scaffold, actions, contextRevision, contentIssue, preview }: {
  project: WorkspaceProject
  scaffold?: WebsiteCheckpoint
  actions: WebsiteAction[]
  contextRevision?: string
  contentIssue: string | null
  preview: ManagedWebsitePreview
}): { steps: WebsiteReadinessStep[]; next?: WebsiteReadinessStep } {
  const attached = Boolean(scaffold?.attached && scaffold.receipt && pathIdentity(project.rootPath || "") === pathIdentity(scaffold.receipt.project_path))
  const steps: WebsiteReadinessStep[] = [
    { id: "foundation", title: "Website foundation", state: attached ? "recorded" : "missing", label: attached ? "Attached" : "Needs setup", detail: attached ? "Generated folder and native creation receipt are attached." : "Create and attach this website's foundation first." },
    { id: "content", title: "Pages & copy", state: contentIssue ? "missing" : "recorded", label: contentIssue ? "Needs review" : "Plan approved", detail: contentIssue || "The saved page plan is approved. Implementation still uses the project conversation." },
  ]
  const kinds: WebsiteAction["kind"][] = ["install", ...(scaffold?.receipt?.scripts["db:push"] ? ["database" as const] : []), "check", "build", "preview"]
  for (const kind of kinds) {
    const saved = actions.find(action => action.projectId === project.id && action.kind === kind)
    const matching = Boolean(attached && saved && saved.scaffoldRequestId === scaffold?.requestId && contextRevision && saved.contextRevision === contextRevision && pathIdentity(saved.root) === pathIdentity(project.rootPath || ""))
    let state: WebsiteReadinessState = "missing", label = "Not recorded", detail = "Run this step to save its actual result."
    if (saved) {
      if (!saved.runId || saved.status === "running" || saved.status === "approval") {
        state = saved.status === "approval" ? "approval" : "active"
        label = saved.status === "approval" ? "Needs confirmation" : "In progress"
        detail = "Finish or cancel the saved request before starting another action."
      } else if (!matching) {
        state = "stale"; label = saved.contextRevision ? "Earlier context" : "Older record"
        detail = "Saved output is in history. Run again for the current brief, page plan and folder."
      } else if (saved.status === "completed") {
        state = "recorded"; label = "Passed when run"; detail = "The command returned a successful native result for this saved context."
      } else {
        state = "failed"; label = saved.status === "failed" ? "Failed" : saved.status === "cancelled" ? "Cancelled" : "Interrupted"
        detail = saved.error || "Inspect the saved output before trying this step again."
      }
    }
    if (kind === "install" && preview.setup?.state === "needs_install" && state !== "active" && state !== "approval") {
      state = "missing"; label = "Needs installation"; detail = preview.setup.message || "This website's installed dependencies are missing. Review installation before previewing."
    }
    if (kind === "preview") {
      const owned = preview.project_id === project.id && pathIdentity(preview.project_root || "") === pathIdentity(project.rootPath || "")
      if (preview.state === "ready" && owned) {
        state = "recorded"; label = "Running now"; detail = "The managed server reports ready. Review the actual pages below."
      } else if ((preview.state === "starting" || preview.state === "stopping") && owned) {
        state = "active"; label = preview.state === "starting" ? "Starting" : "Stopping"; detail = "Waiting for the managed preview to finish changing state."
      } else if (preview.state === "failed") {
        state = "failed"; label = "Preview unavailable"; detail = preview.error || "The managed preview is unavailable."
      } else if (preview.setup?.state === "unavailable" && state !== "active" && state !== "approval") {
        state = "failed"; label = "Setup needed"; detail = preview.setup.message || "Resolve the website setup before starting its preview."
      } else if (state === "recorded") {
        state = "missing"; label = "Stopped"; detail = "A previous preview started successfully. There is no running preview now."
      }
    }
    steps.push({ id: kind, title: websiteActionLabels[kind], state, label, detail, action: kind === "preview" && preview.setup?.state === "unavailable" ? undefined : kind, requestId: saved?.requestId })
  }
  const unfinished = steps.find(step => step.state !== "recorded")
  const unresolved = actions.some(action => action.projectId === project.id && (!action.runId || action.status === "running" || action.status === "approval"))
  return { steps, next: unresolved || !attached ? undefined : unfinished }
}
