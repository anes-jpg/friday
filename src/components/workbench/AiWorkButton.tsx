import { PanelRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useWorkbench } from "@/lib/workbench"
import { useFriday } from "@/lib/store"
import { openConsoleApp } from "@/lib/work-navigation"
import { WorkspaceSnapshots } from "./WorkspaceSnapshots"

export function AiWorkButton({ overview = false }: { overview?: boolean } = {}) {
  const open = useWorkbench(state => state.layout.dock)
  const home = useFriday(state => state.tab === "home")
  return <><WorkspaceSnapshots /><Button type="button" variant="ghost" size="sm" className="workspace-ai-work" aria-label="AI work" title="AI work" aria-pressed={open && !home && !overview} onDoubleClick={event => event.stopPropagation()} onClick={() => {
    if (home || overview) {
      openConsoleApp("chat")
      useWorkbench.getState().configure({ dock: true, dockTab: "activity" })
    } else useWorkbench.getState().configure({ dock: !open })
  }}>
    <PanelRight aria-hidden="true" /><span>AI work</span>
  </Button></>
}
