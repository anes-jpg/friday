import { beforeEach, describe, expect, it, vi } from "vitest"
import type { DshSession, DshStatus } from "../src/lib/dsh-harness"
import type { DshHostAction } from "../src/lib/dsh-host-actions"

const mocks = vi.hoisted(() => ({ desktop: true, invoke: vi.fn() }))
vi.mock("../src/lib/ipc", () => ({ get isDesktop() { return mocks.desktop }, invokeCommand: mocks.invoke }))
import { canConfirmDshHostAction, canMutateDshHostAction, cancelDshHostAction, confirmDshHostAction, dshHostActionBelongsTo, dshHostUndoReceipt, getDshHostActions, getDshHostOfficePreview, undoDshHostAction } from "../src/lib/dsh-host-actions"

const session: DshSession = { id: "session", sdkSessionId: "sdk-session", projectId: "project", root: "C:/work/project", profile: "sdk", provider: "provider", model: "exact-model", name: "Work", status: "running", createdAt: 1, updatedAt: 1, revision: 1 }
const runtime: DshStatus = { runtimeId: "runtime", running: true, initialized: true, profile: "sdk", providerId: "provider", model: "exact-model", cwd: session.root, pendingRequests: 0, diagnostics: [], eventCount: 0 }
function action(overrides: Partial<DshHostAction> = {}): DshHostAction {
  return { id: "action", runtimeId: "runtime", sessionId: session.id, sdkSessionId: session.sdkSessionId, callId: "call", requestId: "request", threadId: "thread", projectId: session.projectId, root: session.root || "", providerProfileId: "provider", providerFingerprint: "fingerprint", tool: "fs.write", args: { path: "C:/work/project/note.md", text: "New text" }, status: "awaiting_review", runId: "run", plan: { id: "plan", run_id: "run", expires_at: null, heard: "Update the note", steps: [{ description: "Write the reviewed text", tier: "Amber", completed: false }], current_step_index: 0, diff: "-Old\n+New", filename: "C:/work/project/note.md", tier: "Amber", status: "awaiting_confirm", result_summary: null, undoable: true, pending_tools: [] }, result: null, error: null, createdAt: 1, updatedAt: 2, ...overrides }
}
function completed(): DshHostAction {
  return action({ status: "completed", result: { receipt_id: "exact-receipt", undoable: true, tool_name: "fs.write", output: { changed: true }, duration_ms: 30, tier: "Amber", allowed: true, args: { path: "C:/work/project/note.md" } } })
}
beforeEach(() => { vi.clearAllMocks(); mocks.desktop = true; mocks.invoke.mockResolvedValue(undefined) })

