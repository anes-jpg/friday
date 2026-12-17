import { create } from "zustand"
import { invokeCommand, isDesktop } from "./ipc"
import { DEFAULT_AI_URL, DEFAULT_HEAVY_MODEL, DEFAULT_LIGHT_MODEL, validateProviderConfig } from "./ai-config"
import type { VoiceProfile } from "./voice"
import type { AiModel } from "./types"
import { applyMotionPreference, type MotionPreference } from "./motion-preference"

export interface ProviderProfile { id: string; name: string; baseUrl: string; model: string; lightModel: string; apiMode: "chat" | "responses"; requestHeaders?: string[]; hasKey: boolean; fallback: boolean }
export type ProviderHeaderDrafts = Record<string, Record<string, string>>
export const providerPresets: Record<string, Partial<ProviderProfile> & { name: string; baseUrl: string }> = {
  custom: { name: "Custom provider", baseUrl: "" },
  xingchi: { name: "Xingchi · Codex gateway", baseUrl: "https://api.xingchiapi.com/v1", apiMode: "responses", model: "gpt-6.1-sol", lightModel: "gpt-6.1-sol", requestHeaders: ["x-openai-actor-authorization"] },
  openai: { name: "OpenAI", baseUrl: "https://api.openai.com/v1" },
  deepseek: { name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1" }, agentrouter: { name: "AgentRouter", baseUrl: "https://agentrouter.org/v1" },
  ollama: { name: "Ollama", baseUrl: "http://127.0.0.1:11434/v1" }, lmstudio: { name: "LM Studio", baseUrl: "http://127.0.0.1:1234/v1" },
  glm: { name: "GLM", baseUrl: "https://open.bigmodel.cn/api/paas/v4" },
}
const managedHeaders = new Set(["authorization", "host", "cookie", "connection", "content-length", "content-type", "transfer-encoding", "proxy-authorization", "accept", "accept-encoding", "trailer", "te", "upgrade"])
export function validateProviderHeaders(names: string[]): string | null {
  if (names.length > 16) return "Use at most 16 gateway headers."
  const seen = new Set<string>()
  for (const name of names) {
    if (!/^[!#$%&'*+.^_`|~0-9a-z-]{1,128}$/.test(name) || seen.has(name) || managedHeaders.has(name)) return "Use unique lowercase gateway header names. Authorization and transport headers are managed by FRIDAY."
    seen.add(name)
  }
  return null
}
/** Filter stale draft rows out of the native credential write. */
export function selectedHeaderDrafts(profiles: ProviderProfile[], drafts: ProviderHeaderDrafts): ProviderHeaderDrafts {
  return Object.fromEntries(profiles.flatMap(profile => {
    const values = Object.fromEntries(Object.entries(drafts[profile.id] ?? {}).filter(([name, value]) => profile.requestHeaders?.includes(name) && value.length > 0))
    return Object.keys(values).length ? [[profile.id, values]] : []
  }))
}
export interface NotchSettings { enabled: boolean; revealOnHover: boolean; revealOnActivity: boolean; revealOnCustomEvent: boolean; position: "left" | "center" | "right"; topOffset: number; hideDelayMs: number }
export interface DesktopSettings {
  version: 2; revision: number; activeProfileId: string; profiles: ProviderProfile[]
  voice: { profile: string; endpoint: string; style: "calm" | "tactical" | "whisper" | "witty" }
  listening: { enabled: boolean; sensitivity: number }
  appearance: { theme: "dark" | "bright"; reducedMotion: boolean; motion?: MotionPreference }
  notch: NotchSettings
  monitoring: { previewLimit: number; storageLimitGb: number }
  dailySpendCapUsd: number
}
export const defaultSettings = (): DesktopSettings => ({
  version: 2, revision: 0, activeProfileId: "primary",
  profiles: [{ id: "primary", name: "Primary provider", baseUrl: DEFAULT_AI_URL, model: DEFAULT_HEAVY_MODEL, lightModel: DEFAULT_LIGHT_MODEL, apiMode: "chat", hasKey: false, fallback: false }],
  voice: { profile: "en_GB-alba-medium", endpoint: "http://127.0.0.1:8880/v1", style: "calm" },
  listening: { enabled: false, sensitivity: .55 },
  appearance: { theme: "dark", reducedMotion: false },
  notch: { enabled: true, revealOnHover: true, revealOnActivity: true, revealOnCustomEvent: true, position: "center", topOffset: 8, hideDelayMs: 4000 },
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
    if (!["chat", "responses"].includes(profile.apiMode)) return "Choose Chat Completions or Responses."
    const headerError = validateProviderHeaders(profile.requestHeaders ?? [])
    if (headerError) return `${profile.name}: ${headerError}`
  }
  if (!Number.isFinite(settings.dailySpendCapUsd) || settings.dailySpendCapUsd < 0) return "Enter a daily spend cap of zero or more."
  if (![1, 2, 3, 4].includes(settings.monitoring.previewLimit)) return "Choose between one and four simultaneous previews."
  if (!Number.isFinite(settings.monitoring.storageLimitGb) || settings.monitoring.storageLimitGb < 1 || settings.monitoring.storageLimitGb > 1000) return "Set a recording limit between 1 and 1,000 GB."
  if (settings.listening.sensitivity < .2 || settings.listening.sensitivity > .95) return "Set wake-word sensitivity between 20% and 95%."
  try { const url = new URL(settings.voice.endpoint); if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return "Speech must use a local endpoint." } catch { return "Enter a valid local speech endpoint." }
  if (!settings.notch || !["left", "center", "right"].includes(settings.notch.position)) return "Choose a valid command island position."
  if (![0, 4, 8, 12, 16, 24, 32].includes(settings.notch.topOffset)) return "Choose a supported command island edge spacing."
  if (![1000, 2500, 4000, 6000, 10000].includes(settings.notch.hideDelayMs)) return "Choose a supported command island hide delay."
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
    notch: mergeUnchangedFields(submitted.notch, current.notch, committed.notch),
    monitoring: mergeUnchangedFields(submitted.monitoring, current.monitoring, committed.monitoring),
  }
}

interface SettingsStore {
  saved: DesktopSettings; draft: DesktopSettings; loaded: boolean; loading: boolean; saving: boolean; error: string | null; keys: Record<string, string>; headers: ProviderHeaderDrafts
  hydrate: () => Promise<void>; edit: (update: (draft: DesktopSettings) => DesktopSettings) => void
  setKey: (id: string, key: string) => void; save: () => Promise<boolean>; discard: () => void
  setHeader: (id: string, name: string, value: string) => void
  renameHeader: (id: string, index: number, name: string) => void
}
export const useSettings = create<SettingsStore>((set, get) => ({
  saved: defaultSettings(), draft: defaultSettings(), loaded: false, loading: false, saving: false, error: null, keys: {}, headers: {},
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
        const defaults = defaultSettings()
        if (raw) {
          const restored = JSON.parse(raw) as Partial<DesktopSettings>
          settings = { ...defaults, ...restored, notch: { ...defaults.notch, ...restored.notch } }
        } else settings = { ...defaults, profiles: [{ ...defaults.profiles[0], baseUrl: legacy.baseUrl, model: legacy.heavyModel, lightModel: legacy.lightModel, hasKey: false }] }
      }
      const error = validateSettings(settings)
      if (error) throw new Error(error)
      set({ saved: settings, draft: structuredClone(settings), loaded: true })
      await applySettings(settings)
    } catch (error) { set({ error: String(error) }) }
    finally { set({ loading: false }) }
  },
  edit: (update) => set(current => {
    const draft = update(current.draft)
    const headers = Object.fromEntries(Object.entries(current.headers).flatMap(([id, values]) => {
      const names = draft.profiles.find(profile => profile.id === id)?.requestHeaders ?? []
      const retained = Object.fromEntries(Object.entries(values).filter(([name]) => names.includes(name)))
      return Object.keys(retained).length ? [[id, retained]] : []
    }))
    return { draft, headers, error: null }
  }),
  setKey: (id, key) => set({ keys: { ...get().keys, [id]: key }, error: null }),
  setHeader: (id, name, value) => set(current => ({ headers: { ...current.headers, [id]: { ...current.headers[id], [name]: value } }, error: null })),
  renameHeader: (id, index, name) => set(current => {
    const profile = current.draft.profiles.find(item => item.id === id)
    const names = [...(profile?.requestHeaders ?? [])]
    if (!profile || index < 0 || index >= names.length) return {}
    const oldName = names[index]
    const values = { ...current.headers[id] }
    const value = values[oldName]
    delete values[oldName]
    if (value !== undefined) values[name] = value
    names[index] = name
    return {
      draft: { ...current.draft, profiles: current.draft.profiles.map(item => item.id === id ? { ...item, requestHeaders: names } : item) },
      headers: { ...current.headers, [id]: values }, error: null,
    }
  }),
  save: async () => {
    if (get().saving) return false
    const submitted = structuredClone(get().draft)
    const submittedKeys = { ...get().keys }
    const submittedHeaders = selectedHeaderDrafts(submitted.profiles, get().headers)
    const error = validateSettings(submitted)
    if (error) { set({ error }); return false }
    set({ saving: true, error: null })
    try {
      let settings = structuredClone(submitted)
      if (isDesktop) settings = await invokeCommand<DesktopSettings>("save_desktop_settings", { settings, keys: submittedKeys, headers: submittedHeaders })
      else {
        if (Object.values(submittedKeys).some(Boolean) || Object.keys(submittedHeaders).length) throw new Error("Save API keys and gateway header values from the Windows app. Browser preview does not store credentials.")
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
        headers: Object.fromEntries(Object.entries(current.headers).flatMap(([id, values]) => {
          const retained = Object.fromEntries(Object.entries(values).filter(([name, value]) => submittedHeaders[id]?.[name] !== value))
          return Object.keys(retained).length ? [[id, retained]] : []
        })),
        loaded: true,
      }))
      if (get().saved === settings) await applySettings(settings)
      return true
    } catch (error) { set({ error: String(error) }); return false }
    finally { set({ saving: false }) }
  },
  discard: () => set({ draft: structuredClone(get().saved), keys: {}, headers: {}, error: null }),
}))
