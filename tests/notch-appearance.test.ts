import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { applyNotchState, FRIDAY_NOTCH_STATE_EVENT, FRIDAY_NOTCH_STATE_REQUEST_EVENT, notchStateSnapshot, subscribeNotchState, type NotchStatePayload } from "../src/components/hud/NotchBar"
import { defaultSettings, useSettings, type DesktopSettings } from "../src/lib/settings"
import { useFriday } from "../src/lib/store"

const initialFriday = useFriday.getState()
const initialSettings = useSettings.getState()
const classes = new Set<string>()
const attributes = new Map<string, string>()
const bridge = vi.hoisted(() => ({ listen: vi.fn(), emitTo: vi.fn() }))
vi.mock("@tauri-apps/api/event", () => ({ listen: bridge.listen, emitTo: bridge.emitTo }))
const subscriptions: Array<(() => void) | undefined> = []

function withAppearance(appearance: unknown): NotchStatePayload {
  return { ...notchStateSnapshot(), appearance } as NotchStatePayload
}

function subscribeNativeState() {
  const stop = subscribeNotchState()
  subscriptions.push(stop)
  return stop
}

function stateListener(index = bridge.listen.mock.calls.length - 1) {
  const listener = bridge.listen.mock.calls[index]?.[1] as ((event: { payload: unknown }) => void) | undefined
  if (!listener) throw new Error("Expected a registered native state listener")
  return listener
}

beforeEach(() => {
  classes.clear()
  attributes.clear()
  bridge.listen.mockReset().mockResolvedValue(vi.fn())
  bridge.emitTo.mockReset().mockResolvedValue(undefined)
  vi.stubGlobal("window", {})
  vi.stubGlobal("localStorage", { setItem: vi.fn() })
  vi.stubGlobal("document", { documentElement: {
    setAttribute: (name: string, value: string) => { attributes.set(name, value) },
    classList: { toggle: (name: string, enabled: boolean) => {
      if (enabled) classes.add(name)
      else classes.delete(name)
      return enabled
    } },
  } })
  useFriday.setState(initialFriday, true)
  const saved = defaultSettings()
  saved.appearance = { theme: "dark", reducedMotion: false, motion: "full" }
  useSettings.setState({ ...initialSettings, saved, draft: structuredClone(saved), loaded: true }, true)
})

afterEach(() => {
  for (const stop of subscriptions.splice(0)) stop?.()
  useFriday.setState(initialFriday, true)
  useSettings.setState(initialSettings, true)
  vi.unstubAllGlobals()
})

