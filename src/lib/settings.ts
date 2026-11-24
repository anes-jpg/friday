import { create } from "zustand"
import { invokeCommand, isDesktop } from "./ipc"
import { DEFAULT_AI_URL, DEFAULT_HEAVY_MODEL, DEFAULT_LIGHT_MODEL, validateProviderConfig } from "./ai-config"
import type { VoiceProfile } from "./voice"
import type { AiModel } from "./types"
import { applyMotionPreference, type MotionPreference } from "./motion-preference"

export interface ProviderProfile { id: string; name: string; baseUrl: string; model: string; lightModel: string; apiMode: "chat" | "responses"; hasKey: boolean; fallback: boolean }
export interface DesktopSettings {
  version: 2; revision: number; activeProfileId: string; profiles: ProviderProfile[]
  voice: { profile: string; endpoint: string; style: "calm" | "tactical" | "whisper" | "witty" }
  listening: { enabled: boolean; sensitivity: number }
  appearance: { theme: "dark" | "bright"; reducedMotion: boolean; motion?: MotionPreference }
  monitoring: { previewLimit: number; storageLimitGb: number }
  dailySpendCapUsd: number
}
export const defaultSettings = (): DesktopSettings => ({
  version: 2, revision: 0, activeProfileId: "primary",
  profiles: [{ id: "primary", name: "Primary provider", baseUrl: DEFAULT_AI_URL, model: DEFAULT_HEAVY_MODEL, lightModel: DEFAULT_LIGHT_MODEL, apiMode: "chat", hasKey: false, fallback: false }],
  voice: { profile: "en_GB-alba-medium", endpoint: "http://127.0.0.1:8880/v1", style: "calm" },
  listening: { enabled: false, sensitivity: .55 },
  appearance: { theme: "dark", reducedMotion: false },
  monitoring: { previewLimit: 2, storageLimitGb: 10 }, dailySpendCapUsd: 5,
})

export function validateSettings(settings: DesktopSettings): string | null {
  if (settings.appearance.motion !== undefined && !["system", "full", "reduced"].includes(settings.appearance.motion)) return "Choose System, Full or Reduced motion."
  if (!settings.profiles.length) return "Add at least one provider."
  if (!settings.profiles.some((profile) => profile.id === settings.activeProfileId)) return "Select an active provider."
  const ids = new Set<string>()
  for (const profile of settings.profiles) {
    if (ids.has(profile.id)) return "Provider IDs must be unique."
    ids.add(profile.id)
    if (!profile.name.trim()) return "Give each provider a name."
    const error = validateProviderConfig(profile.baseUrl, profile.model, profile.lightModel)
    if (error) return `${profile.name}: ${error}`
  }
  if (!Number.isFinite(settings.dailySpendCapUsd) || settings.dailySpendCapUsd < 0) return "Enter a daily spend cap of zero or more."
  if (![1, 2, 3, 4].includes(settings.monitoring.previewLimit)) return "Choose between one and four simultaneous previews."
  if (!Number.isFinite(settings.monitoring.storageLimitGb) || settings.monitoring.storageLimitGb < 1 || settings.monitoring.storageLimitGb > 1000) return "Set a recording limit between 1 and 1,000 GB."
  if (settings.listening.sensitivity < .2 || settings.listening.sensitivity > .95) return "Set wake-word sensitivity between 20% and 95%."
  try { const url = new URL(settings.voice.endpoint); if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return "Speech must use a local endpoint." } catch { return "Enter a valid local speech endpoint." }
  return null
}
export function profilesToModels(settings: DesktopSettings): AiModel[] {
  return settings.profiles.map((profile, priority) => ({
    id: profile.id, name: profile.name, provider: `profile:${profile.id}`, base_url: profile.baseUrl,
    capabilities: [profile.apiMode], priority, status: profile.id === settings.activeProfileId || profile.fallback ? "Normal" : "No traffic",
    is_active: profile.id === settings.activeProfileId, telemetry: { availability_pct: 0, ttft_p90_ms: 0, avg_latency_ms: 0, tracker_history: [] },
  }))
}
async function applySettings(settings: DesktopSettings) {
  // Settings is imported by the chat store. Load the runtime only when applying
  // a committed setting, so lazy workspace routes cannot initialize a cycle.
  const { useFriday } = await import("./store")
  if (useSettings.getState().saved !== settings) return
  const profile = settings.profiles.find((item) => item.id === settings.activeProfileId)
  const store = useFriday.getState()
  if (profile) store.updateGlmSettings({ baseUrl: profile.baseUrl, heavyModel: profile.model, lightModel: profile.lightModel, hasKey: profile.hasKey, dailySpendCapUsd: settings.dailySpendCapUsd })
  store.setVoiceProfile(settings.voice.profile as VoiceProfile)
  store.setKokoroEndpoint(settings.voice.endpoint)
  store.setWakeWord({ ...settings.listening, enabled:false })
  store.setTheme(settings.appearance.theme)
  useFriday.setState({ aiModels: profilesToModels(settings), activeModelId: settings.activeProfileId })
  applyMotionPreference(settings.appearance)
}

