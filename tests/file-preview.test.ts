import { describe, expect, it } from "vitest"
import { parseDelimited } from "../src/lib/file-preview"
describe("data preview", () => {
  it("handles quoted commas, line breaks, and escaped quotes", () => {
    expect(parseDelimited('Name,Note\r\nA,"one,two"\r\nB,"line\nnext ""quote"""')).toEqual([["Name", "Note"], ["A", "one,two"], ["B", 'line\nnext "quote"']])
  })
  it("bounds large previews and reports malformed quotes", () => {
    expect(parseDelimited("a\n".repeat(1000))).toHaveLength(201)
    expect(() => parseDelimited('a,"unfinished')).toThrow(/unclosed/)
  })
})
