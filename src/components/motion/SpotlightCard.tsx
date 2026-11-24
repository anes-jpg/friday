import type { HTMLAttributes } from "react"
import { SpotlightSurface } from "./MouseInteractions"
import { cn } from "@/lib/utils"

interface SpotlightCardProps extends Omit<HTMLAttributes<HTMLDivElement>, "style"> { spotlightColor?: string; borderColor?: string }
export function SpotlightCard({ children, className, spotlightColor: _spotlightColor, borderColor: _borderColor, ...props }: SpotlightCardProps) {
  return <div {...props} className={cn("friday-motion-surface", className)}><SpotlightSurface>{children}</SpotlightSurface></div>
}
export default SpotlightCard
