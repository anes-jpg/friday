import React from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

const calls: { command: string; projectId: unknown; resolve: (value: unknown) => void; reject: (reason: Error) => void }[] = []
mockIPC((command, args) => {
  if (command === "review_diff" || command === "review_scan") return new Promise((resolve, reject) => { calls.push({ command, projectId: args.projectId, resolve, reject }) })
  throw new Error(`Unexpected review fixture command: ${command}`)
})
const [{ ReviewTab }, { useProjects }] = await Promise.all([import("../../src/surfaces/console/ReviewTab"), import("../../src/lib/projects")])
useProjects.setState({ activeId: "project-a" })
const fixture = {
  get calls() { return calls.map(({ command, projectId }) => ({ command, projectId })) },
  project: (id: string) => useProjects.setState({ activeId: id }),
  complete: (offset: number, name: string | null) => {
    for (const call of calls.slice(offset, offset + 2)) call.resolve(call.command === "review_scan" ? { findings: [] } : { files: name ? [{ new_path: name, old_path: name, additions: 1, deletions: 0, status: "Modified", hunks: [] }] : [], bundles: [] })
  },
  fail: (offset: number) => { for (const call of calls.slice(offset, offset + 2)) call.reject(new Error("fixture failure")) },
}
declare global { interface Window { reviewOwnership: typeof fixture } }
window.reviewOwnership = fixture
createRoot(document.getElementById("root")!).render(<div className="friday-workspace h-screen flex flex-col"><ReviewTab /></div>)
