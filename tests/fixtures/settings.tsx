import React from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

// Install IPC before importing application modules that cache desktop detection.
mockIPC((command) => {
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
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient()}><Console /></QueryClientProvider>,
)
