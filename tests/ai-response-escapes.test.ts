import { afterEach, describe, expect, it, vi } from "vitest"
import { executeAiTurn } from "../src/lib/ai"
import { extractOpenUIFromMarkdown, parseOpenUILang } from "../src/components/intelligent-ui/parser"

vi.mock("../src/lib/ipc", () => ({ isDesktop: false, invokeCommand: vi.fn(async () => null) }))

const config = { baseUrl: "https://provider.example/v1", model: "fixture-model", apiKey: "fixture-key" }
const show = '```openui\nroot = Col([specs, path])\nspecs = Text("6.5\\\" OLED")\npath = Text("C:\\\\notes\\\\new.txt; literal \\\\n and \\\\t")\n```'

async function browserTurn(content: string) {
  vi.stubGlobal("fetch", vi.fn(async () => ({
    ok: true,
    json: async () => ({ choices: [{ message: { content } }] }),
  })))
  return executeAiTurn("Explain these display specifications", [], "command", { providerConfig: config })
}

afterEach(() => vi.unstubAllGlobals())

describe("browser provider response escapes", () => {
  it("decodes valid JSON once and renders escaped inch quotes and paths", async () => {
    const result = await browserTurn(JSON.stringify({ say: "The specifications are on screen.", show }))
    expect(result.show).toBe(show)
    const extracted = extractOpenUIFromMarkdown(result.show)
    expect(extracted.isMatch).toBe(true)
    const program = parseOpenUILang(extracted.code)
    expect(program.status).toBe("complete")
    expect(program.errors).toEqual([])
    expect(program.declarations.get("specs")).toMatchObject({ args: ['6.5" OLED'] })
    expect(program.declarations.get("path")).toMatchObject({ args: ['C:\\notes\\new.txt; literal \\n and \\t'] })
  })

  it("recovers an outer JSON envelope with literal newlines without decoding inner DSL escapes twice", async () => {
    const malformedEnvelope = JSON.stringify({ say: "The specifications are on screen.", show }).replace(/(?<!\\)\\n/g, "\n")
    const result = await browserTurn(malformedEnvelope)
    expect(result.show).toBe(show)
  })

  it("accepts either JSON key order without dropping the spoken channel or emotion", async () => {
    const result = await browserTurn(JSON.stringify({ show, say: "The specifications are on screen.", emotion: "warm" }))
    expect(result.show).toBe(show)
    expect(result.say).toBe("The specifications are on screen.")
    expect(result.emotion).toBe("warm")
  })

  it("keeps standalone Markdown code and already malformed UI source unchanged", async () => {
    const raw = '```openui\nroot = Text("6.5" OLED")\n```\n\n```regex\n\\n|\\t|C:\\notes\n```'
    const result = await browserTurn(raw)
    expect(result.show).toBe(raw)
    expect(parseOpenUILang(extractOpenUIFromMarkdown(raw).code).status).not.toBe("complete")
  })
})
