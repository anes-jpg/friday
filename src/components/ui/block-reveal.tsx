import { type ReactNode } from "react"
import { AsciiReveal } from "ascii-reveal"
import { AsciiLoader } from "@/components/ui/ascii-loader"
import { useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation"
import { cn } from "@/lib/utils"

/** Decode the block that arrived, keeping already loaded blocks usable on refresh. */
export function BlockReveal({ children, loading = false, label = "Loading content", className }: {
  children?: ReactNode; loading?: boolean; label?: string; className?: string; lines?: number
}) {
  const { reduced } = useWorkspaceMotion()
  const content = loading ? <><AsciiLoader label={label} active={!reduced} className="block-pending" />{children}</> : children
  return loading || reduced
    ? <div className={cn("block-reveal", className)} aria-busy={loading}>{content}</div>
    : <AsciiReveal className={cn("block-reveal", className)} preset="decode" speed={3.25} duration="fast" origin="top-left" shimmer={false} lazy={false} fallback aria-busy={false}>{content}</AsciiReveal>
}
