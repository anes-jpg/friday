import type { ComponentType } from "react"
import type { LucideProps } from "lucide-react"
import { ArrowUpRight } from "lucide-react"
import { motion } from "motion/react"
import { cn } from "@/lib/utils"
import { useWorkspaceMotion } from "./WorkspaceNavigation"

/** Watermelon ui/card action composition with Contextual AI Bar's tactile icon/arrow.
 * https://ui.watermelon.sh/animated-components/contextual-ai-bar
 * No sample spring, blur, width morph or decorative animation.
 */
export function WorkspaceActionCard({ title, description, icon: Icon, onClick, className }: {
  title: string; description: string; icon: ComponentType<LucideProps>; onClick: () => void; className?: string
}) {
  const { reduced, transition } = useWorkspaceMotion()
  return <motion.button type="button" className={cn("wm-action-card", className)} onClick={onClick}
    whileHover={{ y: reduced ? 0 : -3 }} whileTap={{ scale: reduced ? 1 : 0.98 }} transition={transition}>
    <span className="wm-action-icon"><Icon size={20} aria-hidden="true" /></span>
    <span className="wm-action-copy"><strong>{title}</strong><small>{description}</small></span>
    <ArrowUpRight className="wm-action-arrow" size={16} aria-hidden="true" />
  </motion.button>
}
