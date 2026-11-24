import { Children, isValidElement, useCallback, useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from "react"
import { LayoutGroup, motion } from "motion/react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { cn } from "@/lib/utils"
import { useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation"
import "@/styles/action-shelf.css"

interface ActionShelfProps {
  children: ReactNode
  label?: string
  className?: string
}

interface ShelfDrag {
  pointerId: number
  x: number
  y: number
  left: number
  active: boolean
}

const NATIVE_INTERACTION = "input, textarea, select, option, label, [contenteditable]:not([contenteditable='false']), [role='slider'], [data-action-shelf-no-drag]"

/** A bounded action rail. Its contents keep their own click, input and touch behavior. */
export function ActionShelf({ children, label = "Header actions", className }: ActionShelfProps) {
  const viewport = useRef<HTMLDivElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const drag = useRef<ShelfDrag | null>(null)
  const suppressClick = useRef(false)
  const viewportId = useId()
  const hintId = useId()
  const [edges, setEdges] = useState({ overflow: false, backward: false, forward: false })
  const [dragging, setDragging] = useState(false)
  const { reduced, transition } = useWorkspaceMotion()

  const measure = useCallback(() => {
    const element = viewport.current
    if (!element) return
    const maximum = Math.max(0, element.scrollWidth - element.clientWidth)
    const next = { overflow: maximum > 1, backward: element.scrollLeft > 1, forward: element.scrollLeft < maximum - 1 }
    setEdges(current => current.overflow === next.overflow && current.backward === next.backward && current.forward === next.forward ? current : next)
  }, [])

  const scroll = (direction: number) => {
    const element = viewport.current
    if (!element) return
    element.scrollBy({ left: direction * Math.max(80, element.clientWidth * 0.75), behavior: "auto" })
    measure()
  }

  useEffect(() => {
    const element = viewport.current
    const content = track.current
    if (!element || !content) return
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || (event.target instanceof Element && event.target.closest(NATIVE_INTERACTION))) return
      const maximum = Math.max(0, element.scrollWidth - element.clientWidth)
      if (maximum <= 1) return
      const raw = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
      const delta = raw * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientWidth : 1)
      const next = Math.max(0, Math.min(maximum, element.scrollLeft + delta))
      if (Math.abs(next - element.scrollLeft) < 0.5) return
      event.preventDefault()
      element.scrollLeft = next
      measure()
    }
    const resize = new ResizeObserver(measure)
    let expanded = new Set<string>()
    const revealExpansion = () => {
      const current = new Set<string>()
      for (const trigger of content.querySelectorAll<HTMLElement>("[aria-expanded='true'][aria-controls]")) {
        for (const controlledId of (trigger.getAttribute("aria-controls") || "").split(/\s+/)) {
          const region = document.getElementById(controlledId)
          if (!region || !element.contains(region)) continue
          current.add(controlledId)
          if (expanded.has(controlledId)) continue
          const bounds = element.getBoundingClientRect()
          const opened = region.getBoundingClientRect()
          if (!bounds.width || !opened.width) continue
          let destination = element.scrollLeft
          if (opened.width > bounds.width - 16 || opened.left < bounds.left + 8) destination += opened.left - bounds.left - 8
          else if (opened.right > bounds.right - 8) destination += opened.right - bounds.right + 8
          if (document.activeElement === trigger && trigger.matches(":focus-visible")) destination = Math.min(destination, element.scrollLeft + trigger.getBoundingClientRect().left - bounds.left - 8)
          element.scrollLeft = Math.max(0, destination)
        }
      }
      expanded = current
      measure()
    }
    const mutations = new MutationObserver(revealExpansion)
    mutations.observe(content, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-expanded"] })
    resize.observe(element)
    resize.observe(content)
    element.addEventListener("scroll", measure, { passive: true })
    element.addEventListener("wheel", wheel, { passive: false })
    measure()
    revealExpansion()
    return () => {
      resize.disconnect()
      mutations.disconnect()
      element.removeEventListener("scroll", measure)
      element.removeEventListener("wheel", wheel)
    }
  }, [measure])

  useEffect(() => {
    const move = (event: globalThis.PointerEvent) => {
      const gesture = drag.current
      const element = viewport.current
      if (!gesture || !element || event.pointerId !== gesture.pointerId) return
      const distance = event.clientX - gesture.x
      if (!gesture.active) {
        if (Math.abs(distance) < 6 || Math.abs(distance) <= Math.abs(event.clientY - gesture.y)) return
        gesture.active = true
        suppressClick.current = true
        element.setPointerCapture(event.pointerId)
        setDragging(true)
      }
      event.preventDefault()
      event.stopPropagation()
      element.scrollLeft = gesture.left - distance
      measure()
    }
    const finish = (event: globalThis.PointerEvent) => {
      const gesture = drag.current
      if (!gesture || event.pointerId !== gesture.pointerId) return
      drag.current = null
      if (gesture.active) {
        event.preventDefault()
        event.stopPropagation()
        setDragging(false)
      }
      if (event.type === "pointercancel") suppressClick.current = false
      const element = viewport.current
      if (element?.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId)
    }
    window.addEventListener("pointermove", move, true)
    window.addEventListener("pointerup", finish, true)
    window.addEventListener("pointercancel", finish, true)
    return () => {
      window.removeEventListener("pointermove", move, true)
      window.removeEventListener("pointerup", finish, true)
      window.removeEventListener("pointercancel", finish, true)
    }
  }, [measure])

  const beginDrag = (event: PointerEvent<HTMLDivElement>) => {
    suppressClick.current = false
    if (event.pointerType !== "mouse" || event.button !== 0 || !event.isPrimary || !edges.overflow) return
    const target = event.target
    if (target instanceof Element) {
      if (target.closest(NATIVE_INTERACTION)) return
      // Selectable copy outside an action stays selectable; drag gaps or action buttons.
      if (!target.closest("button, a, [role='button']") && target.closest("p, span, strong, small, code, pre, h1, h2, h3, h4, h5, h6")) return
    }
    const element = viewport.current
    if (element) drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, left: element.scrollLeft, active: false }
  }

  const revealFocus = (event: FocusEvent<HTMLDivElement>) => {
    const element = viewport.current
    const target = event.target
    if (!element || target === element || !(target instanceof HTMLElement)) return
    const bounds = element.getBoundingClientRect()
    const focused = target.getBoundingClientRect()
    if (focused.left < bounds.left + 8) element.scrollLeft -= bounds.left + 8 - focused.left
    else if (focused.right > bounds.right - 8) element.scrollLeft += focused.right - bounds.right + 8
    measure()
  }

  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || !edges.overflow) return
    const element = viewport.current
    if (!element) return
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); scroll(event.key === "ArrowLeft" ? -1 : 1) }
    else if (event.key === "Home" || event.key === "End") { event.preventDefault(); element.scrollLeft = event.key === "Home" ? 0 : element.scrollWidth; measure() }
  }

  return <LayoutGroup id={viewportId}><div className={cn("action-shelf", className)} role="group" aria-label={label} data-overflow={edges.overflow} data-backward={edges.backward} data-forward={edges.forward} data-dragging={dragging} onMouseDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
    <button type="button" className="action-shelf-scroll" aria-label={`Scroll ${label.toLowerCase()} backward`} aria-controls={viewportId} disabled={!edges.backward} aria-hidden={!edges.overflow} tabIndex={edges.overflow ? 0 : -1} onClick={() => scroll(-1)}><ChevronLeft size={16} aria-hidden /></button>
    <motion.div ref={viewport} layoutScroll id={viewportId} className="action-shelf-viewport" tabIndex={edges.overflow ? 0 : -1} aria-label={`${label} scroll area`} aria-describedby={edges.overflow ? hintId : undefined} onPointerDownCapture={beginDrag} onFocusCapture={revealFocus} onKeyDown={keyDown} onClickCapture={event => { if (suppressClick.current && event.detail > 0) { suppressClick.current = false; event.preventDefault(); event.stopPropagation() } }}>
      <div ref={track} className="action-shelf-track">{Children.toArray(children).map((child, index) => <motion.div key={isValidElement(child) ? child.key ?? index : index} className="action-shelf-item" layout={reduced ? false : "position"} transition={transition}>{child}</motion.div>)}</div>
    </motion.div>
    <button type="button" className="action-shelf-scroll" aria-label={`Scroll ${label.toLowerCase()} forward`} aria-controls={viewportId} disabled={!edges.forward} aria-hidden={!edges.overflow} tabIndex={edges.overflow ? 0 : -1} onClick={() => scroll(1)}><ChevronRight size={16} aria-hidden /></button>
    <span id={hintId} className="sr-only">More actions are available. Use the arrow buttons or left and right arrow keys to scroll.</span>
  </div></LayoutGroup>
}
