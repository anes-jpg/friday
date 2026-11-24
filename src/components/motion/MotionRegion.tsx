import { useEffect, type ReactNode } from "react"
import { useAnimate } from "motion/react"
import { useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation"

export function MotionRegion({ children, changeKey, className }: { children: ReactNode; changeKey: string; className?: string }) {
  const [scope, animate] = useAnimate<HTMLDivElement>()
  const { reduced, transition } = useWorkspaceMotion()
  useEffect(() => {
    if (!scope.current) return
    const controls = animate(scope.current, { opacity: reduced ? 1 : [0, 1], transform: reduced ? "none" : ["translateY(8px)", "translateY(0)"] }, transition)
    return () => controls.stop()
  }, [animate, changeKey, reduced])
  return <div ref={scope} className={className}>{children}</div>
}
