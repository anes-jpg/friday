import { House, MessageSquareText, LayoutGrid, Radar, Library, Settings2, MicOff, Mic } from "lucide-react"
import { useFriday, type ConsoleTab } from "@/lib/store"
import { cn } from "@/lib/utils"
import { groupForRoute, workspaceRoutes, type WorkspaceGroup } from "./navigation"
import { RailHint, WorkspaceNavigation } from "@/components/workbench/WorkspaceNavigation"
import { TooltipProvider } from "@/components/ui/tooltip"

export type ConsoleRoute = ConsoleTab
const destinations = [
  { id: "home", label: "Home", icon: House },
  { id: "talk", label: "Talk", icon: MessageSquareText },
  { id: "work", label: "Apps", icon: LayoutGrid },
  { id: "monitor", label: "Monitor", icon: Radar },
  { id: "library", label: "Library", icon: Library },
] as const

export function Rail({ active, onSelect }: { active: ConsoleRoute; onSelect: (route: ConsoleRoute) => void }) {
  const group = groupForRoute(active)
  const muted = useFriday((s) => s.micMuted)
  const micAction = muted ? "Unmute microphone" : "Mute microphone"
  const chooseGroup = (next: WorkspaceGroup) => {
    const remembered = sessionStorage.getItem(`friday-route-${next}`)
    onSelect(workspaceRoutes[next].find((route) => route.id === remembered)?.id ?? workspaceRoutes[next][0].id)
  }
  return (
    <TooltipProvider delayDuration={240}><nav aria-label="FRIDAY navigation" className="instrument-rail">
      <RailHint label="Open Home"><button type="button" className="rail-core" aria-label="Open Home" onClick={() => chooseGroup("home")}><img src="/friday-logo.svg" alt="" draggable={false} /></button></RailHint>
      <WorkspaceNavigation iconOnly className="rail-destinations" label="Destinations" value={group} onChange={chooseGroup}
        items={destinations.map(({ id, label, icon: Icon }) => ({ id, label, icon: <Icon size={21} strokeWidth={1.75} aria-hidden="true" /> }))} />
      <div className="rail-utilities">
        <RailHint label={micAction}><button type="button" aria-label={micAction} aria-pressed={muted} className="rail-destination" onClick={() => useFriday.getState().toggleMic()}>
          {muted ? <MicOff aria-hidden="true" /> : <Mic aria-hidden="true" />}
        </button></RailHint>
        <RailHint label="Settings"><button type="button" aria-label="Settings" aria-current={group === "settings" ? "page" : undefined} className={cn("rail-destination", group === "settings" && "is-selected")} onClick={() => onSelect("settings")}><Settings2 aria-hidden="true" /></button></RailHint>
      </div>
    </nav></TooltipProvider>
  )
}
