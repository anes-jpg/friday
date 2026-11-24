import { describe, expect, it } from "vitest"
import { activeCommandRuns, commandRequestContext, commandResults, COMMAND_WORKFLOWS } from "../src/lib/command-center"
import type { WorkspaceProject } from "../src/lib/projects"
import type { Message, Thread } from "../src/lib/types"
import type { RunRecord } from "../src/lib/workspace-native"

const run = (id: string, status: string, time = 20): RunRecord => ({ id, request_id: null, thread_id: "thread-a", project_id: "project-a", provider_profile_id: null, utterance: `Request ${id}`, status, created_at: 10, updated_at: time })
const answer = (id: string, extra: Partial<Message> = {}): Message => ({ id, role: "assistant", content: "Useful output", show: "Useful output", created_at: "2026-11-16T12:00:00Z", ...extra })
const thread = (messages: Message[]): Thread => ({ id: "thread-a", title: "Client work", messages })

describe("command center evidence", () => {
  it("shows live runs and excludes terminal runs from active work", () => {
    expect(activeCommandRuns([run("failed", "failed"), run("complete", "completed"), run("old", "running", 10), run("review", "awaiting_confirmation", 30), run("queue", "queued", 20)]).map(value => value.id)).toEqual(["review", "queue", "old"])
  })
  it("does not present failed, cancelled or pending requests as finished outputs", () => {
    const blocked = answer("pending", { pendingPlan: { id: "plan", heard: "write", steps: [], current_step_index: 0, tier: "red", status: "awaiting_confirm", undoable: false } })
    expect(commandResults([run("f", "failed"), run("c", "cancelled")], [thread([blocked, answer("failed", { runId: "f" }), answer("stopped", { show: "### Request stopped\n\nConnection error" })])], [])).toEqual([])
  })
  it("keeps a completed run tied to its exact message and project", () => {
    const result = commandResults([run("done", "completed")], [thread([answer("owned", { runId: "done" }), answer("later", { runId: "later" })])], []).find(value => value.id === "run:done")
    expect(result).toMatchObject({ threadId: "thread-a", messageId: "owned", projectId: "project-a", kind: "Completed request" })
  })
  it.each(["failed", "cancelled", "interrupted"])("keeps %s plans out of Answers when their run is outside loaded history", status => {
    const stopped = answer(`stopped-${status}`, { runId: "outside-history", pendingPlan: { id: "stopped-plan", heard: "write", steps: [], current_step_index: 0, tier: "red", status, undoable: false } })
    expect(commandResults([], [thread([stopped])], [])).toEqual([])
  })
  it("retains a genuinely finished reviewed plan when its run is outside loaded history", () => {
    const finished = answer("finished-plan", { runId: "outside-history", pendingPlan: { id: "finished-plan", heard: "write", steps: [], current_step_index: 0, tier: "red", status: "done", undoable: true } })
    expect(commandResults([], [thread([finished])], [])[0]).toMatchObject({ messageId: "finished-plan", kind: "Answer" })
  })
  it("retains a completed run with missing loaded conversation through execution history", () => {
    expect(commandResults([run("done", "completed")], [], [])[0]).toMatchObject({ threadId: undefined, detail: "Open execution history for the recorded details." })
  })
  it("keeps incomplete tasks out and opens completed structured work in the correct editor", () => {
    const base = { projectId: "project-a", title: "Client work", description: "{\"private\":\"structured content\"}", type: "task" as const }
    const results = commandResults([], [], [{ ...base, id: "pending", status: "in-progress" }, { ...base, id: "done", status: "done", tag: "service-workspace-v1" }])
    expect(results).toHaveLength(1); expect(results[0]).toMatchObject({ itemId: "done", view: "delivery", kind: "Saved work" }); expect(results[0].detail).not.toContain("private")
  })
  it("captures explicit personal/project scope without inheriting selected source/task state", () => {
    const personal = commandRequestContext(undefined, "thread-a", "local-provider")
    expect(personal).toEqual({ projectId: undefined, threadId: "thread-a", providerProfileId: "local-provider", sourceIds: [], taskId: undefined, expectedProjectRoot: undefined })
    expect(Object.hasOwn(personal, "projectId")).toBe(true)
    const project = { id: "project-a", rootPath: "C:/Projects/A", providerId: "project-provider" } as WorkspaceProject
    const captured = commandRequestContext(project, "thread-a", "local-provider")
    project.id = "other"; project.rootPath = "C:/Projects/B"
    expect(captured).toMatchObject({ projectId: "project-a", threadId: "thread-a", providerProfileId: "project-provider", expectedProjectRoot: "C:/Projects/A", sourceIds: [], taskId: undefined })
  })
  it("launches only existing complete workflow surfaces", () => {
    expect(COMMAND_WORKFLOWS.map(value => value.view)).toEqual(["brand", "builder", "email", "delivery"])
  })
})
