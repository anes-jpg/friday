import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { newCreative } from "../src/lib/creative/schema"
import { useCreative } from "../src/lib/creative/store"
import { saveCreative } from "../src/lib/creative/storage"
import { creativeWorkflowHost, startStudioWorkflow } from "../src/lib/creative/workflow-store"
import { WorkflowRunner } from "../src/lib/creative/workflow"
import { flushProjects } from "../src/lib/projects"

vi.mock("../src/lib/creative/storage", () => ({ listCreative: vi.fn(async () => []), saveCreative: vi.fn(), putAsset: vi.fn(), readCreativeDraft: vi.fn(async () => null), writeCreativeDraft: vi.fn(async () => {}) }))
vi.mock("../src/lib/creative/workflow-native", () => ({ nativeWorkflowEngine: {}, requireWorkflowDesktop: vi.fn() }))
vi.mock("../src/lib/projects", () => ({ useProjects: { getState: () => ({ projects: [] }) }, flushProjects: vi.fn() }))
vi.mock("../src/lib/store", () => ({ useFriday: { getState: () => ({ activeModelId: "provider" }) } }))

beforeEach(() => {
  vi.resetAllMocks()
  const doc = newCreative("Owned", "project"); doc.graph.nodes[0].prompt = "A brief"
  useCreative.setState({ document: doc, documents: [], ready: true, dirty: true, busy: false, importing: false, reloading: false, workflowLocked: false, past: [], future: [], activation: 0, temporary: null })
  vi.mocked(saveCreative).mockImplementation(async (doc, expected) => ({ ...doc, revision: (expected ?? 0) + 1 }))
})
afterEach(async () => {
  const state = useCreative.getState()
  if (state.temporary) await state.closeTemporary(state.temporary.id)
})
describe("workflow document integration", () => {
  it("blocks edits, document switches, imports, undo and ordinary saves while running", async () => {
    const doc = useCreative.getState().document!
    useCreative.setState({ workflowLocked: true, past: [newCreative("Earlier")] })
    useCreative.getState().edit(doc => ({ ...doc, name: "Changed" })); useCreative.getState().undo()
    expect(useCreative.getState().document).toBe(doc)
    expect(() => useCreative.getState().create()).toThrow(/Cancel/)
    expect(() => useCreative.getState().open("other")).toThrow(/Cancel/)
    await expect(useCreative.getState().addAsset(new File(["a"], "a.txt"))).rejects.toThrow(/Cancel/)
    await useCreative.getState().save(); expect(saveCreative).not.toHaveBeenCalled()
  })
  it("keeps the dirty checkpoint when durable storage fails", async () => {
    const doc = useCreative.getState().document!
    vi.mocked(saveCreative).mockRejectedValueOnce(new Error("Disk full"))
    await expect(creativeWorkflowHost.commit(doc, { ...doc, name: "Keep this draft" })).rejects.toThrow(/Disk full/)
    expect(useCreative.getState()).toMatchObject({ dirty: true, busy: false, document: { name: "Keep this draft" } })
  })
  it("does not overwrite another activation with a late checkpoint save", async () => {
    const doc = useCreative.getState().document!
    let finish!: (saved: typeof doc) => void
    vi.mocked(saveCreative).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const save = creativeWorkflowHost.commit(doc, doc)
    const next = newCreative("Other"); useCreative.setState({ document: next, activation: 1 })
    finish({ ...doc, revision: 1 })
    await expect(save).rejects.toThrow(/changed while saving/)
    expect(useCreative.getState().document).toBe(next)
  })
  it("records output undo snapshots without rolling back execution checkpoints", async () => {
    const engine = { execute: vi.fn(async () => ({ status: "completed" as const, runId: "run", output: "Generated" })), inspect: vi.fn(async () => null), confirm: vi.fn(), cancel: vi.fn() }
    const runner = new WorkflowRunner(creativeWorkflowHost, engine)
    await runner.start({ projectId: "project", threadId: "thread", providerProfileId: "provider" })
    const completed = useCreative.getState().document!.workflow
    expect(useCreative.getState().past).toHaveLength(3)
    useCreative.getState().undo()
    expect(useCreative.getState().document?.graph.nodes[2].output).toBe("")
    expect(useCreative.getState().document?.workflow).toBe(completed)
  })
  it("refuses temporary artifacts through the public start, runner lock and direct checkpoint paths", async () => {
    const origin = useCreative.getState(), session = origin.openTemporary({ artifactId: "chat-artifact", document: newCreative("Temporary"), view: "nodes", onSave: async () => undefined }, { document: origin.document, activation: origin.activation })
    const temporary = useCreative.getState().document!
    await expect(startStudioWorkflow()).rejects.toThrow(/Save this chat artifact into a workspace/)
    expect(() => creativeWorkflowHost.lock(true)).toThrow(/Save this chat artifact into a workspace/)
    await expect(creativeWorkflowHost.commit(temporary, temporary)).rejects.toThrow(/Save this chat artifact into a workspace/)
    const engine = { execute: vi.fn(async () => ({ status: "completed" as const, runId: "run", output: "Generated" })), inspect: vi.fn(async () => null), confirm: vi.fn(), cancel: vi.fn() }, runner = new WorkflowRunner(creativeWorkflowHost, engine)
    await expect(runner.start({ threadId: "chat", providerProfileId: "provider" })).rejects.toThrow(/Save this chat artifact into a workspace/)
    expect(saveCreative).not.toHaveBeenCalled(); expect(flushProjects).not.toHaveBeenCalled(); expect(engine.execute).not.toHaveBeenCalled()
    expect(useCreative.getState()).toMatchObject({ document: temporary, temporary: { id: session }, workflowLocked: false, busy: false })
    await useCreative.getState().closeTemporary(session)
    await runner.start({ projectId: "project", threadId: "workspace", providerProfileId: "provider" })
    expect(useCreative.getState().document?.workflow?.status).toBe("completed")
    expect(engine.execute).toHaveBeenCalled()
  })
  it("expires a pending workflow start after a temporary session returns to the same workspace", async () => {
    const document = newCreative("Global Studio")
    useCreative.setState({ document, dirty: false })
    let finish!: () => void
    vi.mocked(flushProjects).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const starting = startStudioWorkflow(), origin = useCreative.getState()
    const session = origin.openTemporary({ artifactId: "chat-artifact", document: newCreative("Temporary"), view: "web", onSave: async () => undefined }, { document: origin.document, activation: origin.activation })
    await useCreative.getState().closeTemporary(session)
    expect(useCreative.getState().document).toBe(document)
    finish()
    await expect(starting).rejects.toThrow(/Studio changed before workflow execution/)
    expect(saveCreative).not.toHaveBeenCalled()
    expect(useCreative.getState()).toMatchObject({ document, workflowLocked: false, busy: false, temporary: null })
  })
})
