import { create } from "zustand"
import { z } from "zod"
import { invokeCommand, isDesktop } from "./ipc"
import { useProjects, flushProjects, type WorkspaceProject } from "./projects"
import { useWebsiteBuilder, websitePathIdentity, type ScaffoldReceipt } from "./better-tstack"
import { workflowPreviewSchema } from "./creative/workflow-schema"
import type { RequestRun } from "./creative/workflow-native"
import { localPreviewUrl } from "./website-preview"
import { useDailyWork } from "./daily-work"
import { useWebsitePagePlans } from "./website-page-plan"
import { websiteEvidenceContext, websiteEvidenceRevision } from "./website-readiness"

const actionSchema = z.object({
  requestId: z.string().uuid(), threadId: z.string().min(1), projectId: z.string().min(1), providerProfileId: z.string().min(1), root: z.string().min(1),
  kind: z.enum(["install", "database", "check", "build", "preview"]), command: z.string().optional(), runId: z.string().optional(),
  status: z.enum(["running", "approval", "completed", "failed", "cancelled", "interrupted"]), preview: workflowPreviewSchema.optional(),
  output: z.string().optional(), error: z.string().optional(),
  startedAt: z.number().finite().nonnegative().optional(), observedAt: z.number().finite().nonnegative().optional(),
  observedSequence: z.number().int().nonnegative().optional(),
  scaffoldRequestId: z.string().uuid().optional(), contextRevision: z.string().regex(/^[a-f0-9]{64}$/).optional(),
})
export type WebsiteAction = z.infer<typeof actionSchema>
export const managedPreviewSchema = z.object({
  state: z.enum(["ready", "starting", "stopping", "stopped", "failed"]), preview_id: z.string().optional(), project_id: z.string().optional(), project_root: z.string().optional(),
  url: z.string().nullish(), port: z.number().int().optional(), error: z.string().nullish(),
  setup: z.object({ state: z.enum(["ready", "needs_install", "unavailable"]), message: z.string().nullish() }).optional(),
})
export type ManagedWebsitePreview = z.infer<typeof managedPreviewSchema>
const legacyStorageKey = "friday-website-actions-v1"
const storageKey = "friday-website-actions-v2"
const invalidationSchema = z.object({ projectId: z.string().min(1), revision: z.number().int().nonnegative() })
const savedSchema = z.object({ version: z.literal(2), actions: z.array(actionSchema).max(500), invalidations: z.array(invalidationSchema).max(500) })
const commandResultSchema = z.object({ command: z.string(), exit_code: z.number().int(), stdout: z.string(), stderr: z.string(), stdout_truncated: z.boolean().optional(), stderr_truncated: z.boolean().optional(), evidence_path: z.string().optional() })
export function websiteCommand(kind: WebsiteAction["kind"], receipt: ScaffoldReceipt) {
  if (kind === "preview") return undefined
  if (kind === "install") {
    const install = `${receipt.package_manager} install`
    return receipt.scripts["env:generate"] ? `${install}; if ($LASTEXITCODE -eq 0) { ${receipt.package_manager} run env:generate }` : install
  }
  const script = kind === "database" ? "db:push" : kind === "check" ? "check-types" : "build"
  if (!receipt.scripts[script]) throw new Error(`The generated project has no ${script} script.`)
  return `${receipt.package_manager} run ${script}`
}
export function inspectWebsiteAction(record: RequestRun, saved: WebsiteAction): WebsiteAction {
  const run = record.run
  if (run.request_id !== saved.requestId || run.thread_id !== saved.threadId || run.project_id !== saved.projectId || run.provider_profile_id !== saved.providerProfileId) throw new Error("The website action belongs to a different request or project.")
  const events = record.events.filter(event => event.run_id === run.id).sort((a, b) => a.sequence - b.sequence), latest = events.at(-1)
  const base = { ...saved, runId: run.id, startedAt: run.created_at, observedAt: run.updated_at, observedSequence: latest?.sequence, preview: undefined, error: undefined }
  if (run.status === "awaiting_confirmation") {
    const preview = workflowPreviewSchema.parse(latest?.detail.plan)
    if (preview.run_id !== run.id || preview.tier.toLowerCase() !== "red") throw new Error("This approval is not bound to the website action.")
    return { ...base, status: "approval", preview }
  }
  if (run.status === "completed") {
    if (saved.kind === "preview") {
      const receipt = events.map(event => event.detail.result).find(value => value !== null && typeof value === "object" && "tool" in value && value.tool === "project.website_preview")
      const output = managedPreviewSchema.parse(receipt)
      if (!receipt || typeof receipt !== "object" || !("request_id" in receipt) || !("run_id" in receipt) || receipt.request_id !== saved.requestId || receipt.run_id !== run.id || output.project_id !== saved.projectId || websitePathIdentity(output.project_root || "") !== websitePathIdentity(saved.root) || output.state !== "ready" || !output.url || !output.preview_id) throw new Error("The preview readiness receipt does not match this website.")
      localPreviewUrl(output.url, typeof window === "undefined" ? "" : window.location.origin)
      return { ...base, status: "completed", output: "The development server reported ready. Its current status appears below." }
    }
    const result = events.map(event => commandResultSchema.safeParse(event.detail.result)).find(value => value.success)
    if (!result?.success || result.data.command !== saved.command) throw new Error("No matching command result was saved. Refresh Run history before retrying.")
    const value = result.data
    const output = [`Exit code: ${value.exit_code}`, value.stdout || value.stdout_truncated ? `Standard output${value.stdout_truncated ? " (truncated)" : ""}:\n${value.stdout}` : "", value.stderr || value.stderr_truncated ? `Standard error${value.stderr_truncated ? " (truncated)" : ""}:\n${value.stderr}` : "", value.evidence_path ? `Saved logs: ${value.evidence_path}` : ""].filter(Boolean).join("\n\n")
    return { ...base, status: value.exit_code === 0 ? "completed" : "failed", output, error: value.exit_code === 0 ? undefined : "The command failed. Inspect its output before retrying." }
  }
  if (run.status === "queued" || run.status === "running") return { ...base, status: "running" }
  if (run.status !== "failed" && run.status !== "cancelled" && run.status !== "interrupted") throw new Error("Unrecognized website action state.")
  return { ...base, status: run.status, error: String(latest?.detail.error || latest?.detail.message || "The action stopped. Review its saved output before retrying.") }
}
function initial() {
  try {
    const raw = localStorage.getItem(storageKey)
    const saved = raw ? savedSchema.parse(JSON.parse(raw)) : { version: 2 as const, actions: z.array(actionSchema).max(500).parse(JSON.parse(localStorage.getItem(legacyStorageKey) || "[]")), invalidations: [] }
    if (new Set(saved.actions.map(action => action.requestId)).size !== saved.actions.length) throw new Error("Duplicate request identity")
    return { actions: saved.actions, invalidations: saved.invalidations, storageError: null }
  }
  catch { return { actions: [] as WebsiteAction[], invalidations: [] as z.infer<typeof invalidationSchema>[], storageError: "Saved website actions could not be read. Original data is retained; repair it before starting another action." } }
}
interface ActionsStore {
  actions: WebsiteAction[]; invalidations: z.infer<typeof invalidationSchema>[]; busy: string[]; storageError: string | null; saveError: string | null
  start: (project: WorkspaceProject, kind: WebsiteAction["kind"]) => Promise<void>
  refresh: (projectId: string) => Promise<void>
  confirm: (projectId: string) => Promise<void>
  cancel: (projectId: string) => Promise<void>
  invalidate: (projectId: string) => void
}
export function websiteActionContext(projectId: string): string | undefined {
  const project = useProjects.getState().projects.find(value => value.id === projectId)
  const builder = useWebsiteBuilder.getState(), planner = useWebsitePagePlans.getState()
  const daily = useDailyWork.getState()
  const draft = builder.drafts.find(value => value.projectId === projectId)
  const scaffold = builder.runs.find(value => value.projectId === projectId)
  if (!project || !draft || !scaffold?.attached || !scaffold.receipt || builder.storageError || builder.draftError || planner.storageError || planner.unsavedProjectIds.includes(projectId) || !daily.ready || daily.error || useWebsiteActions.getState().saveError || websitePathIdentity(project.rootPath || "") !== websitePathIdentity(scaffold.receipt.project_path)) return undefined
  return websiteEvidenceContext({ project, draft, plan: planner.plans.find(value => value.projectId === projectId), sources: daily.captures, scaffoldRequestId: scaffold.requestId, invalidation: useWebsiteActions.getState().invalidations.find(value => value.projectId === projectId)?.revision || 0 })
}

