import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { DesktopSettings } from "../../src/lib/settings"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/frosted-shell.css"
import "../../src/styles/frosted-chat.css"
import "../../src/styles/frosted-workspaces.css"
import "../../src/styles/brand-studio.css"
import "../../src/styles/client-follow-ups.css"
import "../../src/styles/run-recovery.css"
import "../../src/styles/command-center.css"
import "../../src/styles/notch-bar.css"

type PreviewGuard = { readonly origin: string; readonly count: number; forbid: (kind: string, operation: string, target?: string) => void; flush: () => Promise<unknown> }
declare global { interface Window { __fridaySavedPreviewGuard?: PreviewGuard } }
const guard = window.__fridaySavedPreviewGuard
if (!guard || guard.origin !== location.origin) throw new Error("Open this synthetic fixture through its owned-origin guarded verifier")
document.documentElement.dataset.theme = "dark"

type Receipt = { command: string; args: Record<string, unknown> | undefined }
type ControlledTimeout = { id: number; at: number; callback: () => void; canceled: boolean; fired: boolean }
const receipts: Receipt[] = [], reveals: Array<{ durationMs?: number }> = [], timeouts: ControlledTimeout[] = []
let clockMs = 0, nextTimerId = -1, saveAttempts = 0, discardAttempts = 0
const nativeSetTimeout = window.setTimeout.bind(window), nativeClearTimeout = window.clearTimeout.bind(window)
// store.ts reads the saved active thread once at module initialization. Keep this
// bootstrap read mocked, audited and separate from every preview-action receipt.
const bootstrapReceipts: string[] = []
let bootstrapOpen = true
let finishBootstrap: (() => void) | undefined
const bootstrapReady = new Promise<void>(resolve => { finishBootstrap = resolve })
// Only the proposed one-shot delay is controlled. Other browser scheduling stays native.
window.setTimeout = ((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
  if (delay !== 3_000 || typeof handler !== "function") return nativeSetTimeout(handler, delay, ...args)
  const id = nextTimerId--
  timeouts.push({ id, at: clockMs + delay, callback: () => handler(...args), canceled: false, fired: false })
  return id
}) as typeof window.setTimeout
window.clearTimeout = (id?: number) => {
  const timeout = timeouts.find(item => item.id === id)
  if (timeout) timeout.canceled = true
  else nativeClearTimeout(id)
}
window.addEventListener("friday:reveal-notch", event => {
  reveals.push({ ...(event as CustomEvent<{ durationMs?: number }>).detail })
})
const desktop = new URLSearchParams(location.search).get("desktop") !== "0"
if (desktop) mockIPC((command, payload) => {
  const args = payload as Record<string, unknown> | undefined
  if (bootstrapOpen && bootstrapReceipts.length === 0 && command === "get_active_thread"
    && (!args || Object.keys(args).length === 0)) {
    bootstrapReceipts.push(command)
    finishBootstrap?.()
    return null
  }
  const eventPayload = args?.payload
  const allowed = command === "plugin:event|emit" && args && Object.keys(args).sort().join(",") === "event,payload"
    && args.event === "friday:reveal-notch" && eventPayload !== null && typeof eventPayload === "object"
    && Object.keys(eventPayload).join(",") === "durationMs" && (eventPayload as { durationMs?: unknown }).durationMs === 4_000
  receipts.push({ command, args: allowed ? args : undefined })
  if (allowed) return null
  guard.forbid("ipc", command)
  throw new Error("Blocked unexpected saved-preview fixture IPC: " + command)
})
const [{ SettingsTab }, { useSettings, defaultSettings }, { useFriday }, { useDailyWork }] = await Promise.all([
  import("../../src/surfaces/console/SettingsTab"), import("../../src/lib/settings"),
  import("../../src/lib/store"), import("../../src/lib/daily-work"),
])
if (desktop) await new Promise<void>((resolve, reject) => {
  const timeout = nativeSetTimeout(() => reject(new Error("Expected isolated active-thread bootstrap read did not occur")), 15_000)
  void bootstrapReady.then(() => { nativeClearTimeout(timeout); resolve() }, reject)
})
bootstrapOpen = false
const initial = defaultSettings()
initial.notch = { ...initial.notch, enabled: true, revealOnCustomEvent: true, hideDelayMs: 4_000 }
const originalSave = useSettings.getState().save, originalDiscard = useSettings.getState().discard
useSettings.setState({ saved: structuredClone(initial), draft: structuredClone(initial), keys: {}, loaded: true, loading: false, saving: false, error: null,
  save: async () => { saveAttempts++; return originalSave() },
  discard: () => { discardAttempts++; originalDiscard() },
})
useFriday.setState({ tab: "settings" })
useDailyWork.setState({ settingsRequest: undefined })
const container = document.getElementById("root")
if (!container) throw new Error("Missing saved-preview fixture root")
const root = createRoot(container)
const content = <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><div className="friday-workspace wb-route-host h-screen"><SettingsTab /></div></QueryClientProvider>
root.render(new URLSearchParams(location.search).has("strict") ? <StrictMode>{content}</StrictMode> : content)
const fixture = {
  fixtureVersion: "saved-notch-preview-v2",
  receipts, reveals, bootstrapReceipts,
  get saveAttempts() { return saveAttempts },
  get discardAttempts() { return discardAttempts },
  get scheduledCount() { return timeouts.length },
  get pendingCount() { return timeouts.filter(item => !item.canceled && !item.fired).length },
  advance(ms: number) {
    clockMs += ms
    for (const timeout of timeouts.filter(item => !item.canceled && !item.fired && item.at <= clockMs)) {
      timeout.fired = true
      timeout.callback()
    }
  },
  replayStale() { for (const timeout of timeouts.filter(item => item.canceled || item.fired)) timeout.callback() },
  snapshot() { const { saved, draft, keys } = useSettings.getState(); return JSON.stringify({ saved, draft, keys }) },
  setFlags(patch: { loaded?: boolean; loading?: boolean; saving?: boolean }) { useSettings.setState(patch) },
  pulse(flag: "loaded" | "loading" | "saving") {
    const value = useSettings.getState()[flag]
    if (flag === "loaded") { useSettings.setState({ loaded: !value }); useSettings.setState({ loaded: value }) }
    else if (flag === "loading") { useSettings.setState({ loading: !value }); useSettings.setState({ loading: value }) }
    else { useSettings.setState({ saving: !value }); useSettings.setState({ saving: value }) }
  },
  owner(tab: "settings" | "models" | "home") { useFriday.setState({ tab }) },
  daily() { useDailyWork.setState({ settingsRequest: { id: crypto.randomUUID(), section: "daily" } }) },
  savedNotch(patch: Partial<DesktopSettings["notch"]>) {
    useSettings.setState(current => ({ saved: { ...current.saved, notch: { ...current.saved.notch, ...patch } } }))
  },
  replaceSaved() { useSettings.setState(current => ({ saved: structuredClone(current.saved) })) },
  savedRevision() { useSettings.setState(current => ({ saved: { ...current.saved, revision: current.saved.revision + 1 } })) },
  driftWithoutNotification(field: "revision" | "position" | "appearance" | "enabled" | "events") {
    const saved = useSettings.getState().saved
    if (field === "revision") saved.revision++
    else if (field === "position") saved.notch.position = saved.notch.position === "left" ? "right" : "left"
    else if (field === "appearance") saved.appearance.theme = saved.appearance.theme === "dark" ? "bright" : "dark"
    else if (field === "enabled") saved.notch.enabled = false
    else saved.notch.revealOnCustomEvent = false
  },
  dirtyProviderOnly() {
    useSettings.getState().edit(current => ({ ...current, profiles: current.profiles.map(profile => ({ ...profile, name: "Unsaved visual fixture provider" })) }))
  },
  editDraft() {
    useSettings.getState().edit(current => ({ ...current, appearance: { ...current.appearance, theme: "bright" },
      notch: { ...current.notch, enabled: false, revealOnCustomEvent: false, position: "left", hideDelayMs: 10_000 },
      profiles: current.profiles.map(profile => ({ ...profile, name: "Unsaved synthetic provider" })),
    }))
    useSettings.getState().setKey(initial.profiles[0].id, "synthetic-preview-key")
  },
  invalidDraft() { useSettings.getState().edit(current => ({ ...current, profiles: current.profiles.map(profile => ({ ...profile, baseUrl: "invalid-url" })) })) },
  unmount() { root.unmount() },
}
declare global { interface Window { savedNotchPreview: typeof fixture } }
window.savedNotchPreview = fixture