/** Accept committed values only where the draft still matches what was sent. */
function mergeUnchangedFields<T extends object>(submitted: T, current: T, committed: T): T {
  const merged = { ...committed }
  for (const key of Object.keys({ ...submitted, ...current }) as (keyof T)[]) {
    if (current[key] !== submitted[key]) merged[key] = current[key]
  }
  return merged
}

function mergeSavedDraft(submitted: DesktopSettings, current: DesktopSettings, committed: DesktopSettings): DesktopSettings {
  return {
    ...mergeUnchangedFields(submitted, current, committed),
    version: committed.version,
    revision: committed.revision,
    // Current membership/order preserves providers added or removed while saving.
    profiles: current.profiles.map(profile => {
      const sent = submitted.profiles.find(item => item.id === profile.id)
      const saved = committed.profiles.find(item => item.id === profile.id)
      return sent && saved
        ? { ...mergeUnchangedFields(sent, profile, saved), hasKey: saved.hasKey }
        : { ...profile, hasKey: saved?.hasKey ?? false }
    }),
    voice: mergeUnchangedFields(submitted.voice, current.voice, committed.voice),
    listening: mergeUnchangedFields(submitted.listening, current.listening, committed.listening),
    appearance: mergeUnchangedFields(submitted.appearance, current.appearance, committed.appearance),
    monitoring: mergeUnchangedFields(submitted.monitoring, current.monitoring, committed.monitoring),
  }
}

interface SettingsStore {
  saved: DesktopSettings; draft: DesktopSettings; loaded: boolean; loading: boolean; saving: boolean; error: string | null; keys: Record<string, string>
  hydrate: () => Promise<void>; edit: (update: (draft: DesktopSettings) => DesktopSettings) => void
  setKey: (id: string, key: string) => void; save: () => Promise<boolean>; discard: () => void
}
export const useSettings = create<SettingsStore>((set, get) => ({
  saved: defaultSettings(), draft: defaultSettings(), loaded: false, loading: false, saving: false, error: null, keys: {},
  hydrate: async () => {
    if (get().loaded || get().loading) return
    set({ loading: true, error: null })
    try {
      let settings: DesktopSettings
      if (isDesktop) settings = await invokeCommand<DesktopSettings>("get_desktop_settings")
      else {
        const raw = localStorage.getItem("friday-settings-v2")
        const { useFriday } = await import("./store")
        const legacy = useFriday.getState().glmSettings
        settings = raw ? JSON.parse(raw) as DesktopSettings : { ...defaultSettings(), profiles: [{ ...defaultSettings().profiles[0], baseUrl: legacy.baseUrl, model: legacy.heavyModel, lightModel: legacy.lightModel, hasKey: false }] }
      }
      const error = validateSettings(settings)
      if (error) throw new Error(error)
      set({ saved: settings, draft: structuredClone(settings), loaded: true })
      await applySettings(settings)
    } catch (error) { set({ error: String(error) }) }
    finally { set({ loading: false }) }
  },
  edit: (update) => set({ draft: update(get().draft), error: null }),
  setKey: (id, key) => set({ keys: { ...get().keys, [id]: key }, error: null }),
  save: async () => {
    if (get().saving) return false
    const submitted = structuredClone(get().draft)
    const submittedKeys = { ...get().keys }
    const error = validateSettings(submitted)
    if (error) { set({ error }); return false }
    set({ saving: true, error: null })
    try {
      let settings = structuredClone(submitted)
      if (isDesktop) settings = await invokeCommand<DesktopSettings>("save_desktop_settings", { settings, keys: submittedKeys })
      else {
        if (Object.values(submittedKeys).some(Boolean)) throw new Error("Save API keys from the Windows app. Browser preview does not store credentials.")
        settings.revision++
        localStorage.setItem("friday-settings-v2", JSON.stringify(settings))
      }
      set(current => ({
        // Another committed action (such as selecting a provider) can complete
        // before this reply arrives. Never roll its revision or runtime back.
        ...(settings.revision >= current.saved.revision
          ? { saved: settings, draft: mergeSavedDraft(submitted, current.draft, settings) }
          : {}),
        keys: Object.fromEntries(Object.entries(current.keys).filter(([id, key]) =>
          !Object.hasOwn(submittedKeys, id) || submittedKeys[id] !== key)),
        loaded: true,
      }))
      if (get().saved === settings) await applySettings(settings)
      return true
    } catch (error) { set({ error: String(error) }); return false }
    finally { set({ saving: false }) }
  },
  discard: () => set({ draft: structuredClone(get().saved), keys: {}, error: null }),
}))
