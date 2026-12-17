import { beforeEach, describe, expect, it, vi } from "vitest"
import { parseHarnessPreferences, useHarnessPreferences } from "../src/lib/harness-preferences"
import { HARNESS_RUNTIME_DEFAULTS } from "../src/lib/harness-runtime-config"

const defaults = {
  showArchivedSessions: false,
  rememberLastSession: false,
  lastSelectedSessionId: null,
  activityLimit: 14 as const,
  defaultProviderProfileId: null,
  defaultWorkspace: "active",
  defaultRuntimeConfig: null,
}

beforeEach(() => {
  vi.stubGlobal("localStorage", {
    getItem: vi.fn(() => null),
    setItem: vi.fn(),
  })
  useHarnessPreferences.setState({ preferences: { ...defaults }, persistenceIssue: null, runtimeConfigRecovery: null })
})

describe("Harness preferences", () => {
  it("migrates existing records with standard working limits and validates complete custom limits", () => {
    expect(parseHarnessPreferences({ defaultWorkspace: "personal", activityLimit: 30 }).preferences).toMatchObject({ defaultWorkspace: "personal", activityLimit: 30, defaultRuntimeConfig: null })
    expect(parseHarnessPreferences({ defaultRuntimeConfig: HARNESS_RUNTIME_DEFAULTS }).preferences.defaultRuntimeConfig).toBeNull()
    expect(parseHarnessPreferences({ defaultRuntimeConfig: { ...HARNESS_RUNTIME_DEFAULTS, contextWindowTokens: 65_536 } }).preferences.defaultRuntimeConfig?.contextWindowTokens).toBe(65_536)
  })
  it("keeps an invalid saved policy visible until an explicit working-limits save", () => {
    const parsed = parseHarnessPreferences({ defaultRuntimeConfig: { contextWindowTokens: 65_536 }, rememberLastSession: true })
    expect(parsed.preferences.defaultRuntimeConfig).toBeNull()
    expect(parsed.recovery?.message).toContain("Saved working limits are invalid")
    useHarnessPreferences.setState({ preferences: parsed.preferences, runtimeConfigRecovery: parsed.recovery })
    useHarnessPreferences.getState().update({ activityLimit: 30 })
    expect(useHarnessPreferences.getState().runtimeConfigRecovery).not.toBeNull()
    expect(JSON.parse(vi.mocked(localStorage.setItem).mock.calls[0][1]).defaultRuntimeConfig).toEqual({ contextWindowTokens: 65_536 })
    useHarnessPreferences.getState().update({ defaultRuntimeConfig: null })
    expect(useHarnessPreferences.getState().runtimeConfigRecovery).toBeNull()
    expect(JSON.parse(vi.mocked(localStorage.setItem).mock.calls[1][1]).defaultRuntimeConfig).toBeNull()
  })
  it("refuses invalid updates and copies the saved policy independently of the caller", () => {
    const invalid = { ...HARNESS_RUNTIME_DEFAULTS, maxOutputTokens: 32_768 }
    expect(() => useHarnessPreferences.getState().update({ defaultRuntimeConfig: invalid })).toThrow(/less than/)
    expect(localStorage.setItem).not.toHaveBeenCalled()
    expect(useHarnessPreferences.getState().preferences.defaultRuntimeConfig).toBeNull()
    const custom = { ...HARNESS_RUNTIME_DEFAULTS, contextWindowTokens: 65_536 }
    useHarnessPreferences.getState().update({ defaultRuntimeConfig: custom })
    custom.contextWindowTokens = 131_072
    expect(useHarnessPreferences.getState().preferences.defaultRuntimeConfig?.contextWindowTokens).toBe(65_536)
  })
  it("keeps a changed preference active when browser storage fails", () => {
    vi.stubGlobal("localStorage", {
      getItem: vi.fn(() => null),
      setItem: vi.fn(() => { throw new Error("Storage is full") }),
    })

    useHarnessPreferences.getState().update({ showArchivedSessions: true })

    expect(useHarnessPreferences.getState().preferences.showArchivedSessions).toBe(true)
    expect(useHarnessPreferences.getState().persistenceIssue).toContain("active for now")
  })

  it("clears the storage notice after a preference saves", () => {
    useHarnessPreferences.setState({ persistenceIssue: "Earlier storage failure" })

    useHarnessPreferences.getState().update({ activityLimit: 30 })

    expect(useHarnessPreferences.getState().preferences.activityLimit).toBe(30)
    expect(useHarnessPreferences.getState().persistenceIssue).toBeNull()
    expect(localStorage.setItem).toHaveBeenCalledOnce()
  })

  it("stores a selected session for explicit restoration", () => {
    useHarnessPreferences.getState().update({ rememberLastSession: true, lastSelectedSessionId: "session-1" })

    expect(useHarnessPreferences.getState().preferences).toMatchObject({
      rememberLastSession: true,
      lastSelectedSessionId: "session-1",
    })
  })
})
