import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/frosted-shell.css"
import "../../src/styles/frosted-chat.css"
import "../../src/styles/notch-bar.css"

type Region = { x: number; y: number; width: number; height: number }
type Configuration = { enabled: boolean; revealOnHover: boolean; position: string; topOffset: number; width: number; height: number; regions: Region[] }
type Receipt = { command: string; args: Record<string, unknown> | undefined }
const configurations: Configuration[] = [], receipts: Receipt[] = []
const listeners = new Map<string, Set<number>>()
const internals = () => (window as unknown as { __TAURI_INTERNALS__: { runCallback: (id: number, value: unknown) => void } }).__TAURI_INTERNALS__
const send = (event: string, payload: unknown) => {
  for (const id of listeners.get(event) || []) internals().runCallback(id, { event, id, payload })
}

mockIPC((command, payload) => {
  const args = payload as Record<string, unknown> | undefined
  receipts.push({ command, args })
  if (command === "plugin:event|listen") {
    const event = String(args?.event), id = Number(args?.handler)
    const registered = listeners.get(event) || new Set<number>()
    registered.add(id); listeners.set(event, registered)
    return id
  }
  if (command === "plugin:event|unlisten") { listeners.get(String(args?.event))?.delete(Number(args?.eventId)); return null }
  if (command === "plugin:event|emit") { send(String(args?.event), args?.payload); return null }
  if (command === "plugin:event|emit_to") { send(String(args?.event), args?.payload); return null }
  if (command === "configure_notch") { configurations.push(args?.input as Configuration); return null }
  return null
})
mockWindows("notch", "main")
const [{ NotchBar }, { defaultSettings, useSettings }, { useFriday }, { useExtensions }, { subscribeNotchExtensionPublisher }] = await Promise.all([
  import("../../src/components/hud/NotchBar"), import("../../src/lib/settings"), import("../../src/lib/store"),
  import("../../src/lib/extensions"), import("../../src/lib/notch-extension-surfaces"),
])
const settings = defaultSettings()
settings.notch.hideDelayMs = 500
useSettings.setState({ saved: settings, draft: structuredClone(settings), loaded: true })
useFriday.setState({ orb: "idle", micMuted: false, chatWork: null, utteranceOwner: null, paletteOpen: false,
  utterance: { heard: "", partial: "", plan: [], doing: null, result: null, awaiting: null } })
useExtensions.setState({ ready: true, packages: [], revision: 0, busy: false, error: null })
const stopExtensionPublisher = subscribeNotchExtensionPublisher()
window.addEventListener("pagehide", () => stopExtensionPublisher?.(), { once: true })

document.documentElement.dataset.theme = "dark"
document.documentElement.classList.add("full-motion")
Object.assign(window, { notchFixture: {
  configurations, receipts, send,
  // Synthetic committed-store changes exercise the real publisher and Notch
  // receiver/mount. Native persistence is proved separately by Rust tests.
  cards: (enabled: boolean, title = "Saved plugin card", count = 1, body = "Saved display copy. Not a live metric or permission.") => useExtensions.setState(current => ({
    ready: true, revision: current.revision + 1, packages: [{
      id: "fixture-helper", name: "Fixture helper", kind: "plugin", version: "1.0.0", description: "",
      instructions: "Display text only.", source: "fixture", commands: [], enabled,
      surfaces: Array.from({ length: count }, (_, index) => ({
        id: "island-card-" + index, slot: "notch" as const, kind: "note" as const,
        title, body, tone: "cyan" as const,
      })),
    }],
  })),
  uninstallCards: () => useExtensions.setState(current => ({ ready: true, revision: current.revision + 1, packages: [] })),
  position: (position: "left" | "center" | "right", topOffset: number) => useSettings.setState(current => ({ saved: { ...current.saved, notch: { ...current.saved.notch, position, topOffset } } })),
  behavior: (update: Partial<{ hideDelayMs: number; revealOnCustomEvent: boolean; revealOnActivity: boolean }>) => useSettings.setState(current => ({ saved: { ...current.saved, notch: { ...current.saved.notch, ...update } } })),
  activity: (active: boolean) => useFriday.setState(current => ({ orb: active ? "thinking" : "idle", chatWork: null, utterance: { ...current.utterance, awaiting: null, result: null } })),
  live: () => send("friday:notch-state", { orb: "idle", micMuted: false, chatWork: null, paletteOpen: false, notch: settings.notch,
    utteranceOwner: { threadId: "original", requestId: "request", messageId: "message", runId: "run" },
    utterance: { heard: "Prepare the approved folder", partial: "", plan: [{ id: "read", label: "Read project context", tier: "green", status: "done" }], doing: null,
      awaiting: { tier: "red", preview: "Review the proposed write" }, result: null } }),
  grow: () => useFriday.setState(current => ({ utterance: { ...current.utterance,
    plan: Array.from({ length: 8 }, (_, index) => ({ id: `step-${index}`, label: `Review workspace step ${index + 1} and its approved documents`, tier: "green" as const, status: "done" as const })),
  } })),
} })
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><div className="friday-notch-window"><NotchBar /></div></QueryClientProvider>)
