import React from "react"
import { useAppMotion } from "@/components/motion/useAppMotion"
import { useFridayStore } from "@/lib/store"
import { cn } from "@/lib/utils"

interface AudioSpectrumVisualizerProps {
  className?: string
  barCount?: number
  height?: number
}

export const AudioSpectrumVisualizer: React.FC<AudioSpectrumVisualizerProps> = ({
  className = "",
  barCount = 24,
  height = 20,
}) => {
  const { reduced } = useAppMotion()
  const orbState = useFridayStore((s) => s.orbState)
  const level = useFridayStore((s) => s.level)
  const safeRms = Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0
  const safeBarCount = Number.isFinite(barCount) ? Math.min(128, Math.max(1, Math.floor(barCount))) : 24
  const safeHeight = Number.isFinite(height) ? Math.min(256, Math.max(4, height)) : 20
  const isIdle = orbState === "idle" || !orbState
  const isListening = orbState === "listening"
  const isSpeaking = orbState === "speaking"
  const barColor = isListening ? "hsl(var(--signal))" : isSpeaking ? "hsl(var(--ink))" : "rgba(255,255,255,0.15)"

  return (
    <div className={cn("flex flex-col gap-1 select-none pointer-events-none", className)}>
      <div className="flex items-center justify-between font-instrument text-[9px] text-[hsl(var(--muted))] uppercase tracking-wider">
        <span className="flex items-center gap-1.5">
          <span
            className={cn(
              "inline-block size-1.5 rounded-full",
              isListening ? "bg-[hsl(var(--signal))]" : isSpeaking ? "bg-white" : "bg-white/20"
            )}
          />
          SPECTRUM // {String(orbState || "idle").toUpperCase()}
        </span>
        <span className="font-instrument text-[hsl(var(--muted))]">
          RMS {(safeRms * 100).toFixed(0)}%
        </span>
      </div>

      {reduced ? (
        <div className="flex items-center gap-1 h-3" aria-hidden="true">
          <span className={cn("h-2 flex-1 rounded-[1px]", !isIdle && safeRms > 0.05 ? "bg-[hsl(var(--signal))]" : "bg-white/10")} />
          <span className={cn("h-2 flex-1 rounded-[1px]", !isIdle && safeRms > 0.35 ? "bg-[hsl(var(--signal))]" : "bg-white/10")} />
          <span className={cn("h-2 flex-1 rounded-[1px]", !isIdle && safeRms > 0.7 ? "bg-[hsl(var(--signal))]" : "bg-white/10")} />
        </div>
      ) : (
        <svg
          aria-hidden="true"
          height={safeHeight}
          viewBox={`0 0 ${safeBarCount * 4 - 2} ${safeHeight}`}
          preserveAspectRatio="none"
          className="block w-full px-1 py-0.5 bg-black/40 rounded-[var(--radius-control)] border border-white/5"
        >
          {Array.from({ length: safeBarCount }, (_, i) => {
            const centerDist = safeBarCount === 1 ? 0 : Math.abs(i - (safeBarCount - 1) / 2) / ((safeBarCount - 1) / 2)
            const weight = 1 - Math.pow(centerDist, 1.6)
            const barHeight = isIdle
              ? 2
              : Math.max(2, Math.round(weight * safeRms * (safeHeight - 4)))

            return (
              <rect
                key={i}
                x={i * 4}
                y={safeHeight - barHeight}
                width="2"
                height={barHeight}
                rx="1"
                fill={barColor}
              />
            )
          })}
        </svg>
      )}
    </div>
  )
}
