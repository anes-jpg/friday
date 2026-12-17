import { useId, useState, type ReactElement, type ReactNode } from "react"
import { LayoutGroup, motion } from "motion/react"
import { cn } from "@/lib/utils"
import { useAppMotion } from "@/components/motion/useAppMotion"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

export { useAppMotion as useWorkspaceMotion }

export function RailHint({ label, children }: { label: string; children: ReactElement }) {
  return <Tooltip>
    <TooltipTrigger asChild>{children}</TooltipTrigger>
    <TooltipContent side="right" sideOffset={24}>{label}</TooltipContent>
  </Tooltip>
}

/** Watermelon Fluid Tabs + macOS Sidebar: controlled state and isolated shared indicators.
 * https://ui.watermelon.sh/animated-components/fluid-tabs
 * https://ui.watermelon.sh/animated-components/macos-sidebar
 * FRIDAY uses native buttons, fixed geometry and finite transform/opacity motion.
 */
export function WorkspaceNavigation<T extends string>({ items, value, onChange, label, className, iconOnly = false }: {
  items: ReadonlyArray<{ id: T; label: string; icon?: ReactNode }>
  value: string
  onChange: (id: T) => void
  label: string
  className?: string
  iconOnly?: boolean
}) {
  const id = useId()
  const [hovered, setHovered] = useState<string | null>(null)
  const { reduced, transition } = useAppMotion()
  return <LayoutGroup id={id}>
    <div className={cn("wm-navigation", className)} role="group" aria-label={label} onPointerLeave={() => setHovered(null)}>
      {items.map(item => {
        const button = <button key={item.id} type="button" aria-label={item.label} title={iconOnly ? undefined : item.label}
          aria-current={item.id === value ? "page" : undefined}
          className={cn("wm-navigation-item", item.id === value && "is-selected")}
          onPointerEnter={() => setHovered(item.id)} onClick={() => onChange(item.id)}>
          {hovered === item.id && item.id !== value && <motion.span aria-hidden="true" className="wm-navigation-hover"
            layoutId={reduced ? undefined : "hover"} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={transition} />}
          {item.id === value && <motion.span aria-hidden="true" className="wm-navigation-selection"
            layoutId={reduced ? undefined : "selection"} transition={transition} />}
          <span className="wm-navigation-label">{item.icon}{!iconOnly && <span>{item.label}</span>}</span>
        </button>
        return iconOnly ? <RailHint key={item.id} label={item.label}>{button}</RailHint> : button
      })}
    </div>
  </LayoutGroup>
}
