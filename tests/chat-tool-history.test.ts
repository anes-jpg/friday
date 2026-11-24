import { describe, expect, it } from "vitest"
import { conversationSearchExcerpt, conversationSearchText, findConversationMessages, findRecordedTools, normalizeToolResult, recordedToolStatusSummary, restoreThreadToolHistory, toolNeedsAttention, toolSummary } from "../src/lib/chat-tool-history"
import { formatOutreachDraft, parseOutreachDraft } from "../src/lib/outreach-draft"
import type { Message } from "../src/lib/types"

const message: Message = { id: "msg-run-a-assistant", role: "assistant", content: "Saved answer", created_at: "2026-11-11T10:00:00Z" }
describe("recorded chat tool history", () => {
  it("keeps absent metadata absent instead of inventing success or timing", () => {
    const call = normalizeToolResult({ tool_name: "mcp.call", args: { serverId: "actual" } }, "run-a-tool-0")!
    expect(call.status).toBe("pending")
    expect(call.output).toBeUndefined()
    expect(call.duration_ms).toBeUndefined()
    expect(call.started_at).toBeUndefined()
    expect(normalizeToolResult({ output: "hello" }, "missing")).toBeUndefined()
  })
  it("restores persisted results only on the exact assistant message", () => {
    const history = [{ messageId: message.id, runId: "run-a", status: "completed", actions: [
      { id: "action-a", tool: "fs.read", tier: "Green", status: "completed", args: { path: "read.txt" }, outcome: { tool_name: "fs.read", output: "saved text", duration_ms: 0, undoable: true }, reconcileRequired: false },
      { id: "action-b", tool: "shell.run", tier: "Red", status: "failed", args: {}, outcome: { error: "real failure" }, reconcileRequired: false },
    ] }]
    const restored = restoreThreadToolHistory([message, { ...message, id: "other" }, { ...message, role: "user" }], history)
    expect(restored[0].runId).toBe("run-a")
    expect(restored[0].toolCalls?.map(call => call.status)).toEqual(["ok", "failed"])
    expect(restored[0].toolCalls?.[0]).toMatchObject({ id: "action-a", output: "saved text", duration_ms: 0, undoable: true })
    expect(restored[1].toolCalls).toBeUndefined()
    expect(restored[2].toolCalls).toBeUndefined()
  })
  it("retains old raw result payloads and distinguishes interrupted work", () => {
    const restored = restoreThreadToolHistory([message], [{ messageId: message.id, runId: "run-a", actions: [
      { id: "old", tool: "web.browse", tier: "green", status: "completed", args: {}, outcome: { title: "Actual page", output: "An ordinary source field" } },
      { id: "uncertain", tool: "fs.write", tier: "red", status: "completed", args: {}, outcome: null, reconcileRequired: true },
    ] }])[0]
    expect(restored.toolCalls?.[0].output).toContain("Actual page")
    expect(restored.toolCalls?.[0].output).toContain("An ordinary source field")
    expect(restored.toolCalls?.[0].duration_ms).toBeUndefined()
    expect(restored.toolCalls?.[1].status).toBe("interrupted")
  })
  it("rejects mismatched history identity and avoids fabricated fallback summaries", () => {
    expect(restoreThreadToolHistory([message], [{ messageId: message.id, runId: "other-run", actions: [] }])).toEqual([message])
    const call = normalizeToolResult({ name: "web.browse", status: "failed", output: '{"error":"HTTP 403"}' }, "a")!
    expect(toolSummary(call)).toBe("HTTP 403")
    expect(toolSummary({ ...call, output: "%PDF raw bytes" })).toBe("%PDF raw bytes")
  })
  it("uses actual epoch timestamps and preserves refusal independently of MCP failure", () => {
    const restored = restoreThreadToolHistory([message], [{ messageId: message.id, runId: "run-a", actions: [
      { id: "refused", tool: "mcp.call", tier: "red", status: "refused", args: {}, startedAt: 1794391200000, outcome: { error: "Not authorized" } },
      { id: "error", tool: "mcp.call", tier: "red", status: "completed", args: {}, outcome: { tool_name: "mcp.call", output: { isError: true, content: [{ type: "text", text: "Server rejected request" }] }, allowed: false } },
    ] }])[0]
    expect(restored.toolCalls?.[0]).toMatchObject({ status: "refused", started_at: new Date(1794391200000).toISOString() })
    expect(restored.toolCalls?.[1].status).toBe("failed")
    expect(normalizeToolResult({ name: "mcp.call", allowed: false, output: '{"isError":true}' }, "error")?.status).toBe("failed")
    expect(normalizeToolResult({ name: "mcp.call", started_at: Infinity, duration_ms: Infinity }, "invalid")?.started_at).toBeUndefined()
  })
  it("requires matching tool identity to unwrap native result metadata", () => {
    const restored = restoreThreadToolHistory([message], [{ messageId: message.id, runId: "run-a", actions: [
      { id: "raw", tool: "web.browse", status: "completed", args: {}, outcome: { tool_name: "document-label", output: "Ordinary raw source", duration_ms: 21 } },
    ] }])[0].toolCalls![0]
    expect(restored.output).toContain("document-label")
    expect(restored.duration_ms).toBeUndefined()
  })
  it("shows actual MCP text content while retaining its raw payload", () => {
    const raw = JSON.stringify({ isError: true, content: [{ type: "image", data: "ignored" }, { type: "text", text: "Actual server rejection" }, { type: "text", text: "Details kept" }] })
    const call = normalizeToolResult({ name: "mcp.call", output: raw }, "a")!
    expect(toolSummary(call)).toBe("Actual server rejection\nDetails kept")
    expect(call.output).toBe(raw)
  })
})
describe("retained outreach email fields", () => {
  it("round trips subject and body in the existing durable text", () => {
    const text = "Subject: Actual proposal\n\nHello client,\n\nSaved wording."
    expect(parseOutreachDraft(text)).toEqual({ subject: "Actual proposal", body: "Hello client,\n\nSaved wording." })
    expect(formatOutreachDraft(...Object.values(parseOutreachDraft(text)) as [string, string])).toBe(text)
  })
  it("preserves legacy subjectless wording and embedded newlines", () => {
    const body = "An existing draft\nSubject: quoted line\n\nKeep this."
    expect(parseOutreachDraft(body)).toEqual({ subject: "", body })
    expect(formatOutreachDraft("", body)).toBe(body)
    expect(formatOutreachDraft("One\nTwo", body)).toBe(`Subject: One Two\n\n${body}`)
  })
})

