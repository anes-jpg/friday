import { House, MessageSquareText, LayoutGrid, Radar, Library, Settings2, MicOff, Mic } from "lucide-react"
import { useFriday, type ConsoleTab } from "@/lib/store"
import { cn } from "@/lib/utils"
import { ContourCore } from "@/components/orb/ContourCore"
import { groupForRoute, workspaceRoutes, type WorkspaceGroup } from "./navigation"
import { WorkspaceNavigation } from "@/components/workbench/WorkspaceNavigation"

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
  const chooseGroup = (next: WorkspaceGroup) => {
    const remembered = sessionStorage.getItem(`friday-route-${next}`)
    onSelect(workspaceRoutes[next].find((route) => route.id === remembered)?.id ?? workspaceRoutes[next][0].id)
  }
  return (
    <nav aria-label="FRIDAY navigation" className="instrument-rail">
      <button type="button" className="rail-core" aria-label="Open Home" onClick={() => chooseGroup("home")}><ContourCore /></button>
      <WorkspaceNavigation className="rail-destinations" label="Destinations" value={group} onChange={chooseGroup}
        items={destinations.map(({ id, label, icon: Icon }) => ({ id, label, icon: <Icon size={20} aria-hidden="true" /> }))} />
      <div className="rail-utilities">
        <button type="button" aria-label={muted ? "Unmute microphone" : "Mute microphone"} aria-pressed={muted} title={muted ? "Microphone muted" : "Mute microphone"} className="rail-destination" onClick={() => useFriday.getState().toggleMic()}>
          {muted ? <MicOff size={18} /> : <Mic size={18} />}<span>{muted ? "Muted" : "Mic"}</span>
        </button>
        <button type="button" aria-label="Settings" aria-current={group === "settings" ? "page" : undefined} className={cn("rail-destination", group === "settings" && "is-selected")} onClick={() => onSelect("settings")}><Settings2 size={19} /><span>Settings</span></button>
      </div>
    </nav>
  )
}
