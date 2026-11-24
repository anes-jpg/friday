import { motion } from "motion/react"
import { useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation"

interface CountUpProps { to: number; from?: number; duration?: number; className?: string; prefix?: string; suffix?: string; decimals?: number; separator?: string }
export function CountUp({ to, className = "", prefix = "", suffix = "", decimals = 0, separator = "," }: CountUpProps) {
  const { transition } = useWorkspaceMotion()
  const parts = to.toFixed(Math.max(0, Math.min(20, decimals))).split(".")
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, separator)
  return <motion.span key={`${to}:${decimals}`} initial={{ opacity: .4 }} animate={{ opacity: 1 }} transition={transition} className={`font-mono tabular-nums ${className}`}>{prefix}{parts.join(".")}{suffix}</motion.span>
}
export default CountUp
