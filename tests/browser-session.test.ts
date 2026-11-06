import { describe, expect, it } from "vitest"
import { browserActionArgs, type PageSnapshot } from "../src/lib/browser-session"

const snapshot: PageSnapshot = { label: "browser-session-one", snapshotId: "snapshot-one", url: "https://example.com/", title: "Example", text: "Example page", actions: [{ node: 1, label: "Name", role: "input", kind: "fill", value: "Old", disabled: false, options: [] }] }
describe("reviewed browser targets", () => {
  it("carries the exact window, snapshot, page and control into review", () => {
    expect(browserActionArgs(snapshot, snapshot.actions[0], "New")).toEqual({ label: snapshot.label, snapshotId: snapshot.snapshotId, url: snapshot.url, control: "Name", node: 1, action: "fill", value: "New" })
  })
  it("rejects absent and disabled controls rather than manufacturing success", () => {
    expect(() => browserActionArgs(snapshot, { ...snapshot.actions[0], node: 2 }, "New")).toThrow()
    expect(() => browserActionArgs(snapshot, { ...snapshot.actions[0], disabled: true }, "New")).toThrow()
  })
})
