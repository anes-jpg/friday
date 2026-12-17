import { useCallback, useEffect, useRef, useState } from "react"
import { Check, ChevronDown, ChevronUp, CircleAlert, Command, LoaderCircle, Mic, MicOff, PanelRight, SquareTerminal, X } from "lucide-react"
import { useFriday, type UtteranceOwner } from "@/lib/store"
import { invokeCommand } from "@/lib/ipc"
import type { OrbState, Utterance } from "@/lib/types"
import { requestNotchAction, type NotchAction } from "@/lib/notch-bridge"
import { useSettings } from "@/lib/settings"
import type { DesktopSettings, NotchSettings } from "@/lib/settings"
import { applyMotionPreference } from "@/lib/motion-preference"
import { ContourCore } from "@/components/orb/ContourCore"
import { VoiceContract } from "@/components/voice/VoiceContract"
import { ExtensionSurfaceCards } from "@/components/extensions/ExtensionSurfaceCards"
import { enabledExtensionSurfaces, useExtensions } from "@/lib/extensions"
import { subscribeNotchExtensionSurfaces, useNotchExtensionSurfaces } from "@/lib/notch-extension-surfaces"

export function notchStatusCopy({ orb, muted, chatWork, utterance }: {
  orb: OrbState
  muted: boolean
  chatWork: string | null
  utterance: Utterance
}) {
  if (orb === "listening") return muted ? "Microphone muted" : "Listening"
  if (utterance.awaiting?.tier === "red") return "Confirmation needed"
  if (utterance.awaiting) return "Review needed"
  if (utterance.plan.some(step => step.id === "goal-stop-unconfirmed")) return "Stop unconfirmed — work may continue"
  if (utterance.plan.some(step => step.id === "goal-stop-confirmed" && step.status === "done")) return "Captured goal stopped"
  if (utterance.plan.some(step => step.id === "goal-stop-request")) return "Checking captured-goal Stop"
  if (orb === "thinking") return chatWork || "Thinking through the request"
  if (orb === "speaking") return "Speaking"
  if (chatWork) return chatWork
  if (utterance.plan.some(step => step.id === "goal-input-observer" && step.status === "waiting")) return "Checks paused — work may continue"
  if (utterance.result) return "Result ready"
  return muted ? "Microphone muted" : "Ready for your next move"
}

export interface NotchRevealOptions { durationMs?: number }
export const FRIDAY_NOTCH_REVEAL_EVENT = "friday:reveal-notch"
export const FRIDAY_NOTCH_FULLSCREEN_EVENT = "friday:fullscreen-ready"
export const FRIDAY_NOTCH_STATE_EVENT = "friday:notch-state"
export const FRIDAY_NOTCH_STATE_REQUEST_EVENT = "friday:notch-state-request"

/** The small cross-window snapshot needed by the native command island. */
export interface NotchStatePayload {
  orb: OrbState
  micMuted: boolean
  chatWork: string | null
  utterance: Utterance
  utteranceOwner: UtteranceOwner | null
  paletteOpen: boolean
  notch: NotchSettings
  appearance?: DesktopSettings["appearance"]
}

export function notchStateSnapshot(): NotchStatePayload {
  const state = useFriday.getState()
  const settings = useSettings.getState()
  return {
    orb: state.orb,
    micMuted: state.micMuted,
    chatWork: state.chatWork?.label || null,
    utterance: state.utterance,
    utteranceOwner: state.utteranceOwner,
    paletteOpen: state.paletteOpen,
    notch: settings.saved.notch,
    ...(settings.loaded ? { appearance: settings.saved.appearance } : {}),
  }
}

function readNotchAppearance(value: unknown): DesktopSettings["appearance"] | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const appearance = value as Record<string, unknown>
  const { theme, reducedMotion, motion } = appearance
  if ((theme !== "dark" && theme !== "bright") || typeof reducedMotion !== "boolean") return null
  if (motion !== undefined && motion !== "system" && motion !== "full" && motion !== "reduced") return null
  return { theme, reducedMotion, ...(motion === undefined ? {} : { motion }) }
}

