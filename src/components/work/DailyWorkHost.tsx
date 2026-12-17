import { useEffect, useRef, useState } from "react"
import { AlertTriangle, X } from "lucide-react"
import { useDailyWork } from "@/lib/daily-work"
import { useFriday } from "@/lib/store"
import { invokeCommand, isDesktop } from "@/lib/ipc"
import { QuickCapture } from "./QuickCapture"
import { WorkspaceSearch } from "./WorkspaceSearch"
import { RoutineEditor } from "./RoutineEditor"
import { ReminderEditor } from "@/surfaces/console/ReminderEditor"
import { restoreLaunchView } from "@/lib/launch-view"
import { CaptureShortcutController, captureShortcutMatches } from "@/lib/capture-shortcut"
import { openDailyPreferences } from "@/lib/work-navigation"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow"
import { createNativeCaptureAdapterLoader } from "@/lib/capture-shortcut-native"

const shortcuts = new CaptureShortcutController(isDesktop && getCurrentWebviewWindow().label === "main" ? createNativeCaptureAdapterLoader() : undefined, shortcutStatus => useDailyWork.setState({ shortcutStatus }))

export function DailyWorkHost() {
  const { preferences, ready, reminderDraft, shortcutStatus, shortcutRetry, shortcutRecording, dismissedShortcutAttempt } = useDailyWork()
  const settingsOpen = useFriday(state => state.tab === "settings")
  const [workspaceIssue, setWorkspaceIssue] = useState<{ id: number; title: string; detail: string } | null>(null)
  const issueSequence = useRef(0), notice = useRef<HTMLDivElement>(null), returnFocus = useRef<HTMLElement | null>(null)
  useEffect(() => {
    let disposed = false
    void restoreLaunchView(() => disposed).catch(failure => { if (!disposed) setWorkspaceIssue({ id: ++issueSequence.current, title: "Saved launch view could not be restored", detail: String(failure) }) })
    return () => { disposed = true }
  }, [])
  useEffect(() => {
    if (!ready) return
    let disposed = false
    const open = () => {
      const current = useDailyWork.getState()
      if (disposed || current.shortcutRecording) return
      current.openCapture(current.draft)
      if (isDesktop) void invokeCommand("show_console").catch(failure => { if (!disposed) setWorkspaceIssue({ id: ++issueSequence.current, title: "Quick capture could not bring FRIDAY forward", detail: String(failure) }) })
    }
    const key = (event: KeyboardEvent) => {
      const current = useDailyWork.getState()
      if (!current.shortcutRecording && current.shortcutStatus.phase !== "global" && captureShortcutMatches(preferences.shortcut, event)) { event.preventDefault(); open() }
    }
    window.addEventListener("keydown", key)
    const release = shortcutRecording ? shortcuts.pause(preferences.shortcut) : shortcuts.bind(preferences.shortcut, open)
    return () => { disposed = true; window.removeEventListener("keydown", key); release() }
  }, [ready, preferences.shortcut, shortcutRetry, shortcutRecording])
  const shortcutIssue = shortcutStatus.phase === "unavailable" && shortcutStatus.attempt !== dismissedShortcutAttempt && !settingsOpen ? shortcutStatus : null
  const issueId = workspaceIssue ? "workspace:" + workspaceIssue.id : shortcutIssue ? "shortcut:" + shortcutIssue.attempt : null
  useEffect(() => {
    const active = document.activeElement
    if (issueId && active instanceof HTMLElement && active !== document.body && !notice.current?.contains(active)) returnFocus.current = active
  }, [issueId])
  const dismiss = (restore = true) => {
    if (workspaceIssue) setWorkspaceIssue(null)
    else if (shortcutIssue) useDailyWork.setState({ dismissedShortcutAttempt: shortcutIssue.attempt })
    if (restore && returnFocus.current?.isConnected) returnFocus.current.focus()
  }
  return <>{issueId && <Alert ref={notice} className="work-shortcut-error" aria-label="Workflow notice">
    <AlertTriangle size={18} />
    <div className="min-w-0"><AlertTitle className="line-clamp-none">{workspaceIssue?.title || "Quick capture shortcut needs attention"}</AlertTitle>
      <AlertDescription><p>{workspaceIssue ? "Review the details below. You can dismiss this notice without changing your saved preferences." : `${shortcutIssue?.shortcut} could not be registered outside FRIDAY. Quick capture is still available here.`}</p>
        <details><summary>Technical details</summary><p>{workspaceIssue?.detail || shortcutIssue?.message}</p></details>
        <div className="work-actions">
          {shortcutIssue && !workspaceIssue && <Button type="button" variant="outline" onClick={() => { dismiss(false); openDailyPreferences() }}>Review shortcut</Button>}
          <Button type="button" variant="ghost" disabled={!ready} onClick={() => { dismiss(false); useDailyWork.getState().openCapture(useDailyWork.getState().draft) }}>Open quick capture</Button>
        </div>
      </AlertDescription>
    </div>
    <Button type="button" variant="ghost" size="icon-sm" aria-label="Dismiss workflow notice" onClick={() => dismiss()}><X size={16} /></Button>
  </Alert>}<QuickCapture /><WorkspaceSearch /><RoutineEditor />{reminderDraft && <ReminderEditor initial={reminderDraft} onClose={() => useDailyWork.setState({ reminderDraft: undefined })} onSaved={async () => useDailyWork.setState({ reminderDraft: undefined })} />}</>
}
