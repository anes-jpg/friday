import { useCallback, useEffect, useRef, useState } from "react"
import { useSettings, providerPresets, selectedHeaderDrafts, type ProviderProfile, type DesktopSettings } from "@/lib/settings"
import { useFriday, speakWithNativeVoice, stopNativeVoice } from "@/lib/store"
import { invokeCommand, isDesktop } from "@/lib/ipc"
import { ipcGetPiperStatus } from "@/lib/piper"
import { PIPER_VOICES } from "@/lib/kokoro"
import { useWindowMode } from "@/lib/window-mode"
import { Plus, Search, Clock, ArrowUpRight, Eye, EyeOff, Trash2, Check, RefreshCw, Play, Square, Monitor, Mic, Server, Volume2, Shield, Camera, Activity, BrainCircuit } from "lucide-react"
import { cn } from "@/lib/utils"
import { DailyPreferences } from "@/components/work/DailyPreferences"
import { useDailyWork } from "@/lib/daily-work"
import { SettingsHealth } from "./SettingsHealth"
import { SpeechSetup } from "@/components/voice/SpeechReadiness"
import { CompanionSettings } from "@/components/CompanionSettings"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { BlockReveal } from "@/components/ui/block-reveal"
import { motionPreference, type MotionPreference } from "@/lib/motion-preference"
import { useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation"
import { revealFridayNotch } from "@/components/hud/NotchBar"
import { HarnessSettings } from "@/components/workbench/HarnessSettings"
import { useActiveTabStrip } from "@/components/workbench/useActiveTabStrip"
import "@/styles/appearance-picker.css"

const savedNotchPreviewIdentity = (settings: DesktopSettings) => JSON.stringify([settings.revision, settings.notch, settings.appearance])

const speechVoices = Array.from(new Map(Object.values(PIPER_VOICES).map((voice) => [voice.id, voice])).values())

const categories = [
  { id: "providers", label: "Providers", icon: Server, description: "Endpoints, models, API mode, credentials and fallback" },
  { id: "harness", label: "Harness", icon: BrainCircuit, description: "Runtime readiness, session defaults and smart work context" },
  { id: "voice", label: "Voice", icon: Volume2, description: "Local speech, voice and delivery" },
  { id: "listening", label: "Listening", icon: Mic, description: "Wake word, microphone and sensitivity" },
  { id: "appearance", label: "Appearance", icon: Monitor, description: "Theme, motion, fullscreen and control room" },
  { id: "monitoring", label: "Monitoring", icon: Camera, description: "Camera preview limits, recording storage and retention" },
  { id: "security", label: "Privacy & spend", icon: Shield, description: "Credentials, confirmations and daily spend" },
  { id: "daily", label: "Daily workflow", icon: Clock, description: "Quick capture shortcut, timezone and launch view" },
  { id: "companion", label: "Android companion", icon: Monitor, description: "Phone pairing, desktop requests and device access" },
  { id: "diagnostics", label: "Diagnostics", icon: Activity, description: "Hardware and local service readiness" },
] as const
type Category = typeof categories[number]["id"]
const presets = providerPresets
function FormRow({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return <div className="settings-row"><div><span className="settings-row-title">{title}</span>{description && <p>{description}</p>}</div><div className="settings-row-control">{children}</div></div>
}
function Toggle({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: (value: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} className={cn("settings-switch", checked && "is-on")}><span /></button>
}
export function SettingsTab() {
  const { systemReduced } = useWorkspaceMotion()
  const { draft, saved, keys, headers, loaded, loading, saving, error, hydrate, edit, setKey, setHeader, renameHeader, save, discard } = useSettings()
  const settingsRequest = useDailyWork(state => state.settingsRequest)
  const [category, setCategoryState] = useState<Category>(() => settingsRequest?.section === "daily" ? "daily" : "providers")
  const [focusDailyShortcut, setFocusDailyShortcut] = useState(settingsRequest?.id)
  const [query, setQuery] = useState("")
  const [notchPreviewPending, setNotchPreviewPending] = useState(false)
  const [notchPreviewNotice, setNotchPreviewNotice] = useState<string | null>(null)
  const categoryRef = useRef(category)
  const notchPreviewTimer = useRef<number | null>(null)
  const notchPreviewGeneration = useRef(0)
  const notchPreviewCleanup = useRef<(() => void) | null>(null)
  const clearPendingNotchPreview = useCallback(() => {
    notchPreviewGeneration.current++
    const pending = notchPreviewTimer.current !== null
    if (notchPreviewTimer.current !== null) window.clearTimeout(notchPreviewTimer.current)
    notchPreviewTimer.current = null
    notchPreviewCleanup.current?.()
    notchPreviewCleanup.current = null
    return pending
  }, [])
  const cancelNotchPreview = useCallback((message = "Preview canceled.") => {
    if (!clearPendingNotchPreview()) return
    setNotchPreviewPending(false)
    setNotchPreviewNotice(message)
  }, [clearPendingNotchPreview])
  const categoryList = useActiveTabStrip<HTMLElement>(category + ":" + query)
  const setCategory = useCallback((next: Category) => {
    if (categoryRef.current !== next) cancelNotchPreview()
    categoryRef.current = next
    setCategoryState(next)
  }, [cancelNotchPreview])
  useEffect(() => () => { clearPendingNotchPreview() }, [clearPendingNotchPreview])
  useEffect(() => {
    if (!settingsRequest) return
    setCategory("daily"); setQuery(""); setFocusDailyShortcut(settingsRequest.id)
    useDailyWork.setState(state => state.settingsRequest?.id === settingsRequest.id ? { settingsRequest: undefined } : {})
  }, [settingsRequest, setCategory])
  const [selected, setSelected] = useState(draft.activeProfileId)
  const [showKey, setShowKey] = useState(false)
  const [testing, setTesting] = useState(false)
  const [connection, setConnection] = useState<{ ok: boolean; message: string } | null>(null)
  const [savedNotice, setSavedNotice] = useState(false)
  const [auditioning, setAuditioning] = useState(false)
  const [diagnostics, setDiagnostics] = useState<{ piper: boolean | null; hardware: string | null }>({ piper: null, hardware: null })
  const [diagnosticError, setDiagnosticError] = useState<string | null>(null)
  const [removing, setRemoving] = useState(false)
  const testGeneration = useRef(0)
  const selectedRef = useRef(selected)
  useEffect(() => () => { testGeneration.current++ }, [])
  useEffect(() => { void hydrate() }, [hydrate])
  const profile = draft.profiles.find((item) => item.id === selected) ?? draft.profiles[0]
  const connectionIdentity = JSON.stringify([profile, keys[profile?.id], headers[profile?.id]])
  useEffect(() => { testGeneration.current++; setTesting(false); setConnection(null) }, [connectionIdentity])
  const invalidateTest = () => { testGeneration.current++; setTesting(false); setConnection(null) }
  const selectProfile = (id: string) => { selectedRef.current = id; setSelected(id); invalidateTest() }
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved) || Object.keys(keys).length > 0 || Object.keys(selectedHeaderDrafts(draft.profiles, headers)).length > 0
  const update = (patch: Partial<DesktopSettings>) => { setSavedNotice(false); edit((current) => ({ ...current, ...patch })) }
  const updateProfile = (patch: Partial<ProviderProfile>) => {
    invalidateTest(); setSavedNotice(false)
    edit((current) => ({ ...current, profiles: current.profiles.map((item) => item.id === profile.id ? { ...item, ...patch } : item) }))
  }
  const addProvider = () => {
    const id = crypto.randomUUID()
    const added: ProviderProfile = { id, name: "New provider", baseUrl: "", model: "", lightModel: "", apiMode: "chat", hasKey: false, fallback: false }
    update({ profiles: [...draft.profiles, added] }); selectProfile(id)
  }
  const test = async () => {
    const generation = ++testGeneration.current, snapshot = structuredClone(profile), apiKey = keys[profile.id]
    const headerSnapshot = selectedHeaderDrafts([snapshot], headers)[snapshot.id] ?? {}
    const current = () => {
      const state = useSettings.getState(), visible = state.draft.profiles.find(item => item.id === selectedRef.current) ?? state.draft.profiles[0]
      return generation === testGeneration.current && JSON.stringify(visible) === JSON.stringify(snapshot) && state.keys[snapshot.id] === apiKey && JSON.stringify(selectedHeaderDrafts([snapshot], state.headers)[snapshot.id] ?? {}) === JSON.stringify(headerSnapshot)
    }
    setTesting(true); setConnection(null)
    try {
      if (!isDesktop) throw new Error("Connection tests require the Windows app.")
      const message = await invokeCommand<string>("test_provider_profile", { profile: snapshot, apiKey, headers: headerSnapshot })
      if (current()) setConnection({ ok: true, message })
    } catch (error) { if (current()) setConnection({ ok: false, message: String(error) }) }
    finally { if (generation === testGeneration.current) setTesting(false) }
  }
  const checkDiagnostics = async () => {
    setDiagnosticError(null)
    const results = await Promise.allSettled([
      ipcGetPiperStatus(),
      isDesktop ? invokeCommand<{ cpu_percent: number; ram_used_mb: number; ram_total_mb: number; gpu: { name: string } }>("get_hardware_vitals") : Promise.reject(new Error("Hardware diagnostics require the Windows app.")),
    ])
    setDiagnostics({ piper: results[0].status === "fulfilled" ? results[0].value.ready : false, hardware: results[1].status === "fulfilled" ? `${results[1].value.gpu.name} · ${Math.round(results[1].value.ram_used_mb / 1024)} / ${Math.round(results[1].value.ram_total_mb / 1024)} GB RAM` : null })
    if (results[1].status === "rejected") setDiagnosticError(String(results[1].reason))
  }
  const notchPreviewUnavailable = !isDesktop ? "Available in the Windows app."
    : !loaded || loading || saving ? "Wait for saved settings to finish loading or saving."
    : !saved.notch.enabled ? "Enable the command island and save to preview it."
    : !saved.notch.revealOnCustomEvent ? "Enable extension-event reveals and save to preview them."
    : null
  const requestNotchPreview = () => {
    if (notchPreviewTimer.current !== null) { cancelNotchPreview(); return }
    const state = useSettings.getState(), owner = useFriday.getState().tab
    if (!isDesktop || !state.loaded || state.loading || state.saving || !state.saved.notch.enabled
      || !state.saved.notch.revealOnCustomEvent || categoryRef.current !== "appearance"
      || (owner !== "settings" && owner !== "models") || useDailyWork.getState().settingsRequest) return
    const committed = state.saved, identity = savedNotchPreviewIdentity(committed)
    const generation = ++notchPreviewGeneration.current
    const current = () => {
      const latest = useSettings.getState()
      return generation === notchPreviewGeneration.current && notchPreviewTimer.current !== null
        && categoryRef.current === "appearance" && useFriday.getState().tab === owner
        && !useDailyWork.getState().settingsRequest && latest.loaded && !latest.loading && !latest.saving
        && latest.saved === committed && savedNotchPreviewIdentity(latest.saved) === identity
        && latest.saved.notch.enabled && latest.saved.notch.revealOnCustomEvent
    }
    const invalidated = () => {
      if (generation === notchPreviewGeneration.current) cancelNotchPreview("Preview canceled because Settings or saved preferences changed.")
    }
    const unsubscribeSettings = useSettings.subscribe((latest, previous) => {
      if (latest.loaded !== previous.loaded || latest.loading !== previous.loading || latest.saving !== previous.saving
        || latest.saved !== committed || savedNotchPreviewIdentity(latest.saved) !== identity) invalidated()
    })
    const unsubscribeOwner = useFriday.subscribe((latest, previous) => { if (latest.tab !== previous.tab) invalidated() })
    const unsubscribeNavigation = useDailyWork.subscribe((latest) => { if (latest.settingsRequest) invalidated() })
    notchPreviewCleanup.current = () => { unsubscribeSettings(); unsubscribeOwner(); unsubscribeNavigation() }
    notchPreviewTimer.current = window.setTimeout(() => {
      if (!current()) { invalidated(); return }
      clearPendingNotchPreview()
      setNotchPreviewPending(false)
      revealFridayNotch({ durationMs: committed.notch.hideDelayMs })
      setNotchPreviewNotice("Preview requested. It only appears over other apps and expires automatically.")
    }, 3_000)
    setNotchPreviewPending(true)
    setNotchPreviewNotice("Preview starts in 3 seconds. Switch to another app.")
  }
  const visibleCategories = categories.filter((item) => (item.label + " " + item.description).toLowerCase().includes(query.toLowerCase()))
  return (
    <div className="settings-workspace">
      <aside className="settings-index">
        <div className="settings-index-title"><span className="instrument-label">Workspace preferences</span><h1 className="page-heading">Settings</h1></div>
        <div className="settings-search"><Search size={15} /><input aria-label="Search settings" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a setting" /></div>
        <nav ref={categoryList} aria-label="Settings categories">{visibleCategories.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-current={id === category ? "page" : undefined} onClick={() => setCategory(id)} className={cn(id === category && "is-selected")}><Icon size={16} /><span>{label}</span></button>)}</nav>
        {visibleCategories.length === 0 && <p className="settings-index-note">No settings found. Try “voice” or “models”.</p>}
        <div className="settings-index-note">Changes stay in your draft until you save.{!isDesktop && <p>Browser preview · credentials and native services require Windows.</p>}</div>
      </aside>
      <div className="settings-main">
        <div className={cn("settings-scroll", category === "providers" && "settings-scroll-providers")}>
          <header className="settings-page-title"><span className="instrument-label">Settings / {categories.find((item) => item.id === category)?.label}</span><h2 className="page-heading">{categories.find((item) => item.id === category)?.label}</h2><p>{categories.find((item) => item.id === category)?.description}.</p></header>
          {loading && <BlockReveal loading label="Reading saved settings" />}
          {category === "providers" && profile && (
            <div className="provider-layout">
              <div className="provider-index">
                <div className="provider-index-header"><span className="instrument-label">{draft.profiles.length} providers</span><button type="button" aria-label="Add provider" title="Add provider" onClick={addProvider}><Plus size={16} /></button></div>
                {draft.profiles.map((item) => <button type="button" key={item.id} aria-pressed={profile.id === item.id} className={cn("provider-item", profile.id === item.id && "is-selected")} onClick={() => { selectProfile(item.id); setRemoving(false) }}><span>{item.name}</span><small>{item.model || "Choose a model"}</small>{item.id === draft.activeProfileId && <small className="provider-current">Current</small>}</button>)}
                <button type="button" className="quiet-action mt-4 w-full" onClick={addProvider}><Plus size={15} />Add provider</button>
              </div>
              <section className="provider-detail" aria-label="Provider details">
                <div className="provider-detail-title"><h3>{profile.name}</h3><button type="button" className="quiet-action" onClick={() => update({ activeProfileId: profile.id })} disabled={draft.activeProfileId === profile.id}>{draft.activeProfileId === profile.id ? <><Check size={14} />Current provider</> : "Use this provider"}</button></div>
                <Tabs defaultValue="connection" className="provider-panels"><TabsList aria-label="Provider configuration"><TabsTrigger value="connection">Connection</TabsTrigger><TabsTrigger value="credentials">Credentials</TabsTrigger><TabsTrigger value="routing">Routing</TabsTrigger></TabsList><TabsContent value="connection"><BlockReveal key={profile.id}>
                <label className="settings-field">Start from a preset<select aria-label="Provider preset" defaultValue="custom" onChange={(event) => { const preset = presets[event.target.value]; if (preset) updateProfile(preset) }}>{Object.entries(presets).map(([id, preset]) => <option key={id} value={id}>{preset.name}</option>)}</select></label>
                <label className="settings-field">Display name<input value={profile.name} onChange={(event) => updateProfile({ name: event.target.value })} /></label>
                <label className="settings-field">Base URL<input aria-label="Base URL" type="url" spellCheck={false} value={profile.baseUrl} placeholder="https://your-provider.example/v1" onChange={(event) => updateProfile({ baseUrl: event.target.value })} /><small>Any OpenAI-compatible local or remote endpoint.</small></label>
                <div className="settings-field-pair">
                  <label className="settings-field">API mode<select aria-label="API mode" value={profile.apiMode} onChange={(event) => updateProfile({ apiMode: event.target.value as ProviderProfile["apiMode"] })}><option value="chat">Chat Completions</option><option value="responses">Responses</option></select></label>
                  <label className="settings-field">Exact model ID<input spellCheck={false} value={profile.model} onChange={(event) => updateProfile({ model: event.target.value, lightModel: profile.lightModel === profile.model || !profile.lightModel ? event.target.value : profile.lightModel })} placeholder="Model ID from your provider" /></label>
                </div>
                </BlockReveal></TabsContent><TabsContent value="credentials"><BlockReveal>
                <label className="settings-field">API key<div className="settings-secret"><input aria-label="API key" type={showKey ? "text" : "password"} value={keys[profile.id] ?? ""} autoComplete="new-password" spellCheck={false} placeholder={profile.hasKey ? "Stored · enter a replacement" : "Optional for local endpoints"} onChange={(event) => { invalidateTest(); setKey(profile.id, event.target.value) }} /><button type="button" aria-label={showKey ? "Hide API key" : "Show API key"} onClick={() => setShowKey(!showKey)}>{showKey ? <EyeOff size={16} /> : <Eye size={16} />}</button></div><small>{isDesktop ? "Stored in Windows Credential Manager per provider." : "API keys can be saved in the Windows app."}</small></label>
                <fieldset className="flex min-w-0 flex-col gap-4">
                  <legend className="settings-row-title mb-2">Gateway headers</legend>
                  <p className="text-xs text-muted-foreground">Add headers required by your gateway. Values stay hidden after saving. Remove a row to remove its saved value.</p>
                  {(profile.requestHeaders ?? []).map((name, index) => <div key={`${profile.id}-${index}`} className="flex min-w-0 flex-col gap-2">
                    <label className="settings-field">Header name {index + 1}<input aria-label={`Gateway header name ${index + 1}`} value={name} spellCheck={false} autoComplete="off" placeholder="x-openai-actor-authorization" onChange={event => {
                      invalidateTest(); setSavedNotice(false)
                      renameHeader(profile.id, index, event.target.value.toLowerCase())
                    }} /></label>
                    <label className="settings-field">Header value {index + 1}<input aria-label={`Gateway header value ${index + 1}`} type="password" value={headers[profile.id]?.[name] ?? ""} autoComplete="new-password" spellCheck={false} placeholder="Enter value · blank keeps a saved value" onChange={event => { invalidateTest(); setHeader(profile.id, name, event.target.value) }} /></label>
                    <button type="button" className="quiet-action self-start" aria-label={`Remove gateway header ${index + 1}`} onClick={() => updateProfile({ requestHeaders: (profile.requestHeaders ?? []).filter((_, row) => row !== index) })}><Trash2 size={14} />Remove header</button>
                  </div>)}
                  <button type="button" className="quiet-action self-start" disabled={(profile.requestHeaders?.length ?? 0) >= 16} onClick={() => updateProfile({ requestHeaders: [...(profile.requestHeaders ?? []), ""] })}><Plus size={14} />Add header</button>
                  <small className="text-xs text-muted-foreground">API keys and header values are entered separately. FRIDAY never imports credentials from Codex.</small>
                </fieldset>
                </BlockReveal></TabsContent><TabsContent value="routing"><BlockReveal>
                <label className="settings-field">Lightweight model ID<input spellCheck={false} value={profile.lightModel} onChange={(event) => updateProfile({ lightModel: event.target.value })} /><small>Used for simpler instructions. IDs are sent exactly as entered.</small></label>
                <FormRow title="Allow fallback" description="Use this profile if the current provider fails. Its own credentials are used."><Toggle label="Allow provider fallback" checked={profile.fallback} onChange={(fallback) => updateProfile({ fallback })} /></FormRow>
                </BlockReveal></TabsContent></Tabs>
                <div className="provider-detail-actions"><button type="button" className="quiet-action" disabled={testing} onClick={() => void test()}><RefreshCw size={14} />{testing ? "Testing…" : "Test connection"}</button>{draft.profiles.length > 1 && <button type="button" className="quiet-action" onClick={() => setRemoving(!removing)}><Trash2 size={14} />Remove</button>}</div>
                {removing && <div className="settings-notice"><p>Remove {profile.name} from your profiles?</p><button type="button" className="quiet-action mt-2" onClick={() => { const profiles = draft.profiles.filter((item) => item.id !== profile.id); update({ profiles, activeProfileId: draft.activeProfileId === profile.id ? profiles[0].id : draft.activeProfileId }); selectProfile(profiles[0].id); setRemoving(false) }}>Remove provider</button></div>}
                {connection && <p role="status" className={cn("settings-notice", !connection.ok && "is-error")}>{connection.message}</p>}
              </section>
            </div>
          )}
          {category === "harness" && <HarnessSettings onOpenProviderSettings={() => setCategory("providers")} />}
          {category === "voice" && <div className="settings-section">
            <SpeechSetup />
            <FormRow title="Voice" description="Speech stays on your device. A voice must be installed before it can speak."><select aria-label="Speech voice" value={draft.voice.profile} onChange={(event) => update({ voice: { ...draft.voice, profile: event.target.value } })}>{speechVoices.map((voice) => <option key={voice.id} value={voice.id}>{voice.name}</option>)}</select></FormRow>
            <FormRow title="Delivery" description="The character of spoken responses."><select aria-label="Speech delivery" value={draft.voice.style} onChange={(event) => update({ voice: { ...draft.voice, style: event.target.value as DesktopSettings["voice"]["style"] } })}><option value="calm">Calm</option><option value="tactical">Direct</option><option value="whisper">Quiet</option><option value="witty">Conversational</option></select></FormRow>
            <FormRow title="Local speech endpoint" description="Only loopback endpoints are accepted."><input aria-label="Local speech endpoint" value={draft.voice.endpoint} onChange={(event) => update({ voice: { ...draft.voice, endpoint: event.target.value } })} /></FormRow>
            <button type="button" className="quiet-action mt-6" disabled={!isDesktop} onClick={() => { if (auditioning) { stopNativeVoice(); setAuditioning(false) } else { setAuditioning(true); speakWithNativeVoice("I'm here. What are we working on?", () => setAuditioning(false)) } }}>{auditioning ? <Square size={14} /> : <Play size={14} />}{auditioning ? "Stop preview" : "Preview saved voice"}</button>
            <p className="settings-help">Preview uses your saved voice. Save the draft to apply a new voice.</p>
          </div>}
          {category === "listening" && <div className="settings-section">
            <FormRow title="Wake-word listening" description="A real wake-word detector is not connected in this candidate."><span>Unavailable / disabled</span></FormRow>
            <FormRow title="Push to talk" description="Hold Alt+Shift to speak. Tap to toggle. Escape interrupts the current turn."><kbd>Alt + Shift</kbd></FormRow>
            <p className="settings-help">Enabling a preference does not confirm the speech models are ready. Check Diagnostics for service readiness.</p>
          </div>}
          {category === "appearance" && <div className="settings-section appearance-preferences">
            <fieldset className="appearance-picker">
              <legend className="settings-row-title"><Monitor size={16} aria-hidden="true" />Theme</legend>
              <div className="appearance-options">
                {(["bright", "dark"] as const).map(theme => (
                  <label key={theme} className="appearance-option" data-preview={theme}>
                    <input type="radio" className="sr-only" name="appearance-theme" value={theme}
                      checked={draft.appearance.theme === theme}
                      onChange={() => update({ appearance: { ...draft.appearance, theme } })} />
                    <span className="appearance-window" aria-hidden="true"><span /><i /><b /></span>
                    <span className="appearance-caption">{theme === "bright" ? "Light" : "Dark"}
                      {draft.appearance.theme === theme && <Check size={14} aria-hidden="true" />}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <FormRow title="Motion" description={`System currently requests ${systemReduced ? "reduced" : "full"} motion. Full enables FRIDAY’s transitions without changing your system settings.`}><select aria-label="Motion preference" value={motionPreference(draft.appearance)} onChange={event => { const motion = event.target.value as MotionPreference; update({ appearance: { ...draft.appearance, motion, reducedMotion: motion === "reduced" } }) }}><option value="system">System</option><option value="full">Full</option><option value="reduced">Reduced</option></select></FormRow>
            <FormRow title="Fullscreen" description="Keep the current workspace and use the whole display."><button type="button" className="quiet-action" onClick={() => void useWindowMode.getState().toggleFullscreen()}>Toggle <kbd>F11</kbd></button></FormRow>
            <FormRow title="Spatial control room" description="Open the map and spatial tools. Exiting restores your previous fullscreen state."><button type="button" className="quiet-action" onClick={() => window.dispatchEvent(new CustomEvent("friday:trigger-hud-boot"))}>Open <ArrowUpRight size={14} /></button></FormRow>
            <div className="settings-group-heading"><h3>Command island</h3><p>Your desktop companion while you work in other apps. Keep FRIDAY running or minimized.</p></div>
            <FormRow title="Enable command island" description="Stays tucked away while idle and hides while FRIDAY is in front. Reveal it over other apps with top-edge hover or configured activity and events."><Toggle label="Enable command island" checked={draft.notch.enabled} onChange={(enabled) => update({ notch: { ...draft.notch, enabled } })} /></FormRow>
            <FormRow title="Reveal on top-edge hover" description="Move the pointer to its configured top-edge position to open the island without switching away from your current app."><Toggle label="Reveal command island on top-edge hover" checked={draft.notch.revealOnHover} disabled={!draft.notch.enabled} onChange={(revealOnHover) => update({ notch: { ...draft.notch, revealOnHover } })} /></FormRow>
            <FormRow title="Reveal during FRIDAY activity" description="Show the island while a voice or work turn is active, then tuck it after the selected delay. Internal extensions can also dispatch friday:reveal-notch."><Toggle label="Reveal command island during FRIDAY activity" checked={draft.notch.revealOnActivity} disabled={!draft.notch.enabled} onChange={(revealOnActivity) => update({ notch: { ...draft.notch, revealOnActivity } })} /></FormRow>
            <FormRow title="Reveal on extension events" description="Allow plugins and MCP workflows to reveal the island through the friday:reveal-notch event. Fullscreen readiness stays available as a system cue."><Toggle label="Reveal command island on extension events" checked={draft.notch.revealOnCustomEvent} disabled={!draft.notch.enabled} onChange={(revealOnCustomEvent) => update({ notch: { ...draft.notch, revealOnCustomEvent } })} /></FormRow>
            <FormRow title="Top-edge position" description="Choose where the hidden hover target and the expanded island sit."><select aria-label="Command island position" value={draft.notch.position} disabled={!draft.notch.enabled} onChange={(event) => update({ notch: { ...draft.notch, position: event.target.value as DesktopSettings["notch"]["position"] } })}><option value="left">Top left</option><option value="center">Top center</option><option value="right">Top right</option></select></FormRow>
            <FormRow title="Top spacing" description="Move the island down from the display edge."><select aria-label="Command island top spacing" value={draft.notch.topOffset} disabled={!draft.notch.enabled} onChange={(event) => update({ notch: { ...draft.notch, topOffset: Number(event.target.value) } })}>{[0, 4, 8, 12, 16, 24, 32].map((value) => <option key={value} value={value}>{value === 0 ? "Flush" : `${value} px`}</option>)}</select></FormRow>
            <FormRow title="Auto-hide delay" description="How long to keep an activity or event reveal on screen after the turn ends."><select aria-label="Command island auto-hide delay" value={draft.notch.hideDelayMs} disabled={!draft.notch.enabled} onChange={(event) => update({ notch: { ...draft.notch, hideDelayMs: Number(event.target.value) } })}>{[[1000, "1 second"], [2500, "2.5 seconds"], [4000, "4 seconds"], [6000, "6 seconds"], [10000, "10 seconds"]].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></FormRow>
            <FormRow title="Preview saved command island" description="Start a preview after three seconds so you can switch to another app."><button type="button" className="quiet-action" disabled={!notchPreviewPending && notchPreviewUnavailable !== null} onClick={requestNotchPreview}>{notchPreviewPending ? <Square size={14} /> : <Play size={14} />}{notchPreviewPending ? "Cancel preview" : "Preview saved command island"}</button></FormRow>
            <p className="settings-help">Uses saved position, spacing, appearance and auto-hide delay. Save changes to preview your draft.</p>
            {notchPreviewUnavailable && <p className="settings-help">{notchPreviewUnavailable}</p>}
            {notchPreviewNotice && <p role="status" className="settings-notice">{notchPreviewNotice}</p>}
            <FormRow title="Startup" description="Quiet readiness check. No startup sound or decorative loading percentage."><span className="instrument-label">Sound off</span></FormRow>
          </div>}
          {category === "monitoring" && <div className="settings-section">
            <FormRow title="Simultaneous previews" description="Additional cameras stay paused until you focus them."><select aria-label="Simultaneous camera previews" value={draft.monitoring.previewLimit} onChange={(event) => update({ monitoring: { ...draft.monitoring, previewLimit: Number(event.target.value) } })}>{[1, 2, 3, 4].map((value) => <option key={value} value={value}>{value} {value === 1 ? "preview" : "previews"}</option>)}</select></FormRow>
            <FormRow title="Recording storage limit" description="Stop new recordings when this limit is reached."><div className="settings-unit-input"><input type="number" aria-label="Recording storage limit" min="1" max="1000" value={draft.monitoring.storageLimitGb} onChange={(event) => update({ monitoring: { ...draft.monitoring, storageLimitGb: Number(event.target.value) } })} /><span>GB</span></div></FormRow>
            <FormRow title="Recording" description="Recording starts manually. Camera audio is off. Manual recordings are kept until you delete them."><span className="instrument-label">Manual</span></FormRow>
            <button type="button" className="quiet-action mt-6" onClick={() => useFriday.getState().setTab("cameras")}>Manage cameras <ArrowUpRight size={14} /></button>
          </div>}
          {category === "security" && <div className="settings-section">
            <FormRow title="Daily spend cap" description="Saved as your budget preference. Provider billing remains the authority for actual spend."><div className="settings-unit-input"><span>$</span><input aria-label="Daily spend cap" type="number" min="0" step="0.5" value={draft.dailySpendCapUsd} onChange={(event) => update({ dailySpendCapUsd: Number(event.target.value) })} /></div></FormRow>
            <FormRow title="Credentials" description="Each provider owns its key. Saved keys are never returned to the interface."><span className="instrument-label">Windows Credential Manager</span></FormRow>
            <FormRow title="Action confirmation" description="Routine actions run directly. Sensitive actions require a preview; high-risk actions require “confirm”."><span className="instrument-label">Three tiers</span></FormRow>
            <FormRow title="Mobile access" description="Pair phones and manage their access in Android companion settings."><button type="button" className="quiet-action" onClick={() => setCategory("companion")}>Manage companion</button></FormRow>
          </div>}
          {category === "daily" && <DailyPreferences focusShortcut={focusDailyShortcut} />}
          {category === "companion" && <CompanionSettings />}
          {category === "diagnostics" && <div className="settings-section">
            <SettingsHealth />
            <button type="button" className="quiet-action" onClick={() => void checkDiagnostics()}><RefreshCw size={14} />Check services</button>
            <FormRow title="Local speech engine"><span>{diagnostics.piper === null ? "Not checked" : diagnostics.piper ? "Ready" : "Unavailable"}</span></FormRow>
            <FormRow title="Hardware"><span>{diagnostics.hardware ?? "Not checked"}</span></FormRow>
            {diagnosticError && <p className="settings-notice" role="status">{diagnosticError}</p>}
            <button type="button" className="quiet-action mt-6" onClick={() => window.dispatchEvent(new CustomEvent("friday:open-onboarding"))}>Open setup guide</button>
          </div>}
        </div>
        {(category !== "daily" || dirty || saving || error) && <footer className="settings-save-bar"><div aria-live="polite">{error ? <span className="settings-save-error">{error}</span> : dirty ? category === "daily" ? "Other settings have unsaved changes" : category === "harness" ? "Unsaved app-wide settings · Harness preferences save separately" : "Unsaved changes" : savedNotice ? "Changes saved" : loaded ? category === "harness" ? "App-wide settings saved · Harness preferences save separately" : "All changes saved" : "Settings not loaded"}</div><div className="flex gap-2"><button type="button" className="quiet-action" disabled={!dirty || saving} onClick={() => { cancelNotchPreview(); discard(); setSavedNotice(false) }}>{category === "daily" ? "Discard other changes" : category === "harness" ? "Discard app settings" : "Discard"}</button><button type="button" className="primary-action" disabled={!dirty || saving || loading} onClick={async () => { cancelNotchPreview(); if (await save()) setSavedNotice(true) }}>{saving ? "Saving…" : category === "daily" ? "Save other settings" : category === "harness" ? "Save app settings" : "Save changes"}</button></div></footer>}
      </div>
    </div>
  )
}
export default SettingsTab
