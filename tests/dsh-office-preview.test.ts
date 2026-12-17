import { describe, expect, it, vi } from "vitest"
import type { DshSession, DshStatus } from "../src/lib/dsh-harness"
import type { DshHostAction, DshOfficePreview } from "../src/lib/dsh-host-actions"
import { createDshOfficePreviewGate, decodeDshOfficePreview, DSH_OFFICE_PREVIEW_MAX_BYTES, dshOfficePreviewOwner } from "../src/lib/dsh-office-preview"

async function snapshot(value: string | number[] = "Reviewed text", mediaType = "text/plain"): Promise<DshOfficePreview> {
  const data = typeof value === "string" ? new TextEncoder().encode(value) : new Uint8Array(value)
  const sha256 = [...new Uint8Array(await crypto.subtle.digest("SHA-256", data.buffer))].map(byte => byte.toString(16).padStart(2, "0")).join("")
  return { mediaType, base64: btoa(Array.from(data, byte => String.fromCharCode(byte)).join("")), bytes: data.length, sha256, destination: "C:/work/result.txt", stage: "prepared" }
}

describe("reviewed Office snapshot validation", () => {
  it("decodes exact UTF-8 text and retains literal markup as text", async () => {
    const value = await snapshot('<script>alert("hi")</script> · مرحبا')
    const decoded = await decodeDshOfficePreview(value)
    expect(decoded.snapshot).toEqual(value)
    expect(decoded.kind).toBe("text")
    expect(decoded.text).toBe('<script>alert("hi")</script> · مرحبا')
  })
  it.each(["prepared", "published", "undone"] as const)("retains the exact %s stage without implying current disk state", async stage => {
    const value = { ...await snapshot(), stage }
    expect((await decodeDshOfficePreview(value)).snapshot.stage).toBe(stage)
  })
  it("validates PDF and PNG signatures and returns only their bounded bytes", async () => {
    expect((await decodeDshOfficePreview(await snapshot("%PDF-1.7\nReviewed output", "application/pdf"))).kind).toBe("pdf")
    const png = await decodeDshOfficePreview(await snapshot([137, 80, 78, 71, 13, 10, 26, 10, 0], "image/png"))
    expect(png.kind).toBe("png")
    expect([...png.data]).toEqual([137, 80, 78, 71, 13, 10, 26, 10, 0])
    expect(png.text).toBeNull()
  })
  it.each([
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "application/vnd.oasis.opendocument.text",
    "application/vnd.oasis.opendocument.spreadsheet",
    "application/vnd.oasis.opendocument.presentation",
  ])("retains %s as an unsupported inline binary", async mediaType => {
    const content = await decodeDshOfficePreview(await snapshot([80, 75, 3, 4, 0], mediaType))
    expect(content.kind).toBe("binary")
    expect(content.text).toBeNull()
  })
  it("renders CSV as safe text and supports an exact empty text snapshot", async () => {
    expect((await decodeDshOfficePreview(await snapshot("name,value\na,1", "text/csv"))).text).toBe("name,value\na,1")
    expect((await decodeDshOfficePreview(await snapshot(""))).data.length).toBe(0)
  })
  it.each([undefined, null, [], "snapshot", 12])("rejects a malformed response %#", async value => {
    await expect(decodeDshOfficePreview(value)).rejects.toThrow(/no saved snapshot/)
  })
  it.each(["text/html", "image/svg+xml", "application/octet-stream", "image/jpeg"])("refuses active or unrecognized media %s", async mediaType => {
    await expect(decodeDshOfficePreview({ ...await snapshot(), mediaType })).rejects.toThrow(/unsupported media/)
  })
  it.each([-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, DSH_OFFICE_PREVIEW_MAX_BYTES + 1])("rejects invalid byte bound %s before decoding", async bytes => {
    const value = await snapshot()
    const decode = vi.spyOn(globalThis, "atob")
    try {
      await expect(decodeDshOfficePreview({ ...value, bytes })).rejects.toThrow(/16 MiB/)
      expect(decode).not.toHaveBeenCalled()
    } finally { decode.mockRestore() }
  })
  it("rejects oversized encoded data before decoding or hashing it", async () => {
    const value = await snapshot()
    const decode = vi.spyOn(globalThis, "atob")
    try {
      await expect(decodeDshOfficePreview({ ...value, base64: "A".repeat(Math.ceil(DSH_OFFICE_PREVIEW_MAX_BYTES / 3) * 4 + 4) })).rejects.toThrow(/bounded base64/)
      expect(decode).not.toHaveBeenCalled()
    } finally { decode.mockRestore() }
  })
  it.each(["%%%%", "AA=A", "Zg", "Zh==", "Zg===", "Z g="])("rejects malformed or noncanonical base64 %s", async base64 => {
    await expect(decodeDshOfficePreview({ ...await snapshot("f"), base64 })).rejects.toThrow(/base64|encoded size/)
  })
  it("rejects a decoded-size mismatch and invalid UTF-8", async () => {
    await expect(decodeDshOfficePreview({ ...await snapshot("f"), bytes: 2 })).rejects.toThrow(/encoded size/)
    await expect(decodeDshOfficePreview(await snapshot([0xc3, 0x28]))).rejects.toThrow(/UTF-8/)
  })
  it.each(["application/pdf", "image/png", "application/vnd.oasis.opendocument.text"])("rejects content with a false %s signature", async mediaType => {
    await expect(decodeDshOfficePreview(await snapshot("This is text", mediaType))).rejects.toThrow(/match their media/)
  })
  it("verifies the full saved hash instead of trusting a correctly shaped hash", async () => {
    const value = await snapshot()
    await expect(decodeDshOfficePreview({ ...value, sha256: "a".repeat(64) })).rejects.toThrow(/exact saved SHA-256/)
    await expect(decodeDshOfficePreview({ ...value, sha256: value.sha256.slice(1) })).rejects.toThrow(/snapshot evidence/)
  })
  it.each([{ destination: "" }, { destination: "x".repeat(4097) }, { stage: "current-file" }, { stage: { toString: () => "prepared" } }])("requires exact snapshot evidence %#", async invalid => {
    await expect(decodeDshOfficePreview({ ...await snapshot(), ...invalid })).rejects.toThrow(/snapshot evidence/)
  })
})

