import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
// This pure renderer can load during collection, outside per-case setup deadlines.
import "../src/components/chat/ChatWorkSteps"
import type { DshPromptTurn, DshSession, DshStatus } from "../src/lib/dsh-harness"
import type { DshHostAction } from "../src/lib/dsh-host-actions"
import type { HarnessVoiceDestination } from "../src/lib/harness-workspace"
import { inputContext } from "./fixtures/goal-human-input"

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), speak: vi.fn(), context: vi.fn() }))
vi.mock("../src/lib/ipc", async original => ({ ...await original<typeof import("../src/lib/ipc")>(), isDesktop: true, invokeCommand: mocks.invoke }))
vi.mock("../src/lib/store", async original => ({ ...await original<typeof import("../src/lib/store")>(), speakWithNativeVoice: mocks.speak }))

vi.mock("../src/lib/dsh-goal-inputs", async original => ({ ...await original<typeof import("../src/lib/dsh-goal-inputs")>(), loadDshGoalInputContext: mocks.context }))

const destination: HarnessVoiceDestination = { kind: "harness", sessionId: "session-a", sdkSessionId: "sdk-a", projectId: "project-a", root: "C:/original", runtimeId: "runtime-a", runtimeGeneration: "generation-a", sessionKey: JSON.stringify(["session-a", "sdk-a", "project-a", "C:/original", "sdk", "provider-a", "exact-model", null]), providerProfileId: "provider-a", model: "exact-model" }
const session: DshSession = { id: "session-a", sdkSessionId: "sdk-a", projectId: "project-a", root: "C:/original", profile: "sdk", provider: "provider-a", model: "exact-model", name: "Original work", status: "running", createdAt: 1, updatedAt: 1, revision: 1 }
const runtime: DshStatus = { runtimeId: "runtime-a", providerId: "provider-a", model: "exact-model", running: true, initialized: true, profile: "sdk", cwd: "C:/original", pendingRequests: 0, diagnostics: [], eventCount: 0 }
const receipt = { messageId: "message-a", fridayTurnId: "turn-a", runtimeId: "runtime-a" }
const completed: DshPromptTurn = { id: "turn-a", runtimeId: "runtime-a", sdkSessionId: "sdk-a", messageId: "message-a", turn: 7, status: "completed", reason: "completed", response: "The outline is ready. You can review it now.", callIds: [] }
let currentSession: DshSession, currentRuntime: DshStatus, turn: DshPromptTurn, records: DshHostAction[]

function action(id = "action-a", tier: "Amber" | "Red" = "Amber"): DshHostAction {
  return { id, runtimeId: "runtime-a", sessionId: "session-a", sdkSessionId: "sdk-a", callId: `call-${id}`, requestId: `request-${id}`, threadId: "native-thread-a", projectId: "project-a", root: "C:/original", providerProfileId: "provider-a", providerFingerprint: "fixture-route", tool: "fs.write", args: { path: "C:/original/outline.md", text: "Reviewed outline" }, status: "completed", runId: `run-${id}`,
    plan: { id: `plan-${id}`, run_id: `run-${id}`, expires_at: Date.now() + 60_000, heard: "Save the outline", steps: [{ description: "Save the reviewed outline", tier, completed: false }], current_step_index: 0, diff: "-Old outline\n+Reviewed outline", filename: "C:/original/outline.md", tier, status: "awaiting_confirm", result_summary: null, undoable: true, pending_tools: [] },
    result: { receipt_id: `receipt-${id}`, undoable: true, tool_name: "fs.write", output: { saved: true }, duration_ms: 8, tier, allowed: true, args: {} }, error: null, createdAt: 1, updatedAt: 2 }
}

async function native(command: string, args?: Record<string, unknown>): Promise<unknown> {
  if (command === "dsh_session_get") return structuredClone(currentSession)
  if (command === "dsh_status") return structuredClone(currentRuntime)
  if (command === "dsh_session_prompt") return structuredClone(receipt)
  if (command === "dsh_session_turn") return structuredClone(turn)
  if (command === "dsh_host_actions_list") return structuredClone(records)
  if (command === "dsh_host_action_confirm" || command === "dsh_host_action_cancel") {
    const record = records.find(value => value.id === args?.actionId)
    if (!record) throw new Error("No owned native fixture action")
    record.status = command.endsWith("confirm") ? "completed" : "cancelled"
    turn = { ...turn, status: "completed" }
    return structuredClone(record)
  }
  if (command === "dsh_host_action_undo") return "Restored the original outline using its exact receipt."
  if (command === "dsh_stop") return undefined
  throw new Error(`Unexpected Harness voice fixture command: ${command}`)
}

