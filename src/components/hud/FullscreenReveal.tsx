import { useEffect, useRef } from "react"
import { AsciiLoader } from "@/components/ui/ascii-loader"
import { useAppMotion } from "@/components/motion/useAppMotion"

export function FullscreenReveal({ onComplete }: { onComplete: () => void }) {
  const complete = useRef(onComplete)
  complete.current = onComplete
  const { reduced } = useAppMotion()
  useEffect(() => {
    const timer = setTimeout(() => complete.current(), reduced ? 0 : 220)
    return () => clearTimeout(timer)
  }, [reduced])
  if (reduced) return null
  return <div className="fullscreen-reveal" role="status" aria-label="Fullscreen boot animation">
    <div className="fullscreen-gate gate-left" /><div className="fullscreen-gate gate-right" />
    <div className="fullscreen-mark">
      <AsciiLoader variant="core" label="FRIDAY." detail="Workspace expanded" />
      <div className="boot-register" aria-hidden="true"><span>01 / CONTEXT</span><span>02 / WORKSPACE</span><span>03 / READY</span></div>
    </div>
  </div>
}
