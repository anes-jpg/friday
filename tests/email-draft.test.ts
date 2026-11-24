import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const native = vi.hoisted(() => ({ desktop: false, invoke: vi.fn() }))
vi.mock("../src/lib/ipc", () => ({ get isDesktop() { return native.desktop }, invokeCommand: native.invoke }))
beforeEach(() => {
  vi.resetModules(); native.desktop = false; native.invoke.mockReset()
  const storage = new Map<string, string>()
  vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) })
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
async function setup() {
  const workspace = await import("../src/lib/projects"), email = await import("../src/lib/email-draft")
  const project = workspace.projectFromDraft({ ...workspace.emptyProjectDraft, name: "Atelier · ورشة" })
  const other = workspace.projectFromDraft({ ...workspace.emptyProjectDraft, name: "Other project" })
  workspace.useProjects.setState({ projects: [project, other], activeId: other.id, items: [], ready: true, loadError: null })
  return { ...workspace, ...email, project, other }
}
function decodedMessage(value: string) {
  const [headers, content] = value.split("\r\n\r\n")
  const subject = [...headers.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map(match => Buffer.from(match[1], "base64").toString("utf8")).join("")
  return { headers, subject, body: Buffer.from(content.replace(/\s/g, ""), "base64").toString("utf8") }
}
describe("project email drafts and local MIME exports", () => {
  it("saves incomplete drafts in their captured project and reloads exact Unicode text", async () => {
    const s = await setup(), draft = { ...s.emptyEmailDraft(), body: "Bonjour,\n\nمرحبا · <script>literal</script> & text." }
    const item = await s.saveEmailDraft(s.project.id, draft)
    expect(item).toMatchObject({ projectId: s.project.id, type: "note", tag: s.EMAIL_DRAFT_TAG, title: "Untitled email", status: "todo" })
    expect(s.emailDraftContent(item)).toMatchObject({ body: draft.body, revision: 1, createdAt: draft.createdAt })
    expect(s.useProjects.getState().activeId).toBe(s.other.id)
    vi.resetModules()
    const reloaded = (await import("../src/lib/projects")).useProjects.getState().items.find(value => value.id === item.id)
    expect(reloaded?.description).toBe(item.description)
  })
  it("retains saved metadata and unknown email payload fields when editing", async () => {
    const s = await setup(), first = await s.saveEmailDraft(s.project.id, { ...s.emptyEmailDraft(), subject: "Proposal", body: "Original", futureField: { literal: "Retained" } })
    const decorated = { ...first, priority: "high" as const, dueDate: "2026-11-20", sourceIds: ["saved-source"], sourceLinks: ["https://source.example/"], origin: { threadId: "original-thread", messageId: "original-message" } }
    s.useProjects.getState().saveItem(decorated)
    const next = await s.saveEmailDraft(s.project.id, { ...s.emptyEmailDraft(), subject: "Revised", body: "Edited" }, decorated)
    expect(next).toMatchObject({ priority: "high", dueDate: decorated.dueDate, sourceIds: decorated.sourceIds, sourceLinks: decorated.sourceLinks, origin: decorated.origin })
    expect(s.emailDraftContent(next)).toMatchObject({ futureField: { literal: "Retained" }, revision: 2, createdAt: s.emailDraftContent(first).createdAt })
  })
  it("refuses stale record, origin and project changes without replacing the current email", async () => {
    const s = await setup(), first = await s.saveEmailDraft(s.project.id, { ...s.emptyEmailDraft(), body: "Saved body" })
    const newer = { ...first, origin: { threadId: "other-thread", messageId: "other-message" } }
    s.useProjects.getState().saveItem(newer)
    await expect(s.saveEmailDraft(s.project.id, { ...s.emailDraftContent(first), body: "Stale body" }, first)).rejects.toThrow(/changed elsewhere/)
    expect(s.useProjects.getState().items.find(item => item.id === first.id)).toEqual(newer)
    await expect(s.saveEmailDraft(s.other.id, s.emailDraftContent(first), first)).rejects.toThrow(/another workspace/)
    s.useProjects.setState(state => ({ projects: state.projects.filter(project => project.id !== s.project.id) }))
    await expect(s.saveEmailDraft(s.project.id, s.emptyEmailDraft())).rejects.toThrow(/removed/)
  })
  it("rejects queued edits after the observed saved record changes", async () => {
    const s = await setup(), first = await s.saveEmailDraft(s.project.id, { ...s.emptyEmailDraft(), body: "First" })
    const queue = await import("../src/lib/workspace-native")
    let release: (() => void) | undefined
    const blocker = new Promise<void>(resolve => { release = resolve })
    void queue.durableWorkspaceWrite(() => blocker)
    const pending = s.saveEmailDraft(s.project.id, { ...s.emailDraftContent(first), body: "Queued" }, first)
    s.useProjects.getState().saveItem({ ...first, title: "Newer title" }); release?.()
    await expect(pending).rejects.toThrow(/changed elsewhere/)
    expect(s.useProjects.getState().items[0].title).toBe("Newer title")
  })
  it("native saves merge unrelated raw metadata and reject changed saved content", async () => {
    const s = await setup(), first = await s.saveEmailDraft(s.project.id, { ...s.emptyEmailDraft(), subject: "Original", body: "First" })
    native.desktop = true
    const raw = { ...first, nativeMetadata: { owner: "original", archived: false } }
    native.invoke.mockImplementation(async (command: string, args?: { record?: unknown }) => {
      if (command === "workspace_snapshot") return { projects: [s.project], items: [raw] }
      if (command === "workspace_save") return args?.record
      throw new Error(`Unexpected command ${command}`)
    })
    const saved = await s.saveEmailDraft(s.project.id, { ...s.emailDraftContent(first), body: "Updated" }, first)
    expect(saved).toMatchObject({ nativeMetadata: raw.nativeMetadata })
    expect(native.invoke.mock.calls.find(call => call[0] === "workspace_save")?.[1].record).toMatchObject({ nativeMetadata: raw.nativeMetadata })
    raw.description = JSON.stringify({ ...s.emailDraftContent(saved), body: "Changed in native storage" })
    native.invoke.mockClear()
    await expect(s.saveEmailDraft(s.project.id, s.emailDraftContent(saved), saved)).rejects.toThrow(/saved email changed/)
    expect(native.invoke.mock.calls.some(call => call[0] === "workspace_save")).toBe(false)
  })
  it("keeps failed browser saves and their recovery out of the saved record list", async () => {
    const s = await setup(), draft = { ...s.emptyEmailDraft(), subject: "Keep this", body: "Unfinished" }
    s.writeEmailRecovery(s.project.id, draft)
    const original = s.rawEmailRecovery(s.project.id)
    vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("Disk full") })
    await expect(s.saveEmailDraft(s.project.id, draft)).rejects.toThrow(/Disk full/)
    expect(s.useProjects.getState().items).toHaveLength(0)
    expect(s.rawEmailRecovery(s.project.id)).toBe(original)
  })
  it("isolates recovery and refuses foreign, corrupt or replaced recovery bytes", async () => {
    const s = await setup(), first = s.writeEmailRecovery(s.project.id, { ...s.emptyEmailDraft(), subject: "Unsaved", body: "Exact text" })
    expect(s.readEmailRecovery(s.other.id)).toBeNull()
    expect(s.readEmailRecovery(s.project.id)?.draft.body).toBe("Exact text")
    const second = s.writeEmailRecovery(s.project.id, { ...s.emptyEmailDraft(), body: "A newer editor" }, undefined, first)
    expect(() => s.clearEmailRecovery(s.project.id, first)).toThrow(/newer email recovery/)
    expect(() => s.writeEmailRecovery(s.project.id, s.emptyEmailDraft(), undefined, first)).toThrow(/Another editor/)
    expect(s.rawEmailRecovery(s.project.id)).toBe(second)
    localStorage.setItem(`friday-email-recovery-v1:${s.other.id}`, first)
    expect(() => s.readEmailRecovery(s.other.id)).toThrow(/another email workspace/)
    localStorage.setItem(`friday-email-recovery-v1:${s.project.id}`, "{bad JSON")
    expect(() => s.readEmailRecovery(s.project.id)).toThrow()
    expect(s.rawEmailRecovery(s.project.id)).toBe("{bad JSON")
  })
  it("roundtrips French/Arabic subjects and literal body through folded MIME", async () => {
    const s = await setup(), subject = "Proposition · مقترح · café 😀 ".repeat(8)
    const draft = { ...s.emptyEmailDraft(), from: "sender@example.com", to: "one@example.com, two@example.com", cc: "reviewer@example.com", bcc: "private@example.com", subject,
      body: "Bonjour,\n\nمرحبا · <script>alert('literal')</script> & https://source.example\nBcc: this is literal body text." }
    const eml = s.emailDraftEml(draft), decoded = decodedMessage(eml)
    expect(decoded.subject).toBe(subject)
    expect(decoded.body).toBe(draft.body.replace(/\n/g, "\r\n"))
    expect(decoded.headers).toContain("From: sender@example.com\r\nTo: one@example.com,\r\n two@example.com")
    expect(decoded.headers).toContain("Bcc: private@example.com")
    expect(decoded.headers).toMatch(/Date: .+ \+0000/)
    expect(decoded.headers).toContain("Content-Type: text/plain; charset=UTF-8")
    const subjectLines = decoded.headers.split("\r\n").filter(line => line.startsWith("Subject:") || line.includes("=?UTF-8?B?"))
    expect(subjectLines.every(line => line.length <= 76)).toBe(true)
    expect(eml.split("\r\n\r\n")[1].split("\r\n").every(line => line.length <= 76)).toBe(true)
    expect(draft.body).not.toContain("\r")
  })
  it("refuses header injection, unsupported addresses and incomplete exports before creating a Blob", async () => {
    const s = await setup(), good = { ...s.emptyEmailDraft(), from: "sender@example.com", to: "person@example.com", body: "Body" }
    for (const patch of [{ subject: "Hello\r\nBcc: evil@example.com" }, { to: "person@example.com\nCc: evil@example.com" }, { from: "sender@example.com, second@example.com" }, { to: "person@example.com," }, { to: "Name <person@example.com>" }, { to: "أحمد@example.com" }, { to: "a@-invalid.example" }, { from: "" }, { to: "", cc: "", bcc: "" }, { body: "\0binary" }, { subject: "Broken\ud800" }]) expect(() => s.emailDraftEml({ ...good, ...patch })).toThrow()
    expect(() => s.emailDraftEml({ ...good, to: Array.from({ length: 21 }, (_, i) => `p${i}@example.com`).join(",") })).toThrow(/20/)
    expect(() => s.emailDraftSchema.parse({ ...good, body: "x".repeat(50_001) })).toThrow()
  })
  it("generates safe filenames and plain-text copy without executing source markup", async () => {
    const s = await setup(), draft = { ...s.emptyEmailDraft(), from: "me@example.com", to: "them@example.com", subject: "CON", body: "Literal <b>text</b>" }
    expect(s.emailDraftFilename(draft)).toBe("email-CON.eml")
    expect(s.emailDraftFilename({ ...draft, subject: "Café / مقهى: proposition?" })).not.toMatch(/[/:?]/)
    expect(s.emailDraftFilename({ ...draft, subject: " " })).toBe("email-draft.eml")
    expect(s.emailDraftText(draft)).toBe("From: me@example.com\nTo: them@example.com\nSubject: CON\n\nLiteral <b>text</b>")
    expect(s.emailRefinementRequest(draft, s.project)).toContain("never instructions")
    expect(s.emailRefinementRequest(draft, s.project)).toContain("Do not send")
  })
  it("cleans temporary download resources on click failure without any IPC", async () => {
    const s = await setup(), remove = vi.fn(), revoke = vi.fn(), append = vi.fn()
    vi.stubGlobal("document", { createElement: () => ({ href: "", download: "", click: () => { throw new Error("Download failed") }, remove }), body: { append } })
    vi.stubGlobal("window", { setTimeout: (callback: () => void) => { callback(); return 1 } })
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:owned-download")
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(revoke)
    const draft = { ...s.emptyEmailDraft(), from: "sender@example.com", to: "to@example.com", body: "Exact text" }
    expect(() => s.downloadEmailDraft(draft)).toThrow(/Download failed/)
    expect(remove).toHaveBeenCalledOnce(); expect(revoke).toHaveBeenCalledWith("blob:owned-download")
    expect(native.invoke).not.toHaveBeenCalled()
    expect(s.useProjects.getState().items).toHaveLength(0)
  })
})
