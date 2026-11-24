import React from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { CaretakerSnapshot } from "../../src/lib/website-caretaker"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

const calls: { command: string; args: Record<string, unknown> }[] = []
let snapshot: CaretakerSnapshot = {
  revision: 3, url: "https://client.example/", schedule: null,
  reports: [{ id: "fixture-report", url: "https://client.example/", checkedAt: "2026-11-10T10:00:00Z", durationMs: 364, title: "Editorial portfolio", hasViewport: true, hasDescription: true, hasLanguage: true, hasH1: true, imagesMissingAlt: 1, checks: [{ url: "https://client.example/", finalUrl: "https://client.example/", status: 200, elapsedMs: 124, error: null }, { url: "https://client.example/projects/long-project-title-that-wraps-in-a-narrow-pane", finalUrl: "https://client.example/projects/long-project-title-that-wraps-in-a-narrow-pane", status: 404, elapsedMs: 240, error: null }], forms: [{ action: "https://client.example/contact", method: "POST" }], issues: [{ key: "http:missing", message: "https://client.example/projects/long-project-title-that-wraps-in-a-narrow-pane — HTTP 404" }, { key: "accessibility:image-alt", message: "1 image on the start page has no alt attribute." }], limited: false, previousId: null, newIssues: ["One project page returned HTTP 404", "1 image on the start page has no alt attribute."], resolvedIssues: [] }],
}
mockIPC((command, args) => {
  calls.push({ command, args })
  if (command === "caretaker_load") return structuredClone(snapshot)
  if (command === "caretaker_save") {
    if (args.revision !== snapshot.revision) throw new Error("Stale revision")
    snapshot = { ...snapshot, revision: snapshot.revision + 1, url: String(args.url) }
    return structuredClone(snapshot)
  }
  if (command === "caretaker_schedule") {
    if (args.revision !== snapshot.revision) throw new Error("Stale schedule revision")
    snapshot = { ...snapshot, revision: snapshot.revision + 1, schedule: { id: "owned-schedule", enabled: Boolean(args.enabled), time: String(args.time), kind: String(args.kind), timezone: String(args.timezone), nextRun: args.enabled ? 2000000000 : null, lastResult: null } }
    return structuredClone(snapshot)
  }
  throw new Error(`Unexpected caretaker fixture command: ${command}`)
})
const [{ WebsiteCaretaker }, { emptyProjectDraft, projectFromDraft }] = await Promise.all([import("../../src/components/project/WebsiteCaretaker"), import("../../src/lib/projects")])
const project = projectFromDraft({ ...emptyProjectDraft, name: "Portfolio client" })
const fixture = { calls, get snapshot() { return snapshot } }
declare global { interface Window { caretakerFixture: typeof fixture } }
window.caretakerFixture = fixture
createRoot(document.getElementById("root")!).render(<div className="h-screen overflow-auto"><WebsiteCaretaker project={project} /></div>)
