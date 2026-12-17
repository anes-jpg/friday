import { useEffect, useRef, useState } from "react"
import { AlarmClock, Music2 } from "lucide-react"
import { MusicWidget, TimerWidget } from "@/components/activities/LiveActivities"
import { Button } from "@/components/ui/button"
import { useLiveActivities, timerRemaining } from "@/lib/live-activities"

export function CommandHomeWidgets() {
  const { timers, media, timerError, mediaError } = useLiveActivities()
  const [now, setNow] = useState(Date.now)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const working = useRef(false)
  const timer = timers.find(value => value.status === "running" && timerRemaining(value, now) > 0) ?? timers[0]
  const counting = Boolean(timer && timer.status === "running" && timerRemaining(timer, now) > 0)
  const displayTimer = timer

  useEffect(() => {
    if (!counting) return
    const tick = () => { if (!document.hidden) setNow(Date.now()) }
    const interval = window.setInterval(tick, 1000)
    document.addEventListener("visibilitychange", tick)
    return () => { clearInterval(interval); document.removeEventListener("visibilitychange", tick) }
  }, [counting])

  const act = (operation: () => Promise<void>) => {
    if (working.current) return
    working.current = true
    setBusy(true)
    setError("")
    void operation().catch(failure => setError(String(failure))).finally(() => {
      working.current = false
      setBusy(false)
      setNow(Date.now())
    })
  }

  return <aside className="command-home-widgets" aria-label="Music and timer">
    <section className="command-home-widget command-media" aria-label="Music">
      <header><Music2 size={17} aria-hidden="true" /><h2>Now playing</h2></header>
      {media ? <MusicWidget media={media} busy={busy} act={operation => act(operation)} /> : <div className="command-home-widget-empty command-media-empty"><span className="command-media-placeholder" aria-hidden="true"><Music2 size={30} /></span><div><strong>Nothing playing</strong><p>{mediaError || "Start music from the top bar."}</p></div></div>}
    </section>
    <section className="command-home-widget command-focus" aria-label="Focus timer">
      <header><AlarmClock size={17} aria-hidden="true" /><h2>Focus timer</h2></header>
      {displayTimer ? <TimerWidget timer={displayTimer} now={now} busy={busy} act={operation => act(operation)} /> : <div className="command-timer-empty"><span className="command-timer-resting" aria-hidden="true"><AlarmClock size={26} /></span><div><strong>No timer running</strong><p>{timerError || "Start a focus session when you are ready."}</p><Button type="button" variant="outline" disabled={busy} onClick={() => act(() => useLiveActivities.getState().startTimer(25 * 60, "Focus"))}>Start 25 minutes</Button></div></div>}
    </section>
    {error && <p className="command-error" role="alert">{error}</p>}
  </aside>
}
