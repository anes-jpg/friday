import React, { useState } from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { RequestRun } from "../../src/lib/creative/workflow-native"
import type { ManagedWebsitePreview } from "../../src/lib/website-actions"
import { applyMotionPreference, type MotionPreference } from "../../src/lib/motion-preference"
import { websiteDesignTemplateIds, websiteDesignTemplateSource } from "../../src/lib/website-design-templates"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

const requests = new Map<string, RequestRun>()
const tools = new Map<string, { name: string; args: Record<string, string>; root: string }>()
const calls: { command: string; args: Record<string, unknown> }[] = []
let failAttach = true, failBuild = true
let preview: ManagedWebsitePreview = { state: "stopped", setup: { state: new URLSearchParams(location.search).get("setup") === "needs_install" ? "needs_install" : "ready", message: null } }
mockIPC((command, args) => {
  calls.push({ command, args })
  if (["create_thread", "set_active_thread", "workspace_save"].includes(command)) return null
  if (command === "get_request_run") return requests.get(String(args.requestId)) ?? null
  if (command === "submit_utterance") {
    const id = crypto.randomUUID(), requestId = String(args.requestId)
    const tool = args.toolCall as { name: string; args: Record<string, string> }
    const record: RequestRun = { run: { id, request_id: requestId, thread_id: String(args.threadId), project_id: String(args.projectId), provider_profile_id: String(args.providerProfileId), utterance: String(args.utterance), status: "awaiting_confirmation", created_at: Date.now(), updated_at: Date.now() }, events: [{ run_id: id, sequence: 1, timestamp: Date.now(), step: null, status: "awaiting_confirmation", detail: { plan: { id: `approval-${requestId}`, run_id: id, heard: args.utterance, tier: "Red", status: "awaiting_confirm", diff: `Project: ${args.projectId}\nFolder: ${args.expectedProjectRoot}\nTool: ${tool.name}\n${JSON.stringify(tool.args, null, 2)}`, steps: [{ description: tool.name === "project.better_tstack" ? "Download pinned generator, create reviewed framework files, and save the creation receipt." : tool.name === "project.website_preview" ? "Start the installed framework on a loopback-only port and wait for readiness." : `Run ${tool.args.command} in the captured website folder.`, tier: "Red", completed: false }] } } }] }
    requests.set(requestId, record); tools.set(requestId, { ...tool, root: String(args.expectedProjectRoot) })
    return { run_id: id, say: "Review this action.", show: "Explicit confirmation required.", tokens: 0 }
  }
  if (command === "confirm_plan") {
    const requestId = String(args.planId).replace(/^approval-/, ""), record = requests.get(requestId), tool = tools.get(requestId)
    if (!record || !tool) throw new Error("Fixture approval missing")
    let result: unknown
    if (tool.name === "project.better_tstack") result = { tool: tool.name, status: "scaffolded", project_path: `${tool.root}/${tool.args.name}`, expected_parent: tool.root, preset: tool.args.preset, package_manager: tool.args.packageManager, config: { frontend: ["next"], backend: "self" }, scripts: { dev: "next dev", build: "next build", "check-types": "tsc --noEmit" }, files: ["package.json", "bts.jsonc", "apps/web/package.json", "apps/web/src/app/page.tsx"], run_id: record.run.id, request_id: requestId }
    else if (tool.name === "project.website_preview") {
      preview = { state: "ready", preview_id: "fixture-owned-preview", project_id: String(record.run.project_id), project_root: tool.root, url: "http://127.0.0.1:4567", port: 4567, error: null }
      result = { ...preview, tool: tool.name, run_id: record.run.id, request_id: requestId }
    } else result = { command: tool.args.command, exit_code: tool.args.command.endsWith(" build") && failBuild ? 1 : 0, stdout: tool.args.command.endsWith(" build") && failBuild ? "" : "Fixture command finished successfully.", stderr: tool.args.command.endsWith(" build") && failBuild ? "Fixture compiler error: a required page export is missing." : "" }
    if (tool.name === "project.command" && tool.args.command.includes(" install")) preview = { ...preview, setup: { state: "ready", message: null } }
    record.run.status = "completed"; record.events.push({ run_id: record.run.id, sequence: 2, timestamp: Date.now(), step: null, status: "completed", detail: { result } }); return null
  }
  if (command === "attach_generated_website") {
    if (failAttach) throw new Error("Fixture attachment conflict. Generated files were retained.")
    const record = requests.get(String(args.requestId)), result = record?.events.at(-1)?.detail.result as { project_path: string }
    return { ...project, rootPath: result.project_path }
  }
  if (command === "cancel_request") { const record = requests.get(String(args.requestId)); if (record) record.run.status = "cancelled"; return null }
  if (command === "website_preview_status") return preview
  if (command === "website_preview_stop") { if (args.previewId !== preview.preview_id) throw new Error("Unknown preview owner"); preview = { state: "stopped" }; return null }
  throw new Error(`Unexpected builder fixture command: ${command}`)
})
const [{ BuilderStudio }, { useProjects, emptyProjectDraft, projectFromDraft }, { useDailyWork, newCapture }, { useWebsiteBuilder }, { useWebsiteActions }] = await Promise.all([
  import("../../src/components/project/BuilderStudio"), import("../../src/lib/projects"), import("../../src/lib/daily-work"), import("../../src/lib/better-tstack"), import("../../src/lib/website-actions"),
])
const { useWebsitePagePlans, websitePlanApprovalIssue } = await import("../../src/lib/website-page-plan")
const { useSettings } = await import("../../src/lib/settings")
const project = { ...projectFromDraft({ ...emptyProjectDraft, name: "Café Atlas · Website", directive: "Make our menu, opening hours and directions easy to find.", responseLanguage: "English", tags: "business-website,builder:bts-business" }), rootPath: "C:/Website projects/Atlas" }
const source = newCapture({ id: `${project.id}-business-verified`, projectId: project.id, title: "Café Atlas verified business details", sourceKind: "url", url: "https://atlas.example/about", text: "The owner supplied a café name and a seasonal menu. Opening hours remain unverified." })
useProjects.setState({ projects: [project], items: [], activeId: project.id, ready: true, loadError: null })
useDailyWork.setState({ captures: [source], ready: true, error: null })
if (new URLSearchParams(location.search).get("attached") === "1") {
  const { newWebsiteDraft } = await import("../../src/lib/better-tstack")
  const requestId = crypto.randomUUID(), runId = "fixture-scaffold"
  useWebsiteBuilder.setState({ drafts: [{ ...newWebsiteDraft(project), name: "Atlas", step: 3 }], runs: [{ requestId, runId, threadId: "fixture-scaffold-thread", projectId: project.id, providerProfileId: project.providerId || "local", parentRoot: "C:/Website projects", name: "Atlas", preset: "business", packageManager: "pnpm", status: "completed", attached: true, receipt: { tool: "project.better_tstack", status: "scaffolded", project_path: project.rootPath, expected_parent: "C:/Website projects", preset: "business", package_manager: "pnpm", config: {}, scripts: { dev: "next dev", build: "next build", "check-types": "tsc --noEmit" }, files: ["package.json", "apps/web/package.json"], run_id: runId, request_id: requestId } }] })
}
const prepared: { request: string; sourceId: string; root?: string; sourceScope?: string }[] = []
const fixture = { mode(preference: MotionPreference) { const state = useSettings.getState(), appearance = { ...state.saved.appearance, motion: preference, reducedMotion: preference === "reduced" }; useSettings.setState({ saved: { ...state.saved, appearance } }); applyMotionPreference(appearance) }, get state() { return useWebsiteBuilder.getState() }, get actions() { return useWebsiteActions.getState().actions }, get plans() { return useWebsitePagePlans.getState().plans }, get planIssue() { return websitePlanApprovalIssue(useWebsitePagePlans.getState().plans.find(value => value.projectId === project.id), useWebsiteBuilder.getState().drafts.find(value => value.projectId === project.id) || newWebsiteDraft(project), useDailyWork.getState().captures) }, get sources() { return useDailyWork.getState().captures }, get calls() { return calls }, get prepared() { return prepared }, get activeId() { return useProjects.getState().activeId }, get project() { return useProjects.getState().projects[0] }, allowAttachment() { failAttach = false }, selectAnotherProject() { useProjects.setState({ activeId: "another-project" }) }, allowBuild() { failBuild = false }, changeEvidence() { useDailyWork.setState(state => ({ captures: state.captures.map(item => item.id === source.id ? { ...item, text: "The owner corrected the café menu. Opening hours still need review." } : item) })) }, crashPreview() { preview = { ...preview, state: "failed", error: "Fixture server exited unexpectedly.", url: undefined } } }
const catalogFixture = { starterIds: websiteDesignTemplateIds, starterSource: websiteDesignTemplateSource }
declare global { interface Window { websiteBuilderFixture: typeof fixture & typeof catalogFixture } }
window.websiteBuilderFixture = Object.assign(fixture, catalogFixture)
function Fixture() {
  const [mounted, setMounted] = useState(true), [narrow, setNarrow] = useState(false), current = useProjects(state => state.projects.find(item => item.id === project.id))
  return <div className="min-h-screen w-full"><button onClick={() => setMounted(value => !value)}>Toggle builder</button><button onClick={() => setNarrow(value => !value)}>Toggle narrow pane</button><div className={narrow ? "w-full max-w-[415px]" : "w-full"}>{mounted && current && <BuilderStudio project={current} onPrepare={(request, sourceId, root, sourceScope) => { prepared.push({ request, sourceId, root, sourceScope }) }} />}</div></div>
}
const host = document.getElementById("root")
if (!host) throw new Error("Fixture host missing")
createRoot(host).render(<Fixture />)
