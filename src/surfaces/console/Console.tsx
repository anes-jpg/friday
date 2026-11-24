import React, { lazy, useDeferredValue, useEffect, useState } from "react"
import { useFridayStore } from "@/lib/store"
import { invokeCommand, isDesktop } from "@/lib/ipc"
import { AtmosphericField } from "@/components/layout/AtmosphericField"
import { Rail } from "./Rail"
import { ChatTab } from "./ChatTab"
import { LiveActivities } from "@/components/activities/LiveActivities"
import { ActionShelf } from "@/components/activities/ActionShelf"
import { WidgetDrawer } from "@/components/activities/WidgetDrawer"
import { groupForRoute, workspaceRoutes } from "./navigation"
import { Minus, Square, X, Copy, Maximize2, Scan, Search } from "lucide-react"
import { cn } from "@/lib/utils"
import { useWindowMode } from "@/lib/window-mode"
import { useDailyWork } from "@/lib/daily-work"
import { AsciiLoader } from "@/components/ui/ascii-loader"
import { WorkbenchShell } from "@/components/workbench/WorkbenchShell"
import { AiWorkButton } from "@/components/workbench/AiWorkButton"
import { WorkspaceNavigation } from "@/components/workbench/WorkspaceNavigation"
import { MotionRegion } from "@/components/motion/MotionRegion"
import { createWorkProject, openConsoleApp } from "@/lib/work-navigation"
import { RunRecoveryInbox } from "@/components/work/RunRecoveryPanel"

const BeastTab = lazy(() => import("./BeastTab").then((m) => ({ default: m.BeastTab })))
const CommandCenter = lazy(() => import("./CommandCenter").then(m => ({ default: m.CommandCenter })))
const BrowserTab = lazy(() => import("./BrowserTab").then((m) => ({ default: m.BrowserTab })))
const ReviewTab = lazy(() => import("./ReviewTab").then((m) => ({ default: m.ReviewTab })))
const DelphiTab = lazy(() => import("./DelphiTab").then((m) => ({ default: m.DelphiTab })))
const AutomationsTab = lazy(() => import("./AutomationsTab").then((m) => ({ default: m.AutomationsTab })))
const SkillsTab = lazy(() => import("./SkillsTab").then((m) => ({ default: m.SkillsTab })))
const MemoryTab = lazy(() => import("./MemoryTab").then((m) => ({ default: m.MemoryTab })))
const AuditTab = lazy(() => import("./AuditTab").then((m) => ({ default: m.AuditTab })))
const SettingsTab = lazy(() => import("./SettingsTab").then((m) => ({ default: m.SettingsTab })))
const ProjectsTab = lazy(() => import("./ProjectsTab").then((m) => ({ default: m.ProjectsTab })))
const CreativeTab = lazy(() => import("./CreativeTab").then(m => ({ default: m.CreativeTab })))
const MonitorTab = lazy(() => import("./MonitorTab").then((m) => ({ default: m.MonitorTab })))
const OperationsTab = lazy(() => import("./OperationsTab").then((m) => ({ default: m.OperationsTab })))

