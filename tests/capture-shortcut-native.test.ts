import { beforeEach, describe, expect, it, vi } from "vitest"

const mock = vi.hoisted(() => ({ invoke: vi.fn(), channels: [] as Array<{ onmessage: (value: unknown) => void }> }))
vi.mock("@tauri-apps/api/core", () => ({
  invoke: mock.invoke,
  Channel: class { onmessage: (value: unknown) => void = () => {}; constructor() { mock.channels.push(this) } },
}))
import { createNativeCaptureAdapterLoader } from "../src/lib/capture-shortcut-native"

describe("native capture page adapter", () => {
  beforeEach(() => { mock.invoke.mockReset(); mock.channels.length = 0; mock.invoke.mockImplementation(async (command: string) => command === "capture_shortcut_claim" ? "native-page-session" : true) })
  it("claims one session per page and gives every registration its own owner", async () => {
    const load = createNativeCaptureAdapterLoader(), first = await load(), second = await load()
    await first.register("Ctrl+Alt+A", vi.fn()); await second.register("Ctrl+Alt+B", vi.fn())
    expect(mock.invoke.mock.calls.filter(([command]) => command === "capture_shortcut_claim")).toHaveLength(1)
    const registrations = mock.invoke.mock.calls.filter(([command]) => command === "capture_shortcut_register")
    expect(registrations[0][1]).toMatchObject({ session: "native-page-session", shortcut: "Ctrl+Alt+A" })
    expect(registrations[0][1].owner).not.toBe(registrations[1][1].owner)
  })
  it("filters old-channel events by native owner and releases only that owner", async () => {
    const load = createNativeCaptureAdapterLoader(), adapter = await load(), pressed = vi.fn()
    await adapter.register("Ctrl+Alt+A", pressed)
    const registration = mock.invoke.mock.calls.find(([command]) => command === "capture_shortcut_register")?.[1] as { owner: string }
    mock.channels[0].onmessage({ owner: "old-page-owner", state: "Pressed" }); expect(pressed).not.toHaveBeenCalled()
    mock.channels[0].onmessage({ owner: registration.owner, state: "Pressed" }); expect(pressed).toHaveBeenCalledWith({ state: "Pressed" })
    await adapter.unregister("Ctrl+Alt+A")
    expect(mock.invoke).toHaveBeenLastCalledWith("capture_shortcut_release", { session: "native-page-session", owner: registration.owner })
  })
  it("retries a failed claim rather than caching its rejection forever", async () => {
    const load = createNativeCaptureAdapterLoader()
    mock.invoke.mockRejectedValueOnce(new Error("Native cleanup failed"))
    await expect(load()).rejects.toThrow("Native cleanup failed")
    await expect(load()).resolves.toHaveProperty("register")
    expect(mock.invoke.mock.calls.filter(([command]) => command === "capture_shortcut_claim")).toHaveLength(2)
  })
  it("starts a new native page session after a real module lifetime ends", async () => {
    await createNativeCaptureAdapterLoader()(); await createNativeCaptureAdapterLoader()()
    expect(mock.invoke.mock.calls.filter(([command]) => command === "capture_shortcut_claim")).toHaveLength(2)
  })
})
