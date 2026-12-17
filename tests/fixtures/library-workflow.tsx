import React from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import { extensionCatalog } from "../../src/lib/extension-catalog"
import type { ExtensionPackage } from "../../src/lib/extensions"
import type { McpServer, RegistryServer } from "../../src/lib/mcp"
import type { WorkspaceProject } from "../../src/lib/projects"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"

// Real Library components and stores; every native reply below is synthetic.
// No process, account, service, provider or remote registry is accessed.
const calls: Array<{ command: string; args: Record<string, unknown> }> = []
const unexpected: string[] = []
const timestamp = "2026-11-27T10:00:00Z"
const fixtureStorageKey = "friday-library-workflow-fixture-v1"
const catalogPackage = (id: string) => {
  const entry = extensionCatalog.find(item => item.id === id)
  if (!entry) throw new Error(`Required fixture recipe is missing: ${id}`)
  return structuredClone(entry)
}
const initialPackages: ExtensionPackage[] = [
  { ...catalogPackage("cited-research"), version: "0.9.0", enabled: true },
  { ...catalogPackage("reviewed-coding"), enabled: false },
  { ...catalogPackage("project-checks"), enabled: true },
  { ...catalogPackage("web-studio"), version: "0.1.0", source: "https://fixture.invalid/other-publisher/web-studio", enabled: false },
  { id: "imported-notes", name: "Imported notes", kind: "skill", version: "latest", description: "Synthetic imported instructions with an opaque release version.", instructions: "Read only the synthetic fixture notes.", source: "Synthetic imported package", enabled: false, commands: [] },
]
let packages = structuredClone(initialPackages), extensionRevision = 7
const saved = sessionStorage.getItem(fixtureStorageKey)
if (saved) {
  const snapshot = JSON.parse(saved) as { revision: number; packages: ExtensionPackage[] }
  packages = snapshot.packages
  extensionRevision = snapshot.revision
}
function connection(id: string, name: string, state: McpServer["status"]["state"], attention = false): McpServer {
  return {
    config: { id, name, transport: "http", url: `https://fixture.invalid/${id}`, program: "", args: [], source: "Synthetic Library workflow connection", version: "1.0" },
    hasCredentials: false,
    status: { state, sessionId: state === "connected" ? `${id}-fixture-session` : null,
      tools: state === "connected" ? [{ name: `${id}-read`, title: `${name} read-only tool`, description: "Synthetic metadata; the verifier never calls this tool.", inputSchema: { type: "object", properties: {}, additionalProperties: false } }] : [],
      resources: state === "connected" ? [{ name: "Synthetic notes", uri: `fixture://${id}/notes` }] : [], resourceTemplates: [], prompts: [],
      error: state === "error" ? "Synthetic service needs attention" : null, serverVersion: "Fixture 1.0", discoveryErrors: attention ? { resources: "Synthetic resource discovery unavailable" } : {} },
  }
}
const servers: McpServer[] = [
  connection("connected-notes", "Connected notes", "connected"),
  connection("partial-discovery", "Partial discovery", "connected", true),
  connection("connecting-calendar", "Connecting calendar", "connecting"),
  connection("saved-documents", "Saved documents", "disconnected"),
  connection("attention-service", "Service needing attention", "error"),
]
const registry: RegistryServer[] = [
  { name: "io.fixture/notes", title: "Fixture registry notes", description: "Synthetic remote registry metadata for deterministic favorites and setup checks.", version: "2.0.0", remotes: [{ type: "streamable-http", url: "https://fixture.invalid/registry-notes" }] },
  { name: "io.fixture/tools-10", title: "Fixture tools 10", description: "Synthetic registry entry for natural-name ordering.", version: "1.0.0", remotes: [{ type: "streamable-http", url: "https://fixture.invalid/tools-10" }] },
  { name: "io.fixture/tools-2", title: "Fixture tools 2", description: "Synthetic registry entry for natural-name ordering.", version: "1.0.0", remotes: [{ type: "streamable-http", url: "https://fixture.invalid/tools-2" }] },
]
const apps = [
  { name: "Fixture Editor 10", appId: "Fixture.Editor10!App" },
  { name: "Fixture Editor 2", appId: "Fixture.Editor2!App" },
  { name: "Synthetic Calculator", appId: "Fixture.Calculator!App" },
]
const windows = [
  { hwnd: 1701, title: "Atlas brief — Fixture Editor", process_name: "FixtureEditor.exe", pid: 2701, is_active: true },
  { hwnd: 1702, title: "Research notes — Fixture Browser", process_name: "FixtureBrowser.exe", pid: 2702, is_active: false },
]
const projects: WorkspaceProject[] = ["Atlas workspace", "Research workspace"].map((name, index) => ({
  id: `library-project-${index}`, name, rootPath: `C:/library-workflow-fixture/project-${index}`, directive: "Synthetic Library workflow context", kind: "research", status: "active", tags: [], instructions: "", responseLanguage: "auto", contextLinks: [], providerId: "", expanded: false, created_at: timestamp, updated_at: timestamp,
}))
mockIPC(async (command, payload) => {
  const args = (payload || {}) as Record<string, unknown>
  calls.push({ command, args: structuredClone(args) })
  if (command === "extension_list") return structuredClone({ revision: extensionRevision, packages })
  if (command === "extension_save") {
    if (args.revision !== extensionRevision) throw new Error("Stale synthetic extension revision")
    const { extensionSchema } = await import("../../src/lib/extensions")
    if (!Array.isArray(args.packages)) throw new Error("Synthetic extension save needs a package array")
    packages = args.packages.map(value => extensionSchema.parse(value))
    extensionRevision++
    sessionStorage.setItem(fixtureStorageKey, JSON.stringify({ revision: extensionRevision, packages }))
    return structuredClone({ revision: extensionRevision, packages })
  }
  if (command === "mcp_list") return structuredClone({ revision: 11, servers })
  if (command === "mcp_registry") {
    const terms = String(args.search || "").trim().toLowerCase().split(/\s+/).filter(Boolean)
    return { servers: registry.filter(entry => terms.every(word => `${entry.name} ${entry.title} ${entry.description}`.toLowerCase().includes(word))).map(server => ({ server: structuredClone(server) })), metadata: {} }
  }
  if (command === "mcp_oauth_status") return { state: "idle", authorizationUrl: null, issuer: null, scopes: [], error: null }
  if (command === "desktop_app_inventory") return structuredClone(apps)
  if (command === "list_windows") return structuredClone(windows)
  if (command === "workspace_select") return null
  if (command === "get_active_thread") return null
  unexpected.push(command)
  throw new Error(`Unexpected Library workflow fixture command: ${command}`)
})
const nativeFetch = window.fetch.bind(window)
window.fetch = (input, init) => {
  const address = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
  if (new URL(address, location.href).origin !== location.origin) {
    unexpected.push(`fetch:${address}`)
    return Promise.reject(new Error("External requests are disabled in the Library workflow fixture"))
  }
  return nativeFetch(input, init)
}
const [{ SkillsTab }, { useExtensions }, { useMcp }, { useSettings }, { useProjects }, { useLibraryView }, { useWorkbench, emptyWorkbench }] = await Promise.all([
  import("../../src/surfaces/console/SkillsTab"), import("../../src/lib/extensions"), import("../../src/lib/mcp"), import("../../src/lib/settings"), import("../../src/lib/projects"), import("../../src/lib/library-view"), import("../../src/lib/workbench"),
])
await import("../../src/styles/frosted-shell.css")
await import("../../src/styles/frosted-workspaces.css")
useExtensions.setState({ packages: [], revision: 0, ready: false, error: null, busy: false })
useMcp.setState({ servers: [], revision: 0, ready: false, error: null, busy: false })
useProjects.setState({ projects, items: [], activeId: projects[0].id, ready: true, loadError: null })
useWorkbench.setState({ ...emptyWorkbench(), storageError: null })
useSettings.setState(state => ({ loaded: true, saved: { ...state.saved, appearance: { ...state.saved.appearance, motion: "reduced" } } }))
function setTheme(theme: "dark" | "bright") {
  document.documentElement.classList.toggle("dark", theme === "dark")
  document.documentElement.classList.toggle("light", theme === "bright")
  document.documentElement.dataset.theme = theme
}
setTheme(new URLSearchParams(location.search).get("theme") === "bright" ? "bright" : "dark")
document.documentElement.classList.add("reduce-motion")
const fixture = {
  snapshot() {
    const view = useLibraryView.getState(), extensions = useExtensions.getState()
    return { ready: extensions.ready && useMcp.getState().ready, calls: structuredClone(calls), unexpected: [...unexpected], extensionRevision,
      packages: structuredClone(packages), selectedSkills: [...useWorkbench.getState().selectedSkills], activeProjectId: useProjects.getState().activeId,
      preferences: { status: view.status, sort: view.sort, layout: view.layout, favorites: [...view.favorites], storageError: view.storageError },
      savedPreferences: localStorage.getItem("friday-library-view-v1") }
  },
  setTheme,
}
declare global { interface Window { libraryFixture: typeof fixture } }
window.libraryFixture = fixture
createRoot(document.getElementById("root")!).render(<main className="friday-workspace h-screen min-w-0 flex-col"><p className="shrink-0 px-4 py-2 text-xs">Isolated Library workflow — synthetic packages, services and Windows inventory.</p><div className="min-h-0 min-w-0 flex-1 overflow-y-auto"><SkillsTab /></div></main>)
