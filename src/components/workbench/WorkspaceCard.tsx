import type { ComponentProps } from "react"
import { cn } from "@/lib/utils"

/** Watermelon ui/card composition, scoped to FRIDAY's existing surface tokens. */
export function WorkspaceCard({ className, ...props }: ComponentProps<"section">) {
  return <section data-slot="workspace-card" className={cn("wm-card", className)} {...props} />
}
export function WorkspaceCardHeader({ className, ...props }: ComponentProps<"header">) {
  return <header className={cn("wm-card-header", className)} {...props} />
}
export function WorkspaceCardContent({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("wm-card-content", className)} {...props} />
}
export function WorkspaceCardFooter({ className, ...props }: ComponentProps<"footer">) {
  return <footer className={cn("wm-card-footer", className)} {...props} />
}
