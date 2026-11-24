import { useState } from "react"
import { Play, Pause, RotateCcw, Clock, History } from "lucide-react"
import { cn } from "@/lib/utils"

export interface TimelineBreadcrumb { id: string; time: number; label: string; app: string }
export interface MapTimelineScrubberProps {
  mode?: "telemetry" | "episodic"
  currentTime?: number
  minTime?: number
  maxTime?: number
  isPlaying?: boolean
  breadcrumbs?: TimelineBreadcrumb[]
  onTimeChange?: (time: number) => void
  onTogglePlay?: () => void
  onModeToggle?: () => void
  className?: string
}

export function MapTimelineScrubber({ mode = "telemetry", currentTime, minTime, maxTime, isPlaying = false, breadcrumbs = [], onTimeChange, onTogglePlay, onModeToggle, className }: MapTimelineScrubberProps) {
  const [initialNow] = useState(Date.now)
  const upper = typeof maxTime === "number" && Number.isFinite(maxTime) ? maxTime : initialNow
  const lower = typeof minTime === "number" && Number.isFinite(minTime) ? Math.min(minTime, upper) : upper - 7_200_000
  const [localTime, setLocalTime] = useState(upper)
  const requested = currentTime ?? localTime
  const time = Math.max(lower, Math.min(upper, Number.isFinite(requested) ? requested : upper))
  const available = Boolean(onTimeChange) && upper > lower
  const isLive = time >= upper - 10_000
  const change = (next: number) => { setLocalTime(next); onTimeChange?.(next) }
  const timestamp = new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })

  return <div className={cn("map-timeline flex flex-wrap items-center gap-3 rounded-2xl border border-[hsl(var(--line))] bg-[hsl(var(--surface))] px-4 py-2 text-[hsl(var(--ink))]", className)}>
    <button type="button" onClick={onModeToggle} disabled={!onModeToggle} className="flex shrink-0 items-center gap-2 rounded-lg px-2 py-1 text-xs disabled:opacity-60">
      {mode === "telemetry" ? <Clock size={14} /> : <History size={14} />}{mode === "telemetry" ? "Telemetry" : "Workday"}
    </button>
    <button type="button" aria-label={isPlaying ? "Pause timeline" : "Play timeline"} onClick={onTogglePlay} disabled={!available || !onTogglePlay} className="grid size-8 shrink-0 place-items-center rounded-lg border disabled:opacity-35">
      {isPlaying ? <Pause size={14} /> : <Play size={14} />}
    </button>
    <div className="relative flex min-w-24 flex-1 items-center">
      {available && breadcrumbs.length > 0 && <svg viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true" className="pointer-events-none absolute inset-x-0 h-2 w-full">
        {breadcrumbs.filter(item => item.time >= lower && item.time <= upper).map(item => <rect key={item.id} x={Math.max(0, Math.min(99, (item.time - lower) / (upper - lower) * 100))} width="1" height="8" className="fill-current"><title>{item.app}: {item.label}</title></rect>)}
      </svg>}
      <input aria-label="Map timeline" aria-valuetext={timestamp} type="range" min={lower} max={upper} step={1000} value={time} disabled={!available} onChange={event => change(event.currentTarget.valueAsNumber)} className="friday-range w-full" />
    </div>
    <span className="shrink-0 font-mono text-xs tabular-nums">{available ? timestamp : "Live view · history unavailable"}</span>
    {available && (isLive ? <span className="text-xs">Live</span> : <button type="button" onClick={() => change(upper)} className="flex items-center gap-1 text-xs"><RotateCcw size={12} />Return to live</button>)}
  </div>
}
