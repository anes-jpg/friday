import { useDailyWork } from "@/lib/daily-work"
import { useProjects } from "@/lib/projects"
import { Button } from "@/components/ui/button"

export function SourceChips() {
  const { selectedSourceIds, captures, selectedTaskId } = useDailyWork()
  const items = useProjects(state => state.items)
  if (!selectedSourceIds.length && !selectedTaskId) return null
  return <div className="work-source-bar" aria-label="Sources for the next request"><div className="work-actions">{selectedSourceIds.map(id => {
    const title = captures.find(record => record.id === id)?.title || items.find(record => record.id === id)?.title || "Missing source"
    return <Button type="button" key={id} variant="outline" size="sm" onClick={() => useDailyWork.getState().selectSource(id, false)} aria-label={`Remove source ${title}`} title={title}><span>{title}</span><span aria-hidden="true">×</span></Button>
  })}{selectedTaskId && <Button type="button" variant="outline" size="sm" aria-label="Remove task context" onClick={() => useDailyWork.setState({ selectedTaskId: undefined })}><span>Task: {items.find(record => record.id === selectedTaskId)?.title}</span><span aria-hidden="true">×</span></Button>}</div></div>
}