async function setup() {
  const { useFriday } = await import("../src/lib/store")
  const { useHarnessWorkspace } = await import("../src/lib/harness-workspace")
  const controller = await import("../src/lib/harness-voice")
  useFriday.setState({ orb: "idle", voiceRecording: null, activeThreadId: "unrelated-chat", utteranceOwner: null,
    utterance: { heard: "", partial: "", plan: [], doing: null, result: null, awaiting: null } })
  useHarnessWorkspace.setState({ selectedSessionId: "some-other-session", voiceTarget: null, voiceTurn: null })
  return { useFriday, useHarnessWorkspace, ...controller }
}

async function renderVoiceContract() {
  const [{ createElement }, { renderToStaticMarkup }, { QueryClient, QueryClientProvider }, { VoiceContract }] = await Promise.all([
    import("react"), import("react-dom/server"), import("@tanstack/react-query"), import("../src/components/voice/VoiceContract"),
  ])
  const client = new QueryClient()
  // Zustand's SSR hook reads the original snapshot, not its live getState().
  // Supply this render's state and restore both original snapshots afterwards.
  const [{ useFriday }, { useHarnessWorkspace }] = await Promise.all([import("../src/lib/store"), import("../src/lib/harness-workspace")])
  const fridaySnapshot = useFriday.getInitialState(), harnessSnapshot = useHarnessWorkspace.getInitialState()
  const fridayInitial = { utterance: fridaySnapshot.utterance, utteranceOwner: fridaySnapshot.utteranceOwner, orb: fridaySnapshot.orb, activeThreadId: fridaySnapshot.activeThreadId }
  const fridayCurrent = useFriday.getState(), harnessInitial = { ...harnessSnapshot }
  Object.assign(fridaySnapshot, { utterance: fridayCurrent.utterance, utteranceOwner: fridayCurrent.utteranceOwner, orb: fridayCurrent.orb, activeThreadId: fridayCurrent.activeThreadId })
  Object.assign(harnessSnapshot, useHarnessWorkspace.getState())
  try { return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(VoiceContract))) }
  finally { Object.assign(fridaySnapshot, fridayInitial); Object.assign(harnessSnapshot, harnessInitial); client.clear() }
}

beforeEach(async () => {
  vi.clearAllMocks()
  mocks.context.mockImplementation((saved: DshSession, connected: DshStatus) => Promise.resolve(inputContext("independent", saved, connected)))
  const values = new Map<string, string>()
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) }
  vi.stubGlobal("localStorage", storage)
  vi.stubGlobal("sessionStorage", storage)
  vi.stubGlobal("window", { dispatchEvent: vi.fn() })
  currentSession = structuredClone(session); currentRuntime = structuredClone(runtime)
  turn = structuredClone(completed); records = []
  mocks.invoke.mockImplementation(native)
  // Storage-dependent production modules still load after each case's fixture globals.
  await Promise.all([
    import("react"), import("react-dom/server"), import("@tanstack/react-query"), import("../src/components/voice/VoiceContract"),
  ])
})
afterEach(() => vi.unstubAllGlobals())

