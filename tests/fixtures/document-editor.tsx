import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { WorkbenchDocument } from "../../src/lib/workbench"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

// Real FilePane/editor and reviewed-save controller, isolated mocked disk/agent IPC.
// This page cannot write a user file or make a provider request.
localStorage.clear()
const requests: { command: string; args: Record<string, unknown> }[] = []
const disk = new Map<string, string>()
let heldRead: Promise<void> | undefined, releaseRead: (() => void) | undefined, readPending = false
mockIPC(async (command, payload) => {
  const args = (payload || {}) as Record<string, unknown>
  requests.push({ command, args: structuredClone(args) })
  if (command === "workbench_read_bytes") {
    const snapshot = disk.get(String(args.path))
    if (snapshot === undefined) throw new Error("Unknown isolated fixture file")
    const pending = heldRead; heldRead = undefined
    if (pending) { readPending = true; await pending; readPending = false }
    return Array.from(new TextEncoder().encode(snapshot))
  }
  if (command === "submit_utterance") return { run_id: "document-fixture-review", say: "Review the captured file change.", show: "Fixture reviewed save; disk has not changed.", tokens: 0, pending_plan: { id: "document-fixture-plan", run_id: "document-fixture-review", tier: "Red", status: "awaiting_confirm", heard: args.utterance, diff: JSON.stringify(args.toolCall), steps: [{ description: "Save the captured draft", tier: "Red", completed: false }] } }
  if (["workspace_save", "create_thread", "set_active_thread", "save_message", "rename_thread", "get_speech_readiness"].includes(command)) return null
  throw new Error(`Unexpected document fixture IPC: ${command}`)
}, { shouldMockEvents: true })
const [{ FilePane }, { useWorkbench, emptyWorkbench }, { useDailyWork }, { useFriday }, { useProjects }, { useSettings }] = await Promise.all([
  import("../../src/components/workbench/FilePane"), import("../../src/lib/workbench"), import("../../src/lib/daily-work"), import("../../src/lib/store"), import("../../src/lib/projects"), import("../../src/lib/settings"),
])
useDailyWork.setState({ ready: true, launchReady: true, error: null, contextProjectId: "fixture-project", hydrate: async () => {} })
useProjects.setState({ ready: true, loadError: null, hydrate: async () => {} })
useFriday.setState({ activeThreadId: "fixture-thread", threads: [{ id: "fixture-thread", title: "Document fixture", messages: [], updated_at: new Date().toISOString() }], orb: "idle", micMuted: true })
useSettings.setState(state => ({ loaded: true, saved: { ...state.saved, appearance: { ...state.saved.appearance, motion: "reduced" } } }))
const original = "# Draft brief\r\n\r\nWrite the opening paragraph.\r\n"
let counter = 0
function open(content = original, title = "Draft brief.md", path?: string, id = `document-fixture-${++counter}`) {
  if (path) disk.set(path, content)
  useWorkbench.getState().open({ id, title, path, projectId: "fixture-project", kind: title.endsWith(".md") ? "markdown" : "text", content, pane: "main", readOnly: false })
  return id
}
useWorkbench.setState({ ...emptyWorkbench(), storageError: null })
const initialId = open()
const fixture = {
  original, initialId, open,
  get requests() { return requests },
  get readPending() { return readPending },
  get captures() { return useDailyWork.getState().captures },
  document(id?: string) { return structuredClone(useWorkbench.getState().documents.find(item => item.id === (id || useWorkbench.getState().mainId))) },
  update(content: string, id?: string) { useWorkbench.getState().update(id || useWorkbench.getState().mainId || "", { content }) },
  select(id: string) { useWorkbench.getState().select("main", id) },
  close(id: string) { useWorkbench.getState().close(id, true) },
  reopen() { useWorkbench.getState().reopen() },
  setDisk(path: string, content: string) { disk.set(path, content) },
  clearRequests() { requests.length = 0 },
  holdNextRead() { heldRead = new Promise<void>(resolve => { releaseRead = resolve }) },
  releaseRead() { releaseRead?.(); releaseRead = undefined },
  narrowPane(value: boolean) { document.getElementById("document-fixture-pane")?.classList.toggle("max-w-[390px]", value) },
  storedDocument(id: string): WorkbenchDocument | undefined { const state: { documents: WorkbenchDocument[] } = JSON.parse(localStorage.getItem("friday-workbench-v1") || "{\"documents\":[]}"); return state.documents.find(item => item.id === id) },
}
declare global { interface Window { documentEditorFixture: typeof fixture } }
window.documentEditorFixture = fixture
const theme = new URLSearchParams(location.search).get("theme") === "bright" ? "bright" : "dark"
document.documentElement.dataset.theme = theme
document.documentElement.classList.toggle("dark", theme === "dark")
document.documentElement.classList.toggle("light", theme === "bright")
document.documentElement.classList.add("reduce-motion")
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><main className="friday-workspace h-screen min-h-0 flex flex-col p-4 gap-2"><p className="text-xs text-muted-foreground shrink-0">Isolated editor verification. Disk and agent requests are mocked; user files stay untouched.</p><div id="document-fixture-pane" className="flex flex-col flex-1 min-h-0 min-w-0"><FilePane pane="main" /></div></main></QueryClientProvider>)
