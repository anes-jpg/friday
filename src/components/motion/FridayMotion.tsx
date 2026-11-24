import type { ReactNode } from "react"
import { MotionConfig } from "motion/react"
import { useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation"

export function FridayMotion({ children }: { children: ReactNode }) {
  const { reduced, transition } = useWorkspaceMotion()
  return <MotionConfig reducedMotion={reduced ? "always" : "never"} transition={transition}>{children}</MotionConfig>
}
