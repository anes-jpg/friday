import { invokeCommand } from "./ipc"
import { useFriday, type UtteranceOwner } from "./store"
import { useWorkbench } from "./workbench"
import { openConsoleApp, openHarnessSession, openOrigin } from "./work-navigation"
import { sameHarnessVoiceDestination } from "./harness-workspace"

export const FRIDAY_NOTCH_ACTION_EVENT = "friday:notch-action"
export type NotchAction = { type: "chat" | "work" | "palette" } | { type: "instruction"; owner: UtteranceOwner | null }

/** Navigation runs in the workspace window; the desktop island owns no conversation. */
export function applyNotchAction(action: NotchAction) {
  if (!action || !["chat", "work", "palette", "instruction"].includes(action.type)) return false
  if (action.type === "instruction") {
    const current = useFriday.getState().utteranceOwner
    if (!action.owner || !current || current.threadId !== action.owner.threadId
      || current.requestId !== action.owner.requestId || current.messageId !== action.owner.messageId
      || current.runId !== action.owner.runId) return false
    const target = action.owner.destination
    if (target?.kind === "harness") {
      if (current.destination?.kind !== "harness" || !sameHarnessVoiceDestination(current.destination, target)) return false
      openHarnessSession(target.sessionId)
    } else {
      if (!action.owner.threadId || current.destination?.kind === "harness") return false
      if (action.owner.messageId) openOrigin({ threadId: action.owner.threadId, messageId: action.owner.messageId })
      else { useFriday.getState().setActiveThread(action.owner.threadId); openConsoleApp("chat") }
    }
  } else {
    if (action.type !== "palette") openConsoleApp("chat")
    if (action.type === "work") useWorkbench.getState().configure({ dock: true, dockTab: "activity" })
  }
  useFriday.getState().setPalette(action.type === "palette")
  return true
}

export async function requestNotchAction(action: NotchAction) {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    const { emitTo } = await import("@tauri-apps/api/event")
    await emitTo("main", FRIDAY_NOTCH_ACTION_EVENT, action)
    // Do not send a tab event after the action: it can undo the selected pane.
    await invokeCommand("show_console")
    return
  }
  applyNotchAction(action)
}