describe("native Notch live appearance", () => {
  it("broadcasts committed appearance without draft/provider settings", () => {
    useSettings.getState().edit(draft => ({ ...draft, appearance: { theme: "bright", reducedMotion: true, motion: "reduced" } }))
    const snapshot = notchStateSnapshot()
    expect(snapshot).toMatchObject({ appearance: { theme: "dark", reducedMotion: false, motion: "full" } })
    expect(Object.keys(snapshot).sort()).toEqual(["appearance", "chatWork", "micMuted", "notch", "orb", "paletteOpen", "utterance", "utteranceOwner"])
    expect(snapshot).not.toHaveProperty("profiles")
    expect(snapshot).not.toHaveProperty("keys")
  })

  it("changes the deduplicated snapshot for an appearance-only commit", () => {
    const before = notchStateSnapshot()
    useSettings.setState(state => ({ saved: { ...state.saved, appearance: { theme: "bright", reducedMotion: true, motion: "reduced" } } }))
    const after = notchStateSnapshot()
    expect(JSON.stringify(after)).not.toBe(JSON.stringify(before))
    expect(after).toEqual({ ...before, appearance: { theme: "bright", reducedMotion: true, motion: "reduced" } })
  })

  it("does not publish unhydrated default appearance over a saved native preference", () => {
    useSettings.setState({ loaded: false })
    expect(notchStateSnapshot()).not.toHaveProperty("appearance")
  })

  it.each(["idle", "thinking"] as const)("applies theme/motion to the separate root for a %s snapshot", orb => {
    const payload = { ...withAppearance({ theme: "bright", reducedMotion: true, motion: "reduced" }), orb }
    applyNotchState(payload)
    expect(attributes.get("data-theme")).toBe("bright")
    expect(useFriday.getState().theme).toBe("bright")
    expect(classes).toEqual(new Set(["reduce-motion"]))
    expect(useSettings.getState().saved.appearance).toEqual({ theme: "bright", reducedMotion: true, motion: "reduced" })
    expect(useFriday.getState().orb).toBe(orb)
  })

  it("can switch Full to Reduced to System without leaving a stale override", () => {
    const modes = [
      { appearance: { theme: "dark", reducedMotion: false, motion: "full" }, expected: ["full-motion"] },
      { appearance: { theme: "dark", reducedMotion: true, motion: "reduced" }, expected: ["reduce-motion"] },
      { appearance: { theme: "bright", reducedMotion: false, motion: "system" }, expected: [] },
      { appearance: { theme: "bright", reducedMotion: true }, expected: ["reduce-motion"] },
    ]
    for (const { appearance, expected } of modes) {
      applyNotchState(withAppearance(appearance))
      expect(classes).toEqual(new Set(expected))
    }
  })

  it("preserves provider/voice settings, unsent draft and authority while applying appearance", () => {
    useSettings.getState().edit(draft => ({ ...draft, dailySpendCapUsd: 17 }))
    const settings = useSettings.getState()
    const runtime = useFriday.getState()
    const owner = { threadId: "source-thread", requestId: "source-request", messageId: "source-message", runId: "source-run" }
    applyNotchState({ ...withAppearance({ theme: "bright", reducedMotion: false, motion: "full" }), utteranceOwner: owner })
    const current = useSettings.getState()
    expect(current.saved.profiles).toBe(settings.saved.profiles)
    expect(current.saved.voice).toBe(settings.saved.voice)
    expect(current.saved.listening).toBe(settings.saved.listening)
    expect(current.draft).toBe(settings.draft)
    expect(current.keys).toBe(settings.keys)
    expect(current.saved.revision).toBe(settings.saved.revision)
    expect(useFriday.getState().glmSettings).toBe(runtime.glmSettings)
    expect(useFriday.getState().utteranceOwner).toEqual(owner)
  })

  it.each([
    null,
    [],
    { theme: "unknown", reducedMotion: false, motion: "full" },
    { theme: "bright", reducedMotion: "false", motion: "reduced" },
    { theme: "bright", reducedMotion: false, motion: "invalid" },
    { reducedMotion: true, motion: "reduced" },
  ])("ignores malformed appearance while retaining work updates: %j", appearance => {
    applyNotchState(withAppearance({ theme: "dark", reducedMotion: false, motion: "full" }))
    const committed = useSettings.getState().saved.appearance
    applyNotchState({ ...withAppearance(appearance), orb: "thinking" })
    expect(useSettings.getState().saved.appearance).toBe(committed)
    expect(attributes.get("data-theme")).toBe("dark")
    expect(classes).toEqual(new Set(["full-motion"]))
    expect(useFriday.getState().orb).toBe("thinking")
  })

  it("accepts older work-only snapshots without resetting current appearance", () => {
    applyNotchState(withAppearance({ theme: "bright", reducedMotion: true, motion: "reduced" }))
    const payload: NotchStatePayload = { ...notchStateSnapshot(), orb: "thinking" }
    delete (payload as NotchStatePayload & { appearance?: DesktopSettings["appearance"] }).appearance
    applyNotchState(payload)
    expect(attributes.get("data-theme")).toBe("bright")
    expect(classes).toEqual(new Set(["reduce-motion"]))
    expect(useFriday.getState().orb).toBe("thinking")
  })

  it("copies only bounded appearance fields from an incoming snapshot", () => {
    applyNotchState(withAppearance({ theme: "bright", reducedMotion: false, motion: "system", injected: "ignored" }))
    expect(useSettings.getState().saved.appearance).toEqual({ theme: "bright", reducedMotion: false, motion: "system" })
  })
})

