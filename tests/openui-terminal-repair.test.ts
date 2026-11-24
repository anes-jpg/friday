import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { extractOpenUIFromMarkdown, isOpenUICode, parseOpenUILang } from "../src/components/intelligent-ui/parser"
import { inspectOpenUISource } from "../src/components/intelligent-ui/recovery"
import { IntelligentUIRenderer } from "../src/components/intelligent-ui/IntelligentUIRenderer"

const snapshot = 'Col[[Text("Sony Xperia 1 III (Mark 3) – Algeria market snapshot (Nov 2026)"), Table(["Aspect", "Details", "Source"], [["Availability", "Research fixture", "https://example.com/source"]])]]'

describe("generated UI terminal parsing", () => {
  it("reports a finished view with an unescaped inch quote as failed without rewriting its facts", () => {
    const source = 'Col([Text("Product details"), Table(["Aspect", "Details"], [["Display", "6.5" 4K HDR OLED"], ["Weight", "186 g"]])])'
    const program = parseOpenUILang(source)
    expect(program.status).toBe("incomplete")
    expect(program.rawSource).toBe(source)
    const html = renderToStaticMarkup(React.createElement(IntelligentUIRenderer, { code: source }))
    expect(html).toContain("This generated view could not be completed.")
    expect(html).not.toContain("Building the generated view")
    expect(html).not.toContain("Waiting")
    expect(html).toContain('role="alert"')
    expect(html).toContain("Open source in workspace")
  })

  it("keeps incomplete streaming status tied to the caller's actual stream lifecycle", () => {
    const source = 'root = Text("unfinished'
    const streaming = renderToStaticMarkup(React.createElement(IntelligentUIRenderer, { code: source, streaming: true }))
    expect(streaming).toContain("Building the generated view")
    expect(streaming).toContain('role="status"')
    expect(streaming).not.toContain("could not be completed")
    const finished = renderToStaticMarkup(React.createElement(IntelligentUIRenderer, { code: source, streaming: false }))
    expect(finished).toContain("could not be completed")
    expect(finished).not.toContain("Building the generated view")
  })

  it("does not present a valid prefix as a completed view after trailing syntax fails", () => {
    const source = 'root = Text("PREFIX_ONLY")\nbroken = +'
    expect(parseOpenUILang(source).status).toBe("invalid")
    const html = renderToStaticMarkup(React.createElement(IntelligentUIRenderer, { code: source }))
    expect(html).toContain('role="alert"')
    expect(html).not.toContain(">PREFIX_ONLY</p>")
  })

  it("recovers the screenshot's balanced square-bracket layout call without changing source data", () => {
    const program = parseOpenUILang(snapshot)
    expect(program.status).toBe("complete")
    expect(program.rootNode?.component).toBe("Col")
    expect(program.errors).toEqual([])
    expect(program.repairs).toEqual(["Read Col[...] as Col(...)."])
    expect(program.rawSource).toBe(snapshot)
    const children = program.rootNode?.args[0]
    expect(Array.isArray(children)).toBe(true)
    expect(JSON.stringify(children)).toContain("Algeria market snapshot")
    expect(JSON.stringify(children)).toContain("https://example.com/source")
    const html = renderToStaticMarkup(React.createElement(IntelligentUIRenderer, { code: snapshot }))
    expect(html).toContain("A formatting issue was repaired for this preview.")
    expect(html).toContain("Algeria market snapshot")
  })

  it("extracts bracket-call code with prose in a generic fence or as raw source", () => {
    expect(isOpenUICode(snapshot)).toBe(true)
    expect(extractOpenUIFromMarkdown(`Findings\n\n\`\`\`text\n${snapshot}\n\`\`\`\n\nSource limitations`).code).toBe(snapshot)
    expect(extractOpenUIFromMarkdown(`Findings\n${snapshot}\nSource limitations`)).toEqual({ isMatch: true, code: snapshot, proseBefore: "Findings", proseAfter: "Source limitations" })
  })

  it("distinguishes incomplete streams from invalid syntax and bounded complete input", () => {
    expect(inspectOpenUISource('Col[[Text("unfinished').status).toBe("incomplete")
    expect(inspectOpenUISource('Col[[Text("unfinished').error).not.toContain("Waiting")
    expect(inspectOpenUISource('Col([Text("mismatch")]]').status).toBe("invalid")
    expect(inspectOpenUISource('Text("[(] https://example.com/#fragment")').status).toBe("complete")
    expect(inspectOpenUISource(" ".repeat(200_001)).status).toBe("invalid")
    expect(inspectOpenUISource("Col(".repeat(49)).status).toBe("invalid")
  })

  it("does not fabricate a completed root when brackets or values are missing", () => {
    expect(parseOpenUILang(snapshot.slice(0, -1)).status).toBe("incomplete")
    expect(parseOpenUILang('root = Text("done")\nbroken =').status).toBe("incomplete")
    expect(parseOpenUILang('root = Col([Text("done")]]').status).toBe("invalid")
    const prefix = parseOpenUILang('root = Col([header])\nheader = Text("valid prefix")\nbroken = Text("unfinished')
    expect(prefix.status).toBe("incomplete")
    expect(prefix.rootNode?.component).toBe("Col")
    expect(prefix.declarations.has("header")).toBe(true)
  })

  it("reports ignored trailing tokens, invalid values, and JSON instead of prefix success", () => {
    for (const source of ['Text("done") ignored', 'Text("done")\nignored', 'Text("one")\nText("two")', 'Text("done") + 1', 'Text(,)', 'Table(["a",, "b"], [])', '{"component":"Text","args":["done"],}', 'root = Text("done")\nbroken = +']) {
      const program = parseOpenUILang(source)
      expect(program.status, source).toBe("invalid")
      expect(program.errors.length, source).toBeGreaterThan(0)
    }
  })

  it("bounds direct parser entry and diagnostics for hostile source", () => {
    const oversized = parseOpenUILang(" ".repeat(200_001))
    expect(oversized.status).toBe("invalid")
    expect(oversized.rootNode).toBeNull()
    const hostile = parseOpenUILang('root = Text("done")\n' + "+".repeat(150_000))
    expect(hostile.status).toBe("invalid")
    expect(hostile.errors.length).toBeLessThanOrEqual(16)
    expect(parseOpenUILang("+".repeat(150_000)).errors.length).toBeLessThanOrEqual(16)
  })

  it("resolves long reference chains without recursing past the source nesting limit", () => {
    const declarations = Array.from({ length: 3_000 }, (_, index) => `a${index} = a${index + 1}`).join("\n")
    const program = parseOpenUILang(`${declarations}\na3000 = Text("resolved")\nroot = a0`)
    expect(program.status).toBe("complete")
    expect(program.rootNode?.args).toEqual(["resolved"])
  })

  it("restricts square-call compatibility to known primitives and never executes source", () => {
    expect(parseOpenUILang('Unknown[[Text("unsafe")]]').status).toBe("invalid")
    expect(parseOpenUILang('root = Text("window.alert(1) Col[[ignored]]")').repairs).toEqual([])
    const program = parseOpenUILang('root = Text("done")\nwindow.alert("unsafe")')
    expect(program.status).toBe("invalid")
  })

  it("reads escaped closing backslashes before the next statement and trailing prose", () => {
    const code = 'path = "C:\\\\"\nroot = Text(path)'
    const program = parseOpenUILang(code)
    expect(program.status).toBe("complete")
    expect(program.declarations.get("path")).toBe("C:\\")
    expect(program.rootNode?.component).toBe("Text")
    const extracted = extractOpenUIFromMarkdown('root = Text("C:\\\\")\nExplanation follows.')
    expect(extracted.proseAfter).toBe("Explanation follows.")
  })
})
