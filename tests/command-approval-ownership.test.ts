import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AiTurnResult } from "../src/lib/ai"
import type { PendingPlanBackend, Utterance } from "../src/lib/types"

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), confirm: vi.fn(), execute: vi.fn(), speak: vi.fn(), stop: vi.fn() }))
vi.mock("../src/lib/ipc", async importOriginal => ({
  ...await importOriginal<typeof import("../src/lib/ipc")>(), isDesktop: true, invokeCommand: mocks.invoke,
  getActiveThread: async () => null, setActiveThread: async () => true,
}))
vi.mock("../src/lib/ai", async importOriginal => ({ ...await importOriginal<typeof import("../src/lib/ai")>(), executeAiTurn: mocks.execute }))
vi.mock("../src/lib/voice", async importOriginal => ({ ...await importOriginal<typeof import("../src/lib/voice")>(), speakFriday: mocks.speak, stopFridayVoice: mocks.stop }))
vi.mock("../src/lib/phrasebank", async importOriginal => ({ ...await importOriginal<typeof import("../src/lib/phrasebank")>(), playInstantAcousticCue: vi.fn() }))

const instruction = "Finish the original document"
const finalSummary = "The remaining document was saved in its original project."
function plan(overrides: Partial<PendingPlanBackend> = {}): PendingPlanBackend {
  return {
    id: "original-plan", run_id: "recovery-child", heard: instruction,
    steps: [{ description: "Save the remaining document", tier: "Red", completed: false }],
    current_step_index: 0, tier: "Red", status: "awaiting_confirm", undoable: false,
    diff: "--- original\n+++ remaining\n-old\n+new", ...overrides,
  }
}
function response(pendingPlan: PendingPlanBackend | null = null): AiTurnResult {
  return { runId: "recovery-child", say: pendingPlan ? "Review the remaining file change." : finalSummary,
    show: pendingPlan?.diff || finalSummary, emotion: "focused", model: "fixture", tokens: 0,
    ttftMs: 0, totalMs: 0, toolCalls: [], pendingPlan }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
function otherContract(): Utterance {
  return { heard: "Other instruction", partial: "", plan: [{ id: "other-step", label: "Other work", tier: "green", status: "done" }],
    doing: null, awaiting: null, result: { say: "Other result", show: "Other result", delivery: { emotion: "focused", pace: 1, energy: .6, pause_before_ms: 0, emphasis: [] } } }
}

beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks()
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined, removeItem: () => undefined })
  vi.stubGlobal("window", { dispatchEvent: vi.fn() })
  mocks.speak.mockImplementation(async (_text: string, options: { onStart?: () => void; onEnd?: () => void }) => { options.onStart?.(); options.onEnd?.() })
})
afterEach(() => vi.unstubAllGlobals())

async function setup() {
  const [{ useFriday, sendChatMessage }, { useProjects, projectFromDraft, emptyProjectDraft }, { useDailyWork }] = await Promise.all([
    import("../src/lib/store"), import("../src/lib/projects"), import("../src/lib/daily-work"),
  ])
  const projects = [
    { ...projectFromDraft({ ...emptyProjectDraft, name: "Original" }), id: "original-project", threadId: "original-thread" },
    { ...projectFromDraft({ ...emptyProjectDraft, name: "Other" }), id: "other-project", threadId: "other-thread" },
  ]
  useProjects.setState({ projects, items: [], activeId: "original-project", ready: true, loadError: null })
  useDailyWork.setState({ ready: true, error: null, selectedSourceIds: [], selectedTaskId: undefined, contextProjectId: "original-project" })
  useFriday.setState({ activeThreadId: "original-thread", threads: [{ id: "original-thread", title: "Original", messages: [] }, { id: "other-thread", title: "Other", messages: [] }],
    activeModelId: "primary", orb: "idle", utteranceOwner: null })
  mocks.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
    if (command === "confirm_plan") return mocks.confirm(args)
    if (command === "workspace_snapshot") return { version: 1, projects, items: [], activeId: "original-project", places: [], collections: [], captures: [], routines: [], resumes: [] }
    if (command === "get_thread_tool_history") return []
    return null
  })
  mocks.execute.mockResolvedValue(response(plan()))
  await sendChatMessage(instruction, false, { threadId: "original-thread", projectId: "original-project", providerProfileId: "original-provider", sourceIds: [], taskId: undefined,
    nativeRecovery: { runId: "interrupted-run", expectedFingerprint: "a".repeat(64) } })
  const owner = structuredClone(useFriday.getState().utteranceOwner)
  expect(owner).toMatchObject({ threadId: "original-thread", projectId: "original-project", providerProfileId: "original-provider", runId: "recovery-child", messageId: "msg-recovery-child-assistant" })
  return { useFriday, sendChatMessage, owner }
}