describe("native Notch appearance subscription ordering", () => {
  beforeEach(() => vi.stubGlobal("window", { __TAURI_INTERNALS__: {} }))

  it("waits for settings hydration before listening or requesting a snapshot", async () => {
    useSettings.setState({ loaded: false })
    expect(subscribeNativeState()).toBeUndefined()
    expect(bridge.listen).not.toHaveBeenCalled()
    expect(bridge.emitTo).not.toHaveBeenCalled()
    useSettings.setState({ loaded: true })
    subscribeNativeState()
    await vi.waitFor(() => expect(bridge.emitTo).toHaveBeenCalledOnce())
    expect(bridge.listen).toHaveBeenCalledWith(FRIDAY_NOTCH_STATE_EVENT, expect.any(Function))
    expect(bridge.emitTo).toHaveBeenCalledWith("main", FRIDAY_NOTCH_STATE_REQUEST_EVENT)
  })

  it("installs the listener before requesting and applies the latest main-window reply", async () => {
    const order: string[] = []
    const latest = withAppearance({ theme: "bright", reducedMotion: true, motion: "reduced" })
    bridge.listen.mockImplementation(async () => { order.push("listen"); return vi.fn() })
    bridge.emitTo.mockImplementation(async () => {
      order.push("request")
      stateListener()({ payload: latest })
    })
    subscribeNativeState()
    await vi.waitFor(() => expect(attributes.get("data-theme")).toBe("bright"))
    expect(order).toEqual(["listen", "request"])
    expect(classes).toEqual(new Set(["reduce-motion"]))
  })

  it("does not register or request after immediate disposal while the module loads", async () => {
    subscribeNativeState()?.()
    await import("@tauri-apps/api/event")
    await Promise.resolve()
    expect(bridge.listen).not.toHaveBeenCalled()
    expect(bridge.emitTo).not.toHaveBeenCalled()
  })

  it("releases a listener that finishes registering after disposal without requesting", async () => {
    let finishListening: ((stop: () => void) => void) | undefined
    bridge.listen.mockImplementation(() => new Promise<() => void>(resolve => { finishListening = resolve }))
    const stopNativeListener = vi.fn()
    const stop = subscribeNativeState()
    await vi.waitFor(() => expect(bridge.listen).toHaveBeenCalledOnce())
    const receive = stateListener()
    stop?.()
    finishListening?.(stopNativeListener)
    await vi.waitFor(() => expect(stopNativeListener).toHaveBeenCalledOnce())
    receive({ payload: withAppearance({ theme: "bright", reducedMotion: true, motion: "reduced" }) })
    expect(bridge.emitTo).not.toHaveBeenCalled()
    expect(attributes.has("data-theme")).toBe(false)
    expect(useSettings.getState().saved.appearance.theme).toBe("dark")
  })

  it("ignores late state delivery after cleanup and cleans up only once", async () => {
    const stopNativeListener = vi.fn()
    bridge.listen.mockResolvedValue(stopNativeListener)
    const stop = subscribeNativeState()
    await vi.waitFor(() => expect(bridge.emitTo).toHaveBeenCalledOnce())
    const receive = stateListener()
    const before = useSettings.getState().saved
    stop?.()
    stop?.()
    receive({ payload: withAppearance({ theme: "bright", reducedMotion: true, motion: "reduced" }) })
    expect(useSettings.getState().saved).toBe(before)
    expect(attributes.has("data-theme")).toBe(false)
    expect(stopNativeListener).toHaveBeenCalledOnce()
  })

  it("keeps an obsolete subscription inactive after a fresh mount", async () => {
    const stop = subscribeNativeState()
    await vi.waitFor(() => expect(bridge.emitTo).toHaveBeenCalledOnce())
    const obsolete = stateListener()
    stop?.()
    subscribeNativeState()
    await vi.waitFor(() => expect(bridge.emitTo).toHaveBeenCalledTimes(2))
    const current = stateListener()
    current({ payload: withAppearance({ theme: "bright", reducedMotion: true, motion: "reduced" }) })
    obsolete({ payload: withAppearance({ theme: "dark", reducedMotion: false, motion: "full" }) })
    expect(attributes.get("data-theme")).toBe("bright")
    expect(classes).toEqual(new Set(["reduce-motion"]))
  })

  it("rejects malformed appearance delivered by the bridge while preserving work", async () => {
    subscribeNativeState()
    await vi.waitFor(() => expect(bridge.emitTo).toHaveBeenCalledOnce())
    const committed = useSettings.getState().saved.appearance
    const receive = stateListener()
    for (const appearance of [null, [], { theme: "bright", reducedMotion: "true" }, { theme: "bright", reducedMotion: true, motion: "invalid" }]) {
      receive({ payload: { ...withAppearance(appearance), orb: "thinking" } })
      expect(useSettings.getState().saved.appearance).toBe(committed)
      expect(useFriday.getState().orb).toBe("thinking")
    }
  })

  it.each([null, undefined, [], 42, "invalid"].map(payload => ({ payload })))("ignores an invalid non-object state envelope: %j", async ({ payload }) => {
    subscribeNativeState()
    await vi.waitFor(() => expect(bridge.emitTo).toHaveBeenCalledOnce())
    const beforeFriday = useFriday.getState()
    const beforeSettings = useSettings.getState()
    stateListener()({ payload })
    expect(useFriday.getState()).toBe(beforeFriday)
    expect(useSettings.getState()).toBe(beforeSettings)
  })

  it("leaves browser fallback free of a native event subscription", async () => {
    vi.stubGlobal("window", {})
    expect(subscribeNativeState()).toBeUndefined()
    await import("@tauri-apps/api/event")
    expect(bridge.listen).not.toHaveBeenCalled()
    expect(bridge.emitTo).not.toHaveBeenCalled()
  })
})
