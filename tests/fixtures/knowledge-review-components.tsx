import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { WorkspaceProject, ProjectItem } from "../../src/lib/projects"
import type { Capture } from "../../src/lib/daily-work"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "./knowledge-review-components.css"

const parameters = new URLSearchParams(location.search)
document.documentElement.dataset.theme = parameters.get("theme") === "dark" ? "dark" : "bright"
document.documentElement.classList.toggle("dark", parameters.get("theme") === "dark")
const date = "2026-11-11T00:00:00Z"
const project: WorkspaceProject = { id: "reference-a", name: "Atlas source project", rootPath: "C:/Projects/Atlas", directive: "Review the saved launch evidence", kind: "code", status: "active", tags: [], instructions: "", responseLanguage: "en", contextLinks: [], providerId: "", expanded: false, created_at: date, updated_at: date }
const other: WorkspaceProject = { ...project, id: "reference-b", name: "Other source project", rootPath: "C:/Projects/Other" }
const projects = [project, other]
const items: ProjectItem[] = [{ id: "launch-note", projectId: project.id, type: "note", title: "Launch decision", description: "The launch needs readable captions.", status: "todo" }]
let captures: Capture[] = [{ id: "reference-source", projectId: project.id, title: "Launch research", sourceKind: "url", text: "Verified launch information and readable captions.", url: "https://example.com/research", capturedAt: date, inbox: false }, { id: "other-source", projectId: other.id, title: "Other client source", sourceKind: "idea", text: "Unrelated project source.", capturedAt: date, inbox: false }]
const calls: { command: string; args: Record<string, unknown> }[] = []
let refreshGate: Promise<void> | undefined, releaseRefresh: (() => void) | undefined
let searchGate: Promise<void> | undefined, releaseSearch: (() => void) | undefined
mockIPC(async (command, args) => {
  calls.push({ command, args })
  if (command === "review_diff") return { files_count: 3, files: [
    { new_path: "src/Launch.tsx", old_path: "src/Launch.tsx", additions: 8, deletions: 2, status: "Modified", hunks: [{ header: "@@ -1 +1 @@", lines: [{ content: `const project = '${String(args.projectId)}'`, line_type: "Added", new_line_num: 1, old_line_num: null }] }] },
    { new_path: "src/Launch.test.ts", old_path: "src/Launch.test.ts", additions: 3, deletions: 0, status: "Added", hunks: [{ header: "@@ -0,0 +1 @@", lines: [{ content: "expect(launch).toBeReady()", line_type: "Added", new_line_num: 1, old_line_num: null }] }] },
    { new_path: "README.md", old_path: "README.md", additions: 1, deletions: 1, status: "Modified", hunks: [{ header: "@@ -1 +1 @@", lines: [{ content: "Verified launch instructions", line_type: "Added", new_line_num: 1, old_line_num: null }] }] },
  ], bundles: [] }
  if (command === "review_scan") return { findings_count: 0, findings: [] }
  if (command === "workspace_import" || command === "workspace_import_daily") return true
  if (command === "get_daily_preferences") return null
  if (command === "workspace_snapshot") {
    await refreshGate
    return { version: 2, projects, items, captures, routines: [], resumes: [], places: [], collections: [], activeId: useProjects.getState().activeId }
  }
  if (command === "project_knowledge_cancel") return null
  if (command === "project_knowledge_search") {
    await searchGate
    return { requestId: args.requestId, projectId: args.projectId, root: args.expectedRoot, results: [{ sourceId: "capture:reference-source", kind: "capture", title: "Launch research", path: null, url: "https://example.com/research", line: 1, excerpt: "Verified launch information and readable captions.", score: 200 }], filesScanned: args.includeFiles ? 4 : 0, sourcesScanned: 2, skipped: 0, truncated: false }
  }
  throw new Error(`Unexpected reference fixture command: ${command}`)
})
const [{ ReviewTab }, { ProjectKnowledge }, { useProjects }, { useDailyWork }] = await Promise.all([import("../../src/surfaces/console/ReviewTab"), import("../../src/components/project/ProjectKnowledge"), import("../../src/lib/projects"), import("../../src/lib/daily-work")])
useProjects.setState({ projects, items, activeId: project.id, ready: true, loadError: null })
useDailyWork.setState({ captures, routines: [], resumes: [], ready: true, launchReady: true, error: null })
function Fixture() {
  const selected = useProjects(state => state.activeId)
  const current = projects.find(value => value.id === selected) || project
  return <main className="knowledge-review-fixture wb-route-host"><div className="workspace-route">{parameters.get("mode") === "review" ? <ReviewTab /> : <div className="knowledge-review-project project-main"><ProjectKnowledge project={current} /></div>}</div></main>
}
const fixture = {
  calls,
  switchProject: (id: string) => useProjects.setState({ activeId: id }),
  addSource: () => { captures = [...captures, { ...captures[0], id: crypto.randomUUID() }]; useDailyWork.setState({ captures }) },
  holdRefresh: () => { refreshGate = new Promise(resolve => { releaseRefresh = resolve }) },
  releaseRefresh: () => { releaseRefresh?.(); refreshGate = undefined },
  holdSearch: () => { searchGate = new Promise(resolve => { releaseSearch = resolve }) },
  releaseSearch: () => { releaseSearch?.(); searchGate = undefined },
}
declare global { interface Window { knowledgeReviewFixture: typeof fixture } }
window.knowledgeReviewFixture = fixture
createRoot(document.getElementById("root")!).render(<Fixture />)
