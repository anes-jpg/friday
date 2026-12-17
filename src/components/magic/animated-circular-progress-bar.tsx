import { motion } from "motion/react"
import { useAppMotion } from "@/components/motion/useAppMotion"
import { cn } from "@/lib/utils"

interface AnimatedCircularProgressBarProps {
  max?: number
  min?: number
  value: number
  gaugePrimaryColor: string
  gaugeSecondaryColor: string
  className?: string
}

export function AnimatedCircularProgressBar({
  max = 100,
  min = 0,
  value = 0,
  gaugePrimaryColor,
  gaugeSecondaryColor,
  className,
}: AnimatedCircularProgressBarProps) {
  const { reduced, transition } = useAppMotion()
  const circumference = 2 * Math.PI * 45
  const range = max - min
  const percentage = Number.isFinite(value) && Number.isFinite(range) && range > 0
    ? ((value - min) / range) * 100
    : 0
  const currentPercent = Math.round(Math.min(100, Math.max(0, percentage)))

  return (
    <div
      role="progressbar"
      aria-label="Progress"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={currentPercent}
      className={cn("relative size-40 text-2xl font-semibold", className)}
    >
      <svg
        aria-hidden="true"
        fill="none"
        className="size-full"
        viewBox="0 0 100 100"
      >
        {currentPercent <= 90 && (
          <circle
            cx="50"
            cy="50"
            r="45"
            stroke={gaugeSecondaryColor}
            strokeWidth="10"
            strokeDasharray={`${((90 - currentPercent) / 100) * circumference} ${circumference}`}
            strokeLinecap="round"
            transform="translate(50 50) rotate(252) scale(1 -1) translate(-50 -50)"
          />
        )}
        <circle
          cx="50"
          cy="50"
          r="45"
          stroke={gaugePrimaryColor}
          strokeWidth="10"
          strokeDasharray={`${(currentPercent / 100) * circumference} ${circumference}`}
          strokeLinecap="round"
          transform="rotate(-90 50 50)"
        />
      </svg>
      <motion.span
        key={currentPercent}
        aria-hidden="true"
        data-current-value={currentPercent}
        initial={reduced ? false : { opacity: 0.65 }}
        animate={{ opacity: 1 }}
        transition={transition}
        className="absolute inset-0 m-auto size-fit"
      >
        {currentPercent}
      </motion.span>
    </div>
  )
}
