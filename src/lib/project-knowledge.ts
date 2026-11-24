import { z } from "zod"
import { invokeCommand, isDesktop } from "./ipc"
import { newCapture, useDailyWork, type Capture } from "./daily-work"
import { useProjects, type ProjectItem, type WorkspaceProject } from "./projects"
import { documentKind, useWorkbench } from "./workbench"
import { captureAttachmentOwner } from "./workbench-files"

const safeSourceUrl = z.string().refine(value => {
  try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password }
  catch { return false }
})
const evidenceSchema = z.object({
  sourceId: z.string().min(1).max(4000), kind: z.enum(["file", "note", "capture"]), title: z.string().max(4000),
  path: z.string().nullable(), url: safeSourceUrl.nullable().catch(null), line: z.number().int().positive(),
  excerpt: z.string().max(4000), score: z.number().int().nonnegative(),
})
export type KnowledgeEvidence = z.infer<typeof evidenceSchema>
const responseSchema = z.object({
  requestId: z.string(), projectId: z.string(), root: z.string(), results: z.array(evidenceSchema).max(40),
  filesScanned: z.number().int().nonnegative(), sourcesScanned: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(), truncated: z.boolean(),
})
export type KnowledgeResponse = z.infer<typeof responseSchema>
export interface KnowledgeOwner { projectId: string; root: string }
export function knowledgeOwner(project: WorkspaceProject): KnowledgeOwner { return { projectId: project.id, root: project.rootPath || "" } }

export function knowledgeTerms(query: string): string[] {
  if (new TextEncoder().encode(query).length > 512) throw new Error("Keep the search under 512 bytes")
  const terms = [...new Set(query.toLowerCase().split(/[^\p{L}\p{N}_]+/u).filter(term => [...term].length >= 2))].slice(0, 16)
  if (!terms.length) throw new Error("Enter at least two letters or digits to search")
  return terms
}

function excerpt(title: string, text: string, terms: string[]) {
  const lowerTitle = title.toLowerCase(), lowerText = text.toLowerCase()
  const matches = terms.filter(term => lowerTitle.includes(term) || lowerText.includes(term)).length
  if (!matches) return undefined
  const lines = text.split(/\r?\n/)
  let bestLine = 0, bestScore = -1
  lines.forEach((line, index) => {
    const hits = terms.filter(term => line.toLowerCase().includes(term)).length
    if (hits > bestScore) { bestScore = hits; bestLine = index }
  })
  const start = Math.max(0, bestLine - 1)
  return { line: start + 1, excerpt: [...lines.slice(start, start + 4).join("\n")].slice(0, 800).join(""), score: matches * 100 + terms.filter(term => lowerTitle.includes(term)).length * 20 + (matches === terms.length ? 100 : 0) }
}

/** Browser search uses saved sources only; disk access is always native. */
export function searchSavedKnowledge(owner: KnowledgeOwner, query: string, items: ProjectItem[], captures: Capture[], requestId: string): KnowledgeResponse {
  const terms = knowledgeTerms(query)
  const sources = [
    ...items.filter(item => item.projectId === owner.projectId && item.type === "note").map(item => ({ sourceId: `note:${item.id}`, kind: "note" as const, title: item.title, text: item.description || "", url: null })),
    ...captures.filter(capture => capture.projectId === owner.projectId).map(capture => ({ sourceId: `capture:${capture.id}`, kind: "capture" as const, title: capture.title, text: capture.text, url: capture.url || null })),
  ]
  const results: KnowledgeEvidence[] = []
  let sourcesScanned = 0, bytes = 0
  for (const source of sources) {
    bytes += new TextEncoder().encode(source.text).length
    if (sourcesScanned >= 2000 || bytes > 20 * 1024 * 1024) break
    sourcesScanned++
    const match = excerpt(source.title, source.text, terms)
    if (match) results.push({ sourceId: source.sourceId, kind: source.kind, title: source.title, url: source.url, path: null, ...match })
  }
  results.sort((a, b) => b.score - a.score || a.sourceId.localeCompare(b.sourceId))
  return responseSchema.parse({ requestId, projectId: owner.projectId, root: owner.root, results: results.slice(0, 40), filesScanned: 0, sourcesScanned, skipped: 0, truncated: sourcesScanned < sources.length })
}

