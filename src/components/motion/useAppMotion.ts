import { useEffect, useMemo, useState } from "react"
import { useSettings } from "@/lib/settings"
import { motionPreference, reduceMotion } from "@/lib/motion-preference"

/** Resolves the saved FRIDAY preference against the live operating-system setting. */
export function useAppMotion() {
  const [systemReduced, setSystemReduced] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  )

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
  const transition = useMemo(
    () => ({ type: "tween" as const, duration: reduced ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] as const }),
    [reduced],
  )

  return {
    reduced,
    systemReduced,
    preference: motionPreference(appearance),
    transition,
  }
}
