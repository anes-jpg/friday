import { describe, expect, it, vi } from "vitest"
import { CaptureShortcutController, captureShortcutFromKey, captureShortcutMatches, validateCaptureShortcut, type CaptureShortcutAdapter, type CaptureShortcutStatus } from "../src/lib/capture-shortcut"

const deferred = () => { let resolve!: () => void; let reject!: (failure: Error) => void; const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
const key = (patch: Partial<KeyboardEvent> = {}) => ({ key: " ", code: "Space", ctrlKey: true, altKey: true, shiftKey: false, metaKey: false, repeat: false, isComposing: false, defaultPrevented: false, ...patch })
function fixture(load?: Promise<void>) {
  const statuses: CaptureShortcutStatus[] = [], calls: string[] = [], handlers: Array<(event: { state: "Pressed" | "Released" }) => void> = []
  let registerFailure = false, unregisterFailure = false, registration: Promise<void> | undefined
  const adapter: CaptureShortcutAdapter = {
    async register(shortcut, handler) { calls.push("register:" + shortcut); handlers.push(handler); if (registration) { const held = registration; registration = undefined; await held }; if (registerFailure) throw new Error("Owned by another app") },
    async unregister(shortcut) { calls.push("unregister:" + shortcut); if (unregisterFailure) throw new Error("Release failed") },
  }
  const controller = new CaptureShortcutController(async () => { if (load) await load; return adapter }, status => statuses.push(status))
  return { controller, statuses, calls, handlers, failRegister(value: boolean) { registerFailure = value }, failUnregister(value: boolean) { unregisterFailure = value }, holdRegistration(value: Promise<void>) { registration = value } }
}

describe("owned quick capture shortcut", () => {
  it("reports registration only after completion and handles pressed events only", async () => {
    const f = fixture(), pressed = vi.fn(), held = deferred(); f.holdRegistration(held.promise)
    const release = f.controller.bind("Ctrl+Alt+Space", pressed)
    await vi.waitFor(() => expect(f.calls).toHaveLength(1))
    expect(f.statuses.at(-1)?.phase).toBe("checking")
    held.resolve(); await f.controller.settled()
    expect(f.statuses.at(-1)?.phase).toBe("global")
    f.handlers[0]({ state: "Released" }); f.handlers[0]({ state: "Pressed" }); expect(pressed).toHaveBeenCalledTimes(1)
    release(); await f.controller.settled(); f.handlers[0]({ state: "Pressed" }); expect(pressed).toHaveBeenCalledTimes(1)
  })
  it("does not register after disposal while its module loads", async () => {
    const loading = deferred(), f = fixture(loading.promise)
    const release = f.controller.bind("Ctrl+Alt+A", vi.fn())
    await Promise.resolve(); release(); loading.resolve(); await f.controller.settled()
    expect(f.calls).toEqual([]); expect(f.statuses.at(-1)?.phase).toBe("idle")
  })
  it("serializes late registration cleanup before the replacement, including the same key", async () => {
    const f = fixture(), held = deferred(), oldPress = vi.fn(), newPress = vi.fn(); f.holdRegistration(held.promise)
    const old = f.controller.bind("Ctrl+Alt+A", oldPress)
    await vi.waitFor(() => expect(f.calls).toHaveLength(1))
    old(); f.controller.bind("Ctrl+Alt+A", newPress)
    expect(f.calls).toEqual(["register:Ctrl+Alt+A"])
    held.resolve(); await f.controller.settled()
    expect(f.calls).toEqual(["register:Ctrl+Alt+A", "unregister:Ctrl+Alt+A", "register:Ctrl+Alt+A"])
    f.handlers[0]({ state: "Pressed" }); f.handlers[1]({ state: "Pressed" })
    expect(oldPress).not.toHaveBeenCalled(); expect(newPress).toHaveBeenCalledTimes(1)
  })
  it("never unregisters a binding whose registration was rejected", async () => {
    const f = fixture(); f.failRegister(true); f.controller.bind("Ctrl+Alt+A", vi.fn()); await f.controller.settled()
    expect(f.statuses.at(-1)).toMatchObject({ phase: "unavailable", shortcut: "Ctrl+Alt+A", message: "Owned by another app" })
    f.controller.bind("Ctrl+Alt+B", vi.fn()); await f.controller.settled()
    expect(f.calls.every(call => !call.startsWith("unregister"))).toBe(true)
  })
  it("can retry the saved chord after an actual registration failure", async () => {
    const f = fixture(); f.failRegister(true); const release = f.controller.bind("Ctrl+Alt+A", vi.fn()); await f.controller.settled()
    const issue = f.statuses.at(-1)
    f.failRegister(false); release(); f.controller.bind("Ctrl+Alt+A", vi.fn()); await f.controller.settled()
    expect(f.statuses.at(-1)?.phase).toBe("global"); expect(f.statuses.at(-1)).not.toEqual(issue)
  })
  it("retains failed cleanup ownership and blocks a new registration until cleanup succeeds", async () => {
    const f = fixture(); const release = f.controller.bind("Ctrl+Alt+A", vi.fn()); await f.controller.settled()
    f.failUnregister(true); release(); const replacement = f.controller.bind("Ctrl+Alt+B", vi.fn()); await f.controller.settled()
    expect(f.calls).not.toContain("register:Ctrl+Alt+B"); expect(f.statuses.at(-1)?.phase).toBe("unavailable")
    f.failUnregister(false); replacement(); f.controller.bind("Ctrl+Alt+B", vi.fn()); await f.controller.settled()
    expect(f.calls.at(-1)).toBe("register:Ctrl+Alt+B"); expect(f.statuses.at(-1)?.phase).toBe("global")
  })
  it("does not publish a stale registration failure over a newer binding", async () => {
    const f = fixture(), held = deferred(); f.holdRegistration(held.promise)
    const release = f.controller.bind("Ctrl+Alt+A", vi.fn()); await vi.waitFor(() => expect(f.calls).toHaveLength(1))
    release(); f.controller.bind("Ctrl+Alt+B", vi.fn()); held.reject(new Error("Stale failure")); await f.controller.settled()
    expect(f.statuses.some(status => status.phase === "unavailable")).toBe(false)
    expect(f.statuses.at(-1)).toMatchObject({ phase: "global", shortcut: "Ctrl+Alt+B" })
  })
  it("pauses the old owner before allowing recording and resumes only a new owner", async () => {
    const f = fixture(), pressed = vi.fn(); const release = f.controller.bind("Ctrl+Alt+A", pressed); await f.controller.settled()
    release(); const pause = f.controller.pause("Ctrl+Alt+A"); await f.controller.settled()
    expect(f.calls.at(-1)).toBe("unregister:Ctrl+Alt+A"); expect(f.statuses.at(-1)?.phase).toBe("paused")
    f.handlers[0]({ state: "Pressed" }); expect(pressed).not.toHaveBeenCalled()
    pause(); f.controller.bind("Ctrl+Alt+A", pressed); await f.controller.settled(); expect(f.statuses.at(-1)?.phase).toBe("global")
  })
  it("keeps browser availability local and performs no native registration", async () => {
    const statuses: CaptureShortcutStatus[] = [], controller = new CaptureShortcutController(undefined, value => statuses.push(value))
    const release = controller.bind("Ctrl+Alt+A", vi.fn()); await controller.settled(); expect(statuses.at(-1)?.phase).toBe("local")
    release(); const pause = controller.pause("Ctrl+Alt+A"); await controller.settled(); expect(statuses.at(-1)?.phase).toBe("paused")
    pause(); await controller.settled(); expect(statuses.at(-1)?.phase).toBe("idle")
  })
  it("does not claim recording is paused if native page ownership could not be established", async () => {
    const statuses: CaptureShortcutStatus[] = []
    const controller = new CaptureShortcutController(async () => { throw new Error("Old native owner could not be released") }, value => statuses.push(value))
    controller.pause("Ctrl+Alt+A"); await controller.settled()
    expect(statuses.at(-1)).toMatchObject({ phase: "unavailable", message: "Old native owner could not be released" })
  })
})

describe("quick capture keyboard intent", () => {
  it("matches the saved physical key across keyboard languages and aliases", () => {
    expect(captureShortcutMatches("Ctrl+Alt+Space", key())).toBe(true)
    expect(captureShortcutMatches("Ctrl+Alt+A", key({ code: "KeyA", key: "ش" }))).toBe(true)
    expect(captureShortcutMatches("Ctrl+Alt+KeyA", key({ code: "KeyA", key: "a" }))).toBe(true)
    expect(captureShortcutMatches("Ctrl+Alt+A", key({ code: "KeyQ", key: "a" }))).toBe(false)
  })
  it("does not hijack a consumed, repeated, composing or differently modified key", () => {
    for (const patch of [{ defaultPrevented: true }, { repeat: true }, { isComposing: true }, { metaKey: true }, { shiftKey: true }, { altKey: false }]) expect(captureShortcutMatches("Ctrl+Alt+Space", key(patch))).toBe(false)
  })
  it("records supported chords without applying a preference or accepting bare keys", () => {
    expect(captureShortcutFromKey(key({ code: "KeyF", key: "f" }))).toBe("Ctrl+Alt+F")
    expect(captureShortcutFromKey(key({ code: "F11", key: "F11", ctrlKey: false, shiftKey: true }))).toBe("Alt+Shift+F11")
    expect(() => captureShortcutFromKey(key({ ctrlKey: false, altKey: false }))).toThrow("modifier")
  })
  it("validates new saves without inventing unsupported function keys or repeated modifiers", () => {
    for (const valid of ["Ctrl+Alt+Space", "Alt+Shift+KeyA", "Ctrl+F24"]) expect(() => validateCaptureShortcut(valid)).not.toThrow()
    for (const invalid of ["Ctrl+Ctrl+A", "Ctrl+F0", "Alt+F25", "Ctrl+F12", "Ctrl+", "Win+A", "A"]) expect(() => validateCaptureShortcut(invalid)).toThrow()
  })
})
