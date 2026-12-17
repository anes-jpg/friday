import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { executeAiTurn, type AiTurnResult } from "../src/lib/ai"
import { invokeCommand } from "../src/lib/ipc"
import { flushWorkspaceWrites } from "../src/lib/workspace-native"
import { sendChatMessage, useFriday } from "../src/lib/store"
import { useProjects } from "../src/lib/projects"
import { useDailyWork } from "../src/lib/daily-work"
import { registerBackgroundStop } from "../src/lib/execution-stop"

vi.mock("../src/lib/ai", () => ({
  executeAiTurn: vi.fn(),
  getAiConfig: () => ({ baseUrl: "http://127.0.0.1:11434/v1", model: "fixture", apiKey: "" }),
}))
vi.mock("../src/lib/ipc", async original => ({ ...await original<typeof import("../src/lib/ipc")>(), isDesktop: true, invokeCommand: vi.fn(async () => null) }))
vi.mock("../src/lib/workspace-native", async original => ({ ...await original<typeof import("../src/lib/workspace-native")>(), flushWorkspaceWrites: vi.fn(async () => {}) }))
vi.mock("../src/lib/voice", async original => ({ ...await original<typeof import("../src/lib/voice")>(), speakFriday: vi.fn(), stopFridayVoice: vi.fn() }))

beforeEach(() => {
  vi.clearAllMocks()
  useFriday.setState({ activeThreadId: "stop-a", threads: ["stop-a", "stop-b"].map(id => ({ id, title: id, messages: [] })), orb: "idle" })
  useDailyWork.setState({ selectedSourceIds: [], contextProjectId: undefined, selectedTaskId: undefined })
  vi.spyOn(useProjects.getState(), "hydrate").mockResolvedValue()
  vi.spyOn(useDailyWork.getState(), "hydrate").mockResolvedValue()
})
afterEach(() => vi.restoreAllMocks())

const lateResult: AiTurnResult = { say: "Late reply", show: "Late reply must stay cancelled", emotion: "focused", model: "fixture", tokens: 1, ttftMs: 0, totalMs: 0, toolCalls: [] }

describe("stop everything", () => {
  it("stops background coordinators and reports cancellation failures", async () => {
    const stop = vi.fn(async () => { throw new Error("Workflow stop unavailable") })
    const remove = registerBackgroundStop("Studio test", stop)
    vi.mocked(invokeCommand).mockResolvedValue({ cancelled_runs: 0, paused_automations: 0, cancelled_automations: 0, errors: [] })
    try {
      await useFriday.getState().killSwitch()
      expect(stop).toHaveBeenCalledTimes(1)
      expect(useFriday.getState().utterance.result?.show).toContain("Workflow stop unavailable")
    } finally { remove() }
  })
  it("cancels every pending conversation and sends request IDs even before run IDs arrive", async () => {
    const finish: Array<(result: AiTurnResult) => void> = []
    vi.mocked(executeAiTurn).mockImplementation(() => new Promise(resolve => finish.push(resolve)))
    vi.mocked(invokeCommand).mockResolvedValue({ cancelled_runs: 2, paused_automations: 1, cancelled_automations: 0, stopped_previews: 2, stopped_terminals: 3, errors: [] })
    const first = sendChatMessage("First long request", false, { threadId: "stop-a" })
    const second = sendChatMessage("Second long request", false, { threadId: "stop-b" })
    await vi.waitFor(() => expect(finish).toHaveLength(2))
    expect(vi.mocked(invokeCommand).mock.calls.map(call => call[0])).not.toContain("submit_utterance")
    await useFriday.getState().killSwitch()
    expect(useFriday.getState().utterance.result?.show).toContain("Stopped 2 managed website previews")
    expect(useFriday.getState().utterance.result?.show).toContain("3 interactive terminals")
    finish.forEach(resolve => resolve(lateResult))
    await Promise.all([first, second])
    expect(useFriday.getState().threads.flatMap(thread => thread.messages).filter(message => message.role === "assistant")).toHaveLength(0)
    const stop = vi.mocked(invokeCommand).mock.calls.find(call => call[0] === "stop_all")
    expect(stop?.[1]?.requestIds).toEqual(expect.arrayContaining(vi.mocked(executeAiTurn).mock.calls.map(call => call[3]?.requestId)))
    expect(useFriday.getState().micMuted).toBe(true)
  })

  it("does not submit a request after stop while workspace writes were pending", async () => {
    let release: () => void = () => {}
    vi.mocked(flushWorkspaceWrites).mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    vi.mocked(executeAiTurn).mockResolvedValue(lateResult)
    vi.mocked(invokeCommand).mockResolvedValue({ cancelled_runs: 0, paused_automations: 0, cancelled_automations: 0, errors: [] })
    const send = sendChatMessage("Wait for my saved files")
    await useFriday.getState().killSwitch()
    release(); await send
    expect(executeAiTurn).not.toHaveBeenCalled()
  })

  it("reports a native stop failure instead of claiming schedules are paused", async () => {
    vi.mocked(invokeCommand).mockRejectedValue(new Error("Scheduler storage unavailable"))
    await useFriday.getState().killSwitch()
    expect(useFriday.getState().utterance.result?.show).toContain("Scheduler storage unavailable")
    expect(useFriday.getState().utterance.result?.say).not.toMatch(/automations paused|everything stopped/i)
  })

  it("reports confirmed Harness shutdown from the native stop owner", async () => {
    vi.mocked(invokeCommand).mockResolvedValue({ cancelled_runs: 0, paused_automations: 0, cancelled_automations: 0, harness_stopped: true, errors: [] })
    await useFriday.getState().killSwitch()
    expect(useFriday.getState().utterance.result?.show).toContain("Harness runtime stopped.")
    expect(useFriday.getState().utterance.result?.say).not.toContain("problem")
  })

  it.each([false, undefined])("does not claim Harness shutdown without native confirmation (%s)", async harnessStopped => {
    vi.mocked(invokeCommand).mockResolvedValue({ cancelled_runs: 0, paused_automations: 0, cancelled_automations: 0, harness_stopped: harnessStopped, errors: [] })
    await useFriday.getState().killSwitch()
    expect(useFriday.getState().utterance.result?.show).toContain("Harness runtime stop could not be confirmed.")
    expect(useFriday.getState().utterance.result?.say).toContain("problem")
  })

  it("retains the native Harness cleanup failure in the Stop result", async () => {
    vi.mocked(invokeCommand).mockResolvedValue({ cancelled_runs: 1, paused_automations: 0, cancelled_automations: 0, harness_stopped: false, errors: ["Harness runtime: Could not persist cancellation"] })
    await useFriday.getState().killSwitch()
    expect(useFriday.getState().utterance.result?.show).toContain("Could not persist cancellation")
    expect(useFriday.getState().utterance.result?.say).toContain("problem")
  })

  it("preserves schedules created or reenabled while a stop reply is pending", async () => {
    const original = { id: "existing", name: "Existing", trigger: { type: "cron" as const, expr: "0 9 * * *" }, enabled: true, action: "system.info" }
    useFriday.setState({ automations: [original] })
    let finish: (result: unknown) => void = () => {}
    vi.mocked(invokeCommand).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const stop = useFriday.getState().killSwitch()
    const changed = { ...original, enabled: true, name: "Reenabled after stop" }
    const added = { ...original, id: "new-schedule" }
    useFriday.setState({ automations: [changed, added] })
    finish({ cancelled_runs: 0, paused_automations: 1, cancelled_automations: 0, automations_paused: true, errors: [] })
    await stop
    expect(useFriday.getState().automations).toEqual([changed, added])
  })
})
