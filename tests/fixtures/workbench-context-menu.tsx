import { createRoot } from "react-dom/client"
import { WorkbenchContextMenu, type WorkbenchContextAction } from "../../src/components/workbench/WorkbenchContextMenu"

type MenuFixture = {
  actions: WorkbenchContextAction[]
  setDocumentPinned: (pinned: boolean) => void
  snapshot: () => {
    actions: WorkbenchContextAction[]
    lastContextMenuPrevented: boolean | null
    lastKeyDownPrevented: boolean | null
  }
}

declare global {
  interface Window {
    workbenchContextMenuFixture?: MenuFixture
  }
}

const actions: WorkbenchContextAction[] = []
let lastContextMenu: MouseEvent | null = null
let lastKeyDown: KeyboardEvent | null = null
window.addEventListener("contextmenu", event => { lastContextMenu = event }, true)
window.addEventListener("keydown", event => { lastKeyDown = event }, true)

const container = document.getElementById("root")
if (!container) throw new Error("Missing workbench context-menu fixture root")

createRoot(container).render(
  <>
    <button
      id="file-target"
      type="button"
      data-friday-context-kind="file"
      data-friday-context-name="report.txt"
      data-friday-context-path={"C:\\Projects\\Alpha\\report.txt"}
      data-friday-context-root-path={"C:\\Projects\\Alpha"}
      data-friday-context-project-id="project-alpha"
    >
      Project file
    </button>
    <input
      id="input-editor"
      aria-label="Editable input"
      data-friday-context-kind="file"
      data-friday-context-name="input.txt"
      data-friday-context-path={"C:\\Projects\\Alpha\\input.txt"}
    />
    <div
      id="contenteditable-editor"
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-label="Editable document"
      data-friday-context-kind="file"
      data-friday-context-name="document.txt"
      data-friday-context-path={"C:\\Projects\\Alpha\\document.txt"}
    >
      Editable document text
    </div>
    <button
      id="document-target"
      type="button"
      data-friday-context-kind="document"
      data-friday-context-name="project.json"
      data-friday-context-path={"C:\\Projects\\Alpha\\project.json"}
      data-friday-context-project-id="project-alpha"
      data-friday-context-document-id="document-alpha"
      data-friday-context-document-kind="text"
      data-friday-context-pinned="false"
    >
      Open document
    </button>
    <WorkbenchContextMenu
      enabled
      onAction={action => actions.push(action)}
    />
  </>,
)

window.workbenchContextMenuFixture = {
  actions,
  setDocumentPinned: pinned => {
    const target = document.getElementById("document-target")
    if (target) target.dataset.fridayContextPinned = String(pinned)
  },
  snapshot: () => ({
    actions: [...actions],
    lastContextMenuPrevented: lastContextMenu?.defaultPrevented ?? null,
    lastKeyDownPrevented: lastKeyDown?.defaultPrevented ?? null,
  }),
}
