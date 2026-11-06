import { describe, expect, it } from "vitest"
import { parseMessageDisplay } from "../src/lib/message-display"

describe("research message display", () => {
  it("keeps quoted product names and escapes inside OpenUI intact", () => {
    const show = '```openui\nroot = Text("A 15\\\" display and C:\\\\notes\\\\new.txt")\n```'
    expect(parseMessageDisplay({ say: "Details are on screen.", show }).showContent).toBe(show)
  })
  it("decodes an actual response envelope only once", () => {
    const show = '```openui\nroot = Text("A 15\\\" display")\n```'
    const envelope = JSON.stringify({ say: "Here are the details.", show })
    expect(parseMessageDisplay({ say: envelope, show: envelope })).toEqual({ sayText: "Here are the details.", showContent: show })
  })
  it("shows a repeated answer block once without removing repeated code within it", () => {
    const block = '```openui\nroot = Col([Text("Same"), Text("Same")])\n```'
    expect(parseMessageDisplay({ show: `${block}\n\n${block}` }).showContent).toBe(block)
  })
  it("does not treat code containing say and show properties as a response envelope", () => {
    const code = '```ts\nconst result = { say: "hello", show: "15\\\"" };\nconst flags = a || b;\n```'
    expect(parseMessageDisplay({ show: code }).showContent).toBe(code)
  })
})
