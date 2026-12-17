import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AiTurnResult } from "../src/lib/ai"
import type { ChatTurnUpdate } from "../src/lib/chat-turn-lifecycle"

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), execute: vi.fn(), speak: vi.fn(), stop: vi.fn() }))
vi.mock("../src/lib/ipc", async importOriginal => ({
  ...await importOriginal<typeof import("../src/lib/ipc")>(), isDesktop: true, invokeCommand: mocks.invoke,
  getActiveThread: async () => null, setActiveThread: async () => true,
}))
vi.mock("../src/lib/ai", async importOriginal => ({ ...await importOriginal<typeof import("../src/lib/ai")>(), executeAiTurn: mocks.execute }))
vi.mock("../src/lib/voice", async importOriginal => ({ ...await importOriginal<typeof import("../src/lib/voice")>(), speakFriday: mocks.speak, stopFridayVoice: mocks.stop }))
vi.mock("../src/lib/phrasebank", async importOriginal => ({ ...await importOriginal<typeof import("../src/lib/phrasebank")>(), playInstantAcousticCue: vi.fn() }))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
function response(runId: string, text: string): AiTurnResult {
  return { runId, say: text, show: text, emotion: "focused", model: "fixture", tokens: 0, ttftMs: 0, totalMs: 0, toolCalls: [] }
}
beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks()
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined, removeItem: () => undefined })
  vi.stubGlobal("window", { dispatchEvent: vi.fn() })
  mocks.speak.mockImplementation(async (_text: string, options: { onStart?: () => void; onEnd?: () => void }) => { options.onStart?.(); options.onEnd?.() })
})
afterEach(() => vi.unstubAllGlobals())

async function setup() {
  const [{ useFriday, sendChatMessage, cancelActiveExecution, acceptRunEvent }, { useProjects, projectFromDraft, emptyProjectDraft }, { useDailyWork }] = await Promise.all([
    import("../src/lib/store"), import("../src/lib/projects"), import("../src/lib/daily-work"),
  ])
  const project = { ...projectFromDraft({ ...emptyProjectDraft, name: "Original" }), id: "original-project", threadId: "original-thread" }
  const other = { ...projectFromDraft({ ...emptyProjectDraft, name: "Other" }), id: "other-project", threadId: "other-thread" }
  useProjects.setState({ projects: [project, other], items: [], activeId: project.id, ready: true, loadError: null })
  useDailyWork.setState({ ready: true, error: null, selectedSourceIds: [], selectedTaskId: undefined, contextProjectId: project.id })
  useFriday.setState({ threads: [{ id: "original-thread", title: "Original", messages: [] }, { id: "other-thread", title: "Other", messages: [] }], activeThreadId: "original-thread", activeModelId: "primary", orb: "idle", utteranceOwner: null })
  mocks.invoke.mockImplementation(async (command: string) => command === "workspace_snapshot" ? { version: 1, projects: [project, other], items: [], activeId: project.id, places: [], collections: [], captures: [], routines: [], resumes: [] } : null)
  return { useFriday, sendChatMessage, cancelActiveExecution, acceptRunEvent, useProjects, useDailyWork }
}

