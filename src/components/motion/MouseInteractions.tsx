import { useEffect, useRef, type PointerEvent, type ReactNode } from "react"
import { motion, useAnimate, type HTMLMotionProps } from "motion/react"
import { useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation"
import { cn } from "@/lib/utils"

function usePointerFeedback(transform: (x: number, y: number, bounds: DOMRect) => string) {
  const [scope, animate] = useAnimate<HTMLDivElement>()
  const bounds = useRef<DOMRect | null>(null)
  const controls = useRef<ReturnType<typeof animate> | null>(null)
  const { reduced, transition } = useWorkspaceMotion()
  const reset = () => {
    bounds.current = null
    controls.current?.stop()
    if (scope.current) controls.current = animate(scope.current, { transform: "none" }, transition)
  }
  useEffect(() => {
    if (reduced && scope.current) { controls.current?.stop(); void animate(scope.current, { transform: "none" }, { duration: 0 }) }
    const hidden = () => { if (document.hidden) reset() }
    document.addEventListener("visibilitychange", hidden)
    return () => { document.removeEventListener("visibilitychange", hidden); controls.current?.stop() }
  }, [reduced, animate])
  return {
    scope,
    onPointerEnter: (event: PointerEvent<HTMLDivElement>) => { if (!reduced && event.pointerType !== "touch") bounds.current = event.currentTarget.getBoundingClientRect() },
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      if (reduced || document.hidden || event.pointerType === "touch" || !scope.current) return
      const rect = bounds.current ?? event.currentTarget.getBoundingClientRect()
      bounds.current = rect
      controls.current?.stop()
      controls.current = animate(scope.current, { transform: transform(event.clientX, event.clientY, rect) }, transition)
    },
    onPointerLeave: reset,
    onPointerCancel: reset,
  }
}

interface PerspectiveTiltProps { children: ReactNode; className?: string; maxTilt?: number; perspective?: number; scaleOnHover?: number }
export function PerspectiveTilt({ children, className, maxTilt = 6, scaleOnHover = 1.015 }: PerspectiveTiltProps) {
  const { scope, ...events } = usePointerFeedback((x, y, bounds) => {
    const tilt = Math.max(0, Math.min(6, maxTilt))
    return `rotateX(${(.5 - (y - bounds.top) / Math.max(1, bounds.height)) * tilt * 2}deg) rotateY(${((x - bounds.left) / Math.max(1, bounds.width) - .5) * tilt * 2}deg) scale(${Math.min(1.02, Math.max(1, scaleOnHover))})`
  })
  return <div {...events} className={cn("[perspective:1000px]", className)}><div ref={scope} className="h-full w-full [transform-style:preserve-3d]">{children}</div></div>
}

interface SpotlightSurfaceProps { children: ReactNode; className?: string; glowColor?: string; spotlightSize?: number }
export function SpotlightSurface({ children, className }: SpotlightSurfaceProps) {
  const { transition } = useWorkspaceMotion()
  return <motion.div className={cn("relative overflow-hidden", className)} initial="rest" animate="rest" whileHover="hover">
    <motion.div aria-hidden="true" className="friday-motion-wash" variants={{ rest: { opacity: 0 }, hover: { opacity: .04 } }} transition={transition}/>
    <div className="relative h-full w-full">{children}</div>
  </motion.div>
}

interface MagneticProps { children: ReactNode; className?: string; pullFactor?: number }
export function Magnetic({ children, className, pullFactor = .28 }: MagneticProps) {
  const { scope, ...events } = usePointerFeedback((x, y, bounds) => {
    const limit = (value: number) => Math.max(-4, Math.min(4, value))
    return `translate(${limit((x - bounds.left - bounds.width / 2) * pullFactor)}px,${limit((y - bounds.top - bounds.height / 2) * pullFactor)}px)`
  })
  return <div {...events} className={cn("inline-block", className)}><div ref={scope}>{children}</div></div>
}

export interface SpringChipProps extends Omit<HTMLMotionProps<"button">, "ref" | "style"> { active?: boolean }
export function SpringChip({ children, className, active = false, ...props }: SpringChipProps) {
  const { reduced, transition } = useWorkspaceMotion()
  return <motion.button type="button" {...props} className={cn("friday-motion-chip", active && "is-active", className)}
    whileHover={{ y: reduced ? 0 : -1 }} whileTap={{ scale: reduced ? 1 : .98 }} transition={transition}>{children}</motion.button>
}
