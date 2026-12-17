import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { HarnessContextReceiptView } from "../src/components/memory/WorkContextInspector"
import { getHarnessWorkContextReceipts } from "../src/lib/work-context"
import { harnessWorkContextReceiptSchema, type HarnessWorkContextReceipt } from "../src/lib/work-context-contract"

const mocks = vi.hoisted(() => ({ desktop: true, invoke: vi.fn() }))
vi.mock("../src/lib/ipc", () => ({ get isDesktop() { return mocks.desktop }, invokeCommand: mocks.invoke }))
vi.mock("../src/lib/store", () => ({ useFriday: { getState: () => ({}) } }))
vi.mock("../src/lib/projects", () => ({ useProjects: { getState: () => ({}) } }))
vi.mock("../src/lib/daily-work", () => ({ useDailyWork: { getState: () => ({}) } }))
vi.mock("../src/lib/workbench", () => ({ useWorkbench: { getState: () => ({}) } }))

const scope = { projectId: "launch", expectedProjectRoot: "C:\\Work\\Launch" }
function receipt(changes: Partial<HarnessWorkContextReceipt> = {}): HarnessWorkContextReceipt {
  return {
    requestId: "01934000-0000-7000-8000-000000000001", sessionId: "saved-session", sdkSessionId: "sdk-session",
    runtimeId: "old-runtime", runtimeGeneration: "saved-generation", memberBindingId: null, rootSdkSessionId: null,
    threadId: "harness-saved-session", projectId: scope.projectId, expectedProjectRoot: scope.expectedProjectRoot,
    providerFingerprint: "a".repeat(64), turn: 2, step: 3, policyRevision: 4, fingerprint: "b".repeat(64),
    delivery: "submitted", contextEventSeq: 5, requestEventSeq: 8,
    included: [{ nodeId: "note:decision", fingerprint: "c".repeat(64), bytes: 20, protected: true, compacted: false }],
    usedBytes: 120, budgetBytes: 4096, createdAt: 1_797_000_000_000, updatedAt: 1_797_000_000_100,
    ...changes,
  }
}
beforeEach(() => { mocks.desktop = true; mocks.invoke.mockReset(); mocks.invoke.mockResolvedValue([receipt()]) })

describe("Harness provenance-only context history", () => {
  it("reads the captured scope and exact optional session after the runtime has stopped", async () => {
    const captured = { ...scope }
    const promise = getHarnessWorkContextReceipts(captured, "saved-session", 1000)
    captured.projectId = "changed"; captured.expectedProjectRoot = "C:\\Other"
    expect(await promise).toEqual([receipt()])
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith("dsh_context_receipts", { scope, sessionId: "saved-session", limit: 12 })
  })
  it("keeps browser previews separate and never invents native history", async () => {
    mocks.desktop = false
    expect(await getHarnessWorkContextReceipts(scope)).toEqual([])
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
  it("rejects foreign folders, moved roots, other sessions, duplicate IDs and excessive returned rows", async () => {
    for (const rows of [
      [receipt({ projectId: "other" })], [receipt({ expectedProjectRoot: "C:\\Moved" })],
      [receipt({ sessionId: "another-session" })], [receipt(), receipt()],
      [receipt(), receipt({ requestId: "01934000-0000-7000-8000-000000000002" })],
    ]) {
      mocks.invoke.mockResolvedValueOnce(rows)
      await expect(getHarnessWorkContextReceipts(scope, "saved-session", 1)).rejects.toThrow()
    }
  })
  it("does not leak unexpected packet, prompt or source content from native data", async () => {
    for (const changed of [
      { ...receipt(), text: "private packet" }, { ...receipt(), query: "private prompt" },
      { ...receipt(), included: [{ ...receipt().included[0], content: "private source" }] },
    ]) {
      mocks.invoke.mockResolvedValueOnce([changed])
      await expect(getHarnessWorkContextReceipts(scope)).rejects.toThrow()
    }
  })
  it("requires later model-attempt evidence for submitted state and valid source accounting", () => {
    for (const changed of [
      receipt({ contextEventSeq: null }), receipt({ requestEventSeq: 5 }),
      receipt({ delivery: "prepared" }), receipt({ delivery: "uncertain" }), receipt({ usedBytes: 19 }),
      receipt({ usedBytes: 5000 }), receipt({ memberBindingId: "member", rootSdkSessionId: null }),
      receipt({ included: [{ ...receipt().included[0], compacted: true }] }),
    ]) expect(harnessWorkContextReceiptSchema.safeParse(changed).success).toBe(false)
    expect(harnessWorkContextReceiptSchema.safeParse(receipt({ delivery: "prepared", contextEventSeq: null, requestEventSeq: null })).success).toBe(true)
    expect(harnessWorkContextReceiptSchema.safeParse(receipt({ delivery: "uncertain", contextEventSeq: null, requestEventSeq: null })).success).toBe(true)
  })
  it("bounds command arguments and propagates a missing or unreadable native journal", async () => {
    await expect(getHarnessWorkContextReceipts(scope, "\u0000foreign")).rejects.toThrow()
    await expect(getHarnessWorkContextReceipts(scope, null, 1.5)).rejects.toThrow()
    await expect(getHarnessWorkContextReceipts({ projectId: null, expectedProjectRoot: "C:\\Borrowed" })).rejects.toThrow()
    expect(mocks.invoke).not.toHaveBeenCalled()
    mocks.invoke.mockRejectedValueOnce(new Error("Retained provenance is unreadable"))
    await expect(getHarnessWorkContextReceipts(scope, null, 0)).rejects.toThrow("unreadable")
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith("dsh_context_receipts", { scope, sessionId: null, limit: 1 })
  })
  it("shows truthful delivery labels, recorded frames and keyboard disclosure controls", () => {
    const submitted = renderToStaticMarkup(<HarnessContextReceiptView receipt={receipt()} />)
    expect(submitted).toContain("Submitted to model attempt")
    expect(submitted).toContain("Turn 2, step 3")
    expect(submitted).toContain("Source &amp; delivery details")
    expect(submitted).toContain('aria-expanded="false"')
    expect(submitted).not.toContain("private packet")
    const prepared = renderToStaticMarkup(<HarnessContextReceiptView receipt={receipt({ delivery: "prepared", contextEventSeq: null, requestEventSeq: null })} />)
    expect(prepared).toContain("Prepared · no submission receipt")
    expect(prepared).not.toContain("Submitted to model attempt")
    const uncertain = renderToStaticMarkup(<HarnessContextReceiptView receipt={receipt({ delivery: "uncertain", contextEventSeq: null, requestEventSeq: null })} />)
    expect(uncertain).toContain("Submission uncertain")
  })
})
