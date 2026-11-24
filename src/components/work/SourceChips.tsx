import { useMemo } from "react"
import { useDailyWork } from "@/lib/daily-work"
import { useProjects } from "@/lib/projects"
import { Button } from "@/components/ui/button"
import { Attachments } from "@/components/ui/attachments"
import { composerAttachmentItems } from "@/lib/composer-attachments"
import { openSavedSource } from "@/lib/work-navigation"

export function SourceChips() {
  const selectedSourceIds = useDailyWork(state => state.selectedSourceIds)
  const captures = useDailyWork(state => state.captures)
  const selectedTaskId = useDailyWork(state => state.selectedTaskId)
  const items = useProjects(state => state.items)
  const attachments = useMemo(() => composerAttachmentItems(selectedSourceIds, captures, items), [selectedSourceIds, captures, items])
  if (!selectedSourceIds.length && !selectedTaskId) return null
  return <div className="work-source-bar" aria-label="Sources for the next request"><Attachments items={attachments} onOpen={openSavedSource} openLabel={item => `Review source ${item.name}`} onRemove={id => useDailyWork.getState().selectSource(id, false)} removeLabel={item => `Remove source ${item.name}`} />{selectedTaskId && <div className="work-actions"><Button type="button" variant="outline" size="sm" aria-label="Remove task context" onClick={() => useDailyWork.setState({ selectedTaskId: undefined })}><span>Task: {items.find(record => record.id === selectedTaskId)?.title}</span><span aria-hidden="true">×</span></Button></div>}</div>
}
