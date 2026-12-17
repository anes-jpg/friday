import { useLayoutEffect, useRef } from "react"

/** Reveal selection changes without scrolling the surrounding workspace. */
export function useActiveTabStrip<T extends HTMLElement>(selection: string | null | undefined) {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    const strip = ref.current
    if (!strip) return
    function reveal() {
      if (!strip || strip.scrollWidth <= strip.clientWidth) return
      const active = strip.querySelector<HTMLElement>('[aria-current="page"], [role="tab"][aria-selected="true"]')
      if (!active) return
      const { left, right } = active.getBoundingClientRect()
      const bounds = strip.getBoundingClientRect()
      if (left < bounds.left + 8 || right > bounds.right - 8) {
        strip.scrollLeft += (left + right - bounds.left - bounds.right) / 2
      }
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(strip)
    return () => observer.disconnect()
  }, [selection])
  return ref
}
