import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
const invoke = vi.hoisted(() => vi.fn())
vi.mock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: invoke }))
vi.mock("../src/lib/store", () => ({ useFriday: { getState: () => ({ threads: [] }) } }))

function deferred() { let finish: () => void = () => undefined; const promise = new Promise<void>(resolve => { finish = resolve }); return { promise, finish } }
beforeEach(() => {
  vi.resetModules(); invoke.mockReset().mockResolvedValue(undefined)
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined, removeItem: () => undefined })
})
afterEach(() => vi.unstubAllGlobals())
async function setup() {
  const { useProjects, projectFromDraft, emptyProjectDraft } = await import("../src/lib/projects")
  const creator = await import("../src/lib/creator-pipeline")
  const project = projectFromDraft({ ...emptyProjectDraft, name: "Native creator" })
  useProjects.setState({ projects: [project], items: [], activeId: project.id, ready: true, loadError: null })
  const draft = { ...creator.emptyCreatorDraft(), title: "Film", script: "Original" }
  const original = await creator.saveCreatorPlan(project.id, draft)
  return { useProjects, creator, project, draft, original }
}

describe("creator native acknowledgement and queued ownership", () => {
  it("keeps an edit made while the earlier native save is pending", async () => {
    const { useProjects, creator, project, draft, original } = await setup()
    const wait = deferred(); invoke.mockReturnValueOnce(wait.promise)
    const save = creator.saveCreatorPlan(project.id, { ...draft, script: "Earlier pending save" }, original)
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2))
    const newer = { ...original, title: "Newer visible edit" }
    useProjects.setState({ items: [newer] })
    wait.finish(); await save
    expect(useProjects.getState().items[0].title).toBe("Newer visible edit")
  })

  it("checks the original again after earlier queued saves finish", async () => {
    const { useProjects, creator, project, draft, original } = await setup()
    const wait = deferred(); invoke.mockReturnValueOnce(wait.promise)
    const first = creator.saveCreatorPlan(project.id, { ...draft, script: "First update" }, original)
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2))
    const second = creator.saveCreatorPlan(project.id, { ...draft, script: "Stale update" }, original)
    const rejection = expect(second).rejects.toThrow(/changed elsewhere/)
    wait.finish(); await first; await rejection
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(creator.creatorContent(useProjects.getState().items[0]).script).toBe("First update")
  })
})
