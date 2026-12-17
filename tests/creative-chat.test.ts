import { describe, expect, it } from "vitest"
import { creativeChatEntries, creativeChatOriginSchema, creativeChatRequestStatus, harnessVideoDraftIssue, openMotionChatCommand, resolveCreativeChatDestination, type CreativeChatConversation } from "../src/lib/creative-chat-contract"
import { creativeMcpOperationSchema } from "../src/lib/creative-mcp-contract"
import { openMotionCloudConfig } from "../src/lib/open-motion"
import type { CreativeServiceEntry } from "../src/lib/creative-services"
import type { WorkspaceProject } from "../src/lib/projects"

function project(id: string, extra: Partial<WorkspaceProject> = {}): WorkspaceProject {
  return { id, name: id, rootPath: `C:/work/${id}`, directive: "", kind: "general", status: "active", tags: [], instructions: "", responseLanguage: "en", contextLinks: [], providerId: "", expanded: true, created_at: "2026-12-03T00:00:00.000Z", updated_at: "2026-12-03T00:00:00.000Z", ...extra }
}
const chat: CreativeChatConversation = { kind: "chat", id: "conversation-1" }
function entry(projectId: string, generation = 1): CreativeServiceEntry {
  return { service: "motion", kind: "inspect", externalProjectId: "remote-project", origin: { kind: "chat", conversationId: chat.id }, attempted: true, status: "completed", acknowledged: false, createdAt: 1,
    operation: creativeMcpOperationSchema.parse({ requestId: "11111111-2222-4333-8444-555555555555", threadId: "21111111-2222-4333-8444-555555555555", projectId, expectedProjectRoot: `C:/work/${projectId}`, providerProfileId: "provider", serviceGeneration: generation, connection: openMotionCloudConfig("motion-server"), sessionId: "session", label: "Inspect video", tool: "openmotion_get_project", arguments: { projectId: "remote-project" } }) }
}

describe("conversation-owned OpenMotion work", () => {
  it("refuses the hidden independent draft while a Harness goal owns follow-up input", () => {
    expect(harnessVideoDraftIssue("independent")).toBeNull()
    expect(harnessVideoDraftIssue("goal")).toMatch(/Goal inputs form/)
    expect(harnessVideoDraftIssue(null)).toMatch(/destination is not ready/)
    expect(harnessVideoDraftIssue("blocked")).toMatch(/destination is not ready/)
  })
  it("opens explicit OpenMotion briefs without hijacking ordinary chat or other commands", () => {
    expect(openMotionChatCommand("/openmotion")).toBe("")
    expect(openMotionChatCommand(" /OpenMotion Make a launch video\nwith captions ")).toBe("Make a launch video\nwith captions")
    expect(openMotionChatCommand("/motion")).toBeNull()
    expect(openMotionChatCommand("Can you make a video?")).toBeNull()
    expect(openMotionChatCommand("/openmotion-other")).toBeNull()
  })
  it("retains only explicit conversation identities", () => {
    expect(creativeChatOriginSchema.parse({ kind: "harness", conversationId: "session-1", sourceMessageId: "message-1" })).toEqual({ kind: "harness", conversationId: "session-1", sourceMessageId: "message-1" })
    expect(() => creativeChatOriginSchema.parse({ kind: "chat", conversationId: "", folder: "active" })).toThrow()
  })
  it("uses a durable thread owner rather than another selected folder", () => {
    const owner = project("owner", { threadId: chat.id }), unrelated = project("other")
    expect(resolveCreativeChatDestination(chat, [owner, unrelated], { projectId: unrelated.id, expectedProjectRoot: unrelated.rootPath! })).toEqual({ project: owner, canChoose: false, issue: null })
  })
  it("blocks conflicting durable thread owners", () => {
    expect(resolveCreativeChatDestination(chat, [project("a", { threadId: chat.id }), project("b", { threadId: chat.id })], null).issue).toMatch(/conflicting folder owners/)
  })
  it("requires an explicit destination for a personal chat", () => {
    const destination = project("chosen")
    expect(resolveCreativeChatDestination(chat, [destination], null)).toEqual({ project: null, canChoose: true, issue: null })
    expect(resolveCreativeChatDestination(chat, [destination], { projectId: destination.id, expectedProjectRoot: destination.rootPath! }).project).toEqual(destination)
  })
  it("rejects a stale explicitly selected root", () => {
    expect(resolveCreativeChatDestination(chat, [project("chosen", { rootPath: "D:/moved" })], { projectId: "chosen", expectedProjectRoot: "C:/work/chosen" }).issue).toMatch(/root changed/)
  })
  it("honors the saved Harness root and only normalizes Windows spelling", () => {
    const owner = project("owner", { rootPath: "c:/work/owner" })
    const session: CreativeChatConversation = { kind: "harness", id: "session-1", projectId: owner.id, root: "\\\\?\\C:\\Work\\Owner\\" }
    expect(resolveCreativeChatDestination(session, [owner], null).project).toEqual(owner)
    expect(resolveCreativeChatDestination({ ...session, root: "D:/elsewhere" }, [owner], null).issue).toMatch(/saved folder root differs/)
    expect(resolveCreativeChatDestination(session, [], null).issue).toMatch(/saved folder is unavailable/)
  })
  it("blocks archived sessions and destination folders", () => {
    expect(resolveCreativeChatDestination({ kind: "harness", id: "old", projectId: null, root: null, archived: true }, [], null).issue).toMatch(/session is archived/)
    expect(resolveCreativeChatDestination(chat, [project("old", { threadId: chat.id, status: "archived" })], null).issue).toMatch(/folder is archived/)
  })
  it("keeps request history scoped to the exact conversation, kind, folder and root", () => {
    const owner = project("owner"), first = entry(owner.id), latest = entry(owner.id, 5)
    const anotherConversation = { ...entry(owner.id), origin: { kind: "chat" as const, conversationId: "other" } }
    const anotherKind = { ...entry(owner.id), origin: { kind: "harness" as const, conversationId: chat.id } }
    const staleRoot = entry(owner.id); staleRoot.operation.expectedProjectRoot = "D:/moved"
    const legacy = { ...entry(owner.id), origin: undefined }
    expect(creativeChatEntries([first, anotherConversation, entry("other"), staleRoot, legacy, anotherKind, latest], chat, owner)).toEqual([latest, first])
  })
  it("never calls a finished native call a completed video", () => {
    expect(creativeChatRequestStatus("completed")).toMatch(/inspect the studio result/)
    expect(creativeChatRequestStatus("uncertain")).toMatch(/unknown/)
    expect(creativeChatRequestStatus("cancel_requested")).toMatch(/requested/)
  })
})