export function applyNotchState(payload: NotchStatePayload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return
  const appearance = readNotchAppearance(payload.appearance)
  useFriday.setState({
    orb: payload.orb,
    micMuted: payload.micMuted,
    chatWork: payload.chatWork ? { threadId: "notch", label: payload.chatWork } : null,
    utterance: payload.utterance,
    utteranceOwner: payload.utteranceOwner,
    paletteOpen: payload.paletteOpen,
  })
  useSettings.setState(state => ({ ...state, saved: { ...state.saved, notch: payload.notch, ...(appearance ? { appearance } : {}) } }))
  if (appearance) {
    useFriday.getState().setTheme(appearance.theme)
    applyMotionPreference(appearance)
  }
}

/** Register before requesting the current main-window snapshot. */
export function subscribeNotchState() {
  if (!useSettings.getState().loaded || typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return
  let disposed = false
  let stopState: (() => void) | undefined
  void import("@tauri-apps/api/event").then(async ({ listen, emitTo }) => {
    if (disposed) return
    stopState = await listen<NotchStatePayload>(FRIDAY_NOTCH_STATE_EVENT, event => { if (!disposed) applyNotchState(event.payload) })
    if (disposed) {
      stopState()
      return
    }
    await emitTo("main", FRIDAY_NOTCH_STATE_REQUEST_EVENT)
  }).catch(() => {})
  return () => {
    if (disposed) return
    disposed = true
    stopState?.()
  }
}

export function notchWindowHeight(input: { enabled: boolean; detailsOpen: boolean; expanded: boolean; visible?: boolean; topOffset: number; pluginCardCount?: number }) {
  if (!input.enabled) return 0
  if (input.detailsOpen) return 560
  if (input.expanded && (input.pluginCardCount ?? 0) > 0) return Math.min(560, 216 + Math.min(input.pluginCardCount ?? 0, 5) * 80)
  if (input.expanded) return 176
  if (input.visible) return input.topOffset + 56
  return Math.max(22, input.topOffset + 14)
}

export function notchWindowWidth(expanded: boolean) {
  return expanded ? 480 : 184
}

/** Fullscreen readiness is a system cue and bypasses the custom-event preference. */
export function emitFridayNotchFullscreenReady() {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return
  void import("@tauri-apps/api/event").then(({ emit }) => emit(FRIDAY_NOTCH_FULLSCREEN_EVENT)).catch(() => {})
}

/** Extensions can reveal the command island without coupling to its React component. */
export function revealFridayNotch(options: NotchRevealOptions = {}) {
  if (typeof window === "undefined") return
  window.dispatchEvent(new CustomEvent<NotchRevealOptions>(FRIDAY_NOTCH_REVEAL_EVENT, { detail: options }))
  if ("__TAURI_INTERNALS__" in window) {
    void import("@tauri-apps/api/event").then(({ emit }) => emit(FRIDAY_NOTCH_REVEAL_EVENT, options)).catch(() => {})
  }
}

export function hideFridayNotch() {
  if (typeof window === "undefined") return
  window.dispatchEvent(new CustomEvent("friday:hide-notch"))
  if ("__TAURI_INTERNALS__" in window) {
    void import("@tauri-apps/api/event").then(({ emit }) => emit("friday:hide-notch")).catch(() => {})
  }
}

interface NotchRevealEvent extends CustomEvent<NotchRevealOptions> {}

/** A tucked-away command island with keyboard, hover and activity entry points. */
export function NotchBar() {
  const nativeIsland = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
  const orb = useFriday(state => state.orb)
  const muted = useFriday(state => state.micMuted)
  const chatWork = useFriday(state => state.chatWork?.label || null)
  const utterance = useFriday(state => state.utterance)
  const utteranceOwner = useFriday(state => state.utteranceOwner)
  const paletteOpen = useFriday(state => state.paletteOpen)
  const notchSettings = useSettings(state => state.saved.notch)
  const settingsLoaded = useSettings(state => state.loaded)
  const extensionPackages = useExtensions(state => state.packages)
  const extensionsReady = useExtensions(state => state.ready)
  const mirroredExtensionCards = useNotchExtensionSurfaces(state => state.cards)
  const extensionCards = nativeIsland ? mirroredExtensionCards : extensionsReady ? enabledExtensionSurfaces(extensionPackages, "notch") : []
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [edgeVisible, setEdgeVisible] = useState(false)
  const [islandHovered, setIslandHovered] = useState(false)
  const [keyboardVisible, setKeyboardVisible] = useState(false)
  const [eventVisible, setEventVisible] = useState(false)
  const [activityVisible, setActivityVisible] = useState(false)
  const [desktopSuppressed, setDesktopSuppressed] = useState(false)
  const islandRef = useRef<HTMLElement>(null)
  const edgeRef = useRef<HTMLButtonElement>(null)
  const detailsToggleRef = useRef<HTMLButtonElement>(null)
  const eventTimerRef = useRef<number | null>(null)
  const edgeTimerRef = useRef<number | null>(null)
  const activityTimerRef = useRef<number | null>(null)
  const activityDismissedRef = useRef(false)
  const previousActiveRef = useRef(false)
  const nativePointerInsideRef = useRef(false)
  const active = orb !== "idle" || Boolean(chatWork) || Boolean(utterance.awaiting)
  const hasResult = Boolean(utterance.result) && !active
  const hasAttention = Boolean(utterance.awaiting)
  const planCount = utterance.plan.length
  const completeCount = utterance.plan.filter(step => step.status === "done").length
  const progress = planCount ? Math.min(1, completeCount / planCount) : active ? .24 : 0
  const progressBand = progress >= .99 ? "complete" : progress >= .66 ? "three-quarter" : progress >= .5 ? "half" : progress > 0 ? "quarter" : "none"
  const copy = notchStatusCopy({ orb, muted, chatWork, utterance })
  const enabled = notchSettings.enabled && (nativeIsland || !paletteOpen)
  const visible = enabled && !desktopSuppressed && (edgeVisible || islandHovered || keyboardVisible || eventVisible || activityVisible || detailsOpen)
  const expanded = enabled && !desktopSuppressed && (islandHovered || keyboardVisible || eventVisible || activityVisible || detailsOpen)

  useEffect(() => {
    if (!nativeIsland || !settingsLoaded) return
    const height = Math.max(22, notchWindowHeight({ enabled, detailsOpen, expanded, visible, topOffset: notchSettings.topOffset, pluginCardCount: extensionCards.length }))
    const width = notchWindowWidth(expanded)
    const measuredElements = () => visible ? [
        islandRef.current?.querySelector(expanded ? ".friday-notch-expanded-shell" : ".friday-notch-collapsed"),
        detailsOpen ? islandRef.current?.querySelector(".friday-notch-panel") : null,
        !detailsOpen && extensionCards.length > 0 ? islandRef.current?.querySelector(".friday-notch-plugin-preview") : null,
      ].filter((element): element is Element => Boolean(element)) : []
    const configure = () => {
      const regions = measuredElements().flatMap(element => {
        if (!element) return []
        const rect = element.getBoundingClientRect()
        const x = Math.max(0, rect.left), y = Math.max(0, rect.top)
        const regionWidth = Math.min(width, rect.right) - x, regionHeight = Math.min(height, rect.bottom) - y
        return regionWidth > 0 && regionHeight > 0 ? [{ x, y, width: regionWidth, height: regionHeight }] : []
      })
      void invokeCommand("configure_notch", { input: {
        enabled, revealOnHover: notchSettings.revealOnHover, position: notchSettings.position,
        topOffset: notchSettings.topOffset, width, height, regions,
      } }).catch(() => {})
    }
    configure()
    // Live turn content can resize details without resizing the native viewport.
    const observer = new ResizeObserver(configure)
    measuredElements().forEach(element => observer.observe(element))
    // CSS uses a 160ms transform. Refresh after it settles and after native resize.
    const settled = window.setTimeout(configure, 180)
    window.addEventListener("resize", configure)
    return () => { observer.disconnect(); window.clearTimeout(settled); window.removeEventListener("resize", configure) }
  }, [detailsOpen, enabled, expanded, extensionCards.length, nativeIsland, notchSettings.position, notchSettings.revealOnHover, notchSettings.topOffset, settingsLoaded, visible])

  const clearTimer = useCallback((ref: { current: number | null }) => {
    if (ref.current !== null) window.clearTimeout(ref.current)
    ref.current = null
  }, [])
  const scheduleEdgeHide = useCallback(() => {
    clearTimer(edgeTimerRef)
    edgeTimerRef.current = window.setTimeout(() => {
      const pointerStayed = nativeIsland ? nativePointerInsideRef.current : islandRef.current?.matches(":hover") || edgeRef.current?.matches(":hover")
      const focusStayed = !nativeIsland && (islandRef.current?.contains(document.activeElement) || edgeRef.current === document.activeElement)
      if (pointerStayed || focusStayed) return
      setEdgeVisible(false)
      setKeyboardVisible(false)
      if (nativeIsland) setDetailsOpen(false)
    }, notchSettings.hideDelayMs)
  }, [clearTimer, nativeIsland, notchSettings.hideDelayMs])

  const showFromEvent = useCallback((durationMs?: number) => {
    if (!notchSettings.enabled) return
    clearTimer(eventTimerRef)
    setEventVisible(true)
    const requested = Number.isFinite(durationMs) ? Number(durationMs) : notchSettings.hideDelayMs
    const bounded = Math.max(500, Math.min(30000, requested))
    eventTimerRef.current = window.setTimeout(() => setEventVisible(false), bounded)
  }, [clearTimer, notchSettings.enabled, notchSettings.hideDelayMs])

  useEffect(() => {
    const onReveal = (event: Event) => {
      const isFullscreenReady = event.type === "friday:fullscreen-ready"
      if (!isFullscreenReady && !notchSettings.revealOnCustomEvent) return
      showFromEvent((event as NotchRevealEvent).detail?.durationMs)
    }
    const hide = (dismissActivity: boolean) => {
      clearTimer(eventTimerRef)
      clearTimer(edgeTimerRef)
      clearTimer(activityTimerRef)
      if (dismissActivity) {
        const current = useFriday.getState()
        activityDismissedRef.current = current.orb !== "idle" || Boolean(current.chatWork?.label) || Boolean(current.utterance.awaiting)
      }
      previousActiveRef.current = false
      setEventVisible(false)
      setEdgeVisible(false)
      setActivityVisible(false)
      setIslandHovered(false)
      setKeyboardVisible(false)
      setDetailsOpen(false)
      nativePointerInsideRef.current = false
    }
    const onHide = () => hide(true)
    window.addEventListener(FRIDAY_NOTCH_REVEAL_EVENT, onReveal)
    window.addEventListener("friday:hide-notch", onHide)
    window.addEventListener("friday:fullscreen-ready", onReveal)
    let stopReveal: (() => void) | undefined
    let stopHide: (() => void) | undefined
    let stopFullscreen: (() => void) | undefined
    let stopPointer: (() => void) | undefined
    let stopAvailability: (() => void) | undefined
    let disposed = false
    const register = (stop: () => void) => { if (disposed) stop(); return stop }
    if ("__TAURI_INTERNALS__" in window) {
      void import("@tauri-apps/api/event").then(async ({ listen }) => {
        stopReveal = register(await listen<NotchRevealOptions>(FRIDAY_NOTCH_REVEAL_EVENT, event => onReveal(new CustomEvent(FRIDAY_NOTCH_REVEAL_EVENT, { detail: event.payload }))))
        stopHide = register(await listen("friday:hide-notch", () => onHide()))
        stopFullscreen = register(await listen(FRIDAY_NOTCH_FULLSCREEN_EVENT, () => onReveal(new CustomEvent(FRIDAY_NOTCH_FULLSCREEN_EVENT))))
        stopPointer = register(await listen<{ inside: boolean }>("friday:notch-pointer", event => {
          nativePointerInsideRef.current = event.payload.inside
          if (event.payload.inside) {
            clearTimer(edgeTimerRef)
            setIslandHovered(true)
            setEdgeVisible(true)
          } else { setIslandHovered(false); scheduleEdgeHide() }
        }))
        stopAvailability = register(await listen<{ suppressed: boolean }>("friday:notch-availability", event => {
          setDesktopSuppressed(event.payload.suppressed)
          if (event.payload.suppressed) hide(false)
        }))
      }).catch(() => {})
    }
    return () => {
      window.removeEventListener(FRIDAY_NOTCH_REVEAL_EVENT, onReveal)
      window.removeEventListener("friday:hide-notch", onHide)
      window.removeEventListener("friday:fullscreen-ready", onReveal)
      // A settings update re-registers listeners; the component still owns the
      // existing finite reveal and its expiry until hide, disable or unmount.
      disposed = true
      stopReveal?.()
      stopHide?.()
      stopFullscreen?.()
      stopPointer?.()
      stopAvailability?.()
    }
  }, [clearTimer, notchSettings.revealOnCustomEvent, scheduleEdgeHide, showFromEvent])

  useEffect(() => subscribeNotchState(), [settingsLoaded])
  useEffect(() => subscribeNotchExtensionSurfaces(), [])

  useEffect(() => {
    if (!active && activityDismissedRef.current) {
      activityDismissedRef.current = false
      previousActiveRef.current = false
      clearTimer(activityTimerRef)
      setActivityVisible(false)
      return
    }
    if (!notchSettings.enabled || !notchSettings.revealOnActivity || desktopSuppressed) {
      clearTimer(activityTimerRef)
      previousActiveRef.current = active
      setActivityVisible(false)
      return
    }
    if (active) {
      clearTimer(activityTimerRef)
      previousActiveRef.current = true
      setActivityVisible(!activityDismissedRef.current)
      return
    }
    if (!previousActiveRef.current) return
    previousActiveRef.current = false
    setActivityVisible(true)
    activityTimerRef.current = window.setTimeout(() => { activityTimerRef.current = null; setActivityVisible(false) }, notchSettings.hideDelayMs)
  }, [active, clearTimer, desktopSuppressed, notchSettings.enabled, notchSettings.hideDelayMs, notchSettings.revealOnActivity])

  useEffect(() => {
    if (!notchSettings.enabled) {
      clearTimer(edgeTimerRef)
      clearTimer(eventTimerRef)
      setEdgeVisible(false)
      setIslandHovered(false)
      setKeyboardVisible(false)
      setEventVisible(false)
      setActivityVisible(false)
      setDetailsOpen(false)
    }
  }, [clearTimer, notchSettings.enabled])

  useEffect(() => () => {
    clearTimer(edgeTimerRef)
    clearTimer(eventTimerRef)
    clearTimer(activityTimerRef)
  }, [clearTimer])

  useEffect(() => {
    if (!detailsOpen) return
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !islandRef.current?.contains(event.target)) setDetailsOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      event.preventDefault()
      event.stopPropagation()
      setDetailsOpen(false)
      detailsToggleRef.current?.focus()
    }
    document.addEventListener("pointerdown", closeOnOutsidePointer)
    window.addEventListener("keydown", closeOnEscape, true)
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer)
      window.removeEventListener("keydown", closeOnEscape, true)
    }
  }, [detailsOpen])

  const openWorkspace = (action: NotchAction) => {
    setDetailsOpen(false)
    hideFridayNotch()
    void requestNotchAction(action).catch(() => showFromEvent())
  }
  const openChat = () => openWorkspace({ type: "chat" })

  return <>
    <button
      ref={edgeRef}
      type="button"
      className="friday-notch-reveal-zone"
      data-position={notchSettings.position}
      data-top-offset={notchSettings.topOffset}
      aria-label="Reveal FRIDAY command island"
      aria-controls="friday-command-island"
      aria-expanded={visible}
      disabled={!enabled || !notchSettings.revealOnHover}
      onMouseEnter={() => {
        if (!notchSettings.revealOnHover || !enabled) return
        clearTimer(edgeTimerRef)
        setEdgeVisible(true)
      }}
      onMouseLeave={scheduleEdgeHide}
      onFocus={() => {
        if (!enabled) return
        clearTimer(edgeTimerRef)
        setKeyboardVisible(true)
        setEdgeVisible(true)
      }}
      onBlur={event => {
        if (event.relatedTarget instanceof Node && islandRef.current?.contains(event.relatedTarget)) return
        scheduleEdgeHide()
      }}
      onClick={() => showFromEvent()}
    />
    <aside
      ref={islandRef}
      id="friday-command-island"
      className="friday-notch"
      data-visible={visible}
      data-expanded={expanded}
      data-active={active}
      data-attention={hasAttention}
      data-result={hasResult}
      data-state={orb}
      data-position={notchSettings.position}
      data-top-offset={notchSettings.topOffset}
      aria-label="FRIDAY command island"
      aria-hidden={!visible}
      inert={!visible}
      onMouseEnter={() => {
        clearTimer(edgeTimerRef)
        setIslandHovered(true)
        setEdgeVisible(true)
      }}
      onMouseLeave={() => {
        setIslandHovered(false)
        scheduleEdgeHide()
      }}
      onFocusCapture={() => {
        clearTimer(edgeTimerRef)
        setKeyboardVisible(true)
        setEdgeVisible(true)
      }}
      onBlurCapture={event => {
        if (event.currentTarget.contains(event.relatedTarget)) return
        scheduleEdgeHide()
      }}
    >
      <button type="button" className="friday-notch-collapsed" onClick={openChat} tabIndex={visible ? 0 : -1} aria-label="Open FRIDAY chat">
        <span className="friday-notch-mark" aria-hidden="true"><ContourCore staticMark /></span>
        <span className="friday-notch-collapsed-state" aria-hidden="true">
          {hasAttention ? <CircleAlert size={14} /> : hasResult ? <Check size={14} /> : orb === "thinking" ? <LoaderCircle size={14} /> : orb === "listening" ? (muted ? <MicOff size={14} /> : <Mic size={14} />) : orb === "speaking" ? <SquareTerminal size={14} /> : <Command size={14} />}
        </span>
      </button>
      <div className="friday-notch-expanded-shell">
        <div className="friday-notch-expanded-content">
          <button type="button" className="friday-notch-main" onClick={openChat} tabIndex={visible ? 0 : -1} aria-label="Open FRIDAY chat">
            <span className="friday-notch-mark" aria-hidden="true"><ContourCore staticMark /></span>
            <span className="friday-notch-copy"><strong>FRIDAY</strong><span>{copy}</span></span>
            <span className="friday-notch-state" aria-hidden="true">
              {hasAttention ? <CircleAlert size={15} /> : hasResult ? <Check size={15} /> : orb === "thinking" ? <LoaderCircle size={15} /> : orb === "listening" ? (muted ? <MicOff size={15} /> : <Mic size={15} />) : orb === "speaking" ? <SquareTerminal size={15} /> : <Command size={15} />}
            </span>
          </button>
          <div className="friday-notch-actions" role="group" aria-label="FRIDAY quick actions">
            <button type="button" aria-label="Open AI work" tabIndex={visible ? 0 : -1} onClick={() => openWorkspace({ type: "work" })}><PanelRight size={14} /></button>
            <button ref={detailsToggleRef} type="button" className="friday-notch-details-toggle" aria-label={detailsOpen ? "Hide voice and task status" : "Show voice and task status"} aria-expanded={detailsOpen} aria-controls={detailsOpen ? "friday-notch-details" : undefined} tabIndex={visible ? 0 : -1} onClick={() => setDetailsOpen(open => !open)}>{detailsOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}</button>
            <button type="button" aria-label="Open command palette" tabIndex={visible ? 0 : -1} onClick={() => openWorkspace({ type: "palette" })}><Command size={14} /></button>
          </div>
          <span className={`friday-notch-progress is-${progressBand}`} aria-hidden="true"><span /></span>
          {extensionCards.length > 0 && !detailsOpen && <section className="friday-notch-plugin-preview" aria-labelledby="friday-notch-plugin-preview-title" data-friday-motion="overlay">
            <header><div><span>PLUGIN WIDGETS</span><h2 id="friday-notch-plugin-preview-title">Saved to this island</h2></div><span aria-label={`${extensionCards.length} saved cards`}>{extensionCards.length}</span></header>
            <ExtensionSurfaceCards cards={extensionCards} label="Enabled command island widgets" />
          </section>}
          {detailsOpen && <section id="friday-notch-details" className="friday-notch-panel" aria-labelledby="friday-notch-panel-title" data-friday-motion="overlay">
            <header className="friday-notch-panel-header">
              <div><span>LIVE TURN</span><h2 id="friday-notch-panel-title">Voice and work</h2></div>
              <button type="button" className="friday-notch-panel-close" aria-label="Close FRIDAY status details" tabIndex={visible ? 0 : -1} onClick={() => { setDetailsOpen(false); detailsToggleRef.current?.focus() }}><X size={15} /></button>
            </header>
            {nativeIsland ? <section className="voice-contract" aria-label="Live instruction">
              <div className="voice-contract-row"><span>Heard</span><span>{utterance.partial || utterance.heard || "No spoken instruction yet"}</span></div>
              <div className="voice-contract-row"><span>Plan</span><ol>{utterance.plan.map(step => <li key={step.id}><i className={`risk-point is-${step.tier}`} /><span>{step.label}</span><small>{step.status}</small></li>)}</ol></div>
              {utteranceOwner?.destination?.kind === "harness" && utterance.awaiting && <div className="voice-contract-row"><span>Review</span><pre aria-label="Exact Harness action preview" className="min-w-0 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-2xl bg-[var(--content-plate)] p-3 font-mono text-xs">{utterance.awaiting.preview}</pre></div>}
              <div className="voice-contract-row"><span>Doing</span><span>{utterance.doing === null ? "No action running" : utterance.plan[utterance.doing]?.label || "Working"}</span></div>
              <div className="voice-contract-row"><span>Result</span><span>{utterance.result?.say || "Waiting for the result"}</span></div>
              {utteranceOwner?.destination?.kind === "harness" && utterance.result && <section className="min-w-0 space-y-2" aria-label="Harness result details"><p className="instrument-label">Harness result details</p><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-2xl bg-[var(--content-plate)] p-3 font-mono text-xs">{utterance.result.show}</pre></section>}
              <button type="button" className="quiet-action" onClick={() => openWorkspace(utteranceOwner?.threadId || utteranceOwner?.destination?.kind === "harness" ? { type: "instruction", owner: utteranceOwner } : { type: "chat" })}>{utterance.awaiting ? "Review in conversation" : utterance.plan.some(step => step.id === "goal-input-observer" && step.status === "waiting") ? "Resume checks in workspace" : "Open instruction conversation"}</button>
            </section> : <VoiceContract expanded />}
            {extensionCards.length > 0 && <div className="friday-notch-extension-cards">
              <h3>Plugin cards</h3><p>Saved content from enabled packages.</p>
              <ExtensionSurfaceCards cards={extensionCards} label="Enabled command island widgets" />
            </div>}
          </section>}
        </div>
      </div>
      <span className="sr-only" role="status" aria-live="polite">{copy}</span>
    </aside>
  </>
}
