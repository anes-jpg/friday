import { describe, expect, it } from "vitest"
import { memoryFromBackend } from "../src/lib/memory-record"

describe("persistent memory records", () => {
  it("retains exact source text and pin state for conflict-aware editing", () => {
    const content = " Writing — Prefer short paragraphs: explain why. "
    const memory = memoryFromBackend({ id: "one", content, pinned: true, confidence: 1, created_at: 1000 })
    expect(memory.content).toBe(content)
    expect(memory.subject).toBe("Writing")
    expect(memory.value).toBe("Prefer short paragraphs: explain why.")
    expect(memory.pinned).toBe(true)
  })
  it("keeps older records readable without pin metadata", () => {
    const memory = memoryFromBackend({ id: "old", content: "Uses two monitors", confidence: 0.9, created_at: 1000 })
    expect(memory.subject).toBe("Saved fact")
    expect(memory.value).toBe("Uses two monitors")
    expect(memory.pinned).toBe(false)
  })
})
