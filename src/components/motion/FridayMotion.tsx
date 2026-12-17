import type { ReactNode } from "react"
import { MotionConfig } from "motion/react"
import { useAppMotion } from "@/components/motion/useAppMotion"
import { Toaster } from "@/components/ui/sonner"

export function FridayMotion({ children }: { children: ReactNode }) {
  const { reduced, transition } = useAppMotion()
  return <MotionConfig reducedMotion={reduced ? "always" : "never"} transition={transition}>{children}<Toaster position="bottom-right" /></MotionConfig>
}
