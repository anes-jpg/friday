import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { WebsiteCheckpoint, ScaffoldReceipt } from "../src/lib/better-tstack"
import type { RequestRun } from "../src/lib/creative/workflow-native"
import type { WebsiteAction } from "../src/lib/website-actions"

let storage: Map<string, string>
const checkpoint: WebsiteCheckpoint = { requestId: "11111111-1111-4111-8111-111111111111", threadId: "thread", projectId: "project", providerProfileId: "provider", parentRoot: "C:/websites", name: "atlas-site", preset: "business", packageManager: "pnpm", status: "running", attached: false }
const receipt: ScaffoldReceipt = { tool: "project.better_tstack", status: "scaffolded", project_path: "\\\\?\\C:\\websites\\atlas-site", preset: "business", package_manager: "pnpm", config: {}, scripts: { dev: "next dev", build: "next build", "check-types": "tsc --noEmit" }, run_id: "native", request_id: checkpoint.requestId, expected_parent: checkpoint.parentRoot, files: ["package.json", "apps/web/package.json"] }
function record(status = "completed", result: unknown = receipt, saved = checkpoint): RequestRun {
  return { run: { id: "native", request_id: saved.requestId, thread_id: saved.threadId, project_id: saved.projectId, provider_profile_id: saved.providerProfileId, utterance: "Create", status, created_at: 0, updated_at: 0 }, events: [{ run_id: "native", sequence: 1, timestamp: 0, step: null, status: status === "awaiting_confirmation" ? "awaiting_confirmation" : "completed", detail: status === "awaiting_confirmation" ? { plan: result } : { result } }] }
}
const preview = { id: "approval", run_id: "native", heard: "Create website", tier: "Red", status: "awaiting_confirm", steps: [{ description: "Create C:/websites/atlas-site", completed: false, tier: "Red" }], diff: "Reviewed details" }
beforeEach(() => {
  vi.resetModules(); storage = new Map()
  vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) })
})
afterEach(() => { vi.unstubAllGlobals(); vi.doUnmock("../src/lib/ipc"); vi.doUnmock("../src/lib/store"); vi.doUnmock("../src/lib/settings"); vi.doUnmock("../src/lib/ai") })
async function fixture() {
  const invoke = vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>().mockResolvedValue(null)
  const execute = vi.fn().mockResolvedValue({})
  vi.doMock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: invoke }))
  vi.doMock("../src/lib/store", () => ({ useFriday: { getState: () => ({ createThread: () => "thread" }) } }))
  vi.doMock("../src/lib/settings", () => ({ useSettings: { getState: () => ({ saved: { activeProfileId: "provider" } }) } }))
  vi.doMock("../src/lib/ai", () => ({ executeAiTurn: execute }))
  const projects = await import("../src/lib/projects"), daily = await import("../src/lib/daily-work"), builder = await import("../src/lib/better-tstack"), actions = await import("../src/lib/website-actions")
  const project = { ...projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "Café Atlas · Website", tags: "business-website,builder:bts-business", directive: "Show the verified menu", responseLanguage: "English" }), id: "project", rootPath: "C:/websites" }
  projects.useProjects.setState({ projects: [project], ready: true, loadError: null, activeId: project.id })
  daily.useDailyWork.setState({ ready: true, error: null, captures: [] })
  return { ...builder, ...actions, ...projects, ...daily, project, invoke, execute }
}
describe("guided Better T Stack foundation", () => {
  it("uses explicit planner-compatible configs without implicit addons or cloud setup", async () => {
    const c = await fixture(), draft = c.newWebsiteDraft(c.project)
    for (const preset of c.websitePresets) {
      const config = c.betterTStackConfig({ ...draft, preset: preset.id })
      expect(config).toMatchObject({ frontend: [preset.frontend], backend: preset.backend, runtime: preset.runtime, addons: ["none"], install: false, git: false, payments: "none", dbSetup: "none", webDeploy: "none", serverDeploy: "none", directoryConflict: "error", disableAnalytics: true, manualDb: true })
    }
    expect(c.betterTStackConfig({ ...draft, preset: "dashboard" })).toMatchObject({ backend: "hono", runtime: "node", auth: "better-auth", database: "sqlite" })
  })
  it("validates native folder rules and generates letter-first names", async () => {
    const c = await fixture(), draft = c.newWebsiteDraft(c.project)
    for (const name of ["../escape", "C:/outside", "with space", "CON", "con", "1-site", "site-", "a".repeat(65)]) expect(c.websiteDraftIssue({ ...draft, name }, 3)).not.toBeNull()
    expect(c.websiteDraftIssue({ ...draft, name: "atlas-site" }, 3)).toBeNull()
    expect(c.websiteFolderName("24 Café Atlas")).toBe("site-24-cafe-atlas")
  })
  it("retains the selected starter layout across reopen and in memory if local storage fails", async () => {
    const c = await fixture(), draft = { ...c.newWebsiteDraft(c.project), direction: "Warm editorial layout", templateId: "shop" as const, step: 2 }
    c.useWebsiteBuilder.getState().saveDraft(draft)
    vi.resetModules()
    const reopened = await import("../src/lib/better-tstack")
    expect(reopened.useWebsiteBuilder.getState().drafts[0]).toEqual(draft)
    vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: () => { throw new Error("quota") } })
    expect(() => reopened.useWebsiteBuilder.getState().saveDraft({ ...draft, brief: "Keep this edit" })).toThrow("could not be saved")
    expect(reopened.useWebsiteBuilder.getState().drafts[0].brief).toBe("Keep this edit")
    expect(JSON.parse(storage.get("friday-website-onboarding-v1") || "{}").drafts[0].brief).toBe(draft.brief)
  })
  it("preserves corrupt saved data and refuses a new action", async () => {
    storage.set("friday-website-onboarding-v1", "{broken")
    const c = await fixture()
    await expect(c.useWebsiteBuilder.getState().start(c.newWebsiteDraft(c.project))).rejects.toThrow("could not be read")
    expect(c.execute).not.toHaveBeenCalled(); expect(storage.get("friday-website-onboarding-v1")).toBe("{broken")
  })
  it("accepts a canonical Windows receipt and rejects cross-request results", async () => {
    const c = await fixture()
    expect(c.inspectScaffoldRun(record(), checkpoint)).toMatchObject({ status: "completed", receipt })
    for (const field of ["request_id", "thread_id", "project_id", "provider_profile_id"] as const) {
      const wrong = record(); wrong.run[field] = "other"
      expect(() => c.inspectScaffoldRun(wrong, checkpoint)).toThrow("another request")
    }
    for (const patch of [{ project_path: "C:/websites/other" }, { expected_parent: "C:/other" }, { preset: "content" }, { request_id: "other" }]) expect(() => c.inspectScaffoldRun(record("completed", { ...receipt, ...patch }), checkpoint)).toThrow("does not match")
    expect(() => c.inspectScaffoldRun(record("unexpected"), checkpoint)).toThrow("Unrecognized")
    expect(() => c.inspectScaffoldRun(record("completed", {}), checkpoint)).toThrow("no verified scaffold receipt")
  })
  it("rejects stale approvals and never confirms a changed native preview", async () => {
    const c = await fixture(), saved = c.inspectScaffoldRun(record("awaiting_confirmation", preview), checkpoint)
    c.useWebsiteBuilder.setState({ runs: [saved] })
    c.invoke.mockResolvedValue(record("awaiting_confirmation", { ...preview, diff: "Changed target" }))
    await expect(c.useWebsiteBuilder.getState().confirm("project")).rejects.toThrow("preview changed")
    expect(c.invoke.mock.calls.some(call => call[0] === "confirm_plan")).toBe(false)
  })
  it("saves request/root before execution and does not replay uncertain scaffolds", async () => {
    const c = await fixture(), draft = c.newWebsiteDraft(c.project)
    c.execute.mockImplementation(async () => {
      expect(JSON.parse(storage.get("friday-website-onboarding-v1") || "{}").runs[0].parentRoot).toBe("C:/websites")
      c.useProjects.setState({ activeId: "other-project" })
      throw new Error("connection interrupted")
    })
    await expect(c.useWebsiteBuilder.getState().start(draft)).rejects.toThrow("connection interrupted")
    const saved = c.useWebsiteBuilder.getState().runs[0]
    expect(saved.status).toBe("running"); expect(saved.requestId).toBeTruthy()
    expect(c.execute.mock.calls[0][3]).toMatchObject({ projectId: "project", expectedProjectRoot: "C:/websites", toolCall: { name: "project.better_tstack", args: { name: draft.name, preset: "business", packageManager: "pnpm" } } })
    await expect(c.useWebsiteBuilder.getState().start(draft)).rejects.toThrow("previous run")
    expect(c.execute).toHaveBeenCalledTimes(1); expect(c.useProjects.getState().activeId).toBe("other-project")
  })
  it("cancels a targeted request while its start or confirm operation is busy", async () => {
    const c = await fixture()
    c.useWebsiteBuilder.setState({ runs: [checkpoint], busy: ["project"] })
    c.invoke.mockImplementation(async command => command === "get_request_run" ? record("cancelled", {}) : null)
    await c.useWebsiteBuilder.getState().cancel("project")
    expect(c.invoke).toHaveBeenCalledWith("cancel_request", { requestId: checkpoint.requestId })
    expect(c.useWebsiteBuilder.getState().runs[0].status).toBe("cancelled")
    expect(c.useWebsiteBuilder.getState().busy).toEqual(["project"])
  })
  it("does not expose another attempt when cancellation has no observed terminal result", async () => {
    const c = await fixture()
    c.useWebsiteBuilder.setState({ runs: [{ ...checkpoint, runId: "native" }] })
    c.invoke.mockImplementation(async command => { if (command === "get_request_run") throw new Error("Connection lost"); return null })
    await c.useWebsiteBuilder.getState().cancel("project")
    expect(c.useWebsiteBuilder.getState().runs[0].status).toBe("running")
    expect(() => c.useWebsiteBuilder.getState().clear("project")).toThrow("finish the native run")
  })
  it("rejects missing or foreign sources before scaffold submission", async () => {
    const c = await fixture(), draft = { ...c.newWebsiteDraft(c.project), sourceIds: ["foreign"] }
    c.useDailyWork.setState({ captures: [c.newCapture({ id: "foreign", projectId: "another", text: "Other client's details" })] })
    await expect(c.useWebsiteBuilder.getState().start(draft)).rejects.toThrow("source is no longer available")
    expect(c.execute).not.toHaveBeenCalled()
  })
  it("includes selected evidence in the reviewed content kit and rejects a changed project folder", async () => {
    const c = await fixture(), project = { ...c.project, rootPath: receipt.project_path }
    c.useProjects.setState({ projects: [project] })
    c.useWebsiteBuilder.setState({ runs: [{ ...checkpoint, runId: "native", status: "completed", receipt, attached: true }] })
    const source = c.newCapture({ id: "evidence", projectId: "project", title: "Owner details", text: "Only use the verified seasonal menu." })
    c.useDailyWork.setState({ captures: [source] })
    const draft = { ...c.newWebsiteDraft(project), templateId: "shop" as const, sourceIds: [source.id] }
    const planner = await import("../src/lib/website-page-plan")
    const plan = planner.newWebsitePagePlan(draft)
    plan.pages[0].sections = plan.pages[0].sections.map(section => ({ ...section, copy: "Only use the verified seasonal menu. Opening hours need owner confirmation." }))
    planner.useWebsitePagePlans.getState().save(plan)
    await expect(c.websiteContentRequest(draft, project)).rejects.toThrow("Review and approve")
    planner.useWebsitePagePlans.getState().approve(draft, [source])
    const kit = await c.websiteContentRequest(draft, project)
    const saved = c.useDailyWork.getState().captures.find(value => value.id === kit.sourceId)
    expect(saved?.text).toContain("Only use the verified seasonal menu.")
    expect(saved?.text).toContain('"pagePlan"')
    expect(saved?.text).toContain('"id": "shop"')
    expect(saved?.text).toContain('"name": "Shop & product"')
    const savedBrief = JSON.parse(saved?.text ?? "{}") as { designTemplate?: { inspoCaptureUrl?: string } }
    expect(savedBrief.designTemplate?.inspoCaptureUrl).toBeUndefined()
    expect(saved?.text).toContain("{{VERIFIED_PRODUCT_NAME}}")
    expect(kit.request).toContain("exact page routes")
    expect(kit.request).toContain("official framework and browser documentation")
    expect(kit.request).toContain("inspect every planned route at desktop and narrow mobile widths")
    expect(kit.request).toContain("submit live forms or deploy")
    const secondKit = await c.websiteContentRequest(draft, project)
    expect(secondKit.sourceId).not.toBe(kit.sourceId)
    expect(c.useDailyWork.getState().captures.find(value => value.id === kit.sourceId)?.text).toBe(saved?.text)
    const referenceDraft = { ...draft, templateId: "restaurant" as const }
    planner.useWebsitePagePlans.getState().approve(referenceDraft, [source])
    const referenceKit = await c.websiteContentRequest(referenceDraft, project)
    const referenceBrief = c.useDailyWork.getState().captures.find(value => value.id === referenceKit.sourceId)
    const referenceContent = JSON.parse(referenceBrief?.text ?? "{}") as { designTemplate?: { inspoCaptureUrl?: string } }
    expect(referenceContent.designTemplate?.inspoCaptureUrl).toContain("captures/chipotle-com")
    c.useProjects.setState({ projects: [{ ...project, rootPath: "C:/different" }] })
    await expect(c.websiteContentRequest(draft, project)).rejects.toThrow("folder changed")
  })
  it.each(["folder", "copy", "source", "brief"] as const)("does not send prepared content after a %s change during its save", async change => {
    const c = await fixture(), project = { ...c.project, rootPath: receipt.project_path }
    c.useProjects.setState({ projects: [project] })
    c.useWebsiteBuilder.setState({ runs: [{ ...checkpoint, runId: "native", status: "completed", receipt, attached: true }] })
    const source = c.newCapture({ id: "evidence", projectId: "project", title: "Owner details", text: "The verified seasonal menu." })
    c.useDailyWork.setState({ captures: [source] })
    const draft = { ...c.newWebsiteDraft(project), name: checkpoint.name, sourceIds: [source.id] }
    c.useWebsiteBuilder.getState().saveDraft(draft)
    const planner = await import("../src/lib/website-page-plan"), plan = planner.newWebsitePagePlan(draft)
    plan.pages[0].sections = plan.pages[0].sections.map(section => ({ ...section, copy: "Hours need owner confirmation." }))
    planner.useWebsitePagePlans.getState().save(plan); planner.useWebsitePagePlans.getState().approve(draft, [source])
    let release: () => void = () => {}
    const gate = new Promise<void>(resolve => { release = resolve }), originalSave = c.useDailyWork.getState().saveCapture
    c.useDailyWork.setState({ saveCapture: async capture => { await gate; await originalSave(capture) } })
    const preparing = c.websiteContentRequest(draft, project)
    if (change === "folder") c.useProjects.setState({ projects: [{ ...project, rootPath: "C:/changed" }] })
    if (change === "copy") {
      const current = planner.useWebsitePagePlans.getState().plans[0]
      planner.useWebsitePagePlans.getState().save({ ...current, pages: current.pages.map(page => ({ ...page, title: "Changed page" })) })
    }
    if (change === "source") c.useDailyWork.setState({ captures: [{ ...source, text: "Changed facts" }] })
    if (change === "brief") c.useWebsiteBuilder.getState().saveDraft({ ...draft, language: "Arabic" })
    release()
    await expect(preparing).rejects.toThrow()
    expect(c.execute).not.toHaveBeenCalled()
    expect(c.useDailyWork.getState().captures.filter(value => value.id.startsWith("website-brief-"))).toHaveLength(1)
  })
  it("retains scaffold receipt on attachment failure and preserves the active project on success", async () => {
    const c = await fixture(), saved = c.inspectScaffoldRun(record(), checkpoint)
    c.useWebsiteBuilder.setState({ runs: [saved] })
    c.invoke.mockRejectedValueOnce(new Error("Project changed elsewhere"))
    await expect(c.useWebsiteBuilder.getState().attach("project")).rejects.toThrow("changed elsewhere")
    expect(c.useWebsiteBuilder.getState().runs[0].receipt).toEqual(receipt)
    c.useProjects.setState({ activeId: "another" })
    c.invoke.mockResolvedValueOnce({ ...c.project, rootPath: receipt.project_path })
    await c.useWebsiteBuilder.getState().attach("project")
    expect(c.useProjects.getState().activeId).toBe("another")
    expect(c.useProjects.getState().projects[0].rootPath).toBe(receipt.project_path)
    expect(c.useWebsiteBuilder.getState().runs[0].attached).toBe(true)
  })
})
describe("website commands and managed preview", () => {
  const action: WebsiteAction = { requestId: checkpoint.requestId, threadId: "thread", projectId: "project", providerProfileId: "provider", root: receipt.project_path, kind: "build", command: "pnpm run build", status: "running" }
  it.each(["npm", "pnpm", "bun"] as const)("runs declared environment generation after a successful %s install", async packageManager => {
    const c = await fixture()
    const generated = { ...receipt, package_manager: packageManager, scripts: { ...receipt.scripts, "env:generate": "custom-environment-tool --project-specific-options" } }
    expect(c.websiteCommand("install", generated)).toBe(`${packageManager} install; if ($LASTEXITCODE -eq 0) { ${packageManager} run env:generate }`)
  })
  it.each(["npm", "pnpm", "bun"] as const)("keeps %s installation unchanged without a declared environment-generation script", async packageManager => {
    const c = await fixture()
    expect(c.websiteCommand("install", { ...receipt, package_manager: packageManager })).toBe(`${packageManager} install`)
  })
  it("reports actual exit codes and rejects another command's output", async () => {
    const c = await fixture()
    expect(c.inspectWebsiteAction(record("completed", { command: action.command, exit_code: 1, stdout: "", stderr: "Compiler failed" }), action)).toMatchObject({ status: "failed", output: expect.stringContaining("Compiler failed") })
    expect(() => c.inspectWebsiteAction(record("completed", { command: "other", exit_code: 0, stdout: "", stderr: "" }), action)).toThrow("matching command result")
    expect(c.websiteCommand("install", receipt)).toBe("pnpm install")
    expect(c.websiteCommand("check", receipt)).toBe("pnpm run check-types")
    expect(() => c.websiteCommand("database", receipt)).toThrow("no db:push script")
    expect(c.websiteCommand("database", { ...receipt, package_manager: "npm", scripts: { ...receipt.scripts, "db:push": "drizzle-kit push" } })).toBe("npm run db:push")
  })
  it("requires a scoped native readiness receipt and a loopback preview URL", async () => {
    const c = await fixture(), ready = { tool: "project.website_preview", state: "ready", preview_id: "owned-preview", project_id: "project", project_root: receipt.project_path, request_id: checkpoint.requestId, run_id: "native", url: "http://127.0.0.1:4510", port: 4510, error: null }
    expect(c.managedPreviewSchema.parse({ ...ready, state: "starting", url: null }).url).toBeNull()
    expect(c.inspectWebsiteAction(record("completed", ready), { ...action, kind: "preview" }).status).toBe("completed")
    for (const patch of [{ url: "https://example.com" }, { project_root: "C:/other" }, { project_id: "other" }, { state: "starting" }]) expect(() => c.inspectWebsiteAction(record("completed", { ...ready, ...patch }), { ...action, kind: "preview" })).toThrow()
  })
  it("labels truncated command streams and retains the native log path", async () => {
    const c = await fixture()
    const result = c.inspectWebsiteAction(record("completed", { command: action.command, exit_code: 0, stdout: "First bounded output", stderr: "First bounded diagnostics", stdout_truncated: true, stderr_truncated: true, evidence_path: "C:/Temp/friday-project-command-fixture" }), action)
    expect(result.status).toBe("completed")
    expect(result.output).toContain("Standard output (truncated)")
    expect(result.output).toContain("Standard error (truncated)")
    expect(result.output).toContain("Saved logs: C:/Temp/friday-project-command-fixture")
  })
  it.each(["needs_install", "unavailable"] as const)("blocks %s preview setup before submitting an approval", async setupState => {
    const c = await fixture(), project = { ...c.project, rootPath: receipt.project_path }
    c.useProjects.setState({ projects: [project] })
    c.useWebsiteBuilder.setState({ runs: [{ ...checkpoint, runId: "native", status: "completed", receipt, attached: true }] })
    c.invoke.mockResolvedValue({ state: "stopped", setup: { state: setupState, message: "Install the website dependencies first." } })
    await expect(c.useWebsiteActions.getState().start(project, "preview")).rejects.toThrow("Install the website dependencies first.")
    expect(c.execute).not.toHaveBeenCalled()
    expect(c.useWebsiteActions.getState().actions).toEqual([])
    expect(c.useWebsiteActions.getState().busy).toEqual([])
    expect(c.invoke).toHaveBeenCalledWith("website_preview_status", { projectId: project.id, expectedRoot: project.rootPath })
  })
  it("rechecks preview ownership after waiting for setup", async () => {
    const c = await fixture(), project = { ...c.project, rootPath: receipt.project_path }
    c.useProjects.setState({ projects: [project] })
    c.useWebsiteBuilder.setState({ runs: [{ ...checkpoint, runId: "native", status: "completed", receipt, attached: true }] })
    c.invoke.mockImplementation(async command => {
      if (command === "website_preview_status") {
        c.useProjects.setState({ projects: [{ ...project, rootPath: "C:/different-website" }] })
        return { state: "stopped", setup: { state: "ready", message: null } }
      }
      return null
    })
    await expect(c.useWebsiteActions.getState().start(project, "preview")).rejects.toThrow("folder changed while checking preview setup")
    expect(c.execute).not.toHaveBeenCalled()
    expect(c.useWebsiteActions.getState().actions).toEqual([])
  })
  it.each(["starting", "stopping"] as const)("waits for a %s preview before creating another approval", async previewState => {
    const c = await fixture(), project = { ...c.project, rootPath: receipt.project_path }
    c.useProjects.setState({ projects: [project] })
    c.useWebsiteBuilder.setState({ runs: [{ ...checkpoint, runId: "native", status: "completed", receipt, attached: true }] })
    c.invoke.mockResolvedValue({ state: previewState, setup: { state: "ready", message: null } })
    await expect(c.useWebsiteActions.getState().start(project, "preview")).rejects.toThrow("finish starting or stopping")
    expect(c.execute).not.toHaveBeenCalled()
    expect(c.useWebsiteActions.getState().actions).toEqual([])
  })
  it("keeps a ready preview as an explicitly reviewed captured-root action", async () => {
    const c = await fixture(), project = { ...c.project, rootPath: receipt.project_path }
    c.useProjects.setState({ projects: [project], activeId: "another" })
    c.useWebsiteBuilder.setState({ runs: [{ ...checkpoint, runId: "native", status: "completed", receipt, attached: true }] })
    c.invoke.mockResolvedValue({ state: "stopped", setup: { state: "ready", message: null } })
    c.execute.mockImplementation(async () => {
      const saved = c.useWebsiteActions.getState().actions[0]
      c.invoke.mockResolvedValue(record("awaiting_confirmation", preview, { ...checkpoint, requestId: saved.requestId }))
    })
    await c.useWebsiteActions.getState().start(project, "preview")
    expect(c.execute).toHaveBeenCalledOnce()
    expect(c.execute.mock.calls[0][3]).toMatchObject({ projectId: project.id, expectedProjectRoot: receipt.project_path, toolCall: { name: "project.website_preview", args: {} } })
    expect(c.useWebsiteActions.getState().actions[0].status).toBe("approval")
    expect(c.useProjects.getState().activeId).toBe("another")
  })
  it.each(["build", "install"] as const)("reviews one %s command against the captured generated root while preserving project selection", async kind => {
    const c = await fixture(), project = { ...c.project, rootPath: receipt.project_path }
    const generated = { ...receipt, scripts: { ...receipt.scripts, "env:generate": "custom-environment-tool --project-specific-options" } }
    const command = kind === "install" ? "pnpm install; if ($LASTEXITCODE -eq 0) { pnpm run env:generate }" : "pnpm run build"
    c.useProjects.setState({ projects: [project], activeId: "another" })
    c.useWebsiteBuilder.setState({ runs: [{ ...checkpoint, runId: "native", status: "completed", receipt: generated, attached: true }] })
    c.execute.mockImplementation(async () => {
      const saved = c.useWebsiteActions.getState().actions[0]
      c.invoke.mockResolvedValue(record("awaiting_confirmation", preview, { ...checkpoint, requestId: saved.requestId }))
    })
    await c.useWebsiteActions.getState().start(project, kind)
    expect(c.execute).toHaveBeenCalledOnce()
    expect(c.execute.mock.calls[0][3]).toMatchObject({ projectId: "project", expectedProjectRoot: receipt.project_path, toolCall: { name: "project.command", args: { command } } })
    expect(c.useWebsiteActions.getState().actions[0]).toMatchObject({ status: "approval", command })
    expect(c.useProjects.getState().activeId).toBe("another")
  })
})
