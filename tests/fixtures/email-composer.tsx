import { useState } from "react"
import { createRoot } from "react-dom/client"
import { EmailComposer } from "../../src/components/project/EmailComposer"
import { useProjects, emptyProjectDraft, projectFromDraft } from "../../src/lib/projects"
import { EMAIL_DRAFT_TAG, emailDraftContent, emailRecordFingerprint, rawEmailRecovery } from "../../src/lib/email-draft"
import { durableWorkspaceWrite } from "../../src/lib/workspace-native"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/frosted-shell.css"

const first = projectFromDraft({ ...emptyProjectDraft, name: "Atelier Atlas · ورشة الأطلس", responseLanguage: "fr" })
const second = projectFromDraft({ ...emptyProjectDraft, name: "Second project" })
useProjects.setState({ projects: [first, second], items: [], activeId: first.id, ready: true, loadError: null })
let failWrites = false, failClipboard = false, copied = "", remount: (() => void) | undefined, switchProject: (() => void) | undefined, navigateEmail: ((id: string) => void) | undefined, release: (() => void) | undefined
const requests: Array<{ request: string; sourceIds: string[]; projectId: string }> = []
const originalSet = Storage.prototype.setItem
Storage.prototype.setItem = function (key, value) {
  if (failWrites && (key.startsWith("friday-email-recovery") || key === "friday-project-workspace-v2")) throw new Error("Fixture storage failure. Your email text is retained.")
  originalSet.call(this, key, value)
}
Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { if (failClipboard) throw new Error("Fixture clipboard failure"); copied = text } } })
const fixture = {
  firstId: first.id, secondId: second.id,
  get items() { return useProjects.getState().items }, get copied() { return copied }, get requests() { return requests },
  get recoveries() { return [rawEmailRecovery(first.id), rawEmailRecovery(second.id)] },
  failWrites(value: boolean) { failWrites = value }, failClipboard(value: boolean) { failClipboard = value },
  remount() { remount?.() }, switchProject() { switchProject?.() },
  navigateEmail(title: string) { const item = useProjects.getState().items.find(value => value.projectId === first.id && value.title === title && value.tag === EMAIL_DRAFT_TAG); if (!item) throw new Error("Target email missing"); navigateEmail?.(item.id) },
  changeSaved() { const item = useProjects.getState().items.find(value => value.projectId === first.id && value.tag === EMAIL_DRAFT_TAG); if (!item) throw new Error("Save a draft first"); useProjects.getState().saveItem({ ...item, title: "Changed elsewhere", description: JSON.stringify({ ...emailDraftContent(item), body: "Newer saved body", revision: emailDraftContent(item).revision + 1 }) }) },
  decorateSaved() { const item = useProjects.getState().items.find(value => value.projectId === first.id && value.tag === EMAIL_DRAFT_TAG); if (!item) throw new Error("Save a draft first"); useProjects.getState().saveItem({ ...item, priority: "high", origin: { threadId: "original-thread", messageId: "original-message" } }) },
  changeNamed(title: string, body: string) { const item = useProjects.getState().items.find(value => value.projectId === first.id && value.title === title && value.tag === EMAIL_DRAFT_TAG); if (!item) throw new Error("Target email missing"); useProjects.getState().saveItem({ ...item, description: JSON.stringify({ ...emailDraftContent(item), body }) }) },
  deleteNamed(title: string) { const item = useProjects.getState().items.find(value => value.projectId === first.id && value.title === title && value.tag === EMAIL_DRAFT_TAG); if (!item) throw new Error("Target email missing"); useProjects.getState().removeItem(item.id) },
  corruptRecovery() { originalSet.call(localStorage, `friday-email-recovery-v1:${useProjects.getState().activeId}`, "{invalid recovery") },
  replaceRecovery() { const projectId = useProjects.getState().activeId; if (!projectId) throw new Error("No project"); originalSet.call(localStorage, `friday-email-recovery-v1:${projectId}`, JSON.stringify({ version: 1, projectId, draft: { version: 1, revision: 0, from: "", to: "", cc: "", bcc: "", subject: "Newer editor recovery", body: "Retained from other editor", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } })) },
  holdQueue() { if (release) throw new Error("Queue already held"); const pending = new Promise<void>(resolve => { release = resolve }); void durableWorkspaceWrite(() => pending) },
  releaseQueue() { release?.(); release = undefined },
  savedFingerprint() { const item = useProjects.getState().items.find(value => value.tag === EMAIL_DRAFT_TAG); return item ? emailRecordFingerprint(item) : null },
}
declare global { interface Window { emailFixture: typeof fixture } }
window.emailFixture = fixture
function App() {
  const [project, setProject] = useState(first), [generation, setGeneration] = useState(0), [theme, setTheme] = useState("light"), [initialItemId, setInitialItemId] = useState<string | undefined>()
  remount = () => setGeneration(value => value + 1)
  navigateEmail = id => { setInitialItemId(id); setGeneration(value => value + 1) }
  switchProject = () => { const next = project.id === first.id ? second : first; useProjects.setState({ activeId: next.id }); setInitialItemId(undefined); setProject(next) }
  document.documentElement.dataset.theme = theme
  return <main className="project-main"><div className="email-fixture-actions"><button onClick={() => switchProject?.()}>Fixture switch project</button><button onClick={() => setGeneration(value => value + 1)}>Fixture remount</button><button onClick={() => setTheme(value => value === "light" ? "dark" : "light")}>Fixture theme</button></div><EmailComposer key={`${project.id}:${generation}`} project={project} initialItemId={initialItemId} onPrepare={(request, sourceIds, projectId) => requests.push({ request, sourceIds, projectId })} /></main>
}
const host = document.getElementById("root")
if (host) createRoot(host).render(<App />)