describe("native Harness action contracts", () => {
  const bindingId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
  const childAction = () => action({ memberBindingId: bindingId, rootSdkSessionId: session.sdkSessionId, sdkSessionId: "child-actor", threadId: `harness-member-${bindingId}` })
  it("admits child review through its captured root while preserving legacy root history", async () => {
    expect(dshHostActionBelongsTo(action(), session)).toBe(true)
    expect(dshHostActionBelongsTo(action({ memberBindingId: null, rootSdkSessionId: null }), session)).toBe(true)
    expect(dshHostActionBelongsTo(childAction(), session)).toBe(true)
    expect(canConfirmDshHostAction(childAction(), session, runtime, "")).toBe(true)
    mocks.invoke.mockResolvedValue([action(), childAction()])
    expect(await getDshHostActions(session)).toHaveLength(2)
  })
  it("refuses partial child identity, root masquerading, malformed binding and wrong thread", () => {
    for (const patch of [{ rootSdkSessionId: undefined }, { memberBindingId: null }, { memberBindingId: "not-uuid" }, { rootSdkSessionId: "foreign-root" }, { sdkSessionId: session.sdkSessionId }, { sdkSessionId: "" }, { threadId: "harness-native-root" }, { projectId: "foreign" }]) expect(dshHostActionBelongsTo({ ...childAction(), ...patch }, session)).toBe(false)
  })
  it("refuses substituted child actor, binding, call, request and owner in mutation replies", async () => {
    for (const patch of [{ sdkSessionId: "sibling" }, { memberBindingId: "bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee", threadId: "harness-member-bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee" }, { callId: "other" }, { requestId: "other" }, { root: "C:/foreign" }, { providerFingerprint: "other" }]) {
      mocks.invoke.mockResolvedValue({ ...childAction(), status: "running", ...patch })
      await expect(confirmDshHostAction(childAction(), session, runtime, "")).rejects.toThrow(/another request/)
      await expect(cancelDshHostAction(childAction(), session, runtime)).rejects.toThrow(/another request/)
    }
  })
  it("captures child identity and owner before delayed confirmation and cancellation", async () => {
    for (const mutate of [confirmDshHostAction, cancelDshHostAction]) {
      let resolve: (value: DshHostAction) => void = () => {}
      mocks.invoke.mockImplementation(() => new Promise(yes => { resolve = yes }))
      const original = childAction(), capturedSession = { ...session }, expected = structuredClone(original)
      const pending = mutate(original, capturedSession, runtime, "")
      original.sdkSessionId = "sibling"; original.callId = "changed"; capturedSession.sdkSessionId = "foreign"
      resolve({ ...expected, status: "running" })
      expect((await pending).sdkSessionId).toBe("child-actor")
    }
  })
  it("loads saved history offline using only exact session/project identity", async () => {
    const value = [completed()]
    mocks.invoke.mockResolvedValue(value)
    expect(await getDshHostActions(session)).toEqual(value)
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_host_actions_list", { sessionId: "session", projectId: "project" })
  })
  it("rejects history from another folder or SDK owner", async () => {
    for (const foreign of [action({ projectId: null }), action({ sessionId: "other" }), action({ sdkSessionId: "other-sdk" })]) {
      mocks.invoke.mockResolvedValue([foreign])
      await expect(getDshHostActions(session)).rejects.toThrow(/another session/)
    }
  })
  it("does not invent a browser-preview history or mutation result", async () => {
    mocks.desktop = false
    await expect(getDshHostActions(session)).rejects.toThrow(/Windows app/)
    await expect(undoDshHostAction(completed(), session)).rejects.toThrow(/Windows app/)
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
  it("requires the exact live action runtime, profile, model and selected owner", () => {
    const value = action()
    expect(canMutateDshHostAction(value, session, runtime)).toBe(true)
    for (const mismatch of [undefined, { ...runtime, runtimeId: "other" }, { ...runtime, model: "other" }, { ...runtime, providerId: "other" }, { ...runtime, profile: "other" }, { ...runtime, initialized: false }, { ...runtime, running: false }]) expect(canMutateDshHostAction(value, session, mismatch)).toBe(false)
    expect(canMutateDshHostAction(value, { ...session, status: "archived" }, runtime)).toBe(false)
    expect(canMutateDshHostAction(value, { ...session, projectId: null }, runtime)).toBe(false)
  })
  it("sends the exact native Amber plan ID without granting an opaque SDK permission", async () => {
    const value = action()
    mocks.invoke.mockResolvedValue(action({ status: "running" }))
    await confirmDshHostAction(value, session, runtime, "")
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_host_action_confirm", { runtimeId: "runtime", sessionId: "session", projectId: "project", actionId: "action", planId: "plan", explicitRed: false })
  })
  it("requires literal typed confirm for Red and sets explicitRed only for that native tier", async () => {
    const value = action()
    if (!value.plan) throw new Error("Fixture plan missing")
    value.plan.tier = "Red"
    for (const text of ["", "yes", "go ahead", "CONFIRM"]) {
      expect(canConfirmDshHostAction(value, session, runtime, text)).toBe(false)
      await expect(confirmDshHostAction(value, session, runtime, text)).rejects.toThrow(/typing confirm/)
    }
    expect(mocks.invoke).not.toHaveBeenCalled()
    mocks.invoke.mockResolvedValue({ ...value, status: "running" })
    await confirmDshHostAction(value, session, runtime, "confirm")
    expect(mocks.invoke.mock.calls[0][1]).toMatchObject({ actionId: "action", planId: "plan", explicitRed: true })
  })
  it("cannot confirm expired, non-review, mismatched-run or missing plans", () => {
    const value = action()
    if (!value.plan) throw new Error("Fixture plan missing")
    expect(canConfirmDshHostAction(value, session, runtime, "", 100)).toBe(true)
    expect(canConfirmDshHostAction({ ...value, plan: { ...value.plan, expires_at: 99 } }, session, runtime, "", 100)).toBe(false)
    expect(canConfirmDshHostAction({ ...value, plan: { ...value.plan, run_id: "different" } }, session, runtime, "")).toBe(false)
    expect(canConfirmDshHostAction({ ...value, plan: { ...value.plan, status: "done" } }, session, runtime, "")).toBe(false)
    expect(canConfirmDshHostAction({ ...value, status: "running" }, session, runtime, "")).toBe(false)
    expect(canConfirmDshHostAction({ ...value, plan: null }, session, runtime, "")).toBe(false)
  })
  it("cancels an exact live action but never a terminal or offline action", async () => {
    mocks.invoke.mockResolvedValue(action({ status: "cancelled" }))
    await cancelDshHostAction(action(), session, runtime)
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_host_action_cancel", { runtimeId: "runtime", sessionId: "session", projectId: "project", actionId: "action" })
    await expect(cancelDshHostAction(completed(), session, runtime)).rejects.toThrow(/before cancelling/)
    await expect(cancelDshHostAction(action(), session, undefined)).rejects.toThrow(/before cancelling/)
  })
  it("undoes only the native exact reversible receipt even while runtime is offline", async () => {
    mocks.invoke.mockResolvedValue("Restored the original note.")
    expect(await undoDshHostAction(completed(), session)).toBe("Restored the original note.")
    expect(mocks.invoke).toHaveBeenCalledWith("dsh_host_action_undo", { sessionId: "session", projectId: "project", actionId: "action", receiptId: "exact-receipt" })
  })
  it("never infers undo from a plan, output text, denial or nonterminal result", async () => {
    const value = completed()
    if (!value.result) throw new Error("Fixture result missing")
    for (const invalid of [action(), { ...value, result: { ...value.result, receipt_id: null } }, { ...value, result: { ...value.result, allowed: false } }, { ...value, result: { ...value.result, undoable: false } }, { ...value, status: "running" }]) {
      expect(dshHostUndoReceipt(invalid)).toBeNull()
      await expect(undoDshHostAction(invalid, session)).rejects.toThrow(/no native reversible receipt/)
    }
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
  it("refuses another action's mutation reply instead of painting success", async () => {
    mocks.invoke.mockResolvedValue(action({ id: "other-action" }))
    await expect(confirmDshHostAction(action(), session, runtime, "")).rejects.toThrow(/another request/)
    mocks.invoke.mockResolvedValue(action({ runtimeId: "other-runtime" }))
    await expect(cancelDshHostAction(action(), session, runtime)).rejects.toThrow(/another request/)
  })
  it("surfaces native errors and requires a real undo acknowledgement", async () => {
    mocks.invoke.mockRejectedValue(new Error("Receipt inverse is stale"))
    await expect(undoDshHostAction(completed(), session)).rejects.toThrow("Receipt inverse is stale")
    mocks.invoke.mockResolvedValue("")
    await expect(undoDshHostAction(completed(), session)).rejects.toThrow(/no confirmation/)
  })
  it("requests a saved Office preview using only its exact host action and owner, never a caller path", async () => {
    const text = "Reviewed output"
    const bytes = new TextEncoder().encode(text)
    const sha256 = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.buffer))].map(byte => byte.toString(16).padStart(2, "0")).join("")
    mocks.invoke.mockResolvedValue({ mediaType: "text/plain", base64: btoa(text), bytes: bytes.length, sha256, destination: "C:/work/reviewed.txt", stage: "published" })
    const content = await getDshHostOfficePreview(action({ id: "host-action", tool: "office.convert" }), session)
    expect(content.text).toBe(text)
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith("dsh_office_preview", { sessionId: "session", projectId: "project", actionId: "host-action" })
  })
  it("refuses foreign, browser and non-Office preview reads", async () => {
    await expect(getDshHostOfficePreview(action({ tool: "office.convert", projectId: "foreign" }), session)).rejects.toThrow(/another Harness/)
    await expect(getDshHostOfficePreview(action(), session)).rejects.toThrow(/does not own an Office/)
    mocks.desktop = false
    await expect(getDshHostOfficePreview(action({ tool: "office.render" }), session)).rejects.toThrow(/Windows app/)
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
  it("surfaces preview native errors and validates untrusted IPC before displaying it", async () => {
    const value = action({ tool: "office.recalculate" })
    mocks.invoke.mockRejectedValueOnce(new Error("The saved receipt is unavailable"))
    await expect(getDshHostOfficePreview(value, session)).rejects.toThrow(/receipt is unavailable/)
    mocks.invoke.mockResolvedValue({ mediaType: "text/html", base64: btoa("unsafe") })
    await expect(getDshHostOfficePreview(value, session)).rejects.toThrow(/unsupported media/)
  })
})
