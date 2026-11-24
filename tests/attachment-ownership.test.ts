import { beforeEach, describe, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({ invoke: vi.fn(), save: vi.fn(), select: vi.fn(), threadId: "thread-a" as string | null, projectId: "project-a" as string | undefined }))
vi.mock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: mocks.invoke }))
vi.mock("../src/lib/store", () => ({ useFriday: { getState: () => ({ activeThreadId: mocks.threadId }) }, sendChatMessage: vi.fn() }))
vi.mock("../src/lib/projects", () => ({ useProjects: { getState: () => ({ projects: [] }) } }))
vi.mock("../src/lib/daily-work", () => ({
  useDailyWork: { getState: () => ({ contextProjectId: mocks.projectId, saveCapture: mocks.save, selectSource: mocks.select }) },
  newCapture: (draft: Record<string, unknown>) => ({ ...draft, id: "capture-id" }),
}))
import { attachDocument, attachDroppedFile, attachNativeFile, captureAttachmentOwner } from "../src/lib/workbench-files"
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(finish => { resolve = finish }); return { promise, resolve } }
beforeEach(() => { vi.clearAllMocks(); mocks.threadId = "thread-a"; mocks.projectId = "project-a"; mocks.save.mockResolvedValue(undefined) })
describe("file attachment ownership", () => {
  it("retains the native file's starting project during its delayed read", async () => {
    const read = deferred<number[]>()
    mocks.invoke.mockReturnValueOnce(read.promise)
    const operation = attachNativeFile("C:/scratch/source.txt")
    mocks.projectId = "project-b"; mocks.threadId = "thread-b"
    read.resolve(Array.from(new TextEncoder().encode("Source A"))); await operation
    expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ projectId: "project-a", text: "Source A" }))
    expect(mocks.select).not.toHaveBeenCalled()
  })
  it("retains the browser file's starting project during its delayed read", async () => {
    const read = deferred<string>(), file = new File(["Source A"], "source.txt")
    vi.spyOn(file, "text").mockReturnValueOnce(read.promise)
    const operation = attachDroppedFile(file)
    mocks.projectId = "project-b"; mocks.threadId = "thread-b"
    read.resolve("Source A"); await operation
    expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ projectId: "project-a", text: "Source A" }))
    expect(mocks.select).not.toHaveBeenCalled()
  })
  it("does not select an attachment in a new thread while saving it", async () => {
    const save = deferred<void>()
    mocks.invoke.mockResolvedValueOnce(Array.from(new TextEncoder().encode("Source A")))
    mocks.save.mockReturnValueOnce(save.promise)
    const operation = attachNativeFile("C:/scratch/source.txt")
    await vi.waitFor(() => expect(mocks.save).toHaveBeenCalledOnce())
    mocks.threadId = "thread-b"
    save.resolve(undefined); await operation
    expect(mocks.select).not.toHaveBeenCalled()
  })
  it("selects a successfully saved attachment when its context remains current", async () => {
    mocks.invoke.mockResolvedValueOnce(Array.from(new TextEncoder().encode("Source A")))
    await attachNativeFile("C:/scratch/source.txt")
    expect(mocks.select).toHaveBeenCalledWith("capture-id", true)
  })
  it("keeps one project owner for every file in a dropped batch", async () => {
    const owner = captureAttachmentOwner()
    await attachDroppedFile(new File(["first"], "first.txt"), owner)
    mocks.projectId = "project-b"; mocks.threadId = "thread-b"
    await attachDroppedFile(new File(["second"], "second.txt"), owner)
    expect(mocks.save.mock.calls.map(call => call[0].projectId)).toEqual(["project-a", "project-a"])
    expect(mocks.select).toHaveBeenCalledOnce()
  })
  it("does not redirect the visible context when a document attachment saves late", async () => {
    const save = deferred<void>()
    mocks.save.mockReturnValueOnce(save.promise)
    const operation = attachDocument({ id: "doc-a", title: "source.txt", projectId: "project-a", kind: "text", content: "Source A", saved: "Source A", pane: "side", pinned: false, readOnly: false })
    mocks.projectId = "project-b"; mocks.threadId = "thread-b"
    save.resolve(undefined); await operation
    expect(mocks.select).not.toHaveBeenCalled()
    expect(mocks.projectId).toBe("project-b")
    expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ projectId: "project-a", text: "Source A" }))
  })
})
