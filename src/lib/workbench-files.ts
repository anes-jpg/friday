import { invokeCommand, isDesktop } from "./ipc"
import { documentKind, useWorkbench, type WorkbenchDocument } from "./workbench"
import { newCapture, useDailyWork } from "./daily-work"
import { useFriday, sendChatMessage } from "./store"
import { useProjects } from "./projects"

export interface AttachmentOwner { projectId?: string; threadId: string | null }
export function captureAttachmentOwner(): AttachmentOwner {
  return { projectId: useDailyWork.getState().contextProjectId, threadId: useFriday.getState().activeThreadId }
}
function ownsAttachmentSelection(owner: AttachmentOwner) {
  const current = captureAttachmentOwner()
  return current.projectId === owner.projectId && current.threadId === owner.threadId
}

async function readNativeText(path: string) {
  const bytes = await invokeCommand<number[]>("workbench_read_bytes", { path })
  if (bytes.length > 1_000_000) throw new Error("Text editing and attachments support files up to 1 MB.")
  if (bytes.includes(0)) throw new Error("This binary file has no supported text preview.")
  return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes))
}

export async function openNativeFile(path: string, pane: "main" | "side" = "side", projectId?: string) {
  const id = `file:${path.replaceAll("\\", "/").toLowerCase()}`
  const existing = useWorkbench.getState().documents.find(d => d.id === id)
  if (existing) { useWorkbench.getState().select(existing.pane, id); return }
  const title = path.split(/[\\/]/).at(-1) || path
  const kind = documentKind(title)
  let content = ""
  if (kind !== "image" && kind !== "pdf") {
    content = await readNativeText(path)
  }
  useWorkbench.getState().open({ id, title, path, projectId, kind, content, pane, readOnly: kind === "image" || kind === "pdf" })
}

export async function attachNativeFile(path: string, owner = captureAttachmentOwner()) {
  const title = path.split(/[\\/]/).at(-1) || path
  if (["image", "pdf"].includes(documentKind(title))) throw new Error("Open this file for preview. Extract its text before attaching it to a text request.")
  const capture = newCapture({ title, path, text: await readNativeText(path), sourceKind: "file", inbox: false, projectId: owner.projectId })
  await useDailyWork.getState().saveCapture(capture)
  if (ownsAttachmentSelection(owner)) useDailyWork.getState().selectSource(capture.id, true)
}

export async function attachDroppedFile(file: File, owner = captureAttachmentOwner()) {
  if (file.size > 1_000_000) throw new Error("Text attachments support files up to 1 MB.")
  if (["image", "pdf"].includes(documentKind(file.name))) throw new Error("Open this file for preview. Extract its text before attaching it to a text request.")
  const text = await file.text()
  if (text.includes("\0")) throw new Error("Binary files cannot be attached as text.")
  const capture = newCapture({ title: file.name, text, sourceKind: "file", inbox: false, projectId: owner.projectId })
  await useDailyWork.getState().saveCapture(capture)
  if (ownsAttachmentSelection(owner)) useDailyWork.getState().selectSource(capture.id, true)
}

export async function openBrowserFile(file: File, pane: "main" | "side" = "side") {
  if (file.size > 1_000_000) throw new Error("Browser imports support files up to 1 MB. Open larger previews in Windows.")
  const kind = documentKind(file.name)
  const media = kind === "image" || kind === "pdf"
  const content = media ? await new Promise<string>((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error("File could not be read.")); reader.readAsDataURL(file)
  }) : await file.text()
  if (!media && content.includes("\0")) throw new Error("This binary file has no supported preview.")
  useWorkbench.getState().open({ id: crypto.randomUUID(), title: file.name, kind, content, pane, readOnly: media })
}

export async function attachDocument(document: WorkbenchDocument, selection?: string) {
  const owner = captureAttachmentOwner()
  if (document.kind === "image" || document.kind === "pdf") throw new Error("This preview cannot be attached as text. Extract the text first.")
  const capture = newCapture({ title: selection ? `${document.title} (selection)` : document.title, text: selection || document.content, path: document.path, projectId: document.projectId, sourceKind: "file", inbox: false })
  await useDailyWork.getState().saveCapture(capture)
  if (!ownsAttachmentSelection(owner)) return
  useDailyWork.getState().selectSource(capture.id, true)
  useWorkbench.getState().configure({ dock: true, dockTab: "context" })
}

export function downloadDocument(document: WorkbenchDocument) {
  const link = window.document.createElement("a")
  const url = URL.createObjectURL(new Blob([document.content], { type: "text/plain;charset=utf-8" }))
  link.href = url; link.download = document.title; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export async function requestFileAction(label: string, name: string, args: Record<string, unknown>, projectId?: string) {
  if (!isDesktop) throw new Error("File changes and commands require the Windows app.")
  const project = useProjects.getState().projects.find(p => p.id === projectId)
  const threadId = useFriday.getState().createThread(label)
  useFriday.getState().setActiveThread(threadId)
  useWorkbench.getState().configure({ dock: true, dockTab: "activity" })
  await sendChatMessage(label, false, { threadId, projectId, providerProfileId: project?.providerId || undefined, sourceIds: [], toolCall: { name, args } })
}