export interface ConsoleProps { embedded?: boolean }
export const Console: React.FC<ConsoleProps> = ({ embedded = false }) => {
  const tab = useFridayStore((s) => s.tab)
  const displayedTab = useDeferredValue(tab)
  const opening = displayedTab !== tab
  const routeLabel = Object.values(workspaceRoutes).flat().find(route => route.id === tab)?.label || "Workspace"
  const launchReady = useDailyWork(state => state.launchReady)
  const setTab = useFridayStore((s) => s.setTab)
  const orb = useFridayStore((s) => s.orb)
  const muted = useFridayStore((s) => s.micMuted)
  const wakeWord = useFridayStore((s) => s.wakeWord.enabled)
  const group = groupForRoute(tab)
  const [isMaximized, setIsMaximized] = useState(false)
  const fullscreen = useWindowMode((s) => s.fullscreen)
  const groupLabel = group === "work" ? "Apps" : group[0].toUpperCase() + group.slice(1)
  useEffect(() => { sessionStorage.setItem(`friday-route-${group}`, tab) }, [group, tab])
  useEffect(() => {
    const daily = useDailyWork.getState()
    if (launchReady && daily.ready && daily.preferences.previousView !== tab) void daily.savePreferences({ previousView: tab }).catch(failure => console.warn("Could not save the launch view", failure))
  }, [tab, launchReady])
  useEffect(() => {
    if (!embedded && isDesktop) void invokeCommand<boolean>("app_is_maximized").then(setIsMaximized).catch(() => {})
  }, [embedded])
  const maximize = async () => {
    if (!isDesktop) return
    try { setIsMaximized(await invokeCommand<boolean>("app_toggle_maximize")) } catch (error) { console.warn(error) }
  }
  const drag = (event: React.MouseEvent<HTMLElement>) => {
    if (isDesktop && !embedded && event.button === 0 && !(event.target as HTMLElement).closest("button, input, a, select")) void invokeCommand("app_start_dragging").catch(() => {})
  }
  const status = orb === "idle" ? muted ? "Microphone muted" : isDesktop ? wakeWord ? "Wake word enabled" : "Push to talk" : "Desktop preview" : orb === "thinking" ? "Thinking" : orb === "speaking" ? "Speaking" : "Listening"
  return (
    <main className={cn("friday-workspace", embedded && "is-embedded")}>
      <AtmosphericField className="workspace-atmosphere" />
      <Rail active={tab} onSelect={openConsoleApp} />
      <div className="workspace-body">
        {!embedded && (
          <header className="workspace-header" data-tauri-drag-region onMouseDown={drag} onDoubleClick={maximize}>
            <div className="workspace-identity"><span className="wordmark">FRIDAY<span className="wordmark-dot">.</span></span><span className="workspace-divider" /><span className="workspace-name">{groupLabel}</span></div>
            <button type="button" className="workspace-command-trigger" aria-label="Open command palette" onClick={() => useFridayStore.getState().setPalette(true)}><Search size={15} /><span>Find anything</span><kbd>Ctrl K</kbd></button>
            <div className="workspace-header-assistance"><ActionShelf label="Workspace actions"><LiveActivities /><WidgetDrawer /><AiWorkButton /></ActionShelf></div>
            <div className="workspace-status"><span className={cn("status-point", orb !== "idle" && "is-active")} /><span>{status}</span></div>
            <div className="window-actions">
              <button type="button" aria-label="Enter spatial control room" title="Control room (Ctrl+Shift+F11)" onClick={() => window.dispatchEvent(new CustomEvent("friday:trigger-hud-boot"))}><Scan size={16} /></button>
              <button type="button" aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"} title="Fullscreen (F11)" onClick={() => void useWindowMode.getState().toggleFullscreen()}><Maximize2 size={15} /></button>
              {isDesktop && <>
                <button type="button" aria-label="Minimize" onClick={() => void invokeCommand("app_minimize")}><Minus size={16} /></button>
                <button type="button" aria-label={isMaximized ? "Restore" : "Maximize"} onClick={() => void maximize()}>{isMaximized ? <Copy size={13} /> : <Square size={13} />}</button>
                <button type="button" className="window-close" aria-label="Close" onClick={() => void invokeCommand("app_close")}><X size={16} /></button>
              </>}
            </div>
          </header>
        )}
        {workspaceRoutes[group].length > 1 && (
          <nav className="workspace-local-nav" aria-label={`${groupLabel} views`}>
            <WorkspaceNavigation items={workspaceRoutes[group]} value={tab} onChange={openConsoleApp} label={`${groupLabel} destinations`} />
          </nav>
        )}
        {opening && <AsciiLoader label={`Opening ${routeLabel}`} className="workspace-opening-notice" />}
        <section className="workspace-content" data-workspace-tab={displayedTab} aria-label={groupForRoute(displayedTab)} aria-busy={opening}><WorkbenchShell mode={displayedTab === "home" ? "home" : "work"}>
          <MotionRegion changeKey={displayedTab} className="workspace-route"><React.Suspense fallback={<AsciiLoader label={`Opening ${routeLabel}`} detail="The workspace controls remain available." className="workspace-opening-notice" />}>
            {displayedTab === "home" && <CommandCenter attention={<RunRecoveryInbox />} onCreateProject={createWorkProject} />}
            {displayedTab === "chat" && <ChatTab />}
            {displayedTab === "browser" && <BrowserTab />}
            {displayedTab === "automations" && <AutomationsTab />}
            {displayedTab === "memory" && <MemoryTab />}
            {displayedTab === "review" && <ReviewTab />}
            {displayedTab === "skills" && <SkillsTab />}
            {displayedTab === "audit" && <AuditTab />}
            {(displayedTab === "settings" || displayedTab === "models") && <SettingsTab />}
            {displayedTab === "beast" && <BeastTab />}
            {displayedTab === "delphi" && <DelphiTab />}
            {displayedTab === "projects" && <ProjectsTab />}
            {displayedTab === "studio" && <CreativeTab />}
            {(displayedTab === "analytics" || displayedTab === "history" || displayedTab === "telemetry") && <OperationsTab view={displayedTab} />}
            {groupForRoute(displayedTab) === "monitor" && displayedTab !== "telemetry" && <MonitorTab view={displayedTab} />}
          </React.Suspense></MotionRegion>
        </WorkbenchShell></section>
      </div>
    </main>
  )
}
