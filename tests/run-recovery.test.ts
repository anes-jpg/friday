import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const native = vi.hoisted(() => ({ invoke: vi.fn(), desktop: true }))
vi.mock("../src/lib/ipc", () => ({ get isDesktop() { return native.desktop }, invokeCommand: native.invoke }))

const progress = () => ({
  run: { id: "original-run", request_id: "old-request", thread_id: "original-thread", project_id: "original-project", provider_profile_id: "original-provider", utterance: "Finish the document", status: "interrupted", created_at: 1, updated_at: 2 },
  actions: [{ id: "action-one", tool: "fs.write", args: { path: "draft.txt", content: "Saved" }, tier: "Amber", status: "interrupted", outcome: null, reconcileRequired: true, startedAt: 1, verification: { state: "matches_after", message: "Current bytes match the receipt", receiptId: "receipt-one", path: "C:/original/draft.txt" } }],
  events: [], fingerprint: "a".repeat(64), canContinue: false, blockedReason: "Check the recorded action", continuationRunId: null,
})
beforeEach(() => {
  vi.resetModules(); native.invoke.mockReset(); native.desktop = true
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined })
})
afterEach(() => vi.unstubAllGlobals())

describe("recovery command boundaries", () => {
  it("reads the exact saved run and validates the recovery response", async () => {
    native.invoke.mockResolvedValue(progress())
    const { inspectRunRecovery } = await import("../src/lib/run-recovery")
    expect((await inspectRunRecovery("original-run")).run.thread_id).toBe("original-thread")
    expect(native.invoke).toHaveBeenCalledWith("inspect_run_recovery", { runId: "original-run" })
    native.invoke.mockResolvedValue({ ...progress(), fingerprint: "invalid" })
    await expect(inspectRunRecovery("original-run")).rejects.toThrow()
  })
  it("reconciles only an action from the displayed run with its displayed fingerprint", async () => {
    const { reconcileRunAction, runRecoverySchema } = await import("../src/lib/run-recovery")
    const captured = runRecoverySchema.parse(progress())
    await expect(reconcileRunAction(captured, "foreign-action")).rejects.toThrow("does not belong")
    expect(native.invoke).not.toHaveBeenCalled()
    native.invoke.mockResolvedValue({ ...progress(), canContinue: true, blockedReason: null })
    await reconcileRunAction(captured, "action-one")
    expect(native.invoke).toHaveBeenCalledWith("reconcile_run_action", { runId: "original-run", actionId: "action-one", expectedFingerprint: "a".repeat(64) })
  })
  it("keeps before-state wording distinct from proof that an action never happened", async () => {
    const { recoveryVerificationLabel } = await import("../src/lib/run-recovery")
    expect(recoveryVerificationLabel("matches_before")).toBe("Matches state before action")
    expect(recoveryVerificationLabel("unknown")).toBe("Outcome uncertain")
  })
  it("routes a fresh continuation through the existing turn parser without submitting the old instruction", async () => {
    native.invoke.mockResolvedValue({ run_id: "fresh-run", say: "Finished. https://example.com", show: "Saved remaining work", tool_calls: [], tokens: 0 })
    const { executeAiTurn } = await import("../src/lib/ai")
    const result = await executeAiTurn("run old routine", [], "command", { requestId: "fresh-request", nativeRecovery: { runId: "original-run", expectedFingerprint: "a".repeat(64) } })
    expect(native.invoke).toHaveBeenCalledOnce()
    expect(native.invoke).toHaveBeenCalledWith("continue_recovered_run", { runId: "original-run", expectedFingerprint: "a".repeat(64), requestId: "fresh-request" })
    expect(result.runId).toBe("fresh-run")
    expect(result.say).not.toContain("https://")
  })
  it.each(["stale progress", "missing run identity", "empty result"])("does not fall back to HTTP or replay after %s", async reason => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch)
    if (reason === "stale progress") native.invoke.mockRejectedValue(new Error("Progress changed"))
    else if (reason === "missing run identity") native.invoke.mockResolvedValue({ say: "Incomplete response", show: "Unknown" })
    else native.invoke.mockResolvedValue({ run_id: "fresh-run", say: "", show: "" })
    const { executeAiTurn } = await import("../src/lib/ai")
    await expect(executeAiTurn("Finish the document", [], "command", { requestId: "fresh", nativeRecovery: { runId: "old", expectedFingerprint: "a".repeat(64) } })).rejects.toThrow()
    expect(native.invoke).toHaveBeenCalledOnce(); expect(fetch).not.toHaveBeenCalled()
  })
  it("explains the native boundary in a browser without invoking a simulated recovery", async () => {
    native.desktop = false
    const { inspectRunRecovery } = await import("../src/lib/run-recovery")
    const { executeAiTurn } = await import("../src/lib/ai")
    await expect(inspectRunRecovery("old")).rejects.toThrow("Windows app")
    await expect(executeAiTurn("Finish", [], "command", { nativeRecovery: { runId: "old", expectedFingerprint: "a".repeat(64) } })).rejects.toThrow("Windows app")
    expect(native.invoke).not.toHaveBeenCalled()
  })
})
