import React from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

// Test-only player. Never imported by the production app; no audio is played.
let playing = true
let title = "Night drive · Sample track"
const calls: Array<{ command: string; args: Record<string, unknown> }> = []
mockIPC((command, payload) => {
  const args = (payload || {}) as Record<string, unknown>
  calls.push({ command, args })
  localStorage.setItem("activity-fixture-calls", JSON.stringify(calls))
  if (command === "get_live_timers") return []
  if (command === "get_now_playing") return { sessionId: "fixture-player", title, artist: "Test artist · No audio", source: "Fixture player", playing, positionMs: 64000, durationMs: 222000, canPlay: true, canPause: true, canNext: true, canPrevious: false }
  if (command === "control_now_playing") {
    if (args.action === "pause") playing = false
    if (args.action === "play") playing = true
    if (args.action === "next") title = "Next sample track"
    return null
  }
  throw new Error(`Unexpected fixture command: ${command}`)
})
const { LiveActivities } = await import("../../src/components/activities/LiveActivities")
const { useSettings } = await import("../../src/lib/settings")
useSettings.setState(state => ({ saved: { ...state.saved, appearance: { ...state.saved.appearance, motion: "full" } } }))
document.documentElement.classList.add("dark", "full-motion")
createRoot(document.getElementById("root")!).render(<React.StrictMode><div className="friday-workspace"><div className="workspace-body"><header className="workspace-header"><p>Playback fixture — sample data, no audio</p><LiveActivities /></header><button type="button" onClick={() => useSettings.setState(state => ({ saved: { ...state.saved, appearance: { ...state.saved.appearance, motion: "reduced" } } }))}>Use reduced motion in fixture</button></div></div></React.StrictMode>)