describe("command contract ownership", () => {
  it("binds observers to the actual dispatcher and delivers native events after navigation", async () => {
    const state = await setup(), reply = deferred<AiTurnResult>(), updates: ChatTurnUpdate[] = []
    mocks.execute.mockReturnValue(reply.promise)
    const sent = state.sendChatMessage("Produce the reviewed identity study", false, {
      threadId: "original-thread", projectId: "original-project", providerProfileId: "exact-provider", expectedProjectRoot: "C:/original", sourceIds: [], taskId: undefined,
      onTurnUpdate: update => { if (update.kind === "dispatched") expect(mocks.execute).not.toHaveBeenCalled(); updates.push(update) },
    })
    await vi.waitFor(() => expect(mocks.execute).toHaveBeenCalledOnce())
    const requestId = mocks.execute.mock.calls[0][3].requestId as string
    const owner = { requestId, threadId: "original-thread", projectId: "original-project", providerProfileId: "exact-provider", expectedProjectRoot: "C:/original" }
    expect(updates).toEqual([{ kind: "dispatched", owner }])
    state.useFriday.setState({ activeThreadId: "other-thread" })
    state.useProjects.setState({ activeId: "other-project" })
    state.acceptRunEvent({ run_id: "native-study-run", sequence: 1, timestamp: 1, step: null, status: "queued", detail: { request_id: requestId } })
    state.acceptRunEvent({ run_id: "native-study-run", sequence: 2, timestamp: 2, step: null, status: "completed", detail: { request_id: requestId } })
    reply.resolve(response("native-study-run", "Study written")); await sent
    expect(updates).toEqual([
      { kind: "dispatched", owner }, { kind: "run", owner, runId: "native-study-run", status: "queued" },
      { kind: "run", owner, runId: "native-study-run", status: "completed" }, { kind: "settled", owner, runId: "native-study-run", status: "completed" },
    ])
    expect(state.useFriday.getState().activeThreadId).toBe("other-thread")
  })
  it("does not send or append a chat message when the dispatch receipt cannot be accepted", async () => {
    const state = await setup()
    await expect(state.sendChatMessage("Produce the reviewed identity study", false, {
      threadId: "original-thread", projectId: "original-project", sourceIds: [],
      onTurnUpdate: () => { throw new Error("Receipt storage is unavailable") },
    })).rejects.toThrow("Receipt storage is unavailable")
    expect(mocks.execute).not.toHaveBeenCalled()
    expect(state.useFriday.getState().threads.flatMap(thread => thread.messages)).toEqual([])
    expect(state.useFriday.getState().utteranceOwner).toBeNull()
  })
  it("keeps a rejected native provider turn failed and out of completed work", async () => {
    const state = await setup(), updates: ChatTurnUpdate[] = []
    const diagnostic = "### AI Provider Connection Error\n\nFixture endpoint unavailable. Check Settings."
    mocks.execute.mockImplementation(async (_prompt: string, _history: unknown, _mode: string, context: { requestId: string }) => {
      state.acceptRunEvent({ run_id: "provider-failed-run", sequence: 1, timestamp: 1, step: null, status: "queued", detail: { request_id: context.requestId } })
      state.acceptRunEvent({ run_id: "provider-failed-run", sequence: 2, timestamp: 2, step: null, status: "failed", detail: { error: diagnostic } })
      throw new Error(diagnostic)
    })
    await state.sendChatMessage("Explain the current design choices", false, {
      threadId: "original-thread", projectId: "original-project", sourceIds: [], onTurnUpdate: update => updates.push(update),
    })
    const current = state.useFriday.getState()
    expect(current.utterance.plan[0].status).toBe("failed")
    expect(current.utterance.doing).toBeNull()
    expect(current.orb).toBe("idle")
    expect(current.utterance.result?.show).toContain(diagnostic)
    expect(updates.at(-1)).toMatchObject({ kind: "settled", runId: "provider-failed-run", status: "failed", error: diagnostic })
    const message = current.threads[0].messages.at(-1)
    expect(message).toMatchObject({ runId: "provider-failed-run", projectId: "original-project", role: "assistant" })
    expect(message?.show).toContain(diagnostic)
    const { commandResults } = await import("../src/lib/command-center")
    expect(commandResults([{ id: "provider-failed-run", request_id: null, thread_id: "original-thread", project_id: "original-project",
      provider_profile_id: "primary", utterance: "Explain the current design choices", status: "failed", created_at: 1, updated_at: 2 }], current.threads, [])).toEqual([])
    expect(mocks.speak).not.toHaveBeenCalled()
  })
  it("settles cancellation under the original observer even when a late result claims completion", async () => {
    const state = await setup(), reply = deferred<AiTurnResult>(), updates: ChatTurnUpdate[] = []
    mocks.execute.mockReturnValue(reply.promise)
    const sent = state.sendChatMessage("Produce the reviewed identity study", false, { threadId: "original-thread", projectId: "original-project", sourceIds: [], onTurnUpdate: update => updates.push(update) })
    await vi.waitFor(() => expect(mocks.execute).toHaveBeenCalledOnce())
    await state.cancelActiveExecution()
    reply.resolve(response("late-study-run", "Study written")); await sent
    expect(updates.at(-1)).toMatchObject({ kind: "settled", owner: { projectId: "original-project", threadId: "original-thread" }, status: "cancelled" })
    expect(updates.filter(update => update.kind === "settled")).toHaveLength(1)
  })
  it("keeps the original observer through a pending confirmation and its later terminal event", async () => {
    const state = await setup(), updates: ChatTurnUpdate[] = []
    mocks.execute.mockResolvedValue({ ...response("reviewed-study-run", "Review these files"), pendingPlan: {
      id: "study-plan", run_id: "reviewed-study-run", heard: "Produce the reviewed identity study", steps: [], current_step_index: 0, tier: "amber", status: "awaiting_confirm", undoable: true,
    } } satisfies AiTurnResult)
    await state.sendChatMessage("Produce the reviewed identity study", false, { threadId: "original-thread", projectId: "original-project", sourceIds: [], onTurnUpdate: update => updates.push(update) })
    const requestId = mocks.execute.mock.calls[0][3].requestId as string
    expect(updates.at(-1)).toMatchObject({ kind: "settled", runId: "reviewed-study-run", status: "awaiting_confirmation" })
    state.acceptRunEvent({ run_id: "reviewed-study-run", sequence: 1, timestamp: 1, step: null, status: "completed", detail: { request_id: requestId } })
    expect(updates.at(-1)).toMatchObject({ kind: "run", runId: "reviewed-study-run", status: "completed" })
  })
  it.each(["cancelActiveExecution", "killSwitch"] as const)("settles a pending confirmation immediately when %s is requested", async stop => {
    const state = await setup(), updates: ChatTurnUpdate[] = [], nativeStop = deferred<null>()
    mocks.execute.mockResolvedValue({ ...response("waiting-study-run", "Review these files"), pendingPlan: {
      id: "waiting-study-plan", run_id: "waiting-study-run", heard: "Produce the reviewed identity study", steps: [], current_step_index: 0, tier: "amber", status: "awaiting_confirm", undoable: true,
    } } satisfies AiTurnResult)
    await state.sendChatMessage("Produce the reviewed identity study", false, { threadId: "original-thread", projectId: "original-project", sourceIds: [], onTurnUpdate: update => updates.push(update) })
    const requestId = mocks.execute.mock.calls[0][3].requestId as string
    const originalInvoke = mocks.invoke.getMockImplementation()!
    mocks.invoke.mockImplementation((command: string, ...args: unknown[]) => ["cancel_request", "cancel_run", "stop_all"].includes(command) ? nativeStop.promise : originalInvoke(command, ...args))
    const stopping = stop === "killSwitch" ? state.useFriday.getState().killSwitch() : state.cancelActiveExecution()
    expect(updates.filter(update => update.kind === "settled").map(update => update.status)).toEqual(["awaiting_confirmation", "cancelled"])
    expect(updates.at(-1)).toMatchObject({ kind: "settled", runId: "waiting-study-run", owner: { requestId, projectId: "original-project", threadId: "original-thread" }, status: "cancelled" })
    state.acceptRunEvent({ run_id: "waiting-study-run", sequence: 1, timestamp: 1, step: null, status: "completed", detail: { request_id: requestId } })
    nativeStop.resolve(null)
    await stopping
    expect(updates.filter(update => update.kind === "settled").map(update => update.status)).toEqual(["awaiting_confirmation", "cancelled"])
    expect(state.useFriday.getState().orb).toBe("idle")
  })
  it.each([false, true])("cancels native request identity before a run is announced (recovery: %s)", async recovery => {
    const state = await setup(); const reply = deferred<AiTurnResult>(); mocks.execute.mockReturnValue(reply.promise)
    const sent = state.sendChatMessage("Finish the original outline", false, { threadId: "original-thread", projectId: "original-project", sourceIds: [], taskId: undefined,
      ...(recovery ? { nativeRecovery: { runId: "old-run", expectedFingerprint: "a".repeat(64) } } : {}) })
    await vi.waitFor(() => expect(mocks.execute).toHaveBeenCalledOnce())
    const requestId = mocks.execute.mock.calls[0][3].requestId as string
    await state.cancelActiveExecution()
    expect(mocks.invoke).toHaveBeenCalledWith("cancel_request", { requestId })
    expect(mocks.execute.mock.calls[0][3].signal.aborted).toBe(true)
    state.acceptRunEvent({ run_id: "late-announced-run", sequence: 1, timestamp: 1, step: null, status: "queued", detail: { request_id: requestId } })
    expect(mocks.invoke).toHaveBeenCalledWith("cancel_run", { runId: "late-announced-run" })
    reply.resolve(response("late-announced-run", "Cancelled reply")); await sent
    expect(state.useFriday.getState().threads.flatMap(thread => thread.messages).some(message => message.role === "assistant")).toBe(false)
    expect(state.useFriday.getState().utterance.result).toBeNull()
  })
  it("settles a completed request in its original scope after the selected conversation changes", async () => {
    const state = await setup(); const reply = deferred<AiTurnResult>(); mocks.execute.mockReturnValue(reply.promise)
    const sent = state.sendChatMessage("Finish the original outline", false, { threadId: "original-thread", projectId: "original-project", sourceIds: [], taskId: undefined })
    await vi.waitFor(() => expect(mocks.execute).toHaveBeenCalledOnce())
    state.useFriday.setState({ activeThreadId: "other-thread" }); state.useDailyWork.setState({ contextProjectId: "other-project" })
    reply.resolve(response("original-run", "Original outline saved")); await sent
    const current = state.useFriday.getState()
    expect(current.activeThreadId).toBe("other-thread")
    expect(current.orb).toBe("idle"); expect(current.utterance.doing).toBeNull()
    expect(current.utteranceOwner).toMatchObject({ threadId: "original-thread", projectId: "original-project", runId: "original-run", messageId: "msg-original-run-assistant" })
    expect(current.threads.find(thread => thread.id === "other-thread")?.messages).toEqual([])
    expect(current.threads.find(thread => thread.id === "original-thread")?.messages.at(-1)?.show).toBe("Original outline saved")
    expect(mocks.speak).not.toHaveBeenCalled()
  })
  it("does not let a late old result replace a newer instruction contract", async () => {
    const state = await setup(); const old = deferred<AiTurnResult>(), fresh = deferred<AiTurnResult>()
    mocks.execute.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise)
    const first = state.sendChatMessage("Old request", false, { threadId: "original-thread", sourceIds: [] })
    await vi.waitFor(() => expect(mocks.execute).toHaveBeenCalledOnce())
    const second = state.sendChatMessage("New request", false, { threadId: "original-thread", sourceIds: [] })
    await vi.waitFor(() => expect(mocks.execute).toHaveBeenCalledTimes(2))
    old.resolve(response("old-run", "Old result")); await first
    expect(state.useFriday.getState().utterance.heard).toBe("New request")
    expect(state.useFriday.getState().utterance.result).toBeNull()
    fresh.resolve(response("new-run", "New result")); await second
    expect(state.useFriday.getState().utteranceOwner?.runId).toBe("new-run")
    expect(state.useFriday.getState().utterance.result?.show).toBe("New result")
    expect(mocks.speak).toHaveBeenCalledOnce()
  })
  it("captures explicit personal voice scope without inheriting a project's stale context", async () => {
    const state = await setup()
    state.useDailyWork.setState({ selectedSourceIds: ["old-source"], selectedTaskId: "old-task" })
    await state.useFriday.getState().startVoiceCapture({ threadId: "original-thread", projectId: undefined, providerProfileId: "personal-provider", sourceIds: [], taskId: undefined })
    expect(state.useFriday.getState().utteranceOwner).toEqual({ threadId: "original-thread", projectId: undefined, providerProfileId: "personal-provider", sourceIds: [], taskId: undefined,
      expectedProjectRoot: undefined, recordingId: expect.any(String), destination: { kind: "chat" } })
    expect(state.useFriday.getState().orb).toBe("listening")
    state.useFriday.getState().resetUtterance()
    expect(state.useFriday.getState().utteranceOwner).toBeNull()
  })
  it("does not turn a recovered old routine instruction into a routine-launch shortcut", async () => {
    const state = await setup(); mocks.execute.mockResolvedValue(response("fresh-run", "Recovery result"))
    state.useDailyWork.setState({ routines: [{ id: "old-routine", name: "original", steps: [{ kind: "prompt", text: "Original" }], pinned: false, sourceIds: [], updatedAt: new Date().toISOString() }] })
    await state.sendChatMessage("run original", false, { threadId: "original-thread", projectId: "original-project", sourceIds: [], taskId: undefined, nativeRecovery: { runId: "old-run", expectedFingerprint: "a".repeat(64) } })
    expect(mocks.execute).toHaveBeenCalledOnce()
    expect(mocks.execute.mock.calls[0][3].nativeRecovery).toEqual({ runId: "old-run", expectedFingerprint: "a".repeat(64) })
    expect(state.useDailyWork.getState().routineOpen).toBe(false)
  })
})
