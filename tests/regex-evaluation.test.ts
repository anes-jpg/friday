import { afterEach, describe, expect, it, vi } from "vitest"
import { evaluateRegex, MAX_REGEX_INPUT, MAX_REGEX_MATCHES } from "../src/lib/regex-evaluation"
import { REGEX_TIMEOUT_MS, startRegexEvaluation } from "../src/lib/regex-client"

describe("bounded regex results", () => {
  it("advances empty Unicode matches by code point including astral characters", () => {
    expect(evaluateRegex({ pattern: "(?:)", flags: "gu", text: "😀a😀" }).matches.map(match => match.index)).toEqual([0, 2, 3, 5])
    expect(evaluateRegex({ pattern: "(?:)", flags: "g", text: "😀" }).matches.map(match => match.index)).toEqual([0, 1, 2])
    expect(evaluateRegex({ pattern: "(?:)", flags: "gu", text: "" }).matches).toHaveLength(1)
  })

  it("keeps captured groups and first-match semantics", () => {
    expect(evaluateRegex({ pattern: "([A-Z]+)_([0-9]+)", flags: "g", text: "TASK_101 ERROR_404" }).matches).toEqual([
      { match: "TASK_101", index: 0, groups: ["TASK", "101"] },
      { match: "ERROR_404", index: 9, groups: ["ERROR", "404"] },
    ])
    expect(evaluateRegex({ pattern: "a", flags: "", text: "aaa" }).matches).toHaveLength(1)
  })

  it("rejects invalid and oversized inputs without evaluating", () => {
    expect(evaluateRegex({ pattern: "(", flags: "g", text: "" }).error).toBeTruthy()
    expect(evaluateRegex({ pattern: "a", flags: "gg", text: "a" }).error).toBeTruthy()
    expect(evaluateRegex({ pattern: "(a+)+$", flags: "", text: "a".repeat(MAX_REGEX_INPUT + 1) + "!" }).error).toContain("limited")
  })

  it("bounds match counts and captured output size", () => {
    const result = evaluateRegex({ pattern: "a", flags: "g", text: "a".repeat(1_000) })
    expect(result.matches).toHaveLength(MAX_REGEX_MATCHES)
    expect(result.limited).toBe(true)
    const largeCapture = evaluateRegex({ pattern: "((.*))", flags: "", text: "a".repeat(90_000) })
    expect(largeCapture.limited).toBe(true)
    expect(largeCapture.matches).toHaveLength(0)
  })
})

class TestWorker {
  static instances: TestWorker[] = []
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  onmessageerror: (() => void) | null = null
  terminate = vi.fn()
  postMessage = vi.fn()
  constructor() { TestWorker.instances.push(this) }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  TestWorker.instances = []
})

describe("regex worker lifetime", () => {
  it("terminates an unresponsive worker and reports a timeout", () => {
    vi.useFakeTimers()
    vi.stubGlobal("Worker", TestWorker)
    const publish = vi.fn()
    startRegexEvaluation({ pattern: "(a+)+$", flags: "", text: "a".repeat(40) + "!" }, publish)
    vi.advanceTimersByTime(REGEX_TIMEOUT_MS)
    expect(TestWorker.instances[0].terminate).toHaveBeenCalledOnce()
    expect(publish.mock.calls[0][0].error).toContain("exceeded 1 second")
  })

  it("cancels obsolete evaluations and ignores their queued messages", () => {
    vi.useFakeTimers()
    vi.stubGlobal("Worker", TestWorker)
    const publish = vi.fn()
    const cancel = startRegexEvaluation({ pattern: "a", flags: "g", text: "a" }, publish)
    cancel()
    TestWorker.instances[0].onmessage?.({ data: { matches: [], error: null, limited: false } } as MessageEvent)
    vi.advanceTimersByTime(REGEX_TIMEOUT_MS)
    expect(publish).not.toHaveBeenCalled()
    expect(TestWorker.instances[0].terminate).toHaveBeenCalledOnce()
  })

  it("releases successful workers without a later timeout", () => {
    vi.useFakeTimers()
    vi.stubGlobal("Worker", TestWorker)
    const publish = vi.fn()
    startRegexEvaluation({ pattern: "a", flags: "g", text: "a" }, publish)
    TestWorker.instances[0].onmessage?.({ data: { matches: [], error: null, limited: false } } as MessageEvent)
    vi.advanceTimersByTime(REGEX_TIMEOUT_MS)
    expect(publish).toHaveBeenCalledOnce()
    expect(TestWorker.instances[0].terminate).toHaveBeenCalledOnce()
  })

  it("refuses oversized input before allocating a worker", () => {
    vi.stubGlobal("Worker", TestWorker)
    const publish = vi.fn()
    startRegexEvaluation({ pattern: "a", flags: "g", text: "a".repeat(MAX_REGEX_INPUT + 1) }, publish)
    expect(TestWorker.instances).toHaveLength(0)
    expect(publish.mock.calls[0][0].error).toContain("limited")
  })
})
