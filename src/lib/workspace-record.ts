import { useProjects, type ProjectItem } from "./projects"
import { durableWorkspaceWrite, nativeSave } from "./workspace-native"
import { isDesktop } from "./ipc"

export function recordFingerprint(item: ProjectItem): string {
  return JSON.stringify([item.id, item.projectId, item.type, item.title, item.description ?? "", item.status, item.priority ?? null, item.dueDate ?? null, item.tag ?? null, item.sourceIds ?? [], item.sourceLinks ?? []])
}

/** Compare inside the shared write queue; an old editor may never replace a newer record. */
export async function saveWorkspaceRecord(item: ProjectItem, original?: ProjectItem, validateBeforeWrite?: () => void): Promise<ProjectItem> {
  if (new TextEncoder().encode(JSON.stringify(item)).byteLength > 900_000) throw new Error("This record is too large. Shorten the text or attach smaller evidence.")
  const candidate = structuredClone(item)
  const expected = original ? recordFingerprint(original) : undefined
  await durableWorkspaceWrite(async () => {
    const state = useProjects.getState()
    if (!state.ready || state.loadError) throw new Error(state.loadError || "Wait for the workspace to open.")
    if (!state.projects.some(project => project.id === candidate.projectId)) throw new Error("The originating project was removed.")
    const current = state.items.find(record => record.id === candidate.id)
    if (expected ? !current || recordFingerprint(current) !== expected : Boolean(current)) throw new Error("This record changed elsewhere. Reopen its saved version before replacing it.")
    if (original && (original.projectId !== candidate.projectId || original.tag !== candidate.tag || original.id !== candidate.id)) throw new Error("This record belongs to a different workspace.")
    validateBeforeWrite?.()
    if (isDesktop) {
      await nativeSave("item", candidate)
      const latest = useProjects.getState(), live = latest.items.find(record => record.id === candidate.id)
      if (!latest.projects.some(project => project.id === candidate.projectId) || (expected ? !live || recordFingerprint(live) !== expected : Boolean(live))) throw new Error("The workspace changed during saving. Reopen the saved record.")
      useProjects.setState({ items: [...latest.items.filter(record => record.id !== candidate.id), candidate] })
    } else state.saveItem(candidate)
  })
  return candidate
}
