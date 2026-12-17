import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { IntelligentUIRenderer } from "../src/components/intelligent-ui/IntelligentUIRenderer"

describe("generated text values", () => {
  it.each([
    ["0", "0"],
    ["false", "false"],
    ['""', ""],
  ])("keeps the rendered value of Text(%s)", (expression, expected) => {
    const markup = renderToStaticMarkup(React.createElement(IntelligentUIRenderer, { code: `root = Text(${expression})` }))
    expect(markup).toMatch(new RegExp(`<p[^>]*>${expected}</p>`))
  })
})
