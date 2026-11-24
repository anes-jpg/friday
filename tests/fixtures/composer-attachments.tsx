import { useState } from "react"
import { createRoot } from "react-dom/client"
import { FridayComposer } from "../../src/components/chat/FridayComposer"
import { SourceChips } from "../../src/components/work/SourceChips"
import { useDailyWork, newCapture } from "../../src/lib/daily-work"
import { useProjects, projectFromDraft, emptyProjectDraft } from "../../src/lib/projects"
import { useFriday } from "../../src/lib/store"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

// Synthetic durable records exercise the actual selected-source UI, with no native execution.
const project = { ...projectFromDraft({ ...emptyProjectDraft, name: "Source project" }), id: "attachment-project-a", threadId: "attachment-thread-a" }
const captures = [
  newCapture({ id: "attachment-brief", projectId: project.id, sourceKind: "file", title: "website-requirements-with-a-long-review-title.md", path: "C:/Fixture project/website-requirements-with-a-long-review-title.md", text: "A saved local website brief, reviewed before attaching.", inbox: false }),
  newCapture({ id: "attachment-web", projectId: project.id, sourceKind: "url", title: "Business research · البحث", url: "https://example.com/about", text: "A captured web excerpt kept with its source.", inbox: false }),
  newCapture({ id: "attachment-pdf", projectId: project.id, sourceKind: "file", title: "unreadable-brief.pdf", path: "C:/Fixture project/unreadable-brief.pdf", text: "", extractionError: "This PDF has no extracted text. Review the source before sharing.", inbox: false }),
]
const selected = captures.map(capture => capture.id)
useDailyWork.setState({ captures, selectedSourceIds: selected, selectedTaskId: "attachment-task", contextProjectId: project.id, captureOpen: false, ready: true, error: null })
useProjects.setState({ projects: [project], activeId: project.id, ready: true, items: [{ id: "attachment-task", projectId: project.id, type: "task", title: "Review saved business details", status: "todo" }] })
useFriday.setState({ activeThreadId: project.threadId, threads: [{ id: project.threadId, title: "Attachment fixture", messages: [] }] })
document.documentElement.dataset.theme = new URLSearchParams(location.search).get("theme") === "dark" ? "dark" : "bright"
let submitted = 0
const fixture = {
  get submitted() { return submitted },
  get selectedIds() { return useDailyWork.getState().selectedSourceIds },
  get taskId() { return useDailyWork.getState().selectedTaskId },
  get draft() { return useDailyWork.getState().draft },
  get captureOpen() { return useDailyWork.getState().captureOpen },
  get contextProjectId() { return useDailyWork.getState().contextProjectId },
  reset() { submitted = 0; useDailyWork.setState({ selectedSourceIds: selected, selectedTaskId: "attachment-task", captureOpen: false, draft: {}, contextProjectId: project.id }) },
  switchContext() { useDailyWork.setState({ contextProjectId: "attachment-project-b" }) },
}
declare global { interface Window { composerAttachmentsFixture: typeof fixture } }
window.composerAttachmentsFixture = fixture
function Fixture() {
  const [text, setText] = useState("Review this saved brief.")
  const narrow = new URLSearchParams(location.search).get("pane") === "narrow"
  return <div className="friday-workspace flex h-screen flex-col"><div className={narrow ? "talk-column flex flex-1 flex-col min-h-0 w-full max-w-[415px]" : "talk-column flex flex-1 flex-col min-h-0"}><div className="flex-1 min-h-0 overflow-auto p-4"><h1>Saved request context</h1><p>The cards below use FRIDAY's actual source selection, review and removal handlers.</p></div><div className="talk-composer-wrap"><FridayComposer value={text} onValueChange={setText} onSubmit={() => { submitted += 1 }} onVoice={() => {}} onStop={() => {}} busy={false} context={<SourceChips />} onAttach={() => useDailyWork.getState().openCapture()} /></div></div></div>
}
createRoot(document.getElementById("root")!).render(<Fixture />)
