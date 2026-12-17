import { beforeEach, describe, expect, it, vi } from "vitest"
import { newCreative } from "../src/lib/creative/schema"
import { slashCommands } from "../src/lib/slash-commands"
import type { WorkspaceProject } from "../src/lib/projects"
import type { ChatArtifact } from "../src/lib/chat-artifacts"

const mocks = vi.hoisted(() => ({
  desktop: false,
  state: { projects: [] as WorkspaceProject[], ready: true, loadError: null as string | null },
  saveNote: vi.fn(), saveCreative: vi.fn(), getAsset: vi.fn(), putAsset: vi.fn(), updateCreative: vi.fn(), openWorkRecord: vi.fn(), download: vi.fn(), archive: vi.fn(),
}))
vi.mock("../src/lib/projects", () => ({ useProjects: { getState: () => mocks.state }, saveDurableItem: mocks.saveNote }))
vi.mock("../src/lib/creative/store", () => ({ useCreative: { setState: mocks.updateCreative } }))
vi.mock("../src/lib/creative/storage", () => ({ saveCreative: mocks.saveCreative, getAsset: mocks.getAsset, putAsset: mocks.putAsset }))
vi.mock("../src/lib/creative/archive", () => ({ creativeArchive: mocks.archive, downloadBlob: mocks.download }))
vi.mock("../src/lib/work-navigation", () => ({ openWorkRecord: mocks.openWorkRecord }))
vi.mock("../src/lib/ipc", () => ({ get isDesktop() { return mocks.desktop } }))
const owner = { id: "one", name: "Origin", rootPath: "C:/origin", threadId: "chat-one", providerId: "", created_at: "2026-12-03", updated_at: "2026-12-03" } as WorkspaceProject
const other = { ...owner, id: "two", name: "Destination", rootPath: "C:/destination", threadId: "chat-two" }
let storage = new Map<string, string>(), failStorage = false
async function load(raw?: string) {
  vi.resetModules()
  storage = new Map(raw ? [["friday-chat-artifacts-v1", raw]] : [])
  vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { if (failStorage) throw new Error("Quota exceeded"); storage.set(key, value) } })
  return import("../src/lib/chat-artifacts")
}
function command(id: string) { const value = slashCommands([]).find(value => value.id === id); if (!value) throw new Error(`Missing ${id}`); return value }
function fileDraft(): ChatArtifact { return { id: crypto.randomUUID(), revision: 0, title: "Test draft", conversation: { kind: "chat", id: "chat-one" }, projectId: owner.id, expectedProjectRoot: owner.rootPath || "", createdAt: 1, updatedAt: 1, payload: { kind: "file", format: "markdown", filename: "draft.md", content: "# Original" } } }
beforeEach(() => {
  vi.clearAllMocks(); failStorage = false; mocks.desktop = false
  mocks.state.projects = structuredClone([owner, other]); mocks.state.ready = true; mocks.state.loadError = null
  mocks.saveNote.mockImplementation(async value => value)
  mocks.saveCreative.mockImplementation(async value => ({ ...value, revision: 1 }))
  mocks.getAsset.mockResolvedValue(new Blob(["abc"], { type: "text/plain" }))
  mocks.putAsset.mockResolvedValue(undefined)
  mocks.archive.mockResolvedValue(new Blob(["editable package"], { type: "application/zip" }))
})
describe("temporary artifact staging and recovery", () => {
  it("parses exact file/editor/workflow slash commands with intact multiline briefs", async () => {
    const api = await load(), commands = slashCommands([])
    expect(api.parseChatArtifactSlash("/document First line\nSecond line", commands)).toMatchObject({ command: { id: "document" }, brief: "First line\nSecond line" })
    expect(api.parseChatArtifactSlash("/ANIMATION title", commands)?.command.id).toBe("animation")
    for (const value of ["/new", "/openmotion film", "hello /code", "/documentary"]) expect(api.parseChatArtifactSlash(value, commands)).toBeNull()
  })
  it("keeps a composed draft editable after choosing an artifact from the slash picker", async () => {
    const api = await load()
    const text = "Draft a warm welcome note for the new members."
    expect(api.resolveChatArtifactCommandDraft(text, true)).toEqual({ brief: text, nextDraft: text })
  })
  it("consumes only the slash query when a picker selection has no composed draft", async () => {
    const api = await load()
    expect(api.resolveChatArtifactCommandDraft("/doc", true)).toEqual({ brief: "", nextDraft: "" })
    expect(api.resolveChatArtifactCommandDraft("/document", false)).toEqual({ brief: "", nextDraft: "" })
  })
  it("keeps complete briefs at each staging limit without trimming or truncation", async () => {
    const api = await load()
    for (const [id, limit] of [["document", 500_000], ["animation", 100_000], ["services", 20_000], ["service-website", 20_000]] as const) {
      const brief = " First line\n".padEnd(limit - 2, "x") + " \n"
      api.stageChatCommandArtifact({ kind: "chat", id: "chat-one" }, command(id), brief)
      const payload = api.useChatArtifacts.getState().artifacts.at(-1)?.payload
      if (payload?.kind === "file") expect(payload.content).toBe(brief)
      else if (payload?.kind === "studio") {
        expect(payload.document.web.description).toBe(brief)
        expect(payload.document.graph.nodes[0].prompt).toBe(brief)
      } else if (payload?.kind === "tool") expect(payload.brief).toBe(brief)
      else throw new Error("The staged brief is unavailable")
    }
  })
  for (const [id, limit] of [["document", 500_000], ["animation", 100_000], ["services", 20_000], ["service-website", 20_000]] as const) {
    it(`rejects an oversized ${id} brief without a partial card and accepts a corrected draft`, async () => {
      const api = await load()
      expect(() => api.stageChatCommandArtifact({ kind: "chat", id: "chat-one" }, command(id), "x".repeat(limit + 1))).toThrow("Your text was kept")
      expect(api.useChatArtifacts.getState().artifacts).toHaveLength(0)
      expect(storage.get(api.CHAT_ARTIFACT_STORAGE_KEY)).toBeUndefined()
      expect(mocks.saveCreative).not.toHaveBeenCalled()
      expect(mocks.openWorkRecord).not.toHaveBeenCalled()
      const corrected = " Shorter draft\nStill complete.  "
      api.stageChatCommandArtifact({ kind: "chat", id: "chat-one" }, command(id), corrected)
      const [staged] = api.useChatArtifacts.getState().artifacts
      const payload = staged?.payload
      expect(api.useChatArtifacts.getState().artifacts).toHaveLength(1)
      expect(api.parseChatArtifacts(storage.get(api.CHAT_ARTIFACT_STORAGE_KEY)!)).toEqual([staged])
      if (payload?.kind === "file") expect(payload.content).toBe(corrected)
      else if (payload?.kind === "studio") {
        expect(payload.document.web.description).toBe(corrected)
        expect(payload.document.graph.nodes[0].prompt).toBe(corrected)
      } else if (payload?.kind === "tool") expect(payload.brief).toBe(corrected)
      else throw new Error("The corrected draft is unavailable")
    })
  }
  it("captures the conversation’s folder rather than a mutable active selection", async () => {
    const api = await load()
    api.stageChatCommandArtifact({ kind: "chat", id: "chat-one" }, command("document"), "Body")
    expect(api.useChatArtifacts.getState().artifacts[0]).toMatchObject({ projectId: "one", expectedProjectRoot: "C:/origin", payload: { kind: "file", content: "Body" } })
    expect(api.artifactsForConversation(api.useChatArtifacts.getState().artifacts, { kind: "harness", id: "chat-one" })).toEqual([])
  })
  it("allows an independent draft without guessing a folder", async () => {
    const api = await load(); api.stageChatCommandArtifact({ kind: "chat", id: "independent" }, command("text"))
    expect(api.useChatArtifacts.getState().artifacts[0].projectId).toBeNull()
  })
  it("refuses stale Harness roots, archived owners and incomplete folder loading", async () => {
    const api = await load()
    expect(() => api.stageChatCommandArtifact({ kind: "harness", id: "s", projectId: "one", root: "C:/wrong" }, command("motion"))).toThrow("root")
    expect(() => api.stageChatCommandArtifact({ kind: "harness", id: "s", projectId: "one", root: "C:/origin", archived: true }, command("text"))).toThrow("archived")
    mocks.state.ready = false
    expect(() => api.stageChatCommandArtifact({ kind: "chat", id: "chat-one" }, command("text"))).toThrow("load")
    expect(api.useChatArtifacts.getState().artifacts).toHaveLength(0)
  })
  it("stages every existing creative editor without saving it as a workspace project", async () => {
    const api = await load()
    for (const id of ["nodes", "web", "3d", "motion", "animation", "video"]) api.stageChatCommandArtifact({ kind: "chat", id: "chat-one" }, command(id), "A useful brief")
    expect(api.useChatArtifacts.getState().artifacts).toHaveLength(6)
    expect(api.useChatArtifacts.getState().artifacts.every(value => value.payload.kind === "studio")).toBe(true)
    expect(mocks.saveCreative).not.toHaveBeenCalled()
    expect(mocks.openWorkRecord).not.toHaveBeenCalled()
  })
  it("extracts actual reply code with provenance and a matching export extension", async () => {
    const api = await load(); api.stageChatReplyArtifact({ kind: "chat", id: "chat-one" }, "Here it is:\n```typescript\nconst answer = 42\n```", "reply-one")
    expect(api.useChatArtifacts.getState().artifacts[0]).toMatchObject({ sourceMessageId: "reply-one", payload: { kind: "file", format: "code", filename: "reply.ts", content: "const answer = 42\n" } })
  })
  it("restores bounded cards but never restores an active editor", async () => {
    const draft = fileDraft(), api = await load(JSON.stringify({ version: 1, artifacts: [draft] }))
    expect(api.useChatArtifacts.getState().artifacts).toEqual([draft]); expect(api.useChatArtifacts.getState().activeId).toBeNull()
  })
  it("preserves unreadable recovery bytes rather than replacing them", async () => {
    const api = await load("broken recovery")
    expect(api.useChatArtifacts.getState().unreadable).toBe(true)
    expect(() => api.useChatArtifacts.getState().add(fileDraft())).toThrow("recovery")
    expect(storage.get(api.CHAT_ARTIFACT_STORAGE_KEY)).toBe("broken recovery")
  })
  it("keeps live edits after quota failure and can retry the recovery save", async () => {
    const api = await load(), draft = fileDraft(); api.useChatArtifacts.getState().add(draft)
    failStorage = true
    expect(() => api.useChatArtifacts.getState().update(draft.id, 0, { title: "New title", payload: draft.payload })).toThrow("only in memory")
    expect(api.useChatArtifacts.getState().artifacts[0].title).toBe("New title")
    expect(api.parseChatArtifacts(storage.get(api.CHAT_ARTIFACT_STORAGE_KEY)!)[0].title).toBe("Test draft")
    failStorage = false; api.useChatArtifacts.getState().retry()
    expect(api.parseChatArtifacts(storage.get(api.CHAT_ARTIFACT_STORAGE_KEY)!)[0].title).toBe("New title")
  })
  it("rejects stale updates and avoids revision churn for an unchanged checkpoint", async () => {
    const api = await load(), draft = fileDraft(); api.useChatArtifacts.getState().add(draft)
    api.useChatArtifacts.getState().update(draft.id, 0, { title: draft.title, payload: draft.payload })
    expect(api.useChatArtifacts.getState().artifacts[0].revision).toBe(0)
    expect(() => api.useChatArtifacts.getState().update(draft.id, 1, { title: "stale", payload: draft.payload })).toThrow("changed")
  })
  it("retries pending recovery even when the next checkpoint is unchanged", async () => {
    const api = await load(), draft = fileDraft(); api.useChatArtifacts.getState().add(draft)
    failStorage = true
    expect(() => api.useChatArtifacts.getState().update(draft.id, 0, { title: "New title", payload: draft.payload })).toThrow("only in memory")
    expect(() => api.useChatArtifacts.getState().update(draft.id, 1, { title: "New title", payload: draft.payload })).toThrow("only in memory")
    failStorage = false
    api.useChatArtifacts.getState().update(draft.id, 1, { title: "New title", payload: draft.payload })
    expect(api.useChatArtifacts.getState().error).toBeNull()
    expect(api.parseChatArtifacts(storage.get(api.CHAT_ARTIFACT_STORAGE_KEY)!)[0]).toMatchObject({ title: "New title", revision: 1 })
  })
  it("rejects path-like filenames, duplicate IDs and excessive recovery envelopes", async () => {
    const api = await load(), draft = fileDraft()
    for (const filename of ["../secret.txt", "C:\\file.txt", "CON.txt", "trailing."]) expect(api.chatArtifactSchema.safeParse({ ...draft, payload: { ...draft.payload, filename } }).success).toBe(false)
    expect(() => api.parseChatArtifacts(JSON.stringify({ version: 1, artifacts: [draft, draft] }))).toThrow("duplicate")
    expect(() => api.parseChatArtifacts(" ".repeat(4_000_001))).toThrow("4 MB")
  })
  it("bounds card count and protects an active editor from removal or replacement", async () => {
    const api = await load(); for (let index = 0; index < 24; index++) api.useChatArtifacts.getState().add(fileDraft())
    expect(() => api.useChatArtifacts.getState().add(fileDraft())).toThrow("24")
    const [first, second] = api.useChatArtifacts.getState().artifacts; api.useChatArtifacts.getState().open(first.id)
    expect(() => api.useChatArtifacts.getState().remove(first.id)).toThrow("Close")
    expect(() => api.useChatArtifacts.getState().open(second.id)).toThrow("Close")
    api.useChatArtifacts.getState().close(first.id); api.useChatArtifacts.getState().remove(first.id)
    expect(api.useChatArtifacts.getState().artifacts).toHaveLength(23)
  })
})
describe("explicit workspace copies and exports", () => {
  it("saves actual file contents as a clearly typed note with reply provenance", async () => {
    const api = await load(), draft = { ...fileDraft(), sourceMessageId: "reply-1" }; api.useChatArtifacts.getState().add(draft)
    const receipt = await api.saveChatArtifactToWorkspace(draft.id, { projectId: "two", expectedProjectRoot: "C:/destination" })
    expect(mocks.saveNote).toHaveBeenCalledWith(expect.objectContaining({ projectId: "two", type: "note", description: "# Original", origin: { threadId: "chat-one", messageId: "reply-1" } }))
    expect(receipt).toMatchObject({ kind: "note", projectId: "two", sourceRevision: 0 })
    expect(api.useChatArtifacts.getState().artifacts[0].saved).toEqual(receipt)
  })
  it("does not claim that a newer edit was part of an earlier save", async () => {
    const api = await load(), draft = fileDraft(); api.useChatArtifacts.getState().add(draft)
    let finish!: (value: { id: string }) => void
    mocks.saveNote.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const pending = api.saveChatArtifactToWorkspace(draft.id, { projectId: "one", expectedProjectRoot: "C:/origin" })
    api.useChatArtifacts.getState().update(draft.id, 0, { title: "Later draft", payload: draft.payload }); finish({ id: "saved-note" })
    expect((await pending).sourceRevision).toBe(0)
    expect(api.useChatArtifacts.getState().artifacts[0]).toMatchObject({ revision: 1, saved: { sourceRevision: 0 } })
  })
  it("rejects a changed destination before any durable write", async () => {
    const api = await load(), draft = fileDraft(); api.useChatArtifacts.getState().add(draft)
    mocks.state.projects[1] = { ...other, rootPath: "C:/moved" }
    await expect(api.saveChatArtifactToWorkspace(draft.id, { projectId: "two", expectedProjectRoot: "C:/destination" })).rejects.toThrow("changed")
    expect(mocks.saveNote).not.toHaveBeenCalled(); expect(mocks.saveCreative).not.toHaveBeenCalled()
  })
  it("does not produce a success receipt on durable storage failure", async () => {
    const api = await load(), draft = fileDraft(); api.useChatArtifacts.getState().add(draft); mocks.saveNote.mockRejectedValueOnce(new Error("disk full"))
    await expect(api.saveChatArtifactToWorkspace(draft.id, { projectId: "one", expectedProjectRoot: "C:/origin" })).rejects.toThrow("disk full")
    expect(api.useChatArtifacts.getState().artifacts[0].saved).toBeUndefined()
  })
  it("retains acknowledged copy identity but reports a folder change during final save", async () => {
    const api = await load(), draft = fileDraft(); api.useChatArtifacts.getState().add(draft)
    mocks.saveNote.mockImplementationOnce(async () => { mocks.state.projects[1] = { ...other, rootPath: "C:/moved-after-ack" }; return { id: "acknowledged-copy" } })
    await expect(api.saveChatArtifactToWorkspace(draft.id, { projectId: "two", expectedProjectRoot: "C:/destination" })).rejects.toThrow("destination changed while saving")
    expect(api.useChatArtifacts.getState().artifacts[0].saved).toMatchObject({ id: "acknowledged-copy", expectedProjectRoot: "C:/destination", destinationChanged: true })
  })
  it("reports an acknowledged workspace copy if the later chat checkpoint fails", async () => {
    const api = await load(), draft = fileDraft(); api.useChatArtifacts.getState().add(draft); failStorage = true
    await expect(api.saveChatArtifactToWorkspace(draft.id, { projectId: "one", expectedProjectRoot: "C:/origin" })).rejects.toThrow("workspace copy was saved")
    expect(mocks.saveNote).toHaveBeenCalledTimes(1)
  })
  it("clones editable Studio projects and their media into a new workspace-owned copy", async () => {
    const api = await load(), document = newCreative("Animation"), assetId = crypto.randomUUID()
    document.assets = [{ id: assetId, name: "a.txt", mime: "text/plain", bytes: 3 }]
    const draft: ChatArtifact = { ...fileDraft(), payload: { kind: "studio", view: "motion", document } }; api.useChatArtifacts.getState().add(draft)
    const receipt = await api.saveChatArtifactToWorkspace(draft.id, { projectId: "two", expectedProjectRoot: "C:/destination" })
    expect(mocks.getAsset).toHaveBeenCalledWith(document.id, assetId, "text/plain")
    const copied = mocks.saveCreative.mock.calls[0][0]
    expect(copied.id).not.toBe(document.id); expect(copied.projectId).toBe("two"); expect(mocks.putAsset.mock.calls[0][0]).toBe(copied.id)
    expect(mocks.saveCreative.mock.calls[0][1]).toBeNull(); expect(receipt.kind).toBe("studio")
    expect(api.useChatArtifacts.getState().artifacts[0].payload).toMatchObject({ document: { id: document.id } })
  })
  it("rechecks destination ownership after asynchronous media reads", async () => {
    const api = await load(), document = newCreative(), assetId = crypto.randomUUID(); document.assets = [{ id: assetId, name: "a.txt", mime: "text/plain", bytes: 3 }]
    const draft: ChatArtifact = { ...fileDraft(), payload: { kind: "studio", view: "motion", document } }; api.useChatArtifacts.getState().add(draft)
    mocks.getAsset.mockImplementationOnce(async () => { mocks.state.projects[1] = { ...other, rootPath: "C:/moved" }; return new Blob(["abc"]) })
    await expect(api.saveChatArtifactToWorkspace(draft.id, { projectId: "two", expectedProjectRoot: "C:/destination" })).rejects.toThrow("changed")
    expect(mocks.putAsset).not.toHaveBeenCalled(); expect(mocks.saveCreative).not.toHaveBeenCalled()
  })
  it("exports the actual file bytes with the chosen filename", async () => {
    const api = await load(), draft = fileDraft(); api.useChatArtifacts.getState().add(draft); await api.exportChatArtifact(draft.id)
    const [blob, name] = mocks.download.mock.calls[0] as [Blob, string]
    expect(name).toBe("draft.md"); expect(await blob.text()).toBe("# Original")
  })
  it("only opens a registered workspace workflow after explicit destination validation", async () => {
    const api = await load(); api.stageChatCommandArtifact({ kind: "chat", id: "chat-one" }, command("creator"), "Make a storyboard")
    const draft = api.useChatArtifacts.getState().artifacts[0]
    expect(mocks.openWorkRecord).not.toHaveBeenCalled()
    api.openChatArtifactWorkflow(draft.id, { projectId: "two", expectedProjectRoot: "C:/destination" })
    expect(mocks.openWorkRecord).toHaveBeenCalledWith("two", "creator", undefined, "Make a storyboard")
    expect(mocks.saveNote).not.toHaveBeenCalled()
  })
  it("stages new workspace tools as recoverable briefs and opens their exact selected destination", async () => {
    const api = await load()
    mocks.desktop = true
    mocks.state.projects[1] = { ...other, kind: "code", status: "active", tags: [] }
    const routes = [["workspace", "overview"], ["tasks", "tasks"], ["notes", "notes"], ["email", "email"], ["files", "code"], ["terminal", "terminal"], ["changes", "git"], ["conversations", "conversations"], ["history", "history"], ["preview", "preview"], ["studios", "studios"]] as const
    for (const [id, view] of routes) {
      const parsed = api.parseChatArtifactSlash(`/${id} Keep this brief\nwith its context.`, slashCommands([]))
      expect(parsed?.brief).toBe("Keep this brief\nwith its context.")
      if (!parsed) throw new Error(`Missing workspace command ${id}`)
      const previousOpens = mocks.openWorkRecord.mock.calls.length
      api.stageChatCommandArtifact({ kind: "chat", id: "chat-one" }, parsed.command, parsed.brief)
      const draft = api.useChatArtifacts.getState().artifacts.at(-1)
      if (!draft) throw new Error("Missing temporary tool brief")
      expect(draft.payload).toMatchObject({ kind: "tool", commandId: id, brief: parsed.brief })
      expect(api.parseChatArtifacts(storage.get(api.CHAT_ARTIFACT_STORAGE_KEY)!)).toContainEqual(draft)
      expect(mocks.openWorkRecord).toHaveBeenCalledTimes(previousOpens)
      api.openChatArtifactWorkflow(draft.id, { projectId: "two", expectedProjectRoot: "C:/destination" })
      expect(mocks.openWorkRecord).toHaveBeenLastCalledWith("two", view, undefined, parsed.brief)
    }
    expect(mocks.saveNote).not.toHaveBeenCalled()
    expect(mocks.saveCreative).not.toHaveBeenCalled()
  })
  it("keeps a Windows-only tool brief editable and exportable when opening is unavailable", async () => {
    const api = await load()
    api.stageChatCommandArtifact({ kind: "chat", id: "chat-one" }, command("files"), "Inspect README.md")
    const draft = api.useChatArtifacts.getState().artifacts[0]
    expect(() => api.openChatArtifactWorkflow(draft.id, { projectId: "two", expectedProjectRoot: "C:/destination" })).toThrow("requires the Windows app")
    expect(mocks.openWorkRecord).not.toHaveBeenCalled()
    expect(api.useChatArtifacts.getState().artifacts[0]).toEqual(draft)
    await api.exportChatArtifact(draft.id)
    expect(await (mocks.download.mock.calls[0][0] as Blob).text()).toBe("/files\n\nInspect README.md")
    await api.saveChatArtifactToWorkspace(draft.id, { projectId: "two", expectedProjectRoot: "C:/destination" })
    expect(mocks.saveNote).toHaveBeenCalledWith(expect.objectContaining({ projectId: "two", description: "/files\n\nInspect README.md" }))
  })
  it("rechecks attached folders, archive state and destination roots before opening tool briefs", async () => {
    const api = await load(); mocks.desktop = true
    api.stageChatCommandArtifact({ kind: "chat", id: "chat-one" }, command("terminal"), "Prepare a command, then review it")
    const draft = api.useChatArtifacts.getState().artifacts[0]
    mocks.state.projects[1] = { ...other, rootPath: undefined }
    expect(() => api.openChatArtifactWorkflow(draft.id, { projectId: "two", expectedProjectRoot: "" })).toThrow("Attach a folder")
    mocks.state.projects[1] = { ...other, status: "archived" }
    expect(() => api.openChatArtifactWorkflow(draft.id, { projectId: "two", expectedProjectRoot: "C:/destination" })).toThrow("changed")
    mocks.state.projects[1] = { ...other, rootPath: "C:/moved" }
    expect(() => api.openChatArtifactWorkflow(draft.id, { projectId: "two", expectedProjectRoot: "C:/destination" })).toThrow("changed")
    expect(mocks.openWorkRecord).not.toHaveBeenCalled()
    expect(api.useChatArtifacts.getState().artifacts[0]).toEqual(draft)
  })
  it("rejects forged or removed workflow IDs without treating stored labels as actions", async () => {
    const api = await load()
    for (const commandId of ["not-registered", "plugin-fake-0", "folders"]) {
      const draft: ChatArtifact = { ...fileDraft(), payload: { kind: "tool", commandId, commandName: "/tasks", brief: "Keep this brief" } }
      api.useChatArtifacts.getState().add(draft)
      expect(() => api.openChatArtifactWorkflow(draft.id, { projectId: "two", expectedProjectRoot: "C:/destination" })).toThrow("no longer available")
    }
    expect(mocks.openWorkRecord).not.toHaveBeenCalled()
  })
})
