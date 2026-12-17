import { create } from "zustand"
import { canonicalHarnessRuntimeConfig, type HarnessRuntimeConfig } from "./harness-runtime-config"

export const HARNESS_ACTIVITY_LIMITS = [14, 30, 50] as const
export type HarnessActivityLimit = typeof HARNESS_ACTIVITY_LIMITS[number]

export interface HarnessPreferences {
  showArchivedSessions: boolean
  rememberLastSession: boolean
  lastSelectedSessionId: string | null
  activityLimit: HarnessActivityLimit
  defaultProviderProfileId: string | null
  defaultWorkspace: string
  defaultRuntimeConfig: HarnessRuntimeConfig | null
}

interface HarnessRuntimePreferenceRecovery { value: unknown; message: string }
interface HarnessPreferenceStore {
  preferences: HarnessPreferences
  persistenceIssue: string | null
  runtimeConfigRecovery: HarnessRuntimePreferenceRecovery | null
  update: (patch: Partial<HarnessPreferences>) => void
}

const storageKey = "friday-harness-preferences-v1"
const defaults: HarnessPreferences = {
  showArchivedSessions: false,
  rememberLastSession: false,
  lastSelectedSessionId: null,
  activityLimit: 14,
  defaultProviderProfileId: null,
  defaultWorkspace: "active",
  defaultRuntimeConfig: null,
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function parseHarnessPreferences(value: unknown): { preferences: HarnessPreferences; issue: string | null; recovery: HarnessRuntimePreferenceRecovery | null } {
  if (!isRecord(value)) return { preferences: { ...defaults }, issue: "Saved Harness preferences could not be read. Defaults are active until you save a preference.", recovery: null }
  const activityLimit = HARNESS_ACTIVITY_LIMITS.find(limit => limit === value.activityLimit) ?? defaults.activityLimit
  const defaultProviderProfileId = typeof value.defaultProviderProfileId === "string" && value.defaultProviderProfileId.trim() ? value.defaultProviderProfileId : null
  const defaultWorkspace = typeof value.defaultWorkspace === "string" && value.defaultWorkspace.trim() ? value.defaultWorkspace : defaults.defaultWorkspace
  const lastSelectedSessionId = typeof value.lastSelectedSessionId === "string" && value.lastSelectedSessionId.trim() ? value.lastSelectedSessionId : null
  let defaultRuntimeConfig: HarnessRuntimeConfig | null = null
  let recovery: HarnessRuntimePreferenceRecovery | null = null
  try { defaultRuntimeConfig = canonicalHarnessRuntimeConfig(value.defaultRuntimeConfig) }
  catch { recovery = { value: value.defaultRuntimeConfig, message: "Saved working limits are invalid. Standard limits are active for new drafts. Review and save working limits below to replace the unreadable preference; existing conversations are unchanged." } }
  return { preferences: {
    showArchivedSessions: typeof value.showArchivedSessions === "boolean" ? value.showArchivedSessions : defaults.showArchivedSessions,
    rememberLastSession: typeof value.rememberLastSession === "boolean" ? value.rememberLastSession : defaults.rememberLastSession,
    lastSelectedSessionId, activityLimit, defaultProviderProfileId, defaultWorkspace, defaultRuntimeConfig,
  }, issue: null, recovery }
}

function readPreferences(): ReturnType<typeof parseHarnessPreferences> {
  try {
    const raw = localStorage.getItem(storageKey)
    if (!raw) return { preferences: { ...defaults }, issue: null, recovery: null }
    const value: unknown = JSON.parse(raw)
    return parseHarnessPreferences(value)
  } catch {
    return { preferences: { ...defaults }, issue: "Harness preferences are using defaults because browser storage is unavailable.", recovery: null }
  }
}

const initial = readPreferences()

export const useHarnessPreferences = create<HarnessPreferenceStore>((set, get) => ({
  preferences: initial.preferences,
  persistenceIssue: initial.issue,
  runtimeConfigRecovery: initial.recovery,
  update: patch => {
    const replacesRuntimeConfig = Object.prototype.hasOwnProperty.call(patch, "defaultRuntimeConfig")
    // Refuse malformed programmatic updates before mutating active or saved state.
    const defaultRuntimeConfig = canonicalHarnessRuntimeConfig(replacesRuntimeConfig ? patch.defaultRuntimeConfig : get().preferences.defaultRuntimeConfig)
    const preferences = { ...get().preferences, ...patch, defaultRuntimeConfig }
    const recovery = replacesRuntimeConfig ? null : get().runtimeConfigRecovery
    set({ preferences, runtimeConfigRecovery: recovery })
    try {
      // An unrelated display preference cannot silently replace unreadable limits.
      localStorage.setItem(storageKey, JSON.stringify({ ...preferences, ...(recovery ? { defaultRuntimeConfig: recovery.value } : {}) }))
      set({ persistenceIssue: null })
    } catch {
      // Keep the user's choice active for this app session even when persistent
      // browser storage is blocked or full. The UI reports that it won't survive
      // a reload, but the setting should still affect the current workspace.
      set({ persistenceIssue: "This preference is active for now but could not be saved to browser storage." })
    }
  },
}))
