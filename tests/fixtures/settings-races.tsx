import React from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { DesktopSettings, ProviderProfile } from "../../src/lib/settings"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

type SaveCall = { settings: DesktopSettings; keys: Record<string, string>; resolve: (value: DesktopSettings) => void }
type TestCall = { profile: ProviderProfile; resolve: (value: string) => void; reject: (error: Error) => void }
const saves: SaveCall[] = []
const tests: TestCall[] = []
let revision = 0

mockIPC((command, args) => {
  if (command === "save_desktop_settings") return new Promise<DesktopSettings>(resolve => {
    saves.push({ settings: structuredClone(args.settings as DesktopSettings), keys: { ...args.keys as Record<string, string> }, resolve })
  })
  if (command === "test_provider_profile") return new Promise<string>((resolve, reject) => {
    tests.push({ profile: structuredClone(args.profile as ProviderProfile), resolve, reject })
  })
  throw new Error(`Unexpected fixture command: ${command}`)
}, { shouldMockEvents: true })

const [{ SettingsTab }, { useSettings, defaultSettings }] = await Promise.all([
  import("../../src/surfaces/console/SettingsTab"), import("../../src/lib/settings"),
])
const initial = defaultSettings()
initial.profiles = [
  { ...initial.profiles[0], name: "Provider A", model: "model-a", lightModel: "model-a" },
  { ...initial.profiles[0], id: "second", name: "Provider B", model: "model-b", lightModel: "model-b" },
]
useSettings.setState({ saved: structuredClone(initial), draft: structuredClone(initial), keys: {}, loaded: true, loading: false, saving: false, error: null })

const fixture = {
  get saveCount() { return saves.length },
  get testCount() { return tests.length },
  // Use the same imported store as SettingsTab. An unversioned dynamic import
  // from a verifier can create another store after Vite timestamps an update.
  inspectGatewayCredentialSeparation() {
    const state = useSettings.getState()
    const serialized = JSON.stringify([state.draft, state.saved, localStorage])
    return {
      draftsContainFixtures: state.keys.primary === "fixture-api-token"
        && state.headers.primary?.["x-openai-actor-authorization"] === "fixture-header-token",
      publicExcludesFixtures: !serialized.includes("fixture-api-token")
        && !serialized.includes("fixture-header-token"),
    }
  },
  inspectRenamedGatewayCredential() {
    const values = useSettings.getState().headers.primary ?? {}
    return {
      count: Object.keys(values).length,
      correctName: Object.hasOwn(values, "x-renamed-gateway"),
      correctValue: values["x-renamed-gateway"] === "fixture-rename-token",
    }
  },
  completeSave(index: number) {
    const call = saves[index]
    const committed = structuredClone(call.settings)
    committed.revision = ++revision
    committed.profiles = committed.profiles.map(profile => ({ ...profile,
      hasKey: Object.hasOwn(call.keys, profile.id) ? Boolean(call.keys[profile.id].trim()) : profile.hasKey,
    }))
    call.resolve(committed)
  },
  completeTest(index: number, ok: boolean, message: string) {
    if (ok) tests[index].resolve(message)
    else tests[index].reject(new Error(message))
  },
}
declare global { interface Window { settingsRace: typeof fixture } }
window.settingsRace = fixture
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient()}>
    <div className="friday-workspace wb-route-host h-screen"><SettingsTab /></div>
  </QueryClientProvider>,
)
