import React from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

// Install IPC before importing application modules that cache desktop detection.
const speechCalls: string[] = []
let speechRetried = false
const speechMissing = new URLSearchParams(location.search).has("speech-missing")
Object.assign(window, { speechSetupFixture: { calls: speechCalls } })
mockIPC((command) => {
  if (["get_speech_runtime_status", "get_speech_service_status", "retry_speech_service"].includes(command)) speechCalls.push(command)
  if (command === "get_speech_runtime_status") return { available: !speechMissing, source: speechMissing ? "missing" : "bundled", error: speechMissing ? "Local speech files are missing. Repair FRIDAY using an installer containing the speech runtime." : null }
  if (command === "get_speech_service_status") return { ready: speechRetried && !speechMissing, error: !speechRetried && !speechMissing ? "Local speech service stopped. Retry local speech." : null }
  if (command === "retry_speech_service") {
    if (speechMissing) throw new Error("Local speech files are missing. Repair FRIDAY using an installer containing the speech runtime.")
    speechRetried = true
    return { ready: true, error: null }
  }
  if (command === "get_companion_status") return {
    running: true, address: "http://192.168.1.20:18420", localAddress: "http://192.168.1.20:18420",
    tailscaleAddress: "http://100.64.0.20:18420", tailscaleHttpsAddress: "https://desktop.tail-example.ts.net",
    tailscaleMessage: "Tailscale Serve is ready. Connect Tailscale on both devices.",
    pin: "123456", pinExpiresAt: 2000000000, error: null,
    devices: Array.from({ length: 4 }, (_, index) => ({ id: `phone-${index}`, name: `Test phone ${index + 1}` })),
  }
  if (command === "extension_list") return { revision: 0, packages: [] }
  if (command === "app_is_maximized") return false
  throw new Error(`Unexpected fixture command: ${command}`)
}, { shouldMockEvents: true })
mockWindows("main")
const [{ Console }, { useFriday }, { useSettings }, { useWorkbench }] = await Promise.all([
  import("../../src/surfaces/console/Console"), import("../../src/lib/store"),
  import("../../src/lib/settings"), import("../../src/lib/workbench"),
])
useFriday.setState({ tab: "settings" })
useSettings.setState({ loaded: true })
useWorkbench.getState().configure({ dock: false, explorer: false })
if (new URLSearchParams(location.search).has("split")) {
  useWorkbench.getState().open({ id: "settings-layout-file", title: "Layout check.md", kind: "markdown", content: "# Settings layout check", pane: "side", readOnly: false })
  useWorkbench.getState().configure({ dock: true, ratio: 5, direction: "horizontal" })
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient()}><Console /></QueryClientProvider>,
)
