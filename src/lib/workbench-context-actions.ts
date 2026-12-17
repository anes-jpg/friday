import { useDailyWork, newCapture } from "./daily-work"
import { useFriday } from "./store"
import { useProjects } from "./projects"
import { useWorkbench, type WorkbenchDocument } from "./workbench"
import { attachDocument, downloadDocument, openNativeFile } from "./workbench-files"
import { copySharedText } from "./capture-input"
import { createWorkProject, openConsoleApp } from "./work-navigation"
import type { WorkbenchContextAction } from "@/components/workbench/WorkbenchContextMenu"

function revealWorkspaceFiles() {
  const record = { view: "code" }
  sessionStorage.setItem("friday-work-view", "code")
  sessionStorage.setItem("friday-open-work-record", JSON.stringify(record))
  useFriday.getState().setTab("projects")
  window.dispatchEvent(new CustomEvent("friday:open-work-record", { detail: record }))
}

function getDocument(documentId: string | undefined): WorkbenchDocument | undefined {
  return documentId ? useWorkbench.getState().documents.find(document => document.id === documentId) : undefined
}

function requirePath(path: string | undefined): string {
  if (!path) throw new Error("This action needs a file path.")
  return path
}

function normalizedPath(path: string): string {
  return path.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase()
}

function requireDocument(documentId: string | undefined): WorkbenchDocument {
  const document = getDocument(documentId)
  if (!document) throw new Error("This file is no longer open. Reopen it and try again.")
  return document
}

function currentChatOwner() {
  return { projectId: useDailyWork.getState().contextProjectId, threadId: useFriday.getState().activeThreadId }
}

function stillOwnsChat(owner: ReturnType<typeof currentChatOwner>) {
  return useDailyWork.getState().contextProjectId === owner.projectId && useFriday.getState().activeThreadId === owner.threadId
}

async function dispatchExplorerAction(detail: { kind: "file" | "folder" | "move-file"; path: string; projectId: string | undefined }) {
  useWorkbench.getState().configure({ explorer: true })
  await new Promise<void>(resolve => {
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()))
  })
  window.dispatchEvent(new CustomEvent("friday:explorer-action", { detail }))
}

async function refreshProjectFiles() {
  useWorkbench.getState().configure({ explorer: true })
  await new Promise<void>(resolve => {
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()))
  })
  window.dispatchEvent(new Event("friday:explorer-refresh"))
}

async function useSelectionInChat(action: WorkbenchContextAction) {
  const selection = action.target.selection?.trim()
  if (!selection) return
  const owner = currentChatOwner()
  const existingDocument = getDocument(action.target.documentId)
  if (existingDocument) {
    await attachDocument(existingDocument, selection)
  } else {
    const capture = newCapture({
      title: `Selection · ${selection.split("\n")[0].slice(0, 72)}`,
      text: selection,
      sourceKind: "idea",
      inbox: false,
      projectId: action.target.projectId || owner.projectId || useProjects.getState().activeId || undefined,
    })
    await useDailyWork.getState().saveCapture(capture)
    if (!stillOwnsChat(owner)) throw new Error("The selection was saved, but the active chat changed before it could be attached.")
    useDailyWork.getState().selectSource(capture.id, true)
  }
  if (!stillOwnsChat(owner)) throw new Error("The selection was saved, but the active chat changed before it could be attached.")
  useWorkbench.getState().configure({ dock: true, dockTab: "context" })
  openConsoleApp("chat")
}

