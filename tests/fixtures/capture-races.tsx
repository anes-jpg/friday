import React from "react"
import { createRoot } from "react-dom/client"
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks"
import type { Capture } from "../../src/lib/daily-work"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
const saves: { record: Capture; resolve: () => void }[] = []
const pages: { resolve: (capture: Partial<Capture>) => void }[] = []
mockIPC((command, args) => {
  if (command === "workspace_save") return new Promise<void>(resolve => saves.push({ record: structuredClone(args.record as Capture), resolve }))
  if (command === "capture_webpage") return new Promise<Partial<Capture>>(resolve => pages.push({ resolve }))
  throw new Error(`Unexpected capture fixture command: ${command}`)
}, { shouldMockEvents: true })
mockWindows("main")
const [{ QuickCapture }, { useDailyWork }, { useFriday }] = await Promise.all([
  import("../../src/components/work/QuickCapture"), import("../../src/lib/daily-work"), import("../../src/lib/store"),
])
useFriday.setState({ activeThreadId: "capture-thread" })
useDailyWork.setState({ ready: true, error: null, captures: [], contextProjectId: "project-a", captureOpen: true, draft: { text: "Original draft", title: "Draft", projectId: "project-a", url: "https://example.test/article" } })
const fixture = {
  get saveCount() { return saves.length }, get pageCount() { return pages.length },
  completeSave(index: number) { saves[index].resolve() },
  completePage(index: number) { pages[index].resolve({ title: "Article", text: "Extracted article", sourceKind: "url", url: "https://example.test/article" }) },
  get saved() { return saves.map(call => call.record) },
  get draft() { return useDailyWork.getState().draft },
  replaceDraft() { useDailyWork.getState().openCapture({ title: "Replacement", text: "Another capture" }) },
}
declare global { interface Window { captureRace: typeof fixture } }
window.captureRace = fixture
createRoot(document.getElementById("root")!).render(<QuickCapture />)
