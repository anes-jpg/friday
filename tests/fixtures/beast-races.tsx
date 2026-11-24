import React from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
const calls: { command: string; args: Record<string, unknown>; resolve: (value: unknown[]) => void }[] = []
mockIPC((command, args) => {
  if (["rrf_search", "search_code", "code_chunk", "find_symbols"].includes(command)) return new Promise<unknown[]>(resolve => calls.push({ command, args, resolve }))
  throw new Error(`Unexpected code fixture command: ${command}`)
})
const [{ BeastTab }, { useDailyWork }, { useProjects }] = await Promise.all([
  import("../../src/surfaces/console/BeastTab"), import("../../src/lib/daily-work"), import("../../src/lib/projects"),
])
useProjects.setState({ activeId: "project-a" }); useDailyWork.setState({ contextProjectId: "project-a" })
const fixture = {
  get requests() { return calls.map(call => ({ command: call.command, args: call.args })) },
  complete(index: number, text?: string) {
    const call = calls[index]
    call.resolve(!text ? [] : call.command === "code_chunk"
      ? [{ file: "source.rs", start_line: 1, end_line: 2, text, tokens: ["source"] }]
      : call.command === "find_symbols" ? [{ name: text, file: "source.rs", line: 1, kind: "function" }]
      : [{ file: "source.rs", line: 1, span: [1, 2], score: 1, why: "Fixture match", content: text }])
  },
  changeProject() { useProjects.setState({ activeId: "project-b" }); useDailyWork.setState({ contextProjectId: "project-b" }) },
}
declare global { interface Window { beastRace: typeof fixture } }
window.beastRace = fixture
createRoot(document.getElementById("root")!).render(<div className="friday-workspace h-screen"><BeastTab /></div>)
