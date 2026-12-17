import type { ReactNode } from "react"

export function StateSwap({ state, children }: { state: string; children: ReactNode }) {
  return <span className="state-swap" aria-hidden="true">
    <span key={state} className="state-swap-item">{children}</span>
  </span>
}
