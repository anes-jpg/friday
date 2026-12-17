import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { appendChatDraft, clearSubmittedDraft, moveDraftToNewThread } from "../src/lib/chat-draft"

class DraftEvent extends Event {
  detail: unknown
  constructor(type: string, init: { detail: unknown }) { super(type); this.detail = init.detail }
}
describe("source handoff to durable chat drafts", () => {
  let values: Map<string, string>
  let dispatch: ReturnType<typeof vi.fn>
  beforeEach(() => {
    values = new Map(); dispatch = vi.fn()
    vi.stubGlobal("localStorage", { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) })
    vi.stubGlobal("window", { dispatchEvent: dispatch }); vi.stubGlobal("CustomEvent", DraftEvent)
  })
  afterEach(() => vi.unstubAllGlobals())
  it("carries a first draft into a new thread and protects subsequent edits from late replies", () => {
    appendChatDraft("hq-personal", "Personal draft")
    appendChatDraft("atlas-thread", "Atlas draft")
    moveDraftToNewThread("hq-personal", "first-personal-thread")
    expect(values.has("friday-chat-draft-v1:hq-personal")).toBe(false)
    expect(values.get("friday-chat-draft-v1:first-personal-thread")).toBe("Personal draft")
    appendChatDraft("first-personal-thread", "New thought")
    clearSubmittedDraft("first-personal-thread", "Personal draft")
    expect(values.get("friday-chat-draft-v1:first-personal-thread")).toBe("Personal draft\n\nNew thought")
    expect(values.get("friday-chat-draft-v1:atlas-thread")).toBe("Atlas draft")
  })
  it("appends to the chosen thread without overwriting existing text or another thread", () => {
    values.set("friday-chat-draft-v1:append-thread", "My edited request")
    values.set("friday-chat-draft-v1:other-thread", "Other draft")
    appendChatDraft("append-thread", "Source content")
    expect(values.get("friday-chat-draft-v1:append-thread")).toBe("My edited request\n\nSource content")
    expect(values.get("friday-chat-draft-v1:other-thread")).toBe("Other draft")
    expect(dispatch.mock.calls[0][0].detail).toEqual({ threadId: "append-thread", text: "My edited request\n\nSource content" })
  })
  it("uses the new-thread draft and rejects overflow without modifying it or dispatching an update", () => {
    appendChatDraft(undefined, "x".repeat(100_000))
    dispatch.mockClear()
    expect(() => appendChatDraft(undefined, "Too large")).toThrow("does not fit")
    expect(values.get("friday-chat-draft-v1:new")).toHaveLength(100_000)
    expect(dispatch).not.toHaveBeenCalled()
  })
  it("retains consecutive appends in memory when reads work but durable writes fail", () => {
    values.set("friday-chat-draft-v1:quota-thread", "Saved text")
    vi.stubGlobal("localStorage", { getItem: (key: string) => values.get(key) ?? null, setItem: () => { throw new Error("Quota exceeded") }, removeItem: () => { throw new Error("Quota exceeded") } })
    appendChatDraft("quota-thread", "First source")
    appendChatDraft("quota-thread", "Second source")
    expect(dispatch.mock.calls[1][0].detail).toEqual({ threadId: "quota-thread", text: "Saved text\n\nFirst source\n\nSecond source" })
    expect(values.get("friday-chat-draft-v1:quota-thread")).toBe("Saved text")
  })
})
