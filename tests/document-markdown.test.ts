import { describe, expect, it } from "vitest"
import { getSchema, type JSONContent } from "@tiptap/core"
import { DOCUMENT_BYTE_LIMIT, documentExtensions, documentLineEndings, importDocumentMarkdown, serializeDocumentMarkdown } from "../src/lib/document-markdown"

const schema = getSchema(documentExtensions())
function roundTrip(content: JSONContent, original = "") {
  const source = serializeDocumentMarkdown(content, original)
  expect(source).not.toBeNull()
  const imported = importDocumentMarkdown(source ?? "")
  expect(imported.supported).toBe(true)
  if (imported.supported) expect(imported.content).toEqual(schema.nodeFromJSON(content).toJSON())
  return source
}
const paragraph = (text?: string): JSONContent => ({ type: "paragraph", ...(text ? { content: [{ type: "text", text }] } : {}) })

describe("source-safe document Markdown", () => {
  it.each([
    "", "# Brief\r\n\r\nOriginal paragraph.\r\n", "# Heading\n\n**Bold** and *italic*, ~~strike~~ and `code`.",
    "- One\n- Two", "3. Third\n4. Fourth", "- [ ] Draft\n- [x] Reviewed", "> Quoted text", "```ts\nconst path = 'C:\\\\notes';\n```", "[Source](https://example.com?q=1)",
    "| Name | Value |\n| --- | --- |\n| One | Two |",
  ])("imports useful Markdown without changing its source: %j", source => {
    const result = importDocumentMarkdown(source)
    expect(result.supported).toBe(true)
  })
  it.each([
    "---\ntitle: Exact metadata\n---\n\nBody", "<div data-private='yes'>Keep HTML</div>", "![Keep image](https://example.com/image.png)",
    "#### Unsupported heading", "Text[^note]\n\n[^note]: Important footnote", "$$\nx^2\n$$", "a\0b", "é".repeat(DOCUMENT_BYTE_LIMIT),
  ])("falls back without losing unsupported source (case %#)", source => { expect(importDocumentMarkdown(source).supported).toBe(false) })
  it("keeps CRLF and the original final-newline convention after edits", () => {
    expect(documentLineEndings("# Edited\n\nText\n", "# Original\r\n\r\nText\r\n")).toBe("# Edited\r\n\r\nText\r\n")
    expect(documentLineEndings("Text\n", "Original")).toBe("Text")
    expect(documentLineEndings("Text", "Original\n\n")).toBe("Text\n\n")
  })
  it("serializes actual changes and refuses unrepresentable document structure", () => {
    expect(serializeDocumentMarkdown({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Changed", marks: [{ type: "bold" }] }] }] }, "Original\r\n")).toBe("**Changed**\r\n")
    expect(serializeDocumentMarkdown({ type: "doc", content: [{ type: "image", attrs: { src: "https://example.com/image.png" } }] }, "Original")).toBeNull()
  })
  it("allows Enter in an empty document without treating ordinary blank paragraphs as unsupported", () => {
    const draft = serializeDocumentMarkdown({ type: "doc", content: [{ type: "paragraph" }, { type: "paragraph" }] }, "")
    expect(draft).not.toBeNull()
    expect(importDocumentMarkdown(draft ?? "").supported).toBe(true)
    expect(draft).toBe("\n\n\n\n")
    expect(serializeDocumentMarkdown({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Text" }] }, { type: "paragraph" }] }, "Text\r\n")).toBe("Text\r\n\r\n")
  })
  it.each([1, 2, 3, 5])("retains exactly %i entirely blank paragraphs through remount with inherited line endings", count => {
    const content: JSONContent = { type: "doc", content: Array.from({ length: count }, () => paragraph()) }
    for (const original of ["", "Original\n", "Original\r\n", "Original\n\n", "Original\r\n\r\n", "Original\n\n\n\n\n\n"]) {
      const source = roundTrip(content, original)
      if (original.includes("\r\n")) expect(source).not.toMatch(/(?<!\r)\n/)
      if (original.endsWith("\n")) expect(source).toMatch(/\n$/)
    }
  })
  it("preserves blank-only original newline conventions when they already encode the current paragraphs", () => {
    for (const original of ["\n", "\n\n", "\n\n\n", "\r\n", "\r\n\r\n\r\n", "\n\n\n\n", "\r\n\r\n\r\n\r\n\r\n"]) {
      const imported = importDocumentMarkdown(original)
      expect(imported.supported).toBe(true)
      if (imported.supported) expect(roundTrip(imported.content, original)).toBe(original)
    }
  })
  it("enforces the document byte limit for entirely blank drafts", () => {
    const content: JSONContent = { type: "doc", content: Array.from({ length: DOCUMENT_BYTE_LIMIT / 4 + 2 }, () => paragraph()) }
    expect(serializeDocumentMarkdown(content, "Original\r\n") === null).toBe(true)
  })
  it.each([0, 1, 2])("retains exactly %i trailing blank paragraphs after edits with excess inherited final newlines", count => {
    const content: JSONContent = { type: "doc", content: [paragraph("Text"), ...Array.from({ length: count }, () => paragraph())] }
    for (const original of ["Old\n\n\n\n\n\n", "Old\r\n\r\n\r\n\r\n\r\n\r\n"]) {
      const source = roundTrip(content, original)
      expect(source).toMatch(/\n$/)
      if (original.includes("\r\n")) expect(source).not.toMatch(/(?<!\r)\n/)
    }
  })
  it("refuses serialized drafts beyond the import line-count guard", () => {
    const content: JSONContent = { type: "doc", content: Array.from({ length: 4_001 }, () => paragraph()) }
    expect(serializeDocumentMarkdown(content, "") === null).toBe(true)
  })
  it("allows transient table-cell edge spaces while preserving cell words", () => {
    const imported = importDocumentMarkdown("| Name | Value |\n| --- | --- |\n| One | Two |")
    expect(imported.supported).toBe(true)
    if (!imported.supported) return
    const cell = imported.content.content?.[0].content?.[0].content?.[0].content?.[0].content?.[0]
    expect(cell?.text).toBe("Name")
    if (cell) cell.text = "Column "
    expect(serializeDocumentMarkdown(imported.content, "")).toContain("Column")
    if (cell) cell.text = "Column A"
    expect(serializeDocumentMarkdown(imported.content, "")).toContain("Column A")
  })
  it.each(["a & b", "R&D plan", "Notes: < and > are comparisons, not HTML."])("imports plain punctuation with equivalent Markdown escaping: %j", source => {
    expect(importDocumentMarkdown(source).supported).toBe(true)
  })
  it.each([1, 2, 3])("retains empty heading %i and lets typing continue after remount", level => {
    const heading: JSONContent = { type: "heading", attrs: { level } }
    expect(roundTrip({ type: "doc", content: [heading] })).toBe("#".repeat(level))
    const typed = { ...heading, content: [{ type: "text", text: "Draft heading" }] }
    expect(roundTrip({ type: "doc", content: [typed] })).toBe(`${"#".repeat(level)} Draft heading`)
  })
  it.each([
    ["bullet", { type: "bulletList", content: [{ type: "listItem", content: [paragraph()] }] }, "-"],
    ["numbered", { type: "orderedList", attrs: { start: 3 }, content: [{ type: "listItem", content: [paragraph()] }] }, "3. "],
    ["task", { type: "taskList", content: [{ type: "taskItem", attrs: { checked: false }, content: [paragraph()] }] }, "- [ ] "],
    ["quote", { type: "blockquote", content: [paragraph()] }, ">"],
  ] satisfies [string, JSONContent, string][])("retains an empty %s block through serialization and later typing", (_name, block, expected) => {
    expect(roundTrip({ type: "doc", content: [block] })).toBe(expected)
    const typed = structuredClone(block)
    const textBlock = typed.type === "blockquote" ? typed.content?.[0] : typed.content?.[0].content?.[0]
    if (textBlock) textBlock.content = [{ type: "text", text: "Continue writing" }]
    expect(roundTrip({ type: "doc", content: [typed] })).toContain("Continue writing")
  })
  it("keeps an empty final numbered item separate from the preceding item", () => {
    const list: JSONContent = { type: "orderedList", attrs: { start: 3 }, content: [{ type: "listItem", content: [paragraph("First")] }, { type: "listItem", content: [paragraph()] }] }
    expect(roundTrip({ type: "doc", content: [list] })).toBe("3. First\n4. ")
  })
  it.each(["bulletList", "orderedList", "taskList"])("keeps an empty nested %s through indenting, remount and later typing", type => {
    const itemType = type === "taskList" ? "taskItem" : "listItem"
    const item = (blocks: JSONContent[]): JSONContent => ({ type: itemType, ...(itemType === "taskItem" ? { attrs: { checked: false } } : {}), content: blocks })
    const nested: JSONContent = { type, content: [item([paragraph()])] }
    const document: JSONContent = { type: "doc", content: [{ type, content: [item([paragraph("Parent"), nested])] }] }
    expect(roundTrip(document)).not.toContain("&nbsp;")
    const textBlock = nested.content?.[0].content?.[0]
    if (textBlock) textBlock.content = [{ type: "text", text: "Indented text" }]
    expect(roundTrip(document)).toContain("Indented text")
  })
  it.each([" ", "  ", "\t", "  words\t "])("retains actual typed edge whitespace %j through remount", text => {
    roundTrip({ type: "doc", content: [paragraph(text)] })
    roundTrip({ type: "doc", content: [paragraph(`${text}next`)] })
  })
  it("retains whitespace carrying formatting and avoids serialization-token collisions", () => {
    const marked: JSONContent = { type: "paragraph", content: [{ type: "text", text: " ", marks: [{ type: "bold" }] }] }
    expect(roundTrip({ type: "doc", content: [marked] })).toBe("**&#32;**")
    const text = " FRIDAYMDWHITESPACETOKEN0END "
    expect(roundTrip({ type: "doc", content: [paragraph(text)] })).toContain("FRIDAYMDWHITESPACETOKEN0END")
  })
  it("represents multiple blank paragraphs with line breaks instead of visible HTML sentinels", () => {
    expect(roundTrip({ type: "doc", content: [paragraph("One"), paragraph(), paragraph()] }, "Original\r\n")).toBe("One\r\n\r\n\r\n\r\n")
    expect(roundTrip({ type: "doc", content: [paragraph(), paragraph(), paragraph("One")] })).toBe("\n\n\n\nOne")
  })
  it("retains literal whitespace in fenced code without entity encoding", () => {
    const code: JSONContent = { type: "codeBlock", attrs: { language: "text" }, content: [{ type: "text", text: "  literal\t " }] }
    expect(roundTrip({ type: "doc", content: [code] })).toBe("```text\n  literal\t \n```")
  })
  it("preserves table-cell edge spaces exactly rather than trimming them during validation", () => {
    const imported = importDocumentMarkdown("| Name | Value |\n| --- | --- |\n| One | Two |")
    expect(imported.supported).toBe(true)
    if (!imported.supported) return
    const text = imported.content.content?.[0].content?.[0].content?.[0].content?.[0].content?.[0]
    if (text) text.text = " Column A "
    roundTrip(imported.content)
  })
})