describe("approved command contract ownership", () => {
  it("keeps Heard, Plan and the owning result after the same visible recovery approval finishes", async () => {
    const state = await setup()
    mocks.confirm.mockResolvedValue(plan({ status: "done", result_summary: finalSummary, undoable: true,
      steps: [{ description: "Save the remaining document", tier: "Red", completed: true }], current_step_index: 1 }))
    await state.useFriday.getState().confirmPendingPlan("original-plan")
    const current = state.useFriday.getState()
    expect(current.utteranceOwner).toEqual(state.owner)
    expect(current.utterance.heard).toBe(instruction)
    expect(current.utterance.plan).toEqual([expect.objectContaining({ label: "Save the remaining document", tier: "red", status: "done" })])
    expect(current.utterance.doing).toBeNull(); expect(current.utterance.awaiting).toBeNull(); expect(current.orb).toBe("idle")
    expect(current.utterance.result?.show).toContain(finalSummary)
    expect(current.threads[0].messages.at(-1)?.show).toContain(finalSummary)
    expect(current.threads[0].messages.at(-1)?.pendingPlan).toBeNull()
  })

  it("keeps the original contract and requires the next returned approval", async () => {
    const state = await setup()
    const next = plan({ id: "next-plan", diff: "Review the second distinct file change.",
      steps: [{ description: "Save the second document", tier: "Red", completed: false }] })
    mocks.confirm.mockResolvedValue(next)
    await state.useFriday.getState().confirmPendingPlan("original-plan")
    const current = state.useFriday.getState()
    expect(current.utteranceOwner).toEqual(state.owner)
    expect(current.utterance.heard).toBe(instruction)
    expect(current.utterance.doing).toBeNull(); expect(current.orb).toBe("idle")
    expect(current.utterance.awaiting?.tier).toBe("red")
    expect(current.utterance.plan).toEqual([expect.objectContaining({ label: "Save the second document", tier: "red", status: "waiting" })])
    expect(current.utterance.result?.show).toContain(next.diff)
    expect(current.threads[0].messages.at(-1)?.pendingPlan?.id).toBe("next-plan")
  })

  it("updates the original saved result without replacing an off-thread visible contract", async () => {
    const state = await setup(), reply = deferred<PendingPlanBackend>()
    mocks.confirm.mockReturnValue(reply.promise)
    const approved = state.useFriday.getState().confirmPendingPlan("original-plan")
    await vi.waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())
    const visible = otherContract(), owner = { threadId: "other-thread", projectId: "other-project", requestId: "other-request", messageId: "other-message" }
    state.useFriday.setState({ activeThreadId: "other-thread", utterance: visible, utteranceOwner: owner, orb: "idle" })
    reply.resolve(plan({ status: "done", result_summary: finalSummary })); await approved
    const current = state.useFriday.getState()
    expect(current.activeThreadId).toBe("other-thread"); expect(current.utteranceOwner).toEqual(owner)
    expect(current.utterance).toEqual(visible); expect(current.orb).toBe("idle")
    expect(current.threads[0].messages.at(-1)?.show).toContain(finalSummary)
    expect(current.threads[1].messages).toEqual([])
  })

  it("cannot clear a newer request when an older approval settles in the same conversation", async () => {
    const state = await setup(), approval = deferred<PendingPlanBackend>(), fresh = deferred<AiTurnResult>()
    mocks.confirm.mockReturnValue(approval.promise)
    const approved = state.useFriday.getState().confirmPendingPlan("original-plan")
    await vi.waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())
    mocks.execute.mockReturnValue(fresh.promise)
    const sent = state.sendChatMessage("A newer instruction", false, { threadId: "original-thread", projectId: "original-project", sourceIds: [], taskId: undefined })
    await vi.waitFor(() => expect(mocks.execute).toHaveBeenCalledTimes(2))
    const owner = structuredClone(state.useFriday.getState().utteranceOwner)
    approval.resolve(plan({ status: "done", result_summary: finalSummary })); await approved
    expect(state.useFriday.getState().utteranceOwner).toEqual(owner)
    expect(state.useFriday.getState().utterance.heard).toBe("A newer instruction")
    expect(state.useFriday.getState().utterance.result).toBeNull(); expect(state.useFriday.getState().orb).toBe("thinking")
    expect(state.useFriday.getState().threads[0].messages.find(message => message.runId === "recovery-child")?.show).toContain(finalSummary)
    fresh.resolve({ ...response(), runId: "new-run", say: "New result", show: "New result" }); await sent
    expect(state.useFriday.getState().utteranceOwner?.runId).toBe("new-run")
  })

  it("retains the owning instruction and exposes a confirmation error", async () => {
    const state = await setup()
    mocks.confirm.mockRejectedValue(new Error("Receipt changed before confirmation"))
    await state.useFriday.getState().confirmPendingPlan("original-plan")
    const current = state.useFriday.getState()
    expect(current.utteranceOwner).toEqual(state.owner); expect(current.utterance.heard).toBe(instruction)
    expect(current.utterance.doing).toBeNull(); expect(current.orb).toBe("idle")
    expect(`${current.utterance.result?.say} ${current.utterance.result?.show}`).toContain("Receipt changed before confirmation")
  })

  it("does not borrow a newer request's contract when an older plan is explicitly confirmed", async () => {
    const state = await setup(), fresh = deferred<AiTurnResult>()
    mocks.execute.mockReturnValue(fresh.promise)
    const sent = state.sendChatMessage("A newer instruction", false, { threadId: "original-thread", projectId: "original-project", sourceIds: [], taskId: undefined })
    await vi.waitFor(() => expect(mocks.execute).toHaveBeenCalledTimes(2))
    const owner = structuredClone(state.useFriday.getState().utteranceOwner)
    mocks.confirm.mockResolvedValue(plan({ status: "done", result_summary: finalSummary }))
    await state.useFriday.getState().confirmPendingPlan("original-plan")
    const current = state.useFriday.getState()
    expect(current.utteranceOwner).toEqual(owner); expect(current.utterance.heard).toBe("A newer instruction")
    expect(current.utterance.result).toBeNull(); expect(current.orb).toBe("thinking")
    expect(current.threads[0].messages.find(message => message.runId === "recovery-child")?.show).toContain(finalSummary)
    fresh.resolve({ ...response(), runId: "new-run", say: "New result", show: "New result" }); await sent
  })

  it("cancels an explicitly selected old plan without erasing a newer visible request", async () => {
    const state = await setup(), fresh = deferred<AiTurnResult>()
    mocks.execute.mockReturnValue(fresh.promise)
    const sent = state.sendChatMessage("A newer instruction", false, { threadId: "original-thread", projectId: "original-project", sourceIds: [], taskId: undefined })
    await vi.waitFor(() => expect(mocks.execute).toHaveBeenCalledTimes(2))
    const owner = structuredClone(state.useFriday.getState().utteranceOwner)
    state.useFriday.getState().cancelPendingPlan("original-plan")
    const current = state.useFriday.getState()
    expect(current.utteranceOwner).toEqual(owner); expect(current.utterance.heard).toBe("A newer instruction")
    expect(current.utterance.result).toBeNull(); expect(current.orb).toBe("thinking")
    expect(mocks.invoke).toHaveBeenCalledWith("cancel_plan", { planId: "original-plan" })
    expect(current.threads[0].messages.find(message => message.runId === "recovery-child")?.pendingPlan).toBeNull()
    fresh.resolve({ ...response(), runId: "new-run", say: "New result", show: "New result" }); await sent
  })

  it("retains the current plan's owner and Heard while requesting native cancellation", async () => {
    const state = await setup()
    state.useFriday.getState().cancelPendingPlan("original-plan")
    const current = state.useFriday.getState()
    expect(current.utteranceOwner).toEqual(state.owner); expect(current.utterance.heard).toBe(instruction)
    expect(current.utterance.doing).toBeNull(); expect(current.utterance.awaiting).toBeNull()
    expect(current.utterance.result?.say).toMatch(/cancel.*request|request.*cancel/i)
    expect(current.utterance.result?.show).not.toMatch(/(?:file|write|change).*(?:undone|reverted|restored)/i)
    expect(mocks.invoke).toHaveBeenCalledWith("cancel_plan", { planId: "original-plan" })
    expect(current.threads[0].messages.at(-1)?.pendingPlan).toBeNull()
  })
})
