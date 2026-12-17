import { useEffect, useRef, useState, type MouseEvent } from "react"
import { Minus, Square, X, Copy, Maximize2, Scan, Search, ChevronDown, Menu } from "lucide-react"
import { useFridayStore } from "@/lib/store"
import { invokeCommand, isDesktop } from "@/lib/ipc"
import { useWindowMode } from "@/lib/window-mode"
import { cn } from "@/lib/utils"
import { ActionShelf } from "@/components/activities/ActionShelf"
import { LiveActivities } from "@/components/activities/LiveActivities"
import { WidgetDrawer } from "@/components/activities/WidgetDrawer"
import { AiWorkButton } from "@/components/workbench/AiWorkButton"
import { WorkspaceNavigation } from "@/components/workbench/WorkspaceNavigation"
import { groupForRoute, workspaceRoutes } from "./navigation"
import { openConsoleApp } from "@/lib/work-navigation"

export interface WorkspaceHeaderProps {
  /** Keep the global action shelf present while the spatial control room owns the stage below it. */
  spatial?: boolean
  overview?: boolean
}

export function WorkspaceHeader({ spatial = false, overview = false }: WorkspaceHeaderProps) {
  const tab = useFridayStore(state => state.tab)
  const group = groupForRoute(tab)
  const groupLabel = group === "work" ? "Apps" : group[0].toUpperCase() + group.slice(1)
  const orb = useFridayStore(state => state.orb)
  const muted = useFridayStore(state => state.micMuted)
  const wakeWord = useFridayStore(state => state.wakeWord.enabled)
  const fullscreen = useWindowMode(state => state.fullscreen)
  const [isMaximized, setIsMaximized] = useState(false)

  useEffect(() => {
    if (!isDesktop) return
    void invokeCommand<boolean>("app_is_maximized").then(setIsMaximized).catch(() => {})
  }, [])

  const maximize = async () => {
    if (!isDesktop) return
    try { setIsMaximized(await invokeCommand<boolean>("app_toggle_maximize")) } catch (error) { console.warn(error) }
  }

  const drag = (event: MouseEvent<HTMLElement>) => {
    if (isDesktop && event.button === 0 && !isHeaderControl(event.target)) void invokeCommand("app_start_dragging").catch(() => {})
  }
  const doubleClick = (event: MouseEvent<HTMLElement>) => {
    if (!isHeaderControl(event.target)) void maximize()
  }

  const status = orb === "idle" ? muted ? "Microphone muted" : isDesktop ? wakeWord ? "Wake word enabled" : "Push to talk" : "Desktop preview" : orb === "thinking" ? "Thinking" : orb === "speaking" ? "Speaking" : "Listening"
  const routeItems = workspaceRoutes[group]
  const showRouteMenu = overview && routeItems.length > 1 && !spatial
  const routeMenu = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const menu = routeMenu.current
    if (!menu || !showRouteMenu) return
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && !menu.contains(event.target)) menu.open = false
    }
    document.addEventListener("pointerdown", dismiss)
    document.addEventListener("focusin", dismiss)
    return () => {
      document.removeEventListener("pointerdown", dismiss)
      document.removeEventListener("focusin", dismiss)
    }
  }, [showRouteMenu, group])

  return <header className={cn("workspace-header workspace-header-reference", spatial && "is-spatial-header")} data-header-mode="reference" data-tauri-drag-region onMouseDown={drag} onDoubleClick={doubleClick}>
    <div className="workspace-identity"><span className="wordmark">FRIDAY<span className="wordmark-dot">.</span></span><span className="workspace-divider" /><span className="workspace-name">{groupLabel}</span></div>
    {showRouteMenu && <details ref={routeMenu} key={group} className="workspace-route-menu"
      onMouseDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
      onKeyDown={event => {
        if (event.key !== "Escape" || !event.currentTarget.open) return
        event.stopPropagation()
        event.currentTarget.open = false
        event.currentTarget.querySelector("summary")?.focus()
      }}>
      <summary aria-label={`${groupLabel} views`} title={`${groupLabel} views`}>
        <span>{groupLabel}</span>
        <ChevronDown className="route-menu-chevron" size={14} aria-hidden="true" />
        <Menu className="route-menu-compact" size={16} aria-hidden="true" />
      </summary>
      <nav className="workspace-local-nav" aria-label={`${groupLabel} views`}>
        <WorkspaceNavigation items={routeItems} value={tab} onChange={next => {
          if (routeMenu.current) routeMenu.current.open = false
          openConsoleApp(next)
        }} label={`${groupLabel} destinations`} />
      </nav>
    </details>}
    <button type="button" className="workspace-command-trigger" aria-label="Open command palette" title="Find anything (Ctrl+K)" onClick={() => useFridayStore.getState().setPalette(true)}><Search size={16} aria-hidden="true" /><span>Find anything</span><kbd>Ctrl K</kbd></button>
    <div className="workspace-header-assistance"><ActionShelf label="Workspace actions"><LiveActivities /><WidgetDrawer /><AiWorkButton overview={overview} /></ActionShelf></div>
    <div className="workspace-status"><span className={cn("status-point", orb !== "idle" && "is-active")} /><span>{status}</span></div>
    <div className="window-actions">
      <button type="button" aria-label="Enter spatial control room" title="Control room (Ctrl+Shift+F11)" onClick={() => window.dispatchEvent(new CustomEvent("friday:trigger-hud-boot"))}><Scan size={16} /></button>
      <button type="button" aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"} title="Fullscreen (F11)" onClick={() => void useWindowMode.getState().toggleFullscreen()}><Maximize2 size={15} /></button>
      {isDesktop && <>
        <button type="button" aria-label="Minimize" title="Minimize" onClick={() => void invokeCommand("app_minimize")}><Minus size={16} /></button>
        <button type="button" aria-label={isMaximized ? "Restore" : "Maximize"} title={isMaximized ? "Restore" : "Maximize"} onClick={() => void maximize()}>{isMaximized ? <Copy size={13} /> : <Square size={13} />}</button>
        <button type="button" className="window-close" aria-label="Close" title="Close" onClick={() => void invokeCommand("app_close")}><X size={16} /></button>
      </>}
    </div>
  </header>
}

function isHeaderControl(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest('button,input,a,select,textarea,summary,[role="button"],[contenteditable="true"]'))
}
