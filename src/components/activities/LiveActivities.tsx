import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { AnimatePresence, motion } from "motion/react"
import { AlarmClock, Check, Disc3, Music2, Pause, Play, Plus, SkipBack, SkipForward, X } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation"
import { StateSwap } from "@/components/ui/state-swap"
import { useLiveActivities, timerRemaining, formatActivityTime, mediaArtworkSource, type LiveTimer, type NowPlaying } from "@/lib/live-activities"
import { isDesktop } from "@/lib/ipc"
import "@/styles/live-activities.css"

// Adapted from Watermelon MCP Task Widget Disclosure + Waveform Scrub.
// Real state replaces demo clocks/waveforms; FRIDAY's motion policy replaces springs/blur.
function Transport({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  const { reduced, transition } = useWorkspaceMotion()
  return <motion.button type="button" className="activity-control" aria-label={label} title={label} disabled={disabled} onClick={onClick} whileTap={reduced ? undefined : { scale: 0.97 }} transition={transition}>{children}</motion.button>
}

export function TimerWidget({ timer, now, busy, act }: { timer: LiveTimer; now: number; busy: boolean; act: (work: () => Promise<void>) => void }) {
  const remaining = timerRemaining(timer, now)
  const finished = timer.status === "finished" || remaining === 0
  const running = timer.status === "running" && !finished
  return <article className="live-widget" aria-label={`${timer.label} timer`} data-active={running}>
    <div className="live-widget-heading"><span className="live-widget-icon">{finished ? <Check size={18} /> : <AlarmClock size={18} />}</span><div><span className="activity-eyebrow">{finished ? "Complete" : running ? "Counting down" : "Paused"}</span><h3 title={timer.label}>{timer.label}</h3></div><Transport label={finished ? `Dismiss ${timer.label} timer` : `Cancel ${timer.label} timer`} disabled={busy} onClick={() => act(() => useLiveActivities.getState().controlTimer(timer.id, "cancel"))}><X size={15} /></Transport></div>
    <div className="live-widget-clock"><span className="activity-time" role="timer" aria-label={`${timer.label}: ${formatActivityTime(remaining)} remaining`}>{formatActivityTime(remaining)}</span>{!finished && <Transport label={`${running ? "Pause" : "Resume"} ${timer.label} timer`} disabled={busy} onClick={() => act(() => useLiveActivities.getState().controlTimer(timer.id, running ? "pause" : "resume"))}><StateSwap state={running ? "pause" : "play"}>{running ? <Pause size={18} /> : <Play size={18} />}</StateSwap></Transport>}{finished && <span className="activity-finished" role="status">Time’s up</span>}</div>
    <progress className="activity-progress" max={timer.durationMs} value={timer.durationMs - remaining} aria-label={`${timer.label} timer progress`} />
    <span className="activity-footnote">{formatActivityTime(timer.durationMs)} total{!isDesktop && " · This browser"}</span>
  </article>
}

function MusicArtwork({ media }: { media: NowPlaying }) {
  const source = mediaArtworkSource(media.artwork)
  const [failed, setFailed] = useState<string | null>(null)
  return <span className="music-artwork" data-available={Boolean(source && failed !== source)}>
    {source && failed !== source ? <img src={source} alt={`Album artwork for ${media.title || "current track"}`} draggable={false} onError={() => setFailed(source)} /> : <Disc3 size={24} aria-hidden="true" />}
  </span>
}

function MusicBackdrop({ media }: { media: NowPlaying }) {
  const source = mediaArtworkSource(media.artwork)
  const [failed, setFailed] = useState<string | null>(null)
  return source && source !== failed ? <span className="music-frost-art" aria-hidden="true"><img src={source} alt="" draggable={false} onError={() => setFailed(source)} /></span> : null
}

export function MusicWidget({ media, busy, act, compact = false, onFocusRemoved }: { media: NowPlaying; busy: boolean; act: (work: () => Promise<void>) => void; compact?: boolean; onFocusRemoved?: () => void }) {
  const root = useRef<HTMLElement>(null)
  const focusRemoved = useRef(onFocusRemoved)
  focusRemoved.current = onFocusRemoved
  useLayoutEffect(() => () => { if (root.current?.contains(document.activeElement)) focusRemoved.current?.() }, [])
  const { reduced, transition } = useWorkspaceMotion()
  const control = (action: "play" | "pause" | "next" | "prev") => act(() => useLiveActivities.getState().controlMedia(media.sessionId, action))
  return <article ref={root} className={`live-widget music-widget${compact ? " music-widget-compact" : ""}`} aria-label="Now playing" data-active={media.playing}>
    {!compact && <MusicBackdrop media={media} />}
    <div className="live-widget-heading"><MusicArtwork media={media} /><div><span className="activity-eyebrow">{media.playing ? "Now playing" : "Playback paused"}</span><AnimatePresence mode="wait" initial={false}><motion.h3 key={`${media.sessionId}:${media.title}`} initial={{ opacity: 0, y: reduced ? 0 : 5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: reduced ? 0 : -5 }} transition={transition} title={media.title}>{media.title || "Untitled media"}</motion.h3></AnimatePresence><span className="music-track-artist" title={media.artist || media.source}>{media.artist || media.source}</span></div></div>
    <div className="music-transport"><Transport label="Previous track" disabled={busy || !media.canPrevious} onClick={() => control("prev")}><SkipBack size={17} /></Transport><Transport label={media.playing ? "Pause music" : "Resume music"} disabled={busy || (media.playing ? !media.canPause : !media.canPlay)} onClick={() => control(media.playing ? "pause" : "play")}><StateSwap state={media.playing ? "pause" : "play"}>{media.playing ? <Pause size={19} /> : <Play size={19} />}</StateSwap></Transport><Transport label="Next track" disabled={busy || !media.canNext} onClick={() => control("next")}><SkipForward size={17} /></Transport><span className="activity-footnote" title={media.source}>{media.source.replace(/\.exe$/i, "")}</span></div>
    {media.durationMs > 0 ? <><progress className="activity-progress" value={media.positionMs} max={media.durationMs} aria-label="Track progress" /><div className="activity-timeline"><span>{formatActivityTime(media.positionMs)}</span><span>{formatActivityTime(media.durationMs)}</span></div></> : <span className="activity-footnote music-no-timeline" title="Timeline not provided by this player">No timeline</span>}
  </article>
}

export function LiveActivities() {
  const { timers, media, timerError, mediaError, refreshTimers, refreshMedia } = useLiveActivities()
  const [panel, setPanel] = useState<"timers" | "music" | null>(null)
  const [adding, setAdding] = useState(false)
  const [minutes, setMinutes] = useState("5")
  const [label, setLabel] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now)
  const musicId = useId()
  const musicTrigger = useRef<HTMLButtonElement>(null)
  const working = useRef(false)
  const previousTimers = useRef(new Set<string>())
  const automaticTimer = useRef(false)
  const { reduced, transition } = useWorkspaceMotion()

  useEffect(() => {
    let disposed = false
    let timerPending = false
    let mediaPending = false
    let lastMedia = 0
    const tick = () => {
      if (document.hidden || disposed) return
      setNow(Date.now())
      if (!timerPending) { timerPending = true; void refreshTimers().finally(() => { timerPending = false }) }
      if (!mediaPending && Date.now() - lastMedia >= (useLiveActivities.getState().media ? 2000 : 5000)) {
        mediaPending = true; lastMedia = Date.now()
        void refreshMedia().finally(() => { mediaPending = false })
      }
    }
    tick()
    const interval = window.setInterval(tick, 1000)
    document.addEventListener("visibilitychange", tick)
    window.addEventListener("storage", tick)
    return () => { disposed = true; clearInterval(interval); document.removeEventListener("visibilitychange", tick); window.removeEventListener("storage", tick) }
  }, [refreshTimers, refreshMedia])

  useEffect(() => {
    const newTimer = timers.some(timer => !previousTimers.current.has(timer.id))
    previousTimers.current = new Set(timers.map(timer => timer.id))
    if (newTimer && !document.querySelector('[role="dialog"][data-state="open"]')) { automaticTimer.current = true; setPanel("timers") }
  }, [timers])

  const act = async (work: () => Promise<void>) => {
    if (working.current) return
    working.current = true; setBusy(true); setError(null)
    try { await work() } catch (failure) { setError(String(failure)) } finally { setBusy(false) }
    working.current = false
  }
  const running = timers.some(timer => timer.status === "running" && timerRemaining(timer, now) > 0)
  const closeMusic = () => { setPanel(null); musicTrigger.current?.focus({ preventScroll: true }) }
  return <motion.div layout={reduced ? false : "position"} transition={transition} className="live-activities" role="group" aria-label="Timers and music" onMouseDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} onKeyDown={event => {
    if (event.key === "Escape" && panel === "music") { event.preventDefault(); event.stopPropagation(); closeMusic() }
  }}>
    <Popover open={panel === "timers"} onOpenChange={open => setPanel(open ? "timers" : null)}>
      <PopoverTrigger asChild><button type="button" className="activity-bar-button" data-active={running} aria-label="Timers" title="Timers" onClick={() => { automaticTimer.current = false }}><AlarmClock size={15} /><span>{timers.length ? formatActivityTime(timerRemaining(timers[0], now)) : "Timers"}</span>{timers.length > 1 && <small>+{timers.length - 1}</small>}</button></PopoverTrigger>
      <PopoverContent className="activity-popover" aria-label="Timers" align="end" side="bottom" sideOffset={12} collisionPadding={12} data-reduced={reduced} onOpenAutoFocus={event => { if (automaticTimer.current) event.preventDefault() }} onCloseAutoFocus={event => { if (automaticTimer.current || panel === "music") event.preventDefault() }}>
      <div className="activity-popover-header"><div><span className="activity-eyebrow">A moment, kept</span><h2>Timers</h2></div><button type="button" className="activity-add" onClick={() => setAdding(!adding)} aria-label="New timer"><Plus size={14} /><span>New timer</span></button><Transport label="Close timers" onClick={() => setPanel(null)}><X size={15} /></Transport></div>
      {(error || timerError) && <p className="activity-error" role="alert">{error || timerError}</p>}
      <div className="activities-grid"><AnimatePresence initial={false}>{timers.map(timer => <motion.div key={timer.id} initial={{ opacity: 0, x: reduced ? 0 : 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, scale: reduced ? 1 : 0.97 }} transition={transition}><TimerWidget timer={timer} now={now} busy={busy} act={work => void act(work)} /></motion.div>)}</AnimatePresence>
        {(adding || !timers.length) && <form className="live-widget timer-form" onSubmit={event => { event.preventDefault(); void act(async () => { await useLiveActivities.getState().startTimer(Number(minutes) * 60, label); setAdding(false) }) }}><div className="live-widget-heading"><span className="live-widget-icon"><AlarmClock size={18} /></span><div><span className="activity-eyebrow">Make a little space</span><h3>Start a timer</h3></div></div><div className="timer-presets">{[5, 15, 25].map(value => <button type="button" key={value} aria-pressed={minutes === String(value)} onClick={() => setMinutes(String(value))}>{value} min</button>)}</div><div className="timer-form-fields"><label>Minutes<input type="number" min="0.05" max="1440" step="0.05" required value={minutes} onChange={event => setMinutes(event.target.value)} /></label><label>Label<input placeholder="Tea, focus, a break…" maxLength={80} value={label} onChange={event => setLabel(event.target.value)} /></label><button className="activity-start" type="submit" disabled={busy} aria-label="Start timer"><Play size={16} /></button></div><span className="activity-footnote">{isDesktop ? "Or say “set a five-minute timer”." : "Browser timers run here. Notifications need the Windows app."}</span></form>}
      </div>
      </PopoverContent>
    </Popover>
    <button ref={musicTrigger} type="button" className="activity-bar-button" data-active={media?.playing || false} aria-label="Music" aria-expanded={panel === "music"} aria-controls={musicId} title={media?.title || "Music"} onClick={() => setPanel(panel === "music" ? null : "music")}><Music2 size={15} /><span>Music</span>{media?.playing && <span className="music-playing-dot" />}</button>
    <AnimatePresence initial={false}>
      {panel === "music" && <motion.section id={musicId} className="music-inline" role="region" aria-label="Music player" data-reduced={reduced} initial={{ opacity: 0, x: reduced ? 0 : -8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: reduced ? 0 : -8 }} transition={transition}>
        {media && <MusicBackdrop media={media} />}
        <div className="music-inline-content">
          {media ? <MusicWidget media={media} compact busy={busy} act={work => void act(work)} onFocusRemoved={() => musicTrigger.current?.focus({ preventScroll: true })} /> : <article className="music-inline-empty" aria-label="Music player ready"><Music2 size={24} aria-hidden="true" /><div><h3>No track playing</h3><p>{mediaError || (isDesktop ? "Start a track in a Windows player." : "Track artwork and controls are available in the Windows app.")}</p></div></article>}
          {error && <p className="activity-error" role="alert">{error}</p>}
        </div>
        <Transport label="Close music" onClick={closeMusic}><X size={15} /></Transport>
      </motion.section>}
    </AnimatePresence>
  </motion.div>
}