/** Latest requests stay first. A late reply updates its own position, never a newer request. */
export function retainWebsiteAction(history: WebsiteAction[], action: WebsiteAction): WebsiteAction[] {
  const index = history.findIndex(value => value.requestId === action.requestId)
  if (index >= 0 && history[index].projectId !== action.projectId) throw new Error("The saved request belongs to another project.")
  const existing = history[index]
  if (existing && ((existing.observedAt ?? -1) > (action.observedAt ?? -1) || (existing.observedSequence ?? -1) > (action.observedSequence ?? -1))) return history
  const result = index >= 0 ? history.map((value, position) => position === index ? action : value) : [action, ...history]
  const counts = new Map<string, number>()
  const retained = result.filter(value => {
    const count = (counts.get(value.projectId) || 0) + 1
    counts.set(value.projectId, count)
    return count <= 30 || !value.runId || value.status === "running" || value.status === "approval"
  })
  while (retained.length > 500) {
    let removable = -1
    for (let position = retained.length - 1; position >= 0; position -= 1) {
      const value = retained[position]
      if (value.runId && value.status !== "running" && value.status !== "approval" && value.requestId !== action.requestId) { removable = position; break }
    }
    if (removable < 0) throw new Error("Saved website history is full of unresolved requests. Finish them before starting another action.")
    retained.splice(removable, 1)
  }
  return retained
}
export const useWebsiteActions = create<ActionsStore>((set, get) => {
  const commit = (actions: WebsiteAction[], invalidations = get().invalidations) => {
    if (get().storageError) throw new Error(get().storageError || "Saved action unavailable")
    const data = savedSchema.parse({ version: 2, actions, invalidations })
    try { localStorage.setItem(storageKey, JSON.stringify(data)) }
    catch {
      const saveError = "Website progress could not be saved. Keep this window open and refresh the action after restoring storage."
      // A marked file change must survive in memory until storage recovers.
      // Otherwise refreshing an older run could restore its outdated context.
      set({ saveError, invalidations: data.invalidations }); throw new Error(saveError)
    }
    set({ actions: data.actions, invalidations: data.invalidations, saveError: null })
  }
  const save = (action: WebsiteAction) => {
    commit(retainWebsiteAction(get().actions, actionSchema.parse(action)))
  }
  const current = (projectId: string) => { const action = get().actions.find(value => value.projectId === projectId); if (!action) throw new Error("No website action is saved."); return action }
  const read = async (saved: WebsiteAction) => { const record = await invokeCommand<RequestRun | null>("get_request_run", { requestId: saved.requestId }); if (!record) throw new Error("No native record is available yet. Refresh before retrying."); return inspectWebsiteAction(record, saved) }
  const perform = async (projectId: string, operation: (own: (action: WebsiteAction) => void) => Promise<void>) => {
    if (get().busy.includes(projectId)) throw new Error("A website action is already in progress.")
    set(state => ({ busy: [...state.busy, projectId] }))
    let ownedRequest: string | undefined
    try { await operation(action => { ownedRequest = action.requestId }) } catch (failure) {
      const saved = get().actions.find(value => value.requestId === ownedRequest)
      if (saved) {
        let observed = saved
        try { observed = await read(saved) } catch { /* Never repeat a request whose outcome is uncertain. */ }
        const next = { ...observed, error: failure instanceof Error ? failure.message : String(failure) }
        try { save(next) } catch { set(state => ({ actions: state.actions.map(value => value.requestId === saved.requestId ? next : value) })) }
      }
      throw failure
    } finally { set(state => ({ busy: state.busy.filter(id => id !== projectId) })) }
  }
  return { ...initial(), busy: [], saveError: null,
    start: (project, kind) => perform(project.id, async own => {
      if (!isDesktop) throw new Error("Website commands require the Windows app.")
      if (get().storageError) throw new Error(get().storageError || "Saved action unavailable")
      const previous = get().actions.find(value => value.projectId === project.id && (!value.runId || value.status === "running" || value.status === "approval"))
      if (previous) throw new Error("Finish or cancel the saved website action first.")
      const scaffold = useWebsiteBuilder.getState().runs.find(value => value.projectId === project.id)
      if (!scaffold?.attached || !scaffold.receipt || websitePathIdentity(project.rootPath || "") !== websitePathIdentity(scaffold.receipt.project_path)) throw new Error("Attach the generated website before running its commands.")
      await flushProjects()
      const currentProject = useProjects.getState().projects.find(value => value.id === project.id)
      if (!currentProject || currentProject.rootPath !== project.rootPath) throw new Error("The project folder changed. Reopen the website before continuing.")
      if (kind === "preview") {
        const preview = await readManagedWebsitePreview(project)
        if (preview.setup && preview.setup.state !== "ready") throw new Error(preview.setup.message || "This website is not ready for a local preview. Check its setup before continuing.")
        if (preview.state === "ready") throw new Error("This website preview is already running.")
        if (preview.state === "starting" || preview.state === "stopping") throw new Error("Wait for the current preview to finish starting or stopping before continuing.")
        if (useProjects.getState().projects.find(value => value.id === project.id)?.rootPath !== project.rootPath) throw new Error("The project folder changed while checking preview setup. Reopen the website before continuing.")
      }
      const [{ useFriday }, { useSettings }, { executeAiTurn }] = await Promise.all([import("./store"), import("./settings"), import("./ai")])
      const context = websiteActionContext(project.id)
      const contextRevision = context ? await websiteEvidenceRevision(context) : undefined
      if (websiteActionContext(project.id) !== context || useProjects.getState().projects.find(value => value.id === project.id)?.rootPath !== project.rootPath) throw new Error("The website changed while preparing this action. Review it again before continuing.")
      const command = websiteCommand(kind, scaffold.receipt)
      const label = kind === "preview" ? "Start website preview" : `Run ${command}`
      const action: WebsiteAction = { requestId: crypto.randomUUID(), threadId: useFriday.getState().createThread(label), projectId: project.id, providerProfileId: project.providerId || useSettings.getState().saved.activeProfileId, root: scaffold.receipt.project_path, kind, command, status: "running", scaffoldRequestId: scaffold.requestId, contextRevision }
      save(action)
      own(action)
      await executeAiTurn(label, [], "command", { requestId: action.requestId, threadId: action.threadId, projectId: action.projectId, providerProfileId: action.providerProfileId, expectedProjectRoot: action.root, sourceIds: [], toolCall: { name: kind === "preview" ? "project.website_preview" : "project.command", args: kind === "preview" ? {} : { command } } })
      save(await read(action))
    }),
    refresh: projectId => perform(projectId, async own => { const saved = current(projectId); own(saved); save(await read(saved)) }),
    confirm: projectId => perform(projectId, async own => {
      const saved = current(projectId); own(saved)
      const fresh = await read(saved)
      if (!saved.preview || !fresh.preview || JSON.stringify(saved.preview) !== JSON.stringify(fresh.preview)) { save(fresh); throw new Error("The approval changed. Review it again before confirming.") }
      await invokeCommand("confirm_plan", { planId: fresh.preview.id, confirmation: "confirm" }); save(await read(saved))
    }),
    cancel: async projectId => { const saved = current(projectId); await invokeCommand("cancel_request", { requestId: saved.requestId }); save(await read(saved)) },
    invalidate: projectId => {
      const revision = (get().invalidations.find(value => value.projectId === projectId)?.revision || 0) + 1
      commit(get().actions, [...get().invalidations.filter(value => value.projectId !== projectId), { projectId, revision }])
    },
  }
})

export async function readManagedWebsitePreview(project: WorkspaceProject): Promise<ManagedWebsitePreview> {
  if (!isDesktop || !project.rootPath) return { state: "stopped" }
  const result = managedPreviewSchema.parse(await invokeCommand("website_preview_status", { projectId: project.id, expectedRoot: project.rootPath }))
  if (result.state === "ready") {
    if (result.project_id !== project.id || websitePathIdentity(result.project_root || "") !== websitePathIdentity(project.rootPath) || !result.preview_id || !result.url) throw new Error("The managed preview belongs to another website folder.")
    localPreviewUrl(result.url, window.location.origin)
  }
  return result
}
