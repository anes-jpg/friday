import type { Capture } from "@/lib/daily-work"
import { ProjectExplorer } from "@/components/workbench/ProjectExplorer"
import { Button } from "@/components/ui/button"
import { useWorkbench } from "@/lib/workbench"

interface InAppCodeStudioProps {
  projectId: string
  projectPath: string
  projectName: string
  onAskFriday?: (prompt: string, source?: Partial<Capture>) => void
}

/** The project Files view and global explorer share the same durable tabs. */
export function InAppCodeStudio({ projectId, projectPath, projectName }: InAppCodeStudioProps) {
  return <div className="wb-project-files"><ProjectExplorer projectId={projectId} /><section className="wb-panel-stack"><h3>{projectName} files</h3><p className="wb-path">{projectPath}</p><p>Open a file from the explorer to keep it beside your conversation. Each tab retains its own draft. Move a tab between panes or switch to a top-and-bottom split from the workspace toolbar.</p><Button variant="outline" onClick={() => useWorkbench.getState().configure({ dock: true, dockTab: "changes" })}>Review open drafts</Button></section></div>
}
