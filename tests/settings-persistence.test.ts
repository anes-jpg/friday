import { beforeEach, describe, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({ invoke: vi.fn(), update: vi.fn() }))
vi.mock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: mocks.invoke }))
vi.mock("../src/lib/store", () => ({ useFriday: { getState: () => ({ updateGlmSettings: mocks.update, setVoiceProfile: vi.fn(), setKokoroEndpoint: vi.fn(), setWakeWord: vi.fn(), setTheme: vi.fn() }), setState: vi.fn() } }))
import { useSettings, defaultSettings, validateSettings, providerPresets, selectedHeaderDrafts, type DesktopSettings } from "../src/lib/settings"
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(finish => { resolve = finish })
  return { promise, resolve }
}
beforeEach(() => {
  vi.clearAllMocks()
  const saved = defaultSettings()
  useSettings.setState({ saved, draft: structuredClone(saved), keys: {}, headers: {}, loaded: true, loading: false, saving: false, error: null })
  vi.stubGlobal("document", { documentElement: { classList: { toggle: vi.fn() } } })
})
describe("Settings commit behavior", () => {
  it("offers the Codex-compatible gateway without setting credentials or changing defaults", () => {
    expect(providerPresets.xingchi).toMatchObject({ baseUrl: "https://api.xingchiapi.com/v1", apiMode: "responses", model: "gpt-6.1-sol", requestHeaders: ["x-openai-actor-authorization"] })
    expect(providerPresets.xingchi).not.toHaveProperty("apiKey")
    expect(defaultSettings().profiles[0].hasKey).toBe(false)
    expect(useSettings.getState().keys).toEqual({})
    expect(useSettings.getState().headers).toEqual({})
  })
  it("keeps gateway header values out of settings, preserves newer edits, and clears only acknowledged values", async () => {
    const response = deferred<DesktopSettings>()
    mocks.invoke.mockReturnValueOnce(response.promise)
    useSettings.getState().edit(draft => ({ ...draft, profiles: draft.profiles.map(profile => ({ ...profile, requestHeaders: ["x-openai-actor-authorization"] })) }))
    useSettings.getState().setHeader("primary", "x-openai-actor-authorization", "submitted-header-token")
    const saving = useSettings.getState().save()
    useSettings.getState().setHeader("primary", "x-openai-actor-authorization", "new-header-token")
    const committed = { ...structuredClone(useSettings.getState().draft), revision: 1 }
    response.resolve(committed)
    expect(await saving).toBe(true)
    const payload = mocks.invoke.mock.calls[0][1] as { settings: DesktopSettings; headers: Record<string, Record<string, string>> }
    expect(payload.headers.primary).toEqual({ "x-openai-actor-authorization": "submitted-header-token" })
    expect(JSON.stringify(payload.settings)).not.toContain("submitted-header-token")
    expect(JSON.stringify(useSettings.getState().saved)).not.toContain("header-token")
    expect(useSettings.getState().headers.primary).toEqual({ "x-openai-actor-authorization": "new-header-token" })
    mocks.invoke.mockResolvedValueOnce({ ...committed, revision: 2 })
    expect(await useSettings.getState().save()).toBe(true)
    expect(useSettings.getState().headers).toEqual({})
  })
  it("retains failed gateway credential writes and removes orphan values from subsequent submissions", async () => {
    const profile = { ...defaultSettings().profiles[0], requestHeaders: ["x-gateway"] }
    useSettings.getState().edit(draft => ({ ...draft, profiles: [profile] }))
    useSettings.getState().setHeader("primary", "x-gateway", "private-header-token")
    mocks.invoke.mockRejectedValueOnce(new Error("Credential write failed"))
    expect(await useSettings.getState().save()).toBe(false)
    expect(useSettings.getState().headers.primary["x-gateway"]).toBe("private-header-token")
    expect(selectedHeaderDrafts([{ ...profile, requestHeaders: [] }], useSettings.getState().headers)).toEqual({})
    useSettings.getState().discard()
    expect(useSettings.getState().headers).toEqual({})
  })
  it("rejects malformed, duplicate or managed gateway headers before native writes", () => {
    for (const names of [["authorization"], ["Host"], ["x-custom", "x-custom"], ["bad name"], ["x-bad\r\ninjected"]]) {
      const settings = defaultSettings()
      settings.profiles[0].requestHeaders = names
      expect(validateSettings(settings)).not.toBeNull()
    }
    const settings = defaultSettings()
    settings.profiles[0].requestHeaders = ["x-openai-actor-authorization"]
    expect(validateSettings(settings)).toBeNull()
  })
  it("deletes removed header drafts so re-adding a name cannot revive an old credential", () => {
    const setNames = (names: string[]) => useSettings.getState().edit(draft => ({ ...draft, profiles: draft.profiles.map(profile => ({ ...profile, requestHeaders: names })) }))
    setNames(["x-gateway"])
    useSettings.getState().setHeader("primary", "x-gateway", "removed-private-token")
    setNames([])
    expect(useSettings.getState().headers).toEqual({})
    setNames(["x-gateway"])
    expect(selectedHeaderDrafts(useSettings.getState().draft.profiles, useSettings.getState().headers)).toEqual({})
  })
  it("renames a freshly edited header atomically without relying on a rendered snapshot", () => {
    useSettings.getState().edit(draft => ({ ...draft, profiles: draft.profiles.map(profile => ({ ...profile, requestHeaders: ["x-before"] })) }))
    useSettings.getState().setHeader("primary", "x-before", "fresh-private-value")
    useSettings.getState().renameHeader("primary", 0, "x-after")
    expect(useSettings.getState().headers.primary).toEqual({ "x-after": "fresh-private-value" })
    expect(useSettings.getState().draft.profiles[0].requestHeaders).toEqual(["x-after"])
  })
  it("retains the complete draft and credential after a failed native write", async () => {
    useSettings.getState().edit((draft) => ({ ...draft, profiles: draft.profiles.map((profile) => ({ ...profile, name: "My endpoint" })) }))
    useSettings.getState().setKey("primary", "private-test-value")
    mocks.invoke.mockRejectedValueOnce(new Error("Disk full"))
    expect(await useSettings.getState().save()).toBe(false)
    expect(useSettings.getState().saved.profiles[0].name).toBe("Primary provider")
    expect(useSettings.getState().draft.profiles[0].name).toBe("My endpoint")
    expect(useSettings.getState().keys.primary).toBe("private-test-value")
    expect(useSettings.getState().error).toContain("Disk full")
    expect(mocks.update).not.toHaveBeenCalled()
  })
  it("applies only the settings returned by a successful native commit", async () => {
    const committed = { ...defaultSettings(), revision: 3 }
    mocks.invoke.mockResolvedValueOnce(committed)
    useSettings.getState().setKey("primary", "private-test-value")
    expect(await useSettings.getState().save()).toBe(true)
    expect(useSettings.getState().saved.revision).toBe(3)
    expect(useSettings.getState().keys).toEqual({})
    const payload = mocks.invoke.mock.calls[0][1] as { settings: object; keys: object }
    expect(JSON.stringify(payload.settings)).not.toContain("private-test-value")
    expect(mocks.update).toHaveBeenCalledOnce()
  })
  it("preserves fields and replacement keys typed during a pending save", async () => {
    const response = deferred<DesktopSettings>()
    mocks.invoke.mockReturnValueOnce(response.promise)
    useSettings.getState().setKey("primary", "submitted-test-key")
    const saving = useSettings.getState().save()
    useSettings.getState().edit(draft => ({ ...draft, dailySpendCapUsd: 27, voice: { ...draft.voice, style: "witty" } }))
    useSettings.getState().setKey("primary", "newer-test-key")
    const committed = defaultSettings()
    committed.revision = 1
    committed.profiles[0].hasKey = true
    response.resolve(committed)
    expect(await saving).toBe(true)
    const state = useSettings.getState()
    expect(state.draft).toMatchObject({ revision: 1, dailySpendCapUsd: 27, voice: { style: "witty" } })
    expect(state.draft.profiles[0].hasKey).toBe(true)
    expect(state.keys).toEqual({ primary: "newer-test-key" })
    expect(state.saved).toEqual(committed)
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ dailySpendCapUsd: 5, hasKey: true }))
    const payload = mocks.invoke.mock.calls[0][1] as { settings: DesktopSettings; keys: Record<string, string> }
    expect(payload.settings.dailySpendCapUsd).toBe(5)
    expect(payload.keys).toEqual({ primary: "submitted-test-key" })
  })
  it("merges committed metadata without losing nested field edits", async () => {
    const response = deferred<DesktopSettings>()
    mocks.invoke.mockReturnValueOnce(response.promise)
    const saving = useSettings.getState().save()
    useSettings.getState().edit(draft => ({ ...draft,
      profiles: draft.profiles.map(profile => ({ ...profile, model: "new-model", fallback: true })),
      listening: { ...draft.listening, sensitivity: .8 },
      appearance: { ...draft.appearance, theme: "bright", motion: "reduced" },
      monitoring: { ...draft.monitoring, previewLimit: 4 },
    }))
    const committed = defaultSettings()
    committed.revision = 3
    committed.profiles[0].hasKey = true
    response.resolve(committed)
    await saving
    expect(useSettings.getState().draft).toMatchObject({ revision: 3,
      profiles: [{ id: "primary", model: "new-model", fallback: true, hasKey: true }],
      listening: { sensitivity: .8 }, appearance: { theme: "bright", motion: "reduced" }, monitoring: { previewLimit: 4 },
    })
  })
  it("preserves provider additions, removal, and current selection during save", async () => {
    const base = defaultSettings()
    base.profiles.push({ ...base.profiles[0], id: "second", name: "Second" })
    useSettings.setState({ saved: structuredClone(base), draft: structuredClone(base) })
    const response = deferred<DesktopSettings>()
    mocks.invoke.mockReturnValueOnce(response.promise)
    const saving = useSettings.getState().save()
    useSettings.getState().edit(draft => ({ ...draft, activeProfileId: "new",
      profiles: [draft.profiles[1], { ...draft.profiles[1], id: "new", name: "New" }],
    }))
    const committed = structuredClone(base)
    committed.revision = 1
    committed.profiles[1].hasKey = true
    response.resolve(committed)
    await saving
    const current = useSettings.getState().draft
    expect(current.activeProfileId).toBe("new")
    expect(current.profiles.map(profile => profile.id)).toEqual(["second", "new"])
    expect(current.profiles[0].hasKey).toBe(true)
    expect(current.profiles[1].hasKey).toBe(false)
  })
  it("clears only acknowledged keys and retains a newer empty key removal", async () => {
    const response = deferred<DesktopSettings>()
    mocks.invoke.mockReturnValueOnce(response.promise)
    useSettings.getState().setKey("primary", "submitted-test-key")
    const saving = useSettings.getState().save()
    useSettings.getState().setKey("primary", "")
    useSettings.getState().setKey("new", "new-profile-test-key")
    response.resolve({ ...defaultSettings(), revision: 1 })
    await saving
    expect(useSettings.getState().keys).toEqual({ primary: "", new: "new-profile-test-key" })
  })
  it("saves retained edits against the acknowledged revision on the next save", async () => {
    const response = deferred<DesktopSettings>()
    mocks.invoke.mockReturnValueOnce(response.promise)
    const first = useSettings.getState().save()
    useSettings.getState().edit(draft => ({ ...draft, dailySpendCapUsd: 27 }))
    useSettings.getState().setKey("primary", "next-test-key")
    response.resolve({ ...defaultSettings(), revision: 1 })
    await first
    const committed = { ...structuredClone(useSettings.getState().draft), revision: 2 }
    committed.profiles[0].hasKey = true
    mocks.invoke.mockResolvedValueOnce(committed)
    expect(await useSettings.getState().save()).toBe(true)
    const payload = mocks.invoke.mock.calls[1][1] as { settings: DesktopSettings; keys: Record<string, string> }
    expect(payload.settings).toMatchObject({ revision: 1, dailySpendCapUsd: 27 })
    expect(payload.keys).toEqual({ primary: "next-test-key" })
    expect(useSettings.getState().draft).toEqual(committed)
    expect(useSettings.getState().keys).toEqual({})
  })
  it("does not reapply an older save reply over a newer committed provider selection", async () => {
    const base = defaultSettings()
    base.profiles.push({ ...base.profiles[0], id: "second", name: "Second", model: "second-model" })
    useSettings.setState({ saved: structuredClone(base), draft: structuredClone(base) })
    const response = deferred<DesktopSettings>()
    mocks.invoke.mockReturnValueOnce(response.promise)
    const saving = useSettings.getState().save()
    const newer = { ...structuredClone(base), revision: 2, activeProfileId: "second" }
    useSettings.setState({ saved: newer, draft: structuredClone(newer) })
    response.resolve({ ...base, revision: 1 })
    await saving
    expect(useSettings.getState().saved).toBe(newer)
    expect(useSettings.getState().draft).toEqual(newer)
    expect(mocks.update).not.toHaveBeenCalled()
  })
  it("rejects invalid models, remote speech, and invalid capacity before writing", () => {
    const settings = defaultSettings()
    settings.profiles[0].model = ""
    expect(validateSettings(settings)).not.toBeNull()
    settings.profiles[0].model = "custom:model"
    settings.voice.endpoint = "https://speech.example/v1"
    expect(validateSettings(settings)).toContain("local")
    settings.voice.endpoint = "http://127.0.0.1:8880/v1"
    settings.monitoring.storageLimitGb = NaN
    expect(validateSettings(settings)).not.toBeNull()
  })
})
