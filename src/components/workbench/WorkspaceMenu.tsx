import { Columns2, Maximize2, RotateCcw, Rows2, Save, PanelsTopLeft, ChevronDown } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useWorkbench } from "@/lib/workbench"

/** Adapted from Watermelon dropdown-menu-5: grouped file actions and shortcuts. */
export function WorkspaceMenu() {
  const layout = useWorkbench(s => s.layout)
  const hasSide = useWorkbench(s => s.documents.some(document => document.pane === "side"))
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><Button variant="ghost" size="sm" aria-label="Workspace layout menu"><PanelsTopLeft /><span>Layout</span><ChevronDown /></Button></DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="wb-layout-menu w-64 rounded-2xl p-1">
      <DropdownMenuGroup>
        <DropdownMenuItem onSelect={() => useWorkbench.getState().configure({ direction: "horizontal", maximized: "none" })}><Columns2 />Split side by side</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => useWorkbench.getState().configure({ direction: "vertical", maximized: "none" })}><Rows2 />Split top and bottom</DropdownMenuItem>
        <DropdownMenuItem disabled={!hasSide} onSelect={() => useWorkbench.getState().configure({ maximized: layout.maximized === "side" ? "none" : "side" })}><Maximize2 />{layout.maximized === "side" ? "Restore panes" : "Maximize split pane"}</DropdownMenuItem>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => useWorkbench.getState().reopen()}><RotateCcw />Reopen closed tab<DropdownMenuShortcut>Ctrl ⇧ T</DropdownMenuShortcut></DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => useWorkbench.getState().saveLayout()}><Save />Save layout</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => useWorkbench.getState().restoreLayout()}><RotateCcw />Restore layout</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
}
