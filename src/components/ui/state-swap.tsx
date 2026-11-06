import type { ReactNode } from "react"
import { AnimatePresence, motion } from "motion/react"
import { useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation"

/** Animate UI's swap recipe, with FRIDAY's curve and no blur or spring.
 * The fixed grid preserves the control's size while the two icons crossfade.
 */
export function StateSwap({ state, children }: { state: string; children: ReactNode }) {
  const { reduced, transition } = useWorkspaceMotion()
  return <span className="state-swap" aria-hidden="true">
    <AnimatePresence initial={false}>
      <motion.span key={state} className="state-swap-item"
        initial={{ opacity: 0, scale: reduced ? 1 : 0.85 }}
        animate={{ opacity: 1, scale: 1, transition }}
        exit={{ opacity: 0, scale: reduced ? 1 : 0.85, transition }}>
        {children}
      </motion.span>
    </AnimatePresence>
  </span>
}
