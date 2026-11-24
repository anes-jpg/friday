import { create } from "zustand"
import { invokeCommand, isDesktop } from "./ipc"

export interface LiveTimer {
  id: string
  label: string
  durationMs: number
  remainingMs: number
  endsAt: number | null
  status: "running" | "paused" | "finished"
}

export interface NowPlaying {
  sessionId: string
  title: string
  artist: string
  source: string
  playing: boolean
  positionMs: number
  durationMs: number
  canPlay: boolean
  canPause: boolean
  canNext: boolean
  canPrevious: boolean
  artwork?: string | null
}

export function mediaArtworkSource(value: string | null | undefined): string | null {
  if (!value || value.length > 2_800_000) return null
  return /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : null
}

export type TimerAction = "pause" | "resume" | "cancel"
export type MediaAction = "play" | "pause" | "next" | "prev"
const STORAGE_KEY = "friday.live-timers.v1"

export function timerRemaining(timer: LiveTimer, now = Date.now()): number {
  return timer.status === "running" && timer.endsAt !== null ? Math.min(timer.remainingMs, Math.max(0, timer.endsAt - now)) : timer.remainingMs
}

export function formatActivityTime(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  const tail = `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`
  return hours ? `${hours}:${tail}` : tail
}

function readPreviewTimers(): LiveTimer[] {
  const raw = localStorage.getItem(STORAGE_KEY)
  if (!raw) return []
  const data: unknown = JSON.parse(raw)
  if (!Array.isArray(data) || data.length > 8 || !data.every((t: unknown) => {
    if (!t || typeof t !== "object") return false
    const v = t as Record<string, unknown>
    return typeof v.id === "string" && typeof v.label === "string" && v.label.length <= 80 && typeof v.durationMs === "number" && Number.isFinite(v.durationMs) && v.durationMs > 0 && v.durationMs <= 86400000
      && typeof v.remainingMs === "number" && Number.isFinite(v.remainingMs) && v.remainingMs >= 0 && v.remainingMs <= v.durationMs
      && ["running", "paused", "finished"].includes(String(v.status)) && (v.status === "running" ? typeof v.endsAt === "number" && Number.isFinite(v.endsAt) : v.endsAt === null)
  })) throw new Error("Saved browser timers could not be read. Their data has been preserved.")
  return data as LiveTimer[]
}

function savePreviewTimers(timers: LiveTimer[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(timers))
}

export function advanceTimers(timers: LiveTimer[], now: number): LiveTimer[] {
  return timers.map(timer => timer.status === "running" && timerRemaining(timer, now) === 0 ? { ...timer, status: "finished", endsAt: null, remainingMs: 0 } : timer)
}

export function changeTimer(timers: LiveTimer[], id: string, action: TimerAction, now: number): LiveTimer[] {
  const timer = timers.find(item => item.id === id)
  if (!timer) throw new Error("This timer no longer exists.")
  if (action === "cancel") return timers.filter(item => item.id !== id)
  const remaining = timerRemaining(timer, now)
  if ((action === "pause" && (timer.status !== "running" || remaining <= 0)) || (action === "resume" && timer.status !== "paused")) throw new Error("That timer action is no longer available.")
  return timers.map(item => item.id !== id ? item : { ...item, status: action === "pause" ? "paused" : "running", remainingMs: remaining, endsAt: action === "pause" ? null : now + remaining })
}

interface ActivitiesState {
  timers: LiveTimer[]
  media: NowPlaying | null
  timerError: string | null
  mediaError: string | null
  refreshTimers: () => Promise<void>
  refreshMedia: () => Promise<void>
  startTimer: (seconds: number, label: string) => Promise<void>
  controlTimer: (id: string, action: TimerAction) => Promise<void>
  controlMedia: (sessionId: string, action: MediaAction) => Promise<void>
}

let mediaReadGeneration = 0

export const useLiveActivities = create<ActivitiesState>((set, get) => ({
  timers: [], media: null, timerError: null, mediaError: null,
  refreshTimers: async () => {
    try {
      let timers: LiveTimer[]
      if (isDesktop) timers = await invokeCommand<LiveTimer[]>("get_live_timers")
      else {
        const saved = readPreviewTimers()
        timers = advanceTimers(saved, Date.now())
        if (timers.some((timer, index) => timer !== saved[index])) savePreviewTimers(timers)
      }
      set({ timers, timerError: null })
    } catch (error) { set({ timerError: String(error) }) }
  },
  refreshMedia: async () => {
    if (!isDesktop) return
    const generation = ++mediaReadGeneration
    try {
      const media = await invokeCommand<NowPlaying | null>("get_now_playing")
      if (generation === mediaReadGeneration) set({ media, mediaError: null })
    } catch (error) {
      if (generation === mediaReadGeneration) set({ media: null, mediaError: `Windows playback could not be read: ${String(error)}` })
    }
  },
  startTimer: async (seconds, label) => {
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 86400) throw new Error("Choose a timer between 1 second and 24 hours.")
    if (label.trim().length > 80) throw new Error("Timer labels must be 80 characters or fewer.")
    if (isDesktop) await invokeCommand("start_live_timer", { seconds, label })
    else {
      const timers = advanceTimers(readPreviewTimers(), Date.now())
      if (timers.length >= 8) throw new Error("Dismiss a timer before adding another (eight maximum).")
      savePreviewTimers([...timers, { id: crypto.randomUUID(), label: label.trim() || "Timer", durationMs: seconds * 1000, remainingMs: seconds * 1000, endsAt: Date.now() + seconds * 1000, status: "running" }])
    }
    await get().refreshTimers()
  },
  controlTimer: async (id, action) => {
    if (isDesktop) await invokeCommand("control_live_timer", { id, action })
    else savePreviewTimers(changeTimer(readPreviewTimers(), id, action, Date.now()))
    await get().refreshTimers()
  },
  controlMedia: async (sessionId, action) => {
    if (!isDesktop) throw new Error("Music controls require the Windows app.")
    ++mediaReadGeneration
    await invokeCommand("control_now_playing", { sessionId, action })
    await get().refreshMedia()
  },
}))

export function parseTimerRequest(input: string): { seconds: number; label: string } | null {
  const clean = input.toLowerCase().trim().replace(/[.!?]+$/, "").replace(/-/g, " ").replace(/^(?:hey friday,? |friday,? |please )/, "").replace(/ please$/, "")
  const match = /^(?:set|start) (?:a timer for |timer for |a )(.+)$/.exec(clean)
  if (!match) return null
  const [duration, label = "Timer"] = match[1].split(/ called | named /)
  const parts = duration.replace(/ timer$/, "").split(/\s+/).filter(word => word !== "and")
  if (!parts.length || parts.length % 2) return null
  const words: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, sixty: 60 }
  let seconds = 0
  for (let i = 0; i < parts.length; i += 2) {
    const amount = words[parts[i]] ?? (/^\d+$/.test(parts[i]) ? Number(parts[i]) : NaN)
    const factor = /^(seconds?|secs?)$/.test(parts[i + 1]) ? 1 : /^(minutes?|mins?)$/.test(parts[i + 1]) ? 60 : /^hours?$/.test(parts[i + 1]) ? 3600 : NaN
    if (!Number.isSafeInteger(amount) || !Number.isFinite(factor)) return null
    seconds += amount * factor
  }
  return { seconds, label }
}
