"use client"

import * as React from "react"
import { cn } from "@/lib/utils"
import { Progress as ProgressPrimitive } from "radix-ui"
import { motion } from "motion/react"
import { useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation"

function Progress({
  className,
  value,
  max = 100,
  ...props
}: React.ComponentProps<typeof ProgressPrimitive.Root>) {
  const { transition } = useWorkspaceMotion()
  const maximum = Number.isFinite(max) && max > 0 ? max : 100
  const current = typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(maximum, value)) : null
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      value={current}
      max={maximum}
      className={cn(
        "relative h-2 w-full overflow-hidden rounded-full bg-[hsl(var(--ink))]/20",
        className
      )}
      {...props}
    >
      <ProgressPrimitive.Indicator
        asChild
      ><motion.div data-slot="progress-indicator" initial={false} animate={{ x: `${-100 + (current ?? 0) / maximum * 100}%` }} transition={transition} className="h-full w-full flex-1 bg-[hsl(var(--ink))]" /></ProgressPrimitive.Indicator>
    </ProgressPrimitive.Root>
  )
}

export { Progress }
