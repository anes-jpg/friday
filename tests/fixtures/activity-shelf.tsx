import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { ActionShelf } from "../../src/components/activities/ActionShelf"
import { Console } from "../../src/surfaces/console/Console"
import { OSStatusBar } from "../../src/surfaces/os/OSStatusBar"
import { MusicWidget } from "../../src/components/activities/LiveActivities"
import { useLiveActivities, type NowPlaying, type MediaAction } from "../../src/lib/live-activities"
import { useSettings, defaultSettings } from "../../src/lib/settings"
import { useDailyWork } from "../../src/lib/daily-work"
import { useFriday } from "../../src/lib/store"
import { useWorkbench } from "../../src/lib/workbench"
import { useProjects } from "../../src/lib/projects"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

const parameters = new URLSearchParams(location.search)
const theme = parameters.get("theme") === "dark" ? "dark" : "bright"
document.documentElement.dataset.theme = theme
const settings = defaultSettings()
settings.appearance = { theme, motion: "system", reducedMotion: false }
useSettings.setState({ saved: settings, draft: structuredClone(settings), loaded: true })
useFriday.setState({ tab: "chat", orb: "idle", micMuted: true, activeThreadId: "shelf-fixture", threads: [{ id: "shelf-fixture", title: "Activity shelf", messages: [], updated_at: new Date().toISOString() }] })
useDailyWork.setState({ ready: true, launchReady: true })
useProjects.setState({ ready: true })
useWorkbench.getState().configure({ dock: false, explorer: false })

const canvas = document.createElement("canvas")
canvas.width = canvas.height = 96
const context = canvas.getContext("2d")
if (context) {
  context.fillStyle = "#d7b182"; context.fillRect(0, 0, 96, 96)
  context.fillStyle = "#333f51"; context.fillRect(16, 16, 64, 64)
  context.fillStyle = "#d7b182"; context.fillRect(40, 32, 16, 32)
}
const artwork = canvas.toDataURL("image/png")
let media: NowPlaying | null = { sessionId: "fixture-player", title: "A long track title that stays readable", artist: "Artwork fixture artist", source: "Fixture player", artwork, playing: true, positionMs: 62000, durationMs: 240000, canPlay: true, canPause: true, canNext: true, canPrevious: true }
const calls: { id: string; action: MediaAction }[] = []
const clicks: number[] = []
let failure: string | null = null
useLiveActivities.setState({ timers: [], media, refreshTimers: async () => {}, refreshMedia: async () => {}, controlMedia: async (id, action) => {
  calls.push({ id, action })
  if (failure) { const message = failure; failure = null; throw new Error(message) }
  if (media) { media = { ...media, playing: action === "play" ? true : action === "pause" ? false : media.playing }; useLiveActivities.setState({ media }) }
} })
const fixture = {
  artwork, calls, clicks,
  updateMedia(patch: Partial<NowPlaying> | null) { media = patch === null ? null : { ...(media || { sessionId: "fixture-player", title: "Track", artist: "Artist", source: "Player", playing: false, positionMs: 0, durationMs: 0, canPlay: true, canPause: true, canNext: true, canPrevious: true }), ...patch }; useLiveActivities.setState({ media }) },
  failControl(message: string) { failure = message },
}
declare global { interface Window { activityShelfFixture: typeof fixture } }
window.activityShelfFixture = fixture

function Fixture() {
  const currentMedia = useLiveActivities(state => state.media)
  return parameters.get("mode") === "rail" ? <ActionShelf label="Fixture actions">{Array.from({ length: 12 }, (_, index) => <button className="activity-bar-button" key={index} onClick={() => clicks.push(index)}>Action {index + 1}</button>)}<input aria-label="Shelf input" defaultValue="Keep this text" /></ActionShelf>
    : parameters.get("mode") === "control-room" ? <OSStatusBar activeMode="console" onModeChange={() => {}} isFullscreen onToggleFullscreen={() => {}} overwatchEnabled={false} onToggleOverwatch={() => {}} onToggleInspector={() => {}} />
    : parameters.get("mode") === "widget" && currentMedia ? <MusicWidget media={currentMedia} busy={false} act={work => void work()} />
    : <Console />
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient()}><Fixture /></QueryClientProvider>)