export async function runWorkbenchContextAction(action: WorkbenchContextAction): Promise<void> {
  const { target } = action
  switch (action.action) {
    case "new-project":
      createWorkProject()
      return
    case "new-capture":
      useDailyWork.getState().openCapture()
      return
    case "open-files":
      window.dispatchEvent(new Event("friday:choose-workspace-files"))
      return
    case "quick-open":
      window.dispatchEvent(new Event("friday:quick-open"))
      return
    case "open-commands":
      useFriday.getState().setPalette(true)
      return
    case "show-ai-work":
      useWorkbench.getState().configure({ dock: true, dockTab: "activity" })
      openConsoleApp("chat")
      return
    case "toggle-explorer":
      if (target.mode !== "work") {
        useWorkbench.getState().configure({ explorer: true })
        revealWorkspaceFiles()
      } else {
        useWorkbench.getState().configure({ explorer: !useWorkbench.getState().layout.explorer })
      }
      return
    case "split-side-by-side":
      useWorkbench.getState().configure({ direction: "horizontal", maximized: "none" })
      if (target.mode !== "work") revealWorkspaceFiles()
      return
    case "split-top-bottom":
      useWorkbench.getState().configure({ direction: "vertical", maximized: "none" })
      if (target.mode !== "work") revealWorkspaceFiles()
      return
    case "save-layout":
      useWorkbench.getState().saveLayout()
      return
    case "restore-layout":
      useWorkbench.getState().restoreLayout()
      return
    case "reopen-tab": {
      const canReopen = useWorkbench.getState().closed.length > 0
      useWorkbench.getState().reopen()
      if (canReopen && target.mode !== "work") revealWorkspaceFiles()
      return
    }
    case "refresh-project":
      await refreshProjectFiles()
      return
    case "open-file": {
      await openNativeFile(requirePath(target.path), "side", target.projectId)
      if (target.mode !== "work") revealWorkspaceFiles()
      return
    }
    case "attach-file": {
      const path = requirePath(target.path)
      await openNativeFile(path, "side", target.projectId)
      const document = useWorkbench.getState().documents.find(candidate => candidate.path && normalizedPath(candidate.path) === normalizedPath(path))
      if (!document) throw new Error("The file opened, but its document could not be found for attachment.")
      await attachDocument(document)
      openConsoleApp("chat")
      return
    }
    case "file.move-file":
      await dispatchExplorerAction({ kind: "move-file", path: requirePath(target.path), projectId: target.projectId })
      return
    case "new-file":
      await dispatchExplorerAction({ kind: "file", path: requirePath(target.path || target.rootPath), projectId: target.projectId })
      return
    case "new-folder":
      await dispatchExplorerAction({ kind: "folder", path: requirePath(target.path || target.rootPath), projectId: target.projectId })
      return
    case "copy-path":
      await copySharedText(requirePath(target.path))
      return
    case "copy-selection":
      if (target.selection) await copySharedText(target.selection)
      return
    case "capture-selection":
      if (target.selection?.trim()) {
        useDailyWork.getState().openCapture({
          title: `Selection · ${target.selection.trim().split("\n")[0].slice(0, 72)}`,
          text: target.selection,
          sourceKind: "idea",
          projectId: target.projectId || useDailyWork.getState().contextProjectId || undefined,
        })
      }
      return
    case "use-selection-in-chat":
      await useSelectionInChat(action)
      return
    case "activate-tab": {
      const document = requireDocument(target.documentId)
      useWorkbench.getState().select(document.pane, document.id)
      return
    }
    case "attach-document": {
      const document = requireDocument(target.documentId)
      await attachDocument(document)
      openConsoleApp("chat")
      return
    }
    case "download-copy":
      downloadDocument(requireDocument(target.documentId))
      return
    case "pin-tab":
      useWorkbench.getState().update(requireDocument(target.documentId).id, { pinned: true })
      return
    case "unpin-tab":
      useWorkbench.getState().update(requireDocument(target.documentId).id, { pinned: false })
      return
    case "move-main":
      useWorkbench.getState().move(requireDocument(target.documentId).id, "main")
      return
    case "move-side":
      useWorkbench.getState().move(requireDocument(target.documentId).id, "side")
      return
    case "close-tab":
      window.dispatchEvent(new CustomEvent("friday:close-workbench-tab", { detail: { documentId: requireDocument(target.documentId).id } }))
      return
  }
}
