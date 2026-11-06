import { useId } from "react"
import { LayoutGroup, motion } from "motion/react"
import type { LucideIcon } from "lucide-react"
import { TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useWorkspaceMotion } from "./WorkspaceNavigation"

/** Adapted from shadcnspace's Assistant Tabs (21st demo 28429).
 * https://21st.dev/@shadcnspace/components/tabs-10
 * Fixed icon/label geometry keeps every destination readable. Radix owns
 * keyboard navigation; FRIDAY's real panels replace the demo simulations.
 */
export function AssistantTabList({ value, items }: {
  value: string; items: ReadonlyArray<{ value: string; label: string; icon: LucideIcon }>
}) {
  const id = useId()
  const { reduced, transition } = useWorkspaceMotion()
  return <LayoutGroup id={id}><TabsList className="assistant-tab-list" aria-label="AI work views">
    {items.map(({ value: item, label, icon: Icon }) => <TabsTrigger key={item} value={item} className="assistant-tab" aria-label={label}>
      {value === item && <motion.span className="assistant-tab-highlight" layoutId={reduced ? undefined : "active-assistant-tab"} transition={transition} aria-hidden="true" />}
      <Icon size={16} aria-hidden="true" /><span>{label}</span>
    </TabsTrigger>)}
  </TabsList></LayoutGroup>
}