function deferred<T>() {
  let resolve: (value: T) => void = () => { throw new Error("Promise not initialized") }
  let reject: (error: Error) => void = () => { throw new Error("Promise not initialized") }
  const promise = new Promise<T>((finish, fail) => { resolve = finish; reject = fail })
  return { promise, resolve, reject }
}

describe("Office preview request ownership", () => {
  it("ignores a late first response after the newer explicit request completed", async () => {
    const gate = createDshOfficePreviewGate(), first = deferred<string>(), second = deferred<string>(), accepted: string[] = []
    const old = gate.begin("owner"), pendingOld = first.promise.then(value => { if (gate.accepts(old)) accepted.push(value) })
    const current = gate.begin("owner"), pendingCurrent = second.promise.then(value => { if (gate.accepts(current)) accepted.push(value) })
    second.resolve("new snapshot"); await pendingCurrent
    first.resolve("old snapshot"); await pendingOld
    expect(accepted).toEqual(["new snapshot"])
  })
  it("ignores late errors and responses after switching away and back", async () => {
    const gate = createDshOfficePreviewGate(), first = deferred<string>(), accepted: string[] = []
    const request = gate.begin("owner-a")
    const pending = first.promise.catch(error => { if (gate.accepts(request)) accepted.push(String(error)) })
    gate.setOwner("owner-b"); gate.setOwner("owner-a")
    first.reject(new Error("Old failed preview")); await pending
    expect(accepted).toEqual([])
    expect(gate.accepts(request)).toBe(false)
  })
  it("invalidates work on close or unmount without reviving it for the same owner", () => {
    const gate = createDshOfficePreviewGate(), request = gate.begin("owner")
    gate.invalidate("another-owner")
    expect(gate.accepts(request)).toBe(true)
    gate.invalidate("owner")
    expect(gate.accepts(request)).toBe(false)
    expect(gate.accepts(gate.begin("owner"))).toBe(true)
    gate.invalidate()
    expect(gate.accepts(request)).toBe(false)
  })
  it("captures session, project, SDK, action, plan, run, runtime and undo generation", () => {
    const session: DshSession = { id: "session", sdkSessionId: "sdk", projectId: "project", root: "C:/work", profile: "sdk", provider: "provider", model: "model", name: "Work", status: "running", createdAt: 1, updatedAt: 1, revision: 1 }
    const runtime: DshStatus = { runtimeId: "runtime", running: true, initialized: true, profile: "sdk", providerId: "provider", model: "model", cwd: session.root, pendingRequests: 0, diagnostics: [], eventCount: 0 }
    const action: DshHostAction = { id: "action", runtimeId: "runtime", sessionId: "session", sdkSessionId: "sdk", callId: "call", requestId: "request", threadId: "thread", projectId: "project", root: "C:/work", providerProfileId: "provider", providerFingerprint: "hash", tool: "office.convert", args: {}, status: "awaiting_review", runId: "run", plan: { id: "plan", run_id: "run", expires_at: null, heard: "Convert", steps: [], current_step_index: 0, diff: null, filename: null, tier: "Red", status: "awaiting_confirm", result_summary: null, undoable: true, pending_tools: null }, result: null, error: null, createdAt: 1, updatedAt: 2 }
    const owner = dshOfficePreviewOwner(action, session, runtime, false)
    for (const next of [{ ...session, id: "other" }, { ...session, projectId: null }, { ...session, sdkSessionId: "other" }, { ...session, provider: "other" }, { ...session, model: "other" }]) expect(dshOfficePreviewOwner(action, next, runtime, false)).not.toBe(owner)
    for (const next of [{ ...action, id: "other" }, { ...action, runtimeId: "other" }, { ...action, runId: "other" }, { ...action, plan: null }, { ...action, plan: { ...action.plan!, id: "other" } }, { ...action, updatedAt: 3 }]) expect(dshOfficePreviewOwner(next, session, runtime, false)).not.toBe(owner)
    expect(dshOfficePreviewOwner(action, session, { ...runtime, runtimeId: "other" }, false)).not.toBe(owner)
    expect(dshOfficePreviewOwner(action, session, undefined, false)).not.toBe(owner)
    expect(dshOfficePreviewOwner(action, session, runtime, true)).not.toBe(owner)
  })
})
