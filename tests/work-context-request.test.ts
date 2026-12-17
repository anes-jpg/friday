import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { executeAiTurn } from "../src/lib/ai"
import type { WorkContextPacket } from "../src/lib/work-context-contract"

const mocks = vi.hoisted(() => ({ receipt: vi.fn() }))
vi.mock("../src/lib/ipc", () => ({ isDesktop: false, invokeCommand: vi.fn(async () => null) }))
vi.mock("../src/lib/work-context", () => ({ recordWorkContextPacket: mocks.receipt }))

const config = { baseUrl: "https://provider.example/v1", model: "fixture-model", apiKey: "fixture-key" }
const scope = { projectId: "original-project", expectedProjectRoot: "C:\\Work\\Original" }
const explicit = [{ id: "attachment", title: "Explicit attachment", text: "Keep this attached source intact." }]
const context = () => ({ requestId: "original-request", threadId: "original-thread", projectId: scope.projectId,
  expectedProjectRoot: scope.expectedProjectRoot, capturedProject: undefined, providerConfig: config, sharedSources: explicit })
function packet(overrides: Partial<WorkContextPacket> = {}): WorkContextPacket {
  const text = "Additional saved context: retain the reviewed decision."
  return { version: 1, scope, policyRevision: 3, requestId: null, delivery: "prepared", createdAt: 1,
    fingerprint: "a".repeat(64), text, budgetBytes: 4096, usedBytes: new TextEncoder().encode(text).length,
    included: [], omitted: [], warnings: [], blocked: false,
    compaction: { method: "none", savedBytes: 0, sourceNodeIds: [] }, ...overrides }
}
function reply() {
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ say: "Ready.", show: "Reviewed result." }) } }] }), {
    status: 200, headers: { "Content-Type": "application/json" },
  })
}
beforeEach(() => { vi.clearAllMocks() })
afterEach(() => { vi.unstubAllGlobals() })

describe("additional work context in real browser requests", () => {
  it("sends the exact packet beside explicit attachments and only records delivery after HTTP acceptance", async () => {
    const prepared = packet()
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(mocks.receipt.mock.calls.map(([value]) => value.delivery)).toEqual(["uncertain"])
      const body = JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: string }> }
      expect(body.messages).toContainEqual({ role: "system", content: prepared.text })
      expect(body.messages.at(-1)?.content).toContain(explicit[0].text)
      expect(init?.signal).toBe(controller.signal)
      return reply()
    })
    const controller = new AbortController()
    vi.stubGlobal("fetch", fetcher)
    const result = await executeAiTurn("Review the original work", [], "command", { ...context(), signal: controller.signal, browserWorkContext: prepared })
    expect(result.failed).not.toBe(true)
    expect(fetcher).toHaveBeenCalledOnce()
    expect(mocks.receipt.mock.calls.map(([value]) => value.delivery)).toEqual(["uncertain", "submitted"])
    expect(mocks.receipt.mock.calls.every(([value]) => value.requestId === "original-request" && value.fingerprint === prepared.fingerprint && value.scope.projectId === scope.projectId)).toBe(true)
    expect(prepared.delivery).toBe("prepared")
    expect(prepared.requestId).toBeNull()
  })

  it("does not send a blocked packet or call it delivered", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher)
    await expect(executeAiTurn("Review the original work", [], "command", { ...context(), browserWorkContext: packet({ blocked: true, warnings: ["Pinned decision exceeds the budget."] }) })).rejects.toThrow(/Pinned decision/)
    expect(fetcher).not.toHaveBeenCalled()
    expect(mocks.receipt).not.toHaveBeenCalled()
  })

  it.each([
    { projectId: "other-project", expectedProjectRoot: scope.expectedProjectRoot },
    { projectId: scope.projectId, expectedProjectRoot: "C:\\Other" },
    { projectId: null, expectedProjectRoot: null },
  ])("rejects a mismatched captured scope: %j", async otherScope => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher)
    await expect(executeAiTurn("Review the original work", [], "command", { ...context(), browserWorkContext: packet({ scope: otherScope }) })).rejects.toThrow(/another project or folder/)
    expect(fetcher).not.toHaveBeenCalled()
    expect(mocks.receipt).not.toHaveBeenCalled()
  })

  it("leaves a failed or unacknowledged HTTP attempt uncertain", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Unavailable", { status: 503 })))
    const result = await executeAiTurn("Review the original work", [], "command", { ...context(), browserWorkContext: packet() })
    expect(result.failed).toBe(true)
    expect(mocks.receipt.mock.calls.map(([value]) => value.delivery)).toEqual(["uncertain"])
  })

  it("sends nothing and records nothing for a cancelled captured request", async () => {
    const controller = new AbortController(); controller.abort()
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher)
    await expect(executeAiTurn("Review the original work", [], "command", { ...context(), signal: controller.signal, browserWorkContext: packet() })).rejects.toMatchObject({ name: "AbortError" })
    expect(fetcher).not.toHaveBeenCalled()
    expect(mocks.receipt).not.toHaveBeenCalled()
  })
})
