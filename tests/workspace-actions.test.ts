import { describe, expect, it } from "vitest"
import { exactSlash, slashCommands } from "../src/lib/slash-commands"
import { isWorkspaceView, workspaceAction, workspaceActionIssue, workspaceActions, workspaceViewIds, workspaceWorkflow, type WorkspaceAction } from "../src/lib/workspace-actions"

const project = { rootPath: "C:/work", kind: "code" as const, tags: [], status: "active" as const }
function action(id: string): WorkspaceAction {
  const value = workspaceAction(id)
  if (!value) throw new Error(`Missing workspace action ${id}`)
  return value
}

describe("existing workspace action routes", () => {
  it("keeps one discoverable action for every supported view and distinct slash names", () => {
    const views = ["directory", "today", "overview", "tasks", "notes", "email", "code", "terminal", "git", "conversations", "history", "preview", "builder", "studios", "clients", "knowledge", "care", "creator", "services", "brand", "feedback", "delivery"]
    expect(workspaceActions.map(value => value.view).sort()).toEqual(views.sort())
    expect(new Set(workspaceActions.map(value => value.id)).size).toBe(workspaceActions.length)
    const commands = slashCommands([])
    expect(new Set(commands.map(value => value.name)).size).toBe(commands.length)
    for (const view of workspaceViewIds) expect(isWorkspaceView(view)).toBe(true)
    expect(isWorkspaceView("unknown-route")).toBe(false)
  })
  it("keeps creation commands separate from project tools and global navigation", () => {
    const commands = slashCommands([])
    expect(exactSlash(commands, "/code")?.action).toEqual({ kind: "artifact", format: "code" })
    expect(exactSlash(commands, "/note")?.action).toEqual({ kind: "artifact", format: "markdown" })
    expect(exactSlash(commands, "/studio")?.action).toEqual({ kind: "editor", view: "nodes" })
    expect(exactSlash(commands, "/FILES")?.action).toEqual({ kind: "work", view: "code" })
    expect(exactSlash(commands, "/notes")?.action).toEqual({ kind: "work", view: "notes" })
    expect(exactSlash(commands, "/studios")?.action).toEqual({ kind: "work", view: "studios" })
    expect(exactSlash(commands, "/today")?.action).toEqual({ kind: "workspace", actionId: "today" })
    expect(exactSlash(commands, "/projects")?.action).toEqual({ kind: "navigate", tab: "projects" })
    expect(exactSlash(commands, "/files Inspect README.md")).toBeUndefined()
  })
  it("resolves old recovered workflow IDs and exact service requests without using saved labels", () => {
    expect(workspaceWorkflow("creator", "Make a storyboard")).toMatchObject({ action: { view: "creator" }, request: "Make a storyboard" })
    expect(workspaceWorkflow("service-website", "First line\nSecond line")).toMatchObject({ action: { view: "services" }, request: "Service: website\n\nFirst line\nSecond line" })
    for (const value of ["removed", "service-unknown", "plugin-any-0", "today"]) expect(workspaceWorkflow(value, "Keep brief")).toBeUndefined()
  })
})

describe("workspace action availability", () => {
  it("allows global discovery when folders are still loading but never guesses a project", () => {
    expect(workspaceActionIssue(action("folders"), { desktop: false, ready: false, loadError: "unavailable" })).toBeUndefined()
    expect(workspaceActionIssue(action("tasks"), { desktop: false, ready: false, project })).toContain("load")
    expect(workspaceActionIssue(action("tasks"), { desktop: false, ready: true })).toContain("Choose a workspace")
    expect(workspaceActionIssue(action("tasks"), { desktop: false, ready: true, project: { ...project, status: "archived" } })).toContain("archived")
    expect(workspaceActionIssue(action("tasks"), { desktop: false, ready: true, project: { ...project, rootPath: undefined } })).toBeUndefined()
  })
  it("keeps native tools behind Windows and an attached folder without claiming execution", () => {
    for (const id of ["files", "terminal", "changes"]) {
      expect(workspaceActionIssue(action(id), { desktop: false, ready: true, project })).toContain("Windows")
      expect(workspaceActionIssue(action(id), { desktop: true, ready: true, project: { ...project, rootPath: " " } })).toContain("Attach a folder")
      expect(workspaceActionIssue(action(id), { desktop: true, ready: true, project })).toBeUndefined()
    }
    expect(workspaceActionIssue(action("history"), { desktop: false, ready: true, project })).toContain("Windows")
    expect(workspaceActionIssue(action("history"), { desktop: true, ready: true, project: { ...project, rootPath: undefined } })).toBeUndefined()
  })
  it("offers website preview only for the same project kinds as the existing workspace", () => {
    expect(workspaceActionIssue(action("preview"), { desktop: false, ready: true, project })).toBeUndefined()
    expect(workspaceActionIssue(action("preview"), { desktop: false, ready: true, project: { ...project, kind: "design" } })).toContain("Website preview")
    expect(workspaceActionIssue(action("preview"), { desktop: false, ready: true, project: { ...project, kind: "general", tags: ["business-website"] } })).toBeUndefined()
  })
})
