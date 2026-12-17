import type { ReactNode } from "react"
import { ChevronDown } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover"
/** Watermelon extended-toolbar adaptation. https://ui.watermelon.sh/animated-components/extended-toolbar
 * Radix owns focus, Escape/outside dismissal and portal bounds. */
export function StudioToolbar({ children, more }: { children: ReactNode; more?: ReactNode }) {
  return <div className="studio-toolbar" role="group" aria-label="Editor tools">{children}{more && <Popover><PopoverTrigger asChild><Button type="button" variant="ghost" size="sm">More<ChevronDown data-icon="inline-end" /></Button></PopoverTrigger><PopoverContent align="end" sideOffset={8} data-friday-motion="overlay" className="studio-tools-popover" aria-label="More editor tools">{more}</PopoverContent></Popover>}</div>
}
