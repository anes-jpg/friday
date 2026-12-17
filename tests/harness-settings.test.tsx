import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

const native = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: native.invoke }))
vi.mock("../src/components/workbench/HarnessRuntimeSetup", () => ({ HarnessRuntimeSetup: () => null }))
vi.mock("../src/components/memory/WorkContextInspector", () => ({ WorkContextInspector: () => null }))
vi.mock("../src/lib/work-navigation", () => ({ openConsoleApp: vi.fn() }))
vi.mock("../src/lib/projects", () => ({ useProjects: (select: (state: { projects: never[] }) => unknown) => select({ projects: [] }) }))
vi.mock("../src/lib/harness-workspace", () => ({ useHarnessWorkspace: (select: (state: { selectedSessionId: null }) => unknown) => select({ selectedSessionId: null }) }))
vi.mock("../src/lib/workbench", () => ({ useWorkbench: { getState: () => ({ configure: vi.fn() }) } }))
vi.mock("../src/lib/settings", async importOriginal => {
  const actual = await importOriginal<typeof import("../src/lib/settings")>()
  // Zustand's server snapshot retains initial defaults. Render this test's saved
  // store snapshot instead, so setState fixtures reach the actual component.
  const useSettings = Object.assign(
    (select: (state: ReturnType<typeof actual.useSettings.getState>) => unknown) => select(actual.useSettings.getState()),
    actual.useSettings,
  )
  return { ...actual, useSettings }
})

import { HarnessSettings } from "../src/components/workbench/HarnessSettings"
import { defaultSettings, useSettings } from "../src/lib/settings"
import type { DshRuntimeInstallation, DshStatus } from "../src/lib/dsh-harness"

const originalSettings = useSettings.getState()

function runtimeStatus(overrides: Partial<DshStatus> = {}): DshStatus {
  return {
    runtimeId: "runtime-personal", providerId: "personal-provider", model: "deepseek-v3.2",
    running: true, initialized: true, profile: "sdk", cwd: null,
    pendingRequests: 0, diagnostics: [], eventCount: 0,
    ...overrides,
  }
}

function renderRuntime(status: DshStatus) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const installation: DshRuntimeInstallation = {
    phase: "installed", version: "0.2.2rc2", installed: true, integrityVerified: true,
    downloadedBytes: 0, totalBytes: 0, message: "Pinned runtime installed.",
  }
  client.setQueryData(["dsh-status"], status)
  client.setQueryData(["dsh-runtime-installation"], installation)
  client.setQueryData(["dsh-sessions"], [])
  try {
    return renderToStaticMarkup(<QueryClientProvider client={client}><HarnessSettings onOpenProviderSettings={() => undefined} /></QueryClientProvider>)
  } finally {
    client.clear()
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  const saved = defaultSettings()
  saved.profiles = [
    { ...saved.profiles[0], id: "personal-provider", name: "Personal OpenRouter" },
    { ...saved.profiles[0], id: "other-provider", name: "Other provider" },
  ]
  saved.activeProfileId = "other-provider"
  const draft = structuredClone(saved)
  draft.profiles[0].name = "Unsaved provider rename"
  useSettings.setState({ saved, draft })
})

afterEach(() => useSettings.setState(originalSettings))

describe("Harness settings runtime provider", () => {
  it("shows the running provider's saved name independently of the SDK profile, active provider and unsaved draft", () => {
    const html = renderRuntime(runtimeStatus())
    expect(html).toContain("<dt>Active provider</dt><dd>Personal OpenRouter</dd>")
    expect(html).not.toContain("<dt>Active provider</dt><dd>sdk</dd>")
    expect(html).not.toContain("Unsaved provider rename")
    expect(html).toContain("<dt>Active model</dt><dd>deepseek-v3.2</dd>")
    expect(native.invoke).not.toHaveBeenCalled()
  })

  it("keeps an unknown provider's actual ID instead of borrowing the currently active provider", () => {
    const html = renderRuntime(runtimeStatus({ providerId: "removed-provider" }))
    expect(html).toContain("<dt>Active provider</dt><dd>removed-provider</dd>")
    expect(html).not.toContain("<dt>Active provider</dt><dd>Other provider</dd>")
    expect(native.invoke).not.toHaveBeenCalled()
  })

  it("shows None when the runtime has no provider identity, even if the SDK profile remains set", () => {
    const html = renderRuntime(runtimeStatus({ runtimeId: null, providerId: null, model: null, running: false, initialized: false }))
    expect(html).toContain("<dt>Active provider</dt><dd>None</dd>")
    expect(html).toContain("<dt>Active model</dt><dd>None</dd>")
    expect(native.invoke).not.toHaveBeenCalled()
  })
})
