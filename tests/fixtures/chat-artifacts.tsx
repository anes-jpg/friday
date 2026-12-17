import { StrictMode, useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import type { WorkspaceProject } from "../../src/lib/projects"
import "../../src/styles/theme.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/frosted-shell.css"
import "./chat-artifacts.css"

// Real composer, cards, dialogs, editors and browser stores. No provider/native/MCP calls.
const theme = new URLSearchParams(location.search).get("theme") === "light" ? "bright" : "dark"
document.documentElement.dataset.theme = theme
document.documentElement.classList.add("reduce-motion")
// Artifact navigation reaches store -> seed. Static fixture entry imports let
// Rollup's shared chunk enter that graph before its seed initialization. Keep
// the pure seed and store bootstrap deterministic, then load the actual UI.
// This changes fixture startup only; no component is mounted or mocked here.
await import("../../src/lib/seed")
await import("../../src/lib/store")
const [{ ChatArtifactHost, ChatArtifactShelf }, { FridayComposer }, { Button }, { parseChatArtifactSlash, stageChatCommandArtifact, useChatArtifacts }, { slashCommands }, { useCreative }, { newCreative }, { readCreativeDraft, writeCreativeDraft }, { useProjects }] = await Promise.all([
  import("../../src/components/chat/ChatArtifactShelf"), import("../../src/components/chat/FridayComposer"), import("../../src/components/ui/button"),
  import("../../src/lib/chat-artifacts"), import("../../src/lib/slash-commands"), import("../../src/lib/creative/store"),
  import("../../src/lib/creative/schema"), import("../../src/lib/creative/storage"), import("../../src/lib/projects"),
])
const owner: WorkspaceProject = { id: "artifact-folder-one", name: "Product work", rootPath: "C:/Fixture/Product", threadId: "artifact-chat-one", directive: "", kind: "design", status: "active", tags: [], instructions: "", responseLanguage: "en", contextLinks: [], providerId: "", expanded: true, created_at: "2026-12-03T00:00:00.000Z", updated_at: "2026-12-03T00:00:00.000Z" }
const other = { ...owner, id: "artifact-folder-two", name: "Research notes", rootPath: "C:/Fixture/Research", threadId: "artifact-chat-two" }
useProjects.setState({ projects: structuredClone([owner, other]), items: [], activeId: other.id, ready: true, loadError: null })
const original = newCreative("Original unsaved Studio draft", owner.id)
const undo = { ...original, name: "Before original edit" }, redo = { ...original, name: "Later original edit" }
useCreative.setState({ document: original, documents: [], ready: true, dirty: true, busy: false, importing: false, reloading: false, workflowLocked: false, past: [undo], future: [redo], view: "web", activation: 10, temporary: null, error: "Original recoverable warning" })
await writeCreativeDraft(original)
let ready = false, ordinaryMessages = 0
let recoveryFull = false
const originalSetItem = Storage.prototype.setItem
Storage.prototype.setItem = function (key: string, value: string) { if (recoveryFull && key === "friday-chat-artifacts-v1") throw new DOMException("Synthetic recovery quota failure", "QuotaExceededError"); originalSetItem.call(this, key, value) }
const fixture = {
  snapshot: () => ({ ready, ordinaryMessages, artifacts: useChatArtifacts.getState().artifacts, activeId: useChatArtifacts.getState().activeId, items: useProjects.getState().items,
    studio: { document: useCreative.getState().document, temporary: useCreative.getState().temporary, dirty: useCreative.getState().dirty, view: useCreative.getState().view, activation: useCreative.getState().activation, past: useCreative.getState().past.map(value => value.name), future: useCreative.getState().future.map(value => value.name), error: useCreative.getState().error, documents: useCreative.getState().documents },
    originalId: original.id, originalRestored: useCreative.getState().document === original, workflowRecord: sessionStorage.getItem("friday-open-work-record"),
  }),
  recovery: async () => (await readCreativeDraft())?.name,
  recoveryFull: (value: boolean) => { recoveryFull = value },
  moveOwner: () => useProjects.setState(state => ({ projects: state.projects.map(project => project.id === owner.id ? { ...project, rootPath: "C:/Fixture/Moved" } : project) })),
}
declare global { interface Window { chatArtifactFixture: typeof fixture } }
window.chatArtifactFixture = fixture
function Fixture() {
  const [chat, setChat] = useState("artifact-chat-one"), [value, setValue] = useState(""), [issue, setIssue] = useState("")
  const commands = slashCommands([])
  useEffect(() => { ready = true; return () => { ready = false } }, [])
  const stage = (text: string) => { try { const parsed = parseChatArtifactSlash(text, commands); if (parsed) stageChatCommandArtifact({ kind: "chat", id: chat }, parsed.command, parsed.brief); else ordinaryMessages++; setValue(""); setIssue("") } catch (error) { setIssue(String(error)) } }
  return <main className="artifact-fixture"><header><h1>A worktable inside the conversation</h1><p>Production chat artifacts and Studio editors, using browser recovery and storage. No AI, native process, or external service is running.</p><nav><Button size="sm" variant="outline" onClick={() => setChat("artifact-chat-one")}>Product conversation</Button><Button size="sm" variant="outline" onClick={() => setChat("artifact-chat-two")}>Other conversation</Button></nav></header><ChatArtifactShelf conversation={{ kind: "chat", id: chat }} /><FridayComposer value={value} onValueChange={setValue} onSubmit={() => stage(value)} onVoice={() => {}} onStop={() => {}} busy={false} commands={commands} onCommand={command => stage(command.name)} />{issue && <p role="alert">{issue}</p>}<ChatArtifactHost /></main>
}
const root = document.getElementById("root")
if (!root) throw new Error("Fixture root is unavailable")
createRoot(root).render(<StrictMode><Fixture /></StrictMode>)
