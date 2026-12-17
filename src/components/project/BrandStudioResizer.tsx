import { useRef } from "react"
import { GripVertical } from "lucide-react"

interface BrandStudioResizerProps {
  width: number
  minWidth: number
  maxWidth: number
  step?: number
  label: string
  className?: string
  onWidthChange: (width: number) => void
}

export function BrandStudioResizer({ width, minWidth, maxWidth, step = 24, label, className, onWidthChange }: BrandStudioResizerProps) {
  const drag = useRef<{ pointerId: number; clientX: number; width: number } | undefined>(undefined)
  const clamp = (value: number) => Math.max(minWidth, Math.min(maxWidth, value))
  const stepWidth = (value: number) => clamp(minWidth + Math.round((value - minWidth) / step) * step)

  return <div
    className={["brand-studio-resizer", className].filter(Boolean).join(" ")}
    role="separator"
    tabIndex={0}
    aria-label={label}
    aria-orientation="vertical"
    aria-valuemin={minWidth}
    aria-valuemax={maxWidth}
    aria-valuenow={width}
    aria-valuetext={`${width} pixels`}
    onKeyDown={event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return
      event.preventDefault()
      const next = event.key === "Home" ? minWidth : event.key === "End" ? maxWidth : width + (event.key === "ArrowLeft" ? step : -step)
      onWidthChange(stepWidth(next))
    }}
    onPointerDown={event => {
      drag.current = { pointerId: event.pointerId, clientX: event.clientX, width }
      event.currentTarget.setPointerCapture(event.pointerId)
    }}
    onPointerMove={event => {
      const active = drag.current
      if (!active || active.pointerId !== event.pointerId || !event.currentTarget.hasPointerCapture(event.pointerId)) return
      onWidthChange(stepWidth(active.width + active.clientX - event.clientX))
    }}
    onPointerUp={event => {
      drag.current = undefined
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    }}
    onPointerCancel={event => {
      drag.current = undefined
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    }}
  ><GripVertical size={14} aria-hidden="true"/></div>
}