describe("Harness voice request ownership", () => {
  it("submits to the captured folder/runtime and completes without a mounted panel", async () => {
    const state = await setup()
    expect(await state.sendHarnessVoiceInstruction("Finish the original outline", destination)).toBe(true)
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_session_prompt", { sessionId: "session-a", projectId: "project-a", text: "Finish the original outline", expectedRuntimeId: "runtime-a" })
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_session_turn", { sessionId: "session-a", projectId: "project-a", runtimeId: "runtime-a", turnId: "turn-a" })
    expect(state.useFriday.getState().utteranceOwner).toMatchObject({ threadId: null, destination })
    expect(state.useFriday.getState().utteranceOwner).not.toHaveProperty("messageId")
    expect(Object.isFrozen(state.useFriday.getState().utteranceOwner)).toBe(true)
    expect(state.useFriday.getState().utterance.result?.show).toBe(completed.response)
    expect(mocks.speak).toHaveBeenCalledWith(completed.response)
    expect(state.useHarnessWorkspace.getState().selectedSessionId).toBe("some-other-session")
  })

  it.each(["root", "provider", "model", "sdkSessionId"] as const)("rejects a changed saved %s before submission", async field => {
    const state = await setup()
    currentSession = { ...currentSession, [field]: "changed" }
    expect(await state.sendHarnessVoiceInstruction("Original request", destination)).toBe(false)
    expect(mocks.invoke.mock.calls.some(call => call[0] === "dsh_session_prompt")).toBe(false)
  })

  it("rejects a replacement runtime and never retries against it", async () => {
    const state = await setup()
    currentRuntime.runtimeId = "replacement-runtime"
    expect(await state.sendHarnessVoiceInstruction("Original request", destination)).toBe(false)
    expect(mocks.invoke.mock.calls.some(call => call[0] === "dsh_session_prompt")).toBe(false)
  })

  it.each(["id", "runtimeId", "sdkSessionId", "messageId"] as const)("does not speak another prompt's %s completion", async field => {
    const state = await setup()
    turn = { ...turn, [field]: "unrelated", response: "This belongs to somebody else." }
    expect(await state.sendHarnessVoiceInstruction("Original request", destination)).toBe(false)
    expect(mocks.speak).not.toHaveBeenCalledWith("This belongs to somebody else.")
    expect(state.useFriday.getState().utterance.result?.show).toContain("different prompt")
  })

  it("includes only actions whose exact call ids belong to the captured prompt", async () => {
    const state = await setup()
    const owned = action(), other = action("unrelated")
    records = [owned, other]; turn.callIds = [owned.callId]
    await state.sendHarnessVoiceInstruction("Save my outline", destination)
    expect(state.useHarnessWorkspace.getState().voiceTurn?.actions.map(record => record.id)).toEqual([owned.id])
  })

  it("keeps a late reply out of a newer visible conversation and speech", async () => {
    const state = await setup()
    let release!: (value: DshPromptTurn) => void
    mocks.invoke.mockImplementation((command: string, args?: Record<string, unknown>) => command === "dsh_session_turn" ? new Promise<DshPromptTurn>(resolve => { release = resolve }) : native(command, args))
    const pending = state.sendHarnessVoiceInstruction("Original request", destination)
    await vi.waitFor(() => expect(release).toBeTypeOf("function"))
    state.useFriday.setState({ utteranceOwner: { threadId: "new-chat", requestId: "new-request" }, utterance: { heard: "New instruction", partial: "", plan: [], doing: null, awaiting: null, result: null } })
    release(completed); await pending
    expect(state.useFriday.getState().utterance.heard).toBe("New instruction")
    expect(state.useFriday.getState().utterance.result).toBeNull()
    expect(mocks.speak).not.toHaveBeenCalled()
  })

  it("refuses an overlapping instruction and stops only its captured runtime generation", async () => {
    const state = await setup()
    let release!: (value: DshPromptTurn) => void
    mocks.invoke.mockImplementation((command: string, args?: Record<string, unknown>) => command === "dsh_session_turn" ? new Promise<DshPromptTurn>(resolve => { release = resolve }) : native(command, args))
    const pending = state.sendHarnessVoiceInstruction("Original request", destination)
    await vi.waitFor(() => expect(release).toBeTypeOf("function"))
    const owner = state.useFriday.getState().utteranceOwner!
    await expect(state.sendHarnessVoiceInstruction("Second request", destination)).rejects.toThrow("still working")
    await state.cancelHarnessVoiceInstruction(owner)
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_stop", { runtimeId: "runtime-a" })
    release(completed)
    expect(await pending).toBe(false)
    expect(mocks.speak).not.toHaveBeenCalled()
  })

  it("requires explicit confirm for a Red action, then approves the exact native plan", async () => {
    const state = await setup()
    const reviewed = { ...action("red-action", "Red"), status: "awaiting_review", result: null }
    records = [reviewed]; turn = { ...turn, status: "running", callIds: [reviewed.callId] }
    const pending = state.sendHarnessVoiceInstruction("Save my outline", destination)
    await vi.waitFor(() => expect(state.useFriday.getState().utterance.awaiting?.tier).toBe("red"))
    await expect(state.sendHarnessVoiceInstruction("Go ahead", destination)).rejects.toThrow("explicit confirm")
    expect(mocks.invoke.mock.calls.some(call => call[0] === "dsh_host_action_confirm")).toBe(false)
    expect(await state.sendHarnessVoiceInstruction("Confirm.", destination)).toBe(true)
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_host_action_confirm", { sessionId: "session-a", projectId: "project-a", runtimeId: "runtime-a", actionId: reviewed.id, planId: reviewed.plan!.id, explicitRed: true })
    await pending
  })

  it.each(["plan", "diff", "arguments"] as const)("requires fresh review when the pending %s changed before spoken approval", async change => {
    const state = await setup()
    const reviewed = { ...action(), status: "awaiting_review", result: null }
    records = [reviewed]; turn = { ...turn, status: "running", callIds: [reviewed.callId] }
    const pending = state.sendHarnessVoiceInstruction("Save my outline", destination)
    await vi.waitFor(() => expect(state.useFriday.getState().utterance.awaiting).not.toBeNull())
    const owner = state.useFriday.getState().utteranceOwner!
    records = [{ ...reviewed,
      args: change === "arguments" ? { path: "C:/original/other.md", text: "Different work" } : reviewed.args,
      plan: reviewed.plan ? { ...reviewed.plan, ...(change === "plan" ? { id: "replacement-plan" } : change === "diff" ? { diff: "-Original\n+Unreviewed replacement" } : {}) } : null,
    }]
    const approval = await state.sendHarnessVoiceInstruction("Go ahead", destination).then(() => null, (failure: unknown) => failure)
    await state.cancelHarnessVoiceInstruction(owner); await pending
    expect(approval).toBeInstanceOf(Error)
    expect(String(approval)).toContain("preview changed")
    expect(mocks.invoke.mock.calls.some(call => call[0] === "dsh_host_action_confirm")).toBe(false)
  })

  it("requires a published action preview and serializes repeated spoken approvals", async () => {
    const state = await setup()
    const reviewed = { ...action(), status: "awaiting_review", result: null }
    records = [reviewed]; turn = { ...turn, status: "running", callIds: [reviewed.callId] }
    const pending = state.sendHarnessVoiceInstruction("Save my outline", destination)
    await vi.waitFor(() => expect(state.useFriday.getState().utterance.awaiting).not.toBeNull())
    let release!: () => void
    let held = false
    mocks.invoke.mockImplementation((command: string, args?: Record<string, unknown>) => {
      if (command === "dsh_host_action_confirm" && !held) {
        held = true
        return new Promise<unknown>((resolve, reject) => { release = () => { void native(command, args).then(resolve, reject) } })
      }
      return native(command, args)
    })
    const first = state.sendHarnessVoiceInstruction("Go ahead", destination)
    await vi.waitFor(() => expect(release).toBeTypeOf("function"))
    const duplicate = state.sendHarnessVoiceInstruction("Go ahead", destination)
    release()
    const outcomes = await Promise.allSettled([first, duplicate]); await pending
    expect(outcomes[0].status).toBe("fulfilled")
    expect(outcomes[1]).toMatchObject({ status: "rejected", reason: expect.objectContaining({ message: expect.stringContaining("already being reviewed") }) })
    expect(mocks.invoke.mock.calls.filter(call => call[0] === "dsh_host_action_confirm")).toHaveLength(1)
  })

  it("refuses approval before the native pending action has been published in the contract", async () => {
    const state = await setup()
    const reviewed = { ...action(), status: "awaiting_review", result: null }
    records = [reviewed]; turn = { ...turn, status: "running", callIds: [reviewed.callId] }
    let release!: (value: DshPromptTurn) => void
    mocks.invoke.mockImplementation((command: string, args?: Record<string, unknown>) => command === "dsh_session_turn" ? new Promise<DshPromptTurn>(resolve => { release = resolve }) : native(command, args))
    const pending = state.sendHarnessVoiceInstruction("Save my outline", destination)
    await vi.waitFor(() => expect(release).toBeTypeOf("function"))
    const owner = state.useFriday.getState().utteranceOwner!
    try {
      await expect(state.sendHarnessVoiceInstruction("Go ahead", destination)).rejects.toThrow("exact action preview")
      expect(mocks.invoke.mock.calls.some(call => call[0] === "dsh_host_action_confirm")).toBe(false)
    } finally { await state.cancelHarnessVoiceInstruction(owner); release(turn); await pending }
  })

  it.each(["native", "displayed", "owner", "destination"] as const)("rejects an approval when the %s snapshot changes during revalidation", async change => {
    const state = await setup()
    const reviewed = { ...action(), status: "awaiting_review", result: null }
    records = [reviewed]; turn = { ...turn, status: "running", callIds: [reviewed.callId] }
    const pending = state.sendHarnessVoiceInstruction("Save my outline", destination)
    await vi.waitFor(() => expect(state.useFriday.getState().utterance.awaiting).not.toBeNull())
    const owner = state.useFriday.getState().utteranceOwner!
    let release!: (value: DshSession) => void
    mocks.invoke.mockImplementation((command: string, args?: Record<string, unknown>) => command === "dsh_session_get" ? new Promise<DshSession>(resolve => { release = resolve }) : native(command, args))
    const approval = state.sendHarnessVoiceInstruction("Go ahead", destination)
    await vi.waitFor(() => expect(release).toBeTypeOf("function"))
    const changedAction = { ...reviewed, args: { path: "C:/original/unreviewed.md", text: "Different work" } }
    const voiceTurn = state.useHarnessWorkspace.getState().voiceTurn!
    if (change === "native") records = [changedAction]
    else if (change === "displayed") state.useHarnessWorkspace.setState({ voiceTurn: { ...voiceTurn, actions: [changedAction] } })
    else if (change === "owner") state.useFriday.setState({ utteranceOwner: { ...owner, requestId: "unrelated-request" } })
    else state.useHarnessWorkspace.setState({ voiceTurn: { ...voiceTurn, destination: { ...destination, runtimeId: "replacement-runtime" } } })
    release(currentSession)
    try {
      await expect(approval).rejects.toThrow(change === "owner" ? "instruction changed" : "preview changed")
      expect(mocks.invoke.mock.calls.some(call => call[0] === "dsh_host_action_confirm")).toBe(false)
    } finally {
      mocks.invoke.mockImplementation(native)
      await state.cancelHarnessVoiceInstruction(owner)
      await pending
    }
  })

  it("bounds mirrored preview payloads and requires session review when the complete preview cannot fit", async () => {
    const state = await setup()
    const reviewed = { ...action(), status: "awaiting_review", result: null, args: { path: "C:/original/outline.md", text: "x".repeat(30_000) } }
    records = [reviewed]; turn = { ...turn, status: "running", callIds: [reviewed.callId] }
    const pending = state.sendHarnessVoiceInstruction("Save my outline", destination)
    await vi.waitFor(() => expect(state.useFriday.getState().utterance.awaiting).not.toBeNull())
    const owner = state.useFriday.getState().utteranceOwner!
    try {
      const preview = state.useFriday.getState().utterance.awaiting!
      expect(preview.preview.length).toBeLessThanOrEqual(24_000)
      expect(preview.voiceApprovalAvailable).toBe(false)
      expect(preview.preview).toContain("Voice approval is unavailable")
      await expect(state.sendHarnessVoiceInstruction("Go ahead", destination)).rejects.toThrow("exact action preview")
      expect(mocks.invoke.mock.calls.some(call => call[0] === "dsh_host_action_confirm")).toBe(false)
    } finally { await state.cancelHarnessVoiceInstruction(owner); await pending }
  })

  it("keeps several pending action previews available to the mirrored Notch without allowing blanket approval", async () => {
    const state = await setup()
    const first = { ...action("first"), status: "awaiting_review", result: null }
    const second = { ...action("second", "Red"), status: "awaiting_review", result: null, args: { path: "C:/original/second.md", text: "Second change" } }
    records = [first, second]; turn = { ...turn, status: "running", callIds: records.map(record => record.callId) }
    const pending = state.sendHarnessVoiceInstruction("Save both outlines", destination)
    await vi.waitFor(() => expect(state.useFriday.getState().utterance.awaiting).not.toBeNull())
    const owner = state.useFriday.getState().utteranceOwner!
    try {
      expect(state.useFriday.getState().utterance.awaiting).toMatchObject({ tier: "red", voiceApprovalAvailable: false })
      expect(state.useFriday.getState().utterance.doing).toBeNull()
      await expect(state.sendHarnessVoiceInstruction("Confirm", destination)).rejects.toThrow("exact action preview")
      expect(mocks.invoke.mock.calls.some(call => call[0] === "dsh_host_action_confirm")).toBe(false)
    } finally { await state.cancelHarnessVoiceInstruction(owner); await pending }
    state.useHarnessWorkspace.setState({ voiceTurn: null })
    const html = await renderVoiceContract()
    expect(html).toContain("C:/original/outline.md")
    expect(html).toContain("C:/original/second.md")
    expect(html).toContain("choose the exact action")
  })

  it("shows the exact pending change and keeps the contract expanded during review", async () => {
    const state = await setup()
    const reviewed = { ...action("red-action", "Red"), status: "awaiting_review", result: null }
    records = [reviewed]; turn = { ...turn, status: "running", callIds: [reviewed.callId] }
    const pending = state.sendHarnessVoiceInstruction("Save my outline", destination)
    await vi.waitFor(() => expect(state.useFriday.getState().utterance.awaiting).not.toBeNull())
    let html = ""
    try { html = await renderVoiceContract() }
    finally { await state.cancelHarnessVoiceInstruction(state.useFriday.getState().utteranceOwner!); await pending }
    expect(html).toContain('<details class="voice-contract" open=""')
    expect(html).toContain("-Old outline\n+Reviewed outline")
    expect(html).toContain("C:/original/outline.md")
    expect(html).toContain("Say confirm")
  })

  it("shows the escaped exact preview in a mirrored Notch without a local Harness workspace", async () => {
    const state = await setup()
    const reviewed = { ...action("red-action", "Red"), status: "awaiting_review", result: null, args: { path: "C:/original/outline.md", text: "<script>untrusted()</script>" } }
    records = [reviewed]; turn = { ...turn, status: "running", callIds: [reviewed.callId] }
    const pending = state.sendHarnessVoiceInstruction("Save my outline", destination)
    await vi.waitFor(() => expect(state.useFriday.getState().utterance.awaiting).not.toBeNull())
    expect(state.useFriday.getState().utterance.awaiting?.preview).toContain("-Old outline\n+Reviewed outline")
    await state.cancelHarnessVoiceInstruction(state.useFriday.getState().utteranceOwner!); await pending
    state.useHarnessWorkspace.setState({ voiceTurn: null })
    const html = await renderVoiceContract()
    expect(html).toContain('<details class="voice-contract" open=""')
    expect(html).toContain("Exact Harness action preview")
    expect(html).toContain("-Old outline\n+Reviewed outline")
    expect(html).toContain("C:/original/outline.md")
    expect(html).toContain("Say confirm")
    expect(html).toContain("&lt;script&gt;untrusted()&lt;/script&gt;")
    expect(html).not.toContain("<script>")
  })

  it.each(["workspace", "mirrored notch"])("keeps detailed Harness results on the %s and escapes response markup", async surface => {
    const state = await setup()
    turn.response = "Saved the outline.\nC:/original/outline.md\n<script>untrusted()</script>"
    await state.sendHarnessVoiceInstruction("Save my outline", destination)
    if (surface === "mirrored notch") state.useHarnessWorkspace.setState({ voiceTurn: null })
    const html = await renderVoiceContract()
    expect(html).toContain('<details class="voice-contract" open=""')
    expect(html).toContain("Harness result details")
    expect(html).toContain("C:/original/outline.md")
    expect(html).toContain("&lt;script&gt;untrusted()&lt;/script&gt;")
    expect(html).not.toContain("<script>")
  })

  it("uses the exact reversible receipt and removes its undo affordance only after native confirmation", async () => {
    const state = await setup()
    const owned = action(); records = [owned]; turn.callIds = [owned.callId]
    await state.sendHarnessVoiceInstruction("Save my outline", destination)
    const owner = state.useFriday.getState().utteranceOwner!
    currentRuntime = { ...currentRuntime, running: false, runtimeId: null }
    expect(await state.undoHarnessVoiceAction(owner, owned.id, owned.result!.receipt_id!)).toContain("Restored")
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_host_action_undo", { sessionId: "session-a", projectId: "project-a", actionId: owned.id, receiptId: owned.result!.receipt_id })
    expect(state.useHarnessWorkspace.getState().voiceTurn?.actions[0].result?.undoable).toBe(false)
  })

  it("does not treat failed or interrupted turns as successful response steps", async () => {
    const state = await setup()
    for (const status of ["failed", "interrupted"] as const) {
      turn = { ...completed, status, response: "" }
      expect(await state.sendHarnessVoiceInstruction("Original request", destination)).toBe(false)
      expect(state.useFriday.getState().utterance.plan.at(-1)?.status).toBe(status === "failed" ? "failed" : "skipped")
    }
  })
})

describe("Harness spoken response channel", () => {
  it("limits speech to two prose sentences while keeping code, links and file paths on screen", async () => {
    const { harnessSpokenResponse } = await setup()
    expect(harnessSpokenResponse("Finished the outline. It is ready to review. Here is a third sentence.")).toBe("Finished the outline. It is ready to review.")
    const spoken = harnessSpokenResponse("```ts\nsecretCode()\n```\nOpen C:\\private\\outline.md. Visit https://example.com/private. Your result is ready.")
    expect(spoken).not.toMatch(/secretCode|private|https|C:|\\/)
    expect(spoken.length).toBeGreaterThan(0)
  })
})
