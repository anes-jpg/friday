import React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { IntelligentUIRenderer } from "../src/components/intelligent-ui"

const render = (code: string) => renderToStaticMarkup(React.createElement(IntelligentUIRenderer, { code }))

afterEach(() => vi.unstubAllGlobals())

describe("generated expression and action boundaries", () => {
  it("does not copy anything while rendering a direct or referenced action", () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal("navigator", { clipboard: { writeText } })
    render('copy = @CopyToClipboard("private draft")\nroot = Col([Button("Copy direct", @CopyToClipboard("draft")), Button("Copy reference", copy), Text(@CopyToClipboard("not an action"))])')
    expect(writeText).not.toHaveBeenCalled()
  })

  it("evaluates repeated references independently in sibling and nested operands", () => {
    const html = render('base = 7\nroot = Col([Text(@Add(base, base)), Text(@Multiply(@Add(base, base), base))])')
    expect(html).toContain(">14</p>")
    expect(html).toContain(">98</p>")
  })

  it("still terminates cyclic references", () => {
    const html = render('a = @Add(b, 1)\nb = a\nroot = Text(a)')
    expect(html).toContain(">1</p>")
  })

  it("disables unsupported and cyclic actions instead of presenting an inert button", () => {
    const html = render('a = b\nb = a\nroot = Col([Button("Unsupported", @Launch("tool")), Button("Cyclic", a)])')
    expect(html.match(/disabled=""/g)).toHaveLength(2)
    expect(html).toContain("This generated action is not supported.")
  })
})

