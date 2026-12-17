import { useState } from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { FridayOSShell } from "../../src/surfaces/os/FridayOSShell"
import { Console } from "../../src/surfaces/console/Console"
import { WebsiteProjectDialog } from "../../src/components/map/WebsiteProjectDialog"
import { FridayMotion } from "../../src/components/motion/FridayMotion"
import { useFriday } from "../../src/lib/store"
import { defaultSettings, profilesToModels, useSettings } from "../../src/lib/settings"
import { useDailyWork } from "../../src/lib/daily-work"
import { emptyProjectDraft, projectFromDraft, useProjects } from "../../src/lib/projects"
import { useWorkbench } from "../../src/lib/workbench"
import type { MapPlace } from "../../src/lib/places"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

const parameters = new URLSearchParams(location.search)
const theme = parameters.get("theme") === "dark" ? "dark" : "bright"
const motion = parameters.get("motion") === "reduced" ? "reduced" : "full"
document.documentElement.dataset.theme = theme
const settings = defaultSettings()
settings.appearance = { theme, reducedMotion: motion === "reduced", motion }
settings.profiles[0] = { ...settings.profiles[0], name: "Local provider", model: "local-model", baseUrl: "http://127.0.0.1:11434/v1" }
useSettings.setState({ saved: settings, draft: structuredClone(settings), loaded: true })
useFriday.setState({ tab: parameters.get("mode") === "settings" ? "settings" : "chat", activeThreadId: "layout-check", threads: [{ id: "layout-check", title: "Layout check", messages: [], updated_at: new Date().toISOString() }], aiModels: profilesToModels(settings), activeModelId: settings.activeProfileId, orb: "idle", chatHistoryOpen: false })
useProjects.setState({ ready: true })
if (parameters.get("mode") === "widgets") {
  const project = { ...projectFromDraft({ ...emptyProjectDraft, name: "Widget project" }), id: "widget-project" }
  useProjects.setState({ projects: [project], activeId: project.id, items: [
    { id: "widget-task", projectId: project.id, type: "task", title: "Review the local delivery", status: "todo" },
    { id: "widget-complete", projectId: project.id, type: "task", title: "Already complete", status: "done" },
  ] })
}
useDailyWork.setState({ ready: true, launchReady: true })
useWorkbench.getState().configure({ dock: false, explorer: false })
const place: MapPlace = { id: "layout-business", name: "Business layout check", lat: 35.69, lng: -0.64, category: "shop", address: "Oran · وهران", tags: { phone: "0000000000", website: "https://example.com" } }
if (parameters.get("existing") === "1") useProjects.setState({ projects: [{ ...projectFromDraft({ ...emptyProjectDraft, name: "Saved business website", directive: "Keep the original approved brief", responseLanguage: "Arabic", tags: `business:${encodeURIComponent(place.id)},business-website` }), id: "saved-business-website" }] })
const fixture = { get projects() { return useProjects.getState().projects }, get tasks() { return useProjects.getState().items }, get captures() { return useDailyWork.getState().captures } }
declare global { interface Window { uiConsistencyFixture: typeof fixture } }
window.uiConsistencyFixture = fixture
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
client.setQueryData(["place-details", place.id], place)

function Fixture() {
  const [dialog, setDialog] = useState(parameters.get("mode") === "website")
  return <>{parameters.get("shell") === "console" ? <Console /> : <FridayOSShell onExitFullscreen={() => {}} />}{dialog && <WebsiteProjectDialog place={place} onClose={() => setDialog(false)} />}</>
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}><FridayMotion><Fixture /></FridayMotion></QueryClientProvider>)
