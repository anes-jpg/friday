import { useEffect, useRef, useState } from "react"
import { BookOpen, FileText, Link2, Search, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { IllosKnowledgeSources, type KnowledgeSource } from "@/components/ui/illos-knowledge-sources"
import { WorkspaceCard, WorkspaceCardContent, WorkspaceCardHeader } from "@/components/workbench/WorkspaceCard"
import { isDesktop } from "@/lib/ipc"
import { useProjects, type WorkspaceProject } from "@/lib/projects"
import { useDailyWork } from "@/lib/daily-work"
import { attachKnowledgeEvidence, cancelKnowledgeSearch, evidenceCitation, knowledgeOwner, openKnowledgeEvidence, searchProjectKnowledge, type KnowledgeEvidence, type KnowledgeResponse } from "@/lib/project-knowledge"
import "@/styles/project-knowledge.css"

/** Uses FRIDAY's Watermelon WorkspaceCard composition and existing form controls. */
export function ProjectKnowledge({ project }: { project: WorkspaceProject }) {
  const [query, setQuery] = useState("")
  const [includeFiles, setIncludeFiles] = useState(true)
  const [response, setResponse] = useState<KnowledgeResponse | null>(null)
  const [searchedQuery, setSearchedQuery] = useState("")
  const [pending, setPending] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [notice, setNotice] = useState("")
  const [actionId, setActionId] = useState<string | null>(null)
  const request = useRef<string | null>(null)
  const epoch = useRef(0)
  const sourcesReady = useDailyWork(state => state.ready)
  const sourceError = useDailyWork(state => state.error)
  const captures = useDailyWork(state => state.captures)
  const items = useProjects(state => state.items)
  const projectReady = useProjects(state => state.ready)
  const projectError = useProjects(state => state.loadError)
  const owner = knowledgeOwner(project)

  useEffect(() => {
    void useDailyWork.getState().hydrate()
    setResponse(null); setNotice(""); setPending(false); setRefreshing(false); setActionId(null)
    epoch.current++
    return () => {
      epoch.current++
      const id = request.current
      request.current = null
      if (id) void cancelKnowledgeSearch(id).catch(() => undefined)
    }
  }, [project.id, project.rootPath])

  const run = async () => {
    if (pending || refreshing) return
    const id = crypto.randomUUID(), version = epoch.current
    request.current = id
    setPending(true); setNotice(""); setResponse(null)
    try {
      const result = await searchProjectKnowledge(owner, query, id, isDesktop && includeFiles && Boolean(owner.root))
      if (request.current !== id || epoch.current !== version) return
      setResponse(result); setSearchedQuery(query.trim())
    } catch (error) {
      if (request.current === id && epoch.current === version) setNotice(error instanceof Error ? error.message : String(error))
    } finally {
      if (request.current === id && epoch.current === version) { request.current = null; setPending(false) }
    }
  }

  const cancel = () => {
    const id = request.current
    request.current = null; setPending(false); setNotice("Search cancelled.")
    if (id) void cancelKnowledgeSearch(id).catch(error => setNotice(String(error)))
  }

  const evidenceAction = async (evidence: KnowledgeEvidence, action: "open" | "attach") => {
    const version = epoch.current
    setActionId(evidence.sourceId); setNotice("")
    try {
      if (action === "open") await openKnowledgeEvidence(owner, evidence)
      else await attachKnowledgeEvidence(owner, evidence)
      if (epoch.current === version) setNotice(action === "open" ? "Source opened beside your work." : "Excerpt saved and selected in project context.")
    } catch (error) {
      if (epoch.current === version) setNotice(error instanceof Error ? error.message : String(error))
    } finally { if (epoch.current === version) setActionId(null) }
  }

  const refreshSources = async () => {
    if (refreshing || pending) return
    const version = epoch.current
    setRefreshing(true); setNotice("")
    try {
      await Promise.all([useDailyWork.getState().hydrate(true), useProjects.getState().hydrate(true)])
      if (epoch.current !== version) return
      const error = useDailyWork.getState().error || useProjects.getState().loadError
      if (error) throw new Error(error)
      setNotice("Saved project sources refreshed from this device.")
    } catch (error) {
      if (epoch.current === version) setNotice(error instanceof Error ? error.message : String(error))
    } finally { if (epoch.current === version) setRefreshing(false) }
  }
  const overview: KnowledgeSource[] = [
    { id: "captures", name: "Saved research", detail: "Links, business research and captures saved to this project.", kind: "web", status: sourceError ? "error" : sourcesReady ? "ready" : "unavailable", error: sourceError || undefined, documents: captures.filter(source => source.projectId === project.id).length, statusLabel: sourcesReady ? "Stored on this device" : "Opening saved sources…", actionLabel: "Search", disabled: !sourcesReady || Boolean(sourceError || projectError) || pending, busy: refreshing },
    { id: "notes", name: "Project notes", detail: "Decisions and notes saved in this workspace.", kind: "docs", status: projectError ? "error" : projectReady ? "ready" : "unavailable", error: projectError || undefined, documents: items.filter(item => item.projectId === project.id && item.type === "note").length, statusLabel: projectReady ? "Stored on this device" : "Opening project notes…", actionLabel: "Search", disabled: !projectReady || Boolean(sourceError || projectError) || pending, busy: refreshing },
    { id: "files", name: "Attached project folder", detail: isDesktop && owner.root ? owner.root : isDesktop ? "Attach a folder in project settings to search its text." : "Folder search is available in the Windows app.", kind: "drive", status: isDesktop && owner.root ? "ready" : "unavailable", statusLabel: response ? `${response.filesScanned} files searched in the last scan${response.truncated ? " · partial scan" : ""}` : "Files are read only when you search; no background indexing.", actionLabel: isDesktop && owner.root ? "Search files" : undefined, disabled: pending || Boolean(sourceError || projectError), busy: pending && includeFiles },
  ]
  const focusSearch = (source: KnowledgeSource) => {
    setIncludeFiles(source.id === "files")
    document.getElementById("project-knowledge-query")?.focus()
  }

  return <section className="project-knowledge" aria-label="Project knowledge">
    <header className="knowledge-heading"><div><span className="instrument-label">Project evidence</span><h3>Knowledge</h3><p>Find decisions, saved research and matching project text. Open the source or add an excerpt to FRIDAY’s context.</p></div><BookOpen aria-hidden="true" size={24} /></header>
    <IllosKnowledgeSources sources={overview} refreshing={refreshing} onRefresh={isDesktop ? () => void refreshSources() : undefined} onSourceAction={focusSearch} />
    <form className="knowledge-search" onSubmit={event => { event.preventDefault(); void run() }}>
      <label htmlFor="project-knowledge-query">Search this project</label>
      <div className="knowledge-search-row"><Input id="project-knowledge-query" value={query} maxLength={512} onChange={event => setQuery(event.target.value)} placeholder="A client name, decision or phrase…" disabled={pending || refreshing} /><Button type="submit" variant="outline" disabled={pending || refreshing || !sourcesReady || Boolean(sourceError || projectError)}><Search aria-hidden="true" />{pending ? "Searching…" : "Search"}</Button>{pending && <Button type="button" variant="ghost" onClick={cancel}><X aria-hidden="true" />Cancel</Button>}</div>
      {isDesktop && owner.root ? <label className="knowledge-scope"><input type="checkbox" checked={includeFiles} disabled={pending} onChange={event => setIncludeFiles(event.target.checked)} />Include text files in the attached folder</label> : <p className="knowledge-scope">{isDesktop ? "Saved notes and research are searchable. Attach a folder in project settings to include files." : "This browser preview searches saved notes and research. Folder search requires the Windows app."}</p>}
      <p className="knowledge-limits">Local keyword search · up to 40 matches · file reads limited to 256 KB each. Hidden, credential, dependency and generated folders are excluded.</p>
    </form>
    {(notice || sourceError || projectError) && <p className="knowledge-notice" role="status">{notice || sourceError || projectError}</p>}
    {response && <div className="knowledge-results" aria-live="polite">
      <p className="knowledge-summary">{response.results.length} {response.results.length === 1 ? "match" : "matches"} for “{searchedQuery}” · {response.sourcesScanned} saved sources · {response.filesScanned} files searched{response.skipped ? ` · ${response.skipped} entries skipped` : ""}</p>
      {response.truncated && <p className="knowledge-notice">The scan reached its time, depth or size limit. These results cover part of the project; search a smaller attached folder for complete coverage.</p>}
      {!response.results.length && <WorkspaceCard><WorkspaceCardContent><h4>No matching source found</h4><p>Try a shorter phrase or a different keyword. Only sources saved to this project are included.</p></WorkspaceCardContent></WorkspaceCard>}
      {response.results.map(evidence => <WorkspaceCard key={evidence.sourceId} className="knowledge-result">
        <WorkspaceCardHeader><span className="knowledge-kind">{evidence.kind === "file" ? <FileText size={16} aria-hidden="true" /> : evidence.kind === "capture" ? <Link2 size={16} aria-hidden="true" /> : <BookOpen size={16} aria-hidden="true" />}{evidence.kind === "capture" ? "Saved research" : evidence.kind === "note" ? "Project note" : "Project file"}</span><h4>{evidence.title}</h4><p className="knowledge-citation">{evidenceCitation(evidence)}</p></WorkspaceCardHeader>
        <WorkspaceCardContent><pre>{evidence.excerpt || "The title matches this search; the source has no text."}</pre>{evidence.url && <a className="knowledge-url" href={evidence.url} target="_blank" rel="noreferrer">{evidence.url}</a>}<div className="knowledge-actions"><Button type="button" size="sm" variant="outline" disabled={actionId !== null} onClick={() => void evidenceAction(evidence, "open")}>Open source</Button><Button type="button" size="sm" variant="ghost" disabled={actionId !== null} onClick={() => void evidenceAction(evidence, "attach")}>{actionId === evidence.sourceId ? "Working…" : "Add excerpt to context"}</Button></div></WorkspaceCardContent>
      </WorkspaceCard>)}
    </div>}
  </section>
}
