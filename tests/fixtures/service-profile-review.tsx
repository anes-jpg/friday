import React from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { ProjectItem } from "../../src/lib/projects"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/frosted-shell.css"
import "../../src/styles/frosted-workspaces.css"

// Native persistence and attachment IPC are mocked; production workspace/review APIs stay real.
const prefix = "service-profile-review-fixture:"
const projectId = "550e8400-e29b-41d4-a716-446655441001"
const initialRule = "Write short, factual sentences. Use Arabic and French with equivalent meaning; never invent an owner claim."
const initialText = "Atlas repairs household appliances in Alger. Contact the owner for the confirmed repair scope.\n\nأطلس لصيانة الأجهزة المنزلية في الجزائر. تواصل مع المالك لتأكيد نطاق الخدمة."
let records = JSON.parse(localStorage.getItem(prefix + "records") || "[]") as ProjectItem[]
let failWrite = false
const calls: Array<{ command: string; kind?: string }> = []
const unexpected: string[] = []
mockIPC(async (command, args) => {
  calls.push({ command, kind: typeof args.kind === "string" ? args.kind : undefined })
  if (command === "workspace_save") {
    if (failWrite) throw new Error("Fixture disk write failed; review form is retained.")
    if (args.kind !== "item") throw new Error("Fixture only persists item records.")
    const item = args.record as ProjectItem
    records = [...records.filter(record => record.id !== item.id), structuredClone(item)]
    localStorage.setItem(prefix + "records", JSON.stringify(records))
    return null
  }
  if (command === "creative_asset_put") {
    localStorage.setItem(prefix + `asset:${String(args.documentId)}:${String(args.assetId)}`, JSON.stringify(args.bytes))
    return null
  }
  if (command === "creative_asset_get") {
    const bytes = localStorage.getItem(prefix + `asset:${String(args.documentId)}:${String(args.assetId)}`)
    if (!bytes) throw new Error("Fixture attachment bytes are missing.")
    return JSON.parse(bytes) as number[]
  }
  if (command === "workspace_select" || command === "save_daily_preferences") return null
  if (command === "get_active_thread") return ""
  if (command === "get_run_history" || command === "get_reconcile_actions" || command === "list_browser_sessions") return []
  unexpected.push(command)
  throw new Error(`Unexpected service profile fixture command: ${command}`)
})
const [{ ServiceWorkspace }, projects, brands, profiles, services, delivery, review, daily, friday] = await Promise.all([
  import("../../src/components/project/ServiceWorkspace"), import("../../src/lib/projects"), import("../../src/lib/brand-kit"),
  import("../../src/lib/brand-design-profile"), import("../../src/lib/service-workspace"), import("../../src/lib/service-delivery"),
  import("../../src/lib/service-profile-review"), import("../../src/lib/daily-work"),
  import("../../src/lib/store"),
])
const project = { ...projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "Atelier Atlas · service review", responseLanguage: "en" }), id: projectId }
projects.useProjects.setState({ projects: [project], items: records, activeId: projectId, ready: true, loadError: null })
daily.useDailyWork.setState(state => ({ ready: true, error: null, captures: [], preferences: { ...state.preferences, timezone: "Africa/Algiers" } }))
if (!records.length) {
  const profile = profiles.emptyDesignProfile()
  profile.strategy.positioning = "Dependable appliance repairs, with owner-confirmed service scope."
  profile.strategy.audience = "Households in Alger; Arabic and French readers."
  profile.voice.writing = initialRule
  profile.voice.terminology = "Use repair scope; avoid guaranteed repair claims."
  profile.logo.usage = "Use the original complete horizontal lockup."
  profile.logo.restrictions = "Do not stretch, recolor or crop the lockup."
  profile.composition.layout = "Readable single-column copy at narrow widths."
  profile.imagery.direction = "Owner-supplied workshop photography."
  profile.imagery.restrictions = "No unsupported before-and-after repair claims."
  profile.website.structure = "Service overview, confirmed scope and contact."
  profile.website.interaction = "Keyboard-accessible links and form controls."
  profile.website.accessibility = "Readable Arabic RTL and French LTR content."
  profile.production.digital = "Editable UTF-8 source with original attachments."
  profile.colors = [{ role: "Body text", value: "#20262E", usage: "Readable copy on light backgrounds." }]
  profile.typography = [{ role: "Body", family: "Manrope", weight: "400", usage: "French copy; preserve supplied Arabic fallback." }]
  await brands.saveBrand(projectId, { ...brands.emptyBrand(), name: "Atelier Atlas", facts: "Owner confirmed appliance repairs in Alger.", designProfile: profile }, undefined, true)
  const draft = services.emptyService("website")
  draft.title = "Atlas website copy · bilingual handoff"
  draft.client = "Atelier Atlas"
  draft.brief = "A bilingual local website copy pack, using only owner-confirmed facts."
  draft.instructions = "Review each language with the owner. The attached text is editable source, not a deployed website."
  draft.deliverables[0].text = initialText
  let item = await services.saveService(projectId, draft)
  const file = await delivery.importDeliveryFile(project, item, new File(["Atlas editable source attachment.\n"], "atlas-source.txt", { type: "text/plain" }))
  item = await services.saveService(projectId, { ...services.readService(item), files: [file] }, item)
  sessionStorage.setItem(`friday-service-selected:${projectId}`, item.id)
}
const serviceItem = () => {
  const item = projects.useProjects.getState().items.find(value => value.projectId === projectId && value.tag === services.SERVICE_TAG)
  if (!item) throw new Error("Fixture saved engagement is missing.")
  return item
}
const answerStart = "  # Answer · عرض\r\nCafé e\u0301 · ملف 👩🏽‍💻\n<literal>& [texte]\n"
const answerEnd = "\r\nنهاية محفوظة · 🧭 EXACT-ANSWER-END  \n"
const answerAtLength = (length: number) => answerStart + "x".repeat(length - answerStart.length - answerEnd.length) + answerEnd
const answerTexts = { short: answerStart + answerEnd, boundary: answerAtLength(40_000), oversized: answerAtLength(40_001), surrogate: "x".repeat(39_999) + "🧭" }
const fixture = {
  initialRule, initialText, projectId,
  get calls() { return structuredClone(calls) },
  get unexpected() { return [...unexpected] },
  failWrites(value: boolean) { failWrite = value },
  seedAnswers() {
    friday.useFriday.setState({ activeThreadId: "service-answer-thread", threads: [{ id: "service-answer-thread", title: "Saved project answers", messages: [
      ...Object.entries(answerTexts).map(([id, content]) => ({ id: "answer-" + id, role: "assistant" as const, content, projectId, created_at: "2026-12-14T00:00:00Z" })),
      { id: "answer-foreign", role: "assistant", content: "Foreign answer must not be offered", projectId: "another-project", created_at: "2026-12-14T00:00:00Z" },
    ] }] })
  },
  answerText(kind: keyof typeof answerTexts) { return answerTexts[kind] },
  recovery() { return localStorage.getItem("friday-service-recovery-v1:" + projectId) },
  editorCurrent(value: boolean) { projects.useProjects.setState({ activeId: value ? projectId : null }) },
  theme(value: "dark" | "light") { document.documentElement.classList.toggle("light", value === "light") },
  saved() {
    const item = serviceItem(), draft = services.readService(item), brand = brands.brandRecord(projectId)
    return { item: structuredClone(item), draft, brand: brand ? brands.readBrand(brand) : null, reviews: review.assessServiceProfileReviews(project, draft), persisted: structuredClone(records) }
  },
  async saveProfileWriting(value: string, reviewed: boolean) {
    const item = brands.brandRecord(projectId)
    if (!item) throw new Error("Fixture saved brand is missing.")
    const brand = brands.readBrand(item)
    await brands.saveBrand(projectId, { ...brand, designProfile: { ...(brand.designProfile || profiles.emptyDesignProfile()), voice: { ...(brand.designProfile || profiles.emptyDesignProfile()).voice, writing: value } } }, item, reviewed)
  },
}
declare global { interface Window { serviceProfileFixture: typeof fixture } }
window.serviceProfileFixture = fixture
const host = document.getElementById("root")
if (!host) throw new Error("Service profile fixture host missing.")
createRoot(host).render(<main className="min-h-screen w-full p-4">
  <ServiceWorkspace project={project} initialPanel="delivery" onPrepare={() => { throw new Error("Fixture generation is outside this verification.") }} />
</main>)
