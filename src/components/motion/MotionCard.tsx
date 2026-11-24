import type { HTMLAttributes, ReactNode } from "react"
import { motion } from "motion/react"
import { PerspectiveTilt } from "./MouseInteractions"
import { useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation"
import { cn } from "@/lib/utils"

interface MotionCardProps extends Omit<HTMLAttributes<HTMLDivElement>, "style"> { children: ReactNode; glowColor?: string; enableTilt?: boolean }
export function MotionCard({ children, className, glowColor: _glowColor, enableTilt = true, ...props }: MotionCardProps) {
  return <PerspectiveTilt maxTilt={enableTilt ? 3 : 0} scaleOnHover={enableTilt ? 1.008 : 1}>
    <div {...props} className={cn("friday-motion-surface", className)}>{children}</div>
  </PerspectiveTilt>
}
export function KineticScanline({ className, active = false }: { className?: string; active?: boolean }) {
  const { reduced, transition } = useWorkspaceMotion()
  return <div aria-hidden="true" className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)}>
    {active && <motion.div initial={{ opacity: 0, y: reduced ? 0 : -8 }} animate={{ opacity: .15, y: 0 }} transition={transition} className="h-px w-full bg-[var(--color-acid)]"/>}
  </div>
}