function assertOwner(owner: KnowledgeOwner) {
  const project = useProjects.getState().projects.find(project => project.id === owner.projectId)
  if (!project || (project.rootPath || "") !== owner.root) throw new Error("The project folder changed or the project was removed. Search again.")
}

export async function searchProjectKnowledge(owner: KnowledgeOwner, query: string, requestId: string, includeFiles: boolean): Promise<KnowledgeResponse> {
  knowledgeTerms(query)
  assertOwner(owner)
  const response = isDesktop
    ? responseSchema.parse(await invokeCommand("project_knowledge_search", { projectId: owner.projectId, expectedRoot: owner.root, query, requestId, includeFiles }))
    : searchSavedKnowledge(owner, query, useProjects.getState().items, useDailyWork.getState().captures, requestId)
  assertOwner(owner)
  if (response.projectId !== owner.projectId || response.root !== owner.root || response.requestId !== requestId) throw new Error("The knowledge result belongs to a different search")
  return response
}

export async function cancelKnowledgeSearch(requestId: string) {
  if (isDesktop) await invokeCommand("project_knowledge_cancel", { requestId })
}

export function evidenceCitation(result: KnowledgeEvidence): string {
  return result.kind === "file" ? `${result.path || result.title}:${result.line}` : `${result.kind === "note" ? "Note" : "Source"}: ${result.title} (${result.sourceId})`
}

export async function attachKnowledgeEvidence(owner: KnowledgeOwner, result: KnowledgeEvidence) {
  assertOwner(owner)
  const conversation = captureAttachmentOwner()
  const capture = newCapture({
    projectId: owner.projectId, title: `Evidence · ${result.title}`,
    sourceKind: result.url ? "url" : "idea", url: result.url || undefined, inbox: false,
    text: `Source: ${evidenceCitation(result)}\nExcerpt captured: ${new Date().toISOString()}\n\n${result.excerpt}`,
  })
  await useDailyWork.getState().saveCapture(capture)
  assertOwner(owner)
  if (useProjects.getState().activeId === owner.projectId && captureAttachmentOwner().threadId === conversation.threadId) {
    useDailyWork.setState({ contextProjectId: owner.projectId })
    useDailyWork.getState().selectSource(capture.id, true)
    useWorkbench.getState().configure({ dock: true, dockTab: "context" })
  }
  return capture
}

export async function openKnowledgeEvidence(owner: KnowledgeOwner, result: KnowledgeEvidence) {
  assertOwner(owner)
  let content = result.excerpt, path: string | undefined
  if (result.kind === "file") {
    if (!isDesktop || !result.path) throw new Error("Open project files in the Windows app")
    const source = z.object({ path: z.string(), content: z.string().max(256 * 1024) }).parse(await invokeCommand("project_knowledge_read", { projectId: owner.projectId, expectedRoot: owner.root, path: result.path }))
    content = source.content; path = source.path
  } else if (result.kind === "note") {
    const note = useProjects.getState().items.find(item => `note:${item.id}` === result.sourceId && item.projectId === owner.projectId)
    if (!note) throw new Error("This note was removed. Search again.")
    content = `${note.title}\n\n${note.description || ""}`
  } else {
    const capture = useDailyWork.getState().captures.find(capture => `capture:${capture.id}` === result.sourceId && capture.projectId === owner.projectId)
    if (!capture) throw new Error("This saved source was removed. Search again.")
    content = `${capture.title}\n${capture.url || ""}\n\n${capture.text}`
  }
  assertOwner(owner)
  if (useProjects.getState().activeId !== owner.projectId) return
  // Evidence is a read-only snapshot: a later search can reopen current source text.
  useWorkbench.getState().open({ id: `knowledge:${owner.projectId}:${crypto.randomUUID()}`, projectId: owner.projectId, title: result.title, path, content, kind: documentKind(result.title), pane: "side", readOnly: true })
}