describe("finding retained conversation and tool evidence", () => {
  it("finds shown content beyond the spoken excerpt without replacing transcript records", () => {
    const retained = { ...message, say: "The report is ready.", content: "The report is ready.", show: `${"Existing report context. ".repeat(25)}Remote connection timed out.` }
    const messages = [retained, { ...message, id: "unrelated", content: "No diagnostic here" }]
    const found = findConversationMessages(messages, "remote TIMED")
    expect(found).toEqual([retained])
    expect(found[0]).toBe(retained)
    expect(conversationSearchExcerpt(retained, "timed")).toContain("timed out")
    expect(conversationSearchExcerpt(retained, "timed")).toMatch(/^…/)
    expect(messages).toHaveLength(2)
  })
  it("searches exact discovered tool names and keeps duplicate-looking messages separate", () => {
    const toolMessage = { ...message, say: "", content: "", toolCalls: [normalizeToolResult({ name: "mcp.call", args: { tool: "read_wiki_structure" }, status: "ok" }, "actual-call")!] }
    const duplicate = { ...toolMessage, id: "msg-another-assistant" }
    expect(findConversationMessages([toolMessage, duplicate], "wiki structure").map(item => item.id)).toEqual([message.id, duplicate.id])
    expect(conversationSearchText(toolMessage)).toBe("mcp.call read_wiki_structure")
    expect(findConversationMessages([toolMessage], "missing")).toEqual([])
  })
  it("retains legacy subjectless shown text and returns the original records for an empty search", () => {
    const messages = [{ ...message, content: "A retained answer", show: "A retained answer", say: "A retained answer" }]
    expect(conversationSearchText(messages[0])).toBe("A retained answer")
    expect(findConversationMessages(messages, "   ")).toBe(messages)
  })
  it("finds result details outside the compact summary and preserves immutable payloads", () => {
    const call = normalizeToolResult({ name: "mcp.call", status: "failed", args: { tool: "actual_tool", serverId: "server-a" }, output: `${"Retained result. ".repeat(30)}HTTP 403 rejected scope.` }, "error-call")!
    const before = JSON.stringify(call)
    expect(toolSummary(call)).not.toContain("403")
    expect(findRecordedTools([call], "403 SCOPE", true)).toEqual([call])
    expect(findRecordedTools([call], "server-a actual_tool")[0]).toBe(call)
    expect(JSON.stringify(call)).toBe(before)
  })
  it("does not equate cancelled or interrupted work with completion", () => {
    const calls = ["ok", "failed", "refused", "interrupted", "cancelled", "pending", "running"].map((status, index) => normalizeToolResult({ name: "fs.read", status }, `call-${index}`)!)
    expect(recordedToolStatusSummary(calls)).toBe("1 running · 1 waiting · 1 complete · 1 failed · 1 refused · 1 interrupted · 1 cancelled")
    expect(findRecordedTools(calls, "", true).map(call => call.status)).toEqual(["failed", "refused", "interrupted"])
    expect(calls.filter(toolNeedsAttention)).toHaveLength(3)
    expect(findRecordedTools(calls, "", false)).toEqual(calls)
  })
})
