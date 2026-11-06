import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { IntelligentUIRenderer } from "../src/components/intelligent-ui/IntelligentUIRenderer"
import { inspectOpenUISource } from "../src/components/intelligent-ui/recovery"
import { readUIState, saveUIState } from "../src/components/intelligent-ui/state"

describe("generated UI recovery", () => {
  it("bounds nested input and distinguishes quoted brackets from unfinished input", () => {
    expect(inspectOpenUISource('root = Text("[(]")').complete).toBe(true)
    expect(inspectOpenUISource('root = Text("unfinished').complete).toBe(false)
    expect(inspectOpenUISource("root = " + "Col([".repeat(60)).error).toContain("deeply")
  })
  it("retains interactive values across remounts without copying state into another source", () => {
    saveUIState("calculator-one", { $amount: 200 })
    expect(readUIState("calculator-one", new Map([["$amount", 100]]))).toEqual({ $amount: 200 })
    expect(readUIState("calculator-two", new Map([["$amount", 100]]))).toEqual({ $amount: 100 })
  })
  it("keeps malformed generated labels from crashing the conversation", () => {
    const code = JSON.stringify({ component: "Title", title: { invalid: "label" }, subtitle: "Still readable" })
    expect(() => renderToStaticMarkup(React.createElement(IntelligentUIRenderer, { code }))).not.toThrow()
  })
  it("honors positional grid columns", () => {
    const html = renderToStaticMarkup(React.createElement(IntelligentUIRenderer, { code: 'root = Grid([Text("one"), Text("two"), Text("three")], 3)' }))
    expect(html).toContain("grid-cols-3")
  })
})
