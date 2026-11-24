import { useEffect, useId, useState, type ReactNode } from "react"
import { LayoutGroup, motion } from "motion/react"
import { useSettings } from "@/lib/settings"
import { cn } from "@/lib/utils"
import { motionPreference, reduceMotion } from "@/lib/motion-preference"

export function useWorkspaceMotion() {
  const [systemReduced, setSystemReduced] = useState(() => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches)
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return
    const media = window.matchMedia("(prefers-reduced-motion: reduce)")
    const update = () => setSystemReduced(media.matches)
    update()
    media.addEventListener("change", update)
    return () => media.removeEventListener("change", update)
  }, [])
  const appearance = useSettings(state => state.saved.appearance)
  const reduced = reduceMotion(appearance, systemReduced)
  return {
    reduced,
    systemReduced,
    preference: motionPreference(appearance),
    transition: { type: "tween" as const, duration: reduced ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] as const },
  }
}

/** Watermelon Fluid Tabs + macOS Sidebar: controlled state and isolated shared indicators.
 * https://ui.watermelon.sh/animated-components/fluid-tabs
 * https://ui.watermelon.sh/animated-components/macos-sidebar
 * FRIDAY uses native buttons, fixed geometry and finite transform/opacity motion.
 */
export function WorkspaceNavigation<T extends string>({ items, value, onChange, label, className }: {
  items: ReadonlyArray<{ id: T; label: string; icon?: ReactNode }>
  value: string
  onChange: (id: T) => void
  label: string
  className?: string
}) {
  const id = useId()
  const [hovered, setHovered] = useState<string | null>(null)
  const { reduced, transition } = useWorkspaceMotion()
  return <LayoutGroup id={id}>
    <div className={cn("wm-navigation", className)} role="group" aria-label={label} onPointerLeave={() => setHovered(null)}>
      {items.map(item => <button key={item.id} type="button" aria-label={item.label}
        aria-current={item.id === value ? "page" : undefined}
        className={cn("wm-navigation-item", item.id === value && "is-selected")}
        onPointerEnter={() => setHovered(item.id)} onClick={() => onChange(item.id)}>
        {hovered === item.id && item.id !== value && <motion.span aria-hidden="true" className="wm-navigation-hover"
          layoutId={reduced ? undefined : "hover"} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={transition} />}
        {item.id === value && <motion.span aria-hidden="true" className="wm-navigation-selection"
          layoutId={reduced ? undefined : "selection"} transition={transition} />}
        <span className="wm-navigation-label">{item.icon}<span>{item.label}</span></span>
      </button>)}
    </div>
  </LayoutGroup>
}
