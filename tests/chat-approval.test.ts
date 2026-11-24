import { describe, expect, it } from "vitest"
import { chatApprovalDisplay, isCurrentWebsiteApproval, isToolArgumentPreview, websiteActionForMessage, websiteActionPlan } from "../src/lib/chat-approval"
import type { WebsiteAction } from "../src/lib/website-actions"
import type { Message } from "../src/lib/types"

const raw = '[{"tool":"project.website_preview","arguments":{}}]'
const message: Message = { id: "msg-run-1-assistant", role: "assistant", say: "Review the full details and say confirm to continue.", show: raw, content: raw, created_at: "2026-11-11T12:00:00Z" }
const action: WebsiteAction = { requestId: "00000000-0000-4000-8000-000000000001", threadId: "thread-1", projectId: "project-1", providerProfileId: "provider-1", root: "C:/site", kind: "preview", runId: "run-1", status: "approval", preview: { id: "plan-1", run_id: "run-1", heard: "Start website preview", tier: "Red", status: "awaiting_confirm", diff: raw, steps: [{ description: "Start this website on this PC.", tier: "Red", completed: false }] } }

describe("chat website approval ownership and display", () => {
  it("restores only the approval belonging to this exact message and thread", () => {
    expect(websiteActionForMessage(message, "thread-1", [action])).toBe(action)
    expect(websiteActionForMessage(message, "other-thread", [action])).toBeUndefined()
    expect(websiteActionForMessage({ ...message, runId: "other-run" }, "thread-1", [action])).toBeUndefined()
    expect(websiteActionForMessage({ ...message, role: "user" }, "thread-1", [action])).toBeUndefined()
    expect(websiteActionPlan({ ...action, preview: { ...action.preview!, run_id: "other-run" } })).toBeUndefined()
  })
  it("does not revive completed, cancelled, failed or replaced previews", () => {
    for (const status of ["completed", "cancelled", "failed", "interrupted"] as const) expect(websiteActionPlan({ ...action, status })).toBeUndefined()
    expect(websiteActionPlan({ ...action, preview: { ...action.preview!, steps: [{ description: "Unexpected", tier: "unknown", completed: false }] } })).toBeUndefined()
  })
  it("rejects a click after the project, request, run or approval changes", () => {
    expect(isCurrentWebsiteApproval(action, action)).toBe(true)
    for (const replacement of [{ projectId: "other-project" }, { threadId: "other-thread" }, { root: "C:/Other website" }, { providerProfileId: "other-provider" }, { runId: "other-run" }, { requestId: "00000000-0000-4000-8000-000000000002" }, { preview: { ...action.preview!, id: "new-plan" } }, { preview: { ...action.preview!, diff: "changed details under the same ID" } }, { status: "cancelled" as const }]) expect(isCurrentWebsiteApproval(action, { ...action, ...replacement })).toBe(false)
  })
  it("puts duplicated tool arguments in the real approval rather than the prose answer", () => {
    const display = chatApprovalDisplay(message, action)
    expect(display.plan?.id).toBe("plan-1")
    expect(display.plan?.diff).toBe(raw)
    expect(display.showContent).toBe("")
  })
  it("keeps genuine file diffs fully available in their approval", () => {
    const diff = "--- before\n+++ after\n@@ -1 +1 @@\n-old\n+new"
    expect(chatApprovalDisplay({ ...message, show: diff, pendingPlan: { ...websiteActionPlan(action)!, diff } }).plan?.diff).toBe(diff)
  })
  it("preserves ordinary JSON answers and cannot authorize a raw payload", () => {
    const ordinary = JSON.stringify({ tool: "project.website_preview", arguments: {}, explanation: "This is an example" })
    expect(chatApprovalDisplay({ ...message, id: "example", say: "Here is an example.", show: ordinary }).showContent).toBe(ordinary)
    expect(chatApprovalDisplay(message).plan).toBeUndefined()
    expect(isToolArgumentPreview(raw)).toBe(true)
    expect(isToolArgumentPreview('[{"tool":"project.website_preview","arguments":null}]')).toBe(false)
  })
  it("shows the current failed action instead of an obsolete confirmation request", () => {
    const display = chatApprovalDisplay(message, { ...action, preview: undefined, status: "failed", error: "Install this website’s dependencies first." })
    expect(display.plan).toBeUndefined()
    expect(display.sayText).toBe("The website preview did not start.")
    expect(display.showContent).toBe("Install this website’s dependencies first.")
  })
})
