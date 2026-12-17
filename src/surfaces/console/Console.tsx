import React, { lazy, useDeferredValue, useEffect, useState } from "react"
import { useFridayStore } from "@/lib/store"
import { Rail } from "./Rail"
import { ChatTab } from "./ChatTab"
import { groupForRoute, workspaceRoutes } from "./navigation"
import { cn } from "@/lib/utils"
import { useDailyWork } from "@/lib/daily-work"
import { AsciiLoader } from "@/components/ui/ascii-loader"
import { WorkbenchShell } from "@/components/workbench/WorkbenchShell"
import { WorkspaceNavigation } from "@/components/workbench/WorkspaceNavigation"
import { useActiveTabStrip } from "@/components/workbench/useActiveTabStrip"
import { WorkspaceHeader } from "./WorkspaceHeader"
import { MotionRegion } from "@/components/motion/MotionRegion"
import { createWorkProject, openConsoleApp } from "@/lib/work-navigation"
import { RunRecoveryInbox } from "@/components/work/RunRecoveryPanel"
import { useAppMotion } from "@/components/motion/useAppMotion"
import "@/styles/boot-sequence.css"
import "@/styles/reference-shell.css"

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

export interface ConsoleProps { embedded?: boolean; controlRoom?: React.ReactNode; controlRoomOverlay?: React.ReactNode; controlRoomFooter?: React.ReactNode }
export const Console: React.FC<ConsoleProps> = ({ embedded = false, controlRoom, controlRoomOverlay, controlRoomFooter }) => {
  const { reduced } = useAppMotion()
  const tab = useFridayStore((s) => s.tab)
  const displayedTab = useDeferredValue(tab)
  const opening = displayedTab !== tab
  const routeLabel = Object.values(workspaceRoutes).flat().find(route => route.id === tab)?.label || "Workspace"
  const launchReady = useDailyWork(state => state.launchReady)
  const group = groupForRoute(tab)
  const [projectView, setProjectView] = useState(() => {
    const saved = sessionStorage.getItem("friday-work-view")
    return !saved || saved === "today" ? "directory" : saved
  })
  const overview = displayedTab === "skills" || (displayedTab === "projects" && projectView === "directory")
  const projectDirectoryOpen = displayedTab === "projects" && projectView === "directory"
  const folderWorkspaceOpen = displayedTab === "projects" && projectView !== "directory" && projectView !== "today"
  const showRoutes = workspaceRoutes[group].length > 1 && (!overview || embedded) && !folderWorkspaceOpen
  const routes = useActiveTabStrip<HTMLElement>(showRoutes ? tab : null)
  const [startupReveal, setStartupReveal] = useState(() => {
    if (embedded || reduced) return false
    try {
      if (sessionStorage.getItem("friday-startup-reveal") === "seen") return false
      sessionStorage.setItem("friday-startup-reveal", "seen")
    } catch { /* The visual intro is optional when session storage is unavailable. */ }
    return true
  })
  const groupLabel = group === "work" ? "Apps" : group[0].toUpperCase() + group.slice(1)
  useEffect(() => { if (reduced) setStartupReveal(false) }, [reduced])
  useEffect(() => {
    if (!startupReveal) return
    const timer = window.setTimeout(() => setStartupReveal(false), 400)
    return () => window.clearTimeout(timer)
  }, [startupReveal])
  useEffect(() => {
    if (embedded || reduced || startupReveal) return
    try {
      if (sessionStorage.getItem("friday-startup-reveal") === "seen") return
      sessionStorage.setItem("friday-startup-reveal", "seen")
      setStartupReveal(true)
    } catch { /* The optional intro stays off when session storage is unavailable. */ }
  }, [embedded, reduced, startupReveal])
  useEffect(() => { sessionStorage.setItem(`friday-route-${group}`, tab) }, [group, tab])
  useEffect(() => {
    const daily = useDailyWork.getState()
    if (launchReady && daily.ready && daily.preferences.previousView !== tab) void daily.savePreferences({ previousView: tab }).catch(failure => console.warn("Could not save the launch view", failure))
  }, [tab, launchReady])
  return (
    <main className={cn("friday-workspace hq-shell", `is-${group}`, overview && "is-overview", projectDirectoryOpen && "is-folder-directory", embedded && "is-embedded", startupReveal && "is-starting")}>
      <Rail active={tab} onSelect={openConsoleApp} />
      <div className="workspace-body">
        {!embedded && (
          <WorkspaceHeader overview={overview} />
        )}
        {controlRoom}
        {showRoutes && (
          <nav ref={routes} className="workspace-local-nav" aria-label={`${groupLabel} views`}>
            <WorkspaceNavigation items={workspaceRoutes[group]} value={tab} onChange={openConsoleApp} label={`${groupLabel} destinations`} />
          </nav>
        )}
        {opening && <AsciiLoader label={`Opening ${routeLabel}`} className="workspace-opening-notice" />}
        <section className="workspace-content" data-workspace-tab={displayedTab} aria-label={groupForRoute(displayedTab)} aria-busy={opening}><WorkbenchShell mode={displayedTab === "home" ? "home" : overview ? "overview" : "work"}>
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
            {displayedTab === "projects" && <ProjectsTab onViewChange={setProjectView} />}
            {displayedTab === "studio" && <CreativeTab />}
            {(displayedTab === "analytics" || displayedTab === "history" || displayedTab === "telemetry") && <OperationsTab view={displayedTab} />}
            {groupForRoute(displayedTab) === "monitor" && displayedTab !== "telemetry" && <MonitorTab view={displayedTab} />}
          </React.Suspense></MotionRegion>
        </WorkbenchShell>{controlRoomOverlay}</section>
        {controlRoomFooter}
      </div>
        {startupReveal && !reduced && <>
        <div className="shell-startup-mark" aria-hidden="true"><div className="shell-startup-mark-core"><img src="/friday-logo.svg" alt="" /></div></div>
        <button type="button" className="shell-startup-skip" onClick={() => setStartupReveal(false)}>Skip intro</button>
      </>}
    </main>
  )
}
