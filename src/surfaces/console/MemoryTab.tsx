import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { Boxes, FileText, Folder, Globe2, List, Pencil, Pin, Plus, RefreshCw, Search, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { WorkMemoryGraph } from "@/components/memory/WorkMemoryGraph"
import { WorkContextInspector } from "@/components/memory/WorkContextInspector"
import { useFriday } from "@/lib/store"
import { useProjects } from "@/lib/projects"
import { useDailyWork } from "@/lib/daily-work"
import { useWorkbench } from "@/lib/workbench"
import { getWorkMemorySnapshot, openWorkMemoryNode, workMemoryKindLabels } from "@/lib/work-context"
import { sameWorkContextScope, workMemoryKinds, type WorkContextRequest, type WorkContextScope, type WorkMemoryKind, type WorkMemorySnapshot } from "@/lib/work-context-contract"
import { isDesktop } from "@/lib/ipc"
import type { Fact } from "@/lib/types"
import { cn } from "@/lib/utils"
import "@/styles/work-memory.css"

export function MemoryTab() {
  const facts = useFriday(state => state.facts), threads = useFriday(state => state.threads), automations = useFriday(state => state.automations)
  const projects = useProjects(state => state.projects), items = useProjects(state => state.items)
  const captures = useDailyWork(state => state.captures), routines = useDailyWork(state => state.routines), resumes = useDailyWork(state => state.resumes)
  const documents = useWorkbench(state => state.documents)
  const [scopeChoice, setScopeChoice] = useState("all"), [query, setQuery] = useState(""), [kind, setKind] = useState<WorkMemoryKind | "all">("all")
  const [selectedId, setSelectedId] = useState<string | null>(null), [view, setView] = useState<"list" | "graph">("graph")
  const [snapshot, setSnapshot] = useState<WorkMemorySnapshot | null>(null), [loading, setLoading] = useState(true), [refresh, setRefresh] = useState(0)
  const [error, setError] = useState<string | null>(null), [indexError, setIndexError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false), [deleting, setDeleting] = useState<Fact | null>(null), [busy, setBusy] = useState(false)
  const [subject, setSubject] = useState(""), [value, setValue] = useState(""), [editing, setEditing] = useState<Fact | null>(null)
  const projectId = scopeChoice.startsWith("folder:") ? scopeChoice.slice(7) : null
  const project = projects.find(value => value.id === projectId)
  const scope = useMemo<WorkContextScope>(() => ({ projectId, expectedProjectRoot: project?.rootPath || null }), [projectId, project?.rootPath])
  const scopeKey = JSON.stringify(scope), owner = useRef(scopeKey)
  owner.current = scopeKey
  const activeSnapshot = snapshot && sameWorkContextScope(snapshot.scope, scope) ? snapshot : null
  const request = useMemo<WorkContextRequest>(() => ({ scope, query: "", selectedNodeIds: [], threadId: null, harnessSessionId: null }), [scope])

  useEffect(() => {
    const select = (id: string) => { setScopeChoice("all"); setQuery(""); setKind("all"); setSelectedId(`memory:${id}`); sessionStorage.removeItem("friday-open-memory") }
    const pending = sessionStorage.getItem("friday-open-memory")
    if (pending) select(pending)
    const open = (event: Event) => { if (event instanceof CustomEvent && typeof event.detail === "string") select(event.detail) }
    window.addEventListener("friday:open-memory", open)
    return () => window.removeEventListener("friday:open-memory", open)
  }, [])
  useEffect(() => {
    if (!isDesktop) return
    let disposed = false
    void useFriday.getState().loadFactsFromBackend().catch((reason: unknown) => { if (!disposed) setError(String(reason)) })
    return () => { disposed = true }
  }, [])
  useEffect(() => {
    let disposed = false
    const captured = structuredClone(scope), capturedOwner = JSON.stringify(captured)
    setLoading(true); setIndexError(null)
    const timer = window.setTimeout(() => {
      void getWorkMemorySnapshot(captured).then(result => { if (!disposed && owner.current === capturedOwner) setSnapshot(result) })
        .catch((reason: unknown) => { if (!disposed && owner.current === capturedOwner) setIndexError(String(reason instanceof Error ? reason.message : reason)) })
        .finally(() => { if (!disposed && owner.current === capturedOwner) setLoading(false) })
    }, isDesktop ? 0 : 150)
    return () => { disposed = true; window.clearTimeout(timer) }
  // Native records refresh explicitly. Browser graphs follow records actually loaded here.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey, refresh, facts, isDesktop ? null : projects, isDesktop ? null : items, isDesktop ? null : captures, isDesktop ? null : routines, isDesktop ? null : resumes, isDesktop ? null : threads, isDesktop ? null : documents, isDesktop ? null : automations])
  const filtered = useMemo(() => {
    const terms = query.trim().toLowerCase()
    return (activeSnapshot?.nodes || []).filter(node => (scopeChoice !== "personal" || node.projectId === null) && (kind === "all" || node.kind === kind) && (!terms || `${node.title} ${node.excerpt} ${workMemoryKindLabels[node.kind]}`.toLowerCase().includes(terms)))
      .sort((left, right) => Number(right.coreMemory) - Number(left.coreMemory) || (right.updatedAt || 0) - (left.updatedAt || 0) || left.title.localeCompare(right.title))
  }, [activeSnapshot, scopeChoice, kind, query])
  const selected = filtered.find(node => node.id === selectedId) || filtered[0] || null
  const selectedFact = selected?.kind === "memory" ? facts.find(fact => fact.id === selected.recordId) : undefined
  const listPage = Math.max(0, Math.floor(filtered.findIndex(node => node.id === selected?.id) / 100)), listPages = Math.max(1, Math.ceil(filtered.length / 100))
  const selectNode = (id: string) => {
    if (!activeSnapshot?.nodes.some(node => node.id === id)) { setError("This record is not in the current work index. Refresh to check whether it is still available."); return }
    setQuery(""); setKind("all"); setSelectedId(id)
    if (scopeChoice === "personal" && activeSnapshot.nodes.find(node => node.id === id)?.projectId) setScopeChoice("all")
  }
  const openNode = async (id: string) => {
    const captured = activeSnapshot, capturedOwner = scopeKey
    const node = captured?.nodes.find(value => value.id === id)
    if (!captured || !node || !sameWorkContextScope(captured.scope, scope)) { setError("This record is no longer in the current work index. Refresh before opening its source."); return }
    setError(null)
    try {
      if (!await openWorkMemoryNode(node, captured) && owner.current === capturedOwner) setError("This saved record has no available source view here. Its content and provenance are retained in the inspector.")
    } catch (reason) { if (owner.current === capturedOwner) setError(reason instanceof Error ? reason.message : String(reason)) }
  }
  const reload = async () => {
    setError(null)
    try { if (isDesktop) await useFriday.getState().loadFactsFromBackend() }
    catch (reason) { setError(String(reason)) }
    finally { setRefresh(value => value + 1) }
  }
  const add = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(null)
    try {
      const fact = editing ? await useFriday.getState().updateFact(editing, subject, value, editing.pinned).then(() => editing) : await useFriday.getState().addFactToBackend(subject.trim(), value.trim())
      setScopeChoice("all"); setQuery(""); setKind("all"); setSelectedId(`memory:${fact.id}`)
      setSubject(""); setValue(""); setEditing(null); setAdding(false); setRefresh(value => value + 1)
    } catch (reason) { setError(String(reason)) }
    finally { setBusy(false) }
  }
  const remove = async () => {
    if (!deleting) return
    setBusy(true); setError(null)
    try { await useFriday.getState().deleteFact(deleting.id); setDeleting(null); setSelectedId(null); setRefresh(value => value + 1) }
    catch (reason) { setError(String(reason)) }
    finally { setBusy(false) }
  }
  const togglePin = async () => {
    if (!selectedFact) return
    setBusy(true); setError(null)
    try { await useFriday.getState().toggleFactPin(selectedFact.id); setRefresh(value => value + 1) }
    catch (reason) { setError(String(reason)) }
    finally { setBusy(false) }
  }
  return <section className="records-workspace memory-workspace work-memory-workspace">
    <header className="records-heading"><div><span className="instrument-label">Saved work, connected</span><h1 className="page-heading">Memory</h1><p>Explore your work and choose what FRIDAY brings into a request.</p></div><button type="button" className="primary-action" disabled={!isDesktop} onClick={() => { setError(null); setEditing(null); setSubject(""); setValue(""); setAdding(true) }}><Plus size={16} />Add memory</button></header>
    <div className="work-memory-toolbar">
      <label><span>Explore scope</span><select aria-label="Work memory scope" value={scopeChoice} onChange={event => { setScopeChoice(event.target.value); setSelectedId(null) }}><option value="all">All saved work</option><option value="personal">Personal work only</option>{projects.map(value => <option key={value.id} value={`folder:${value.id}`}>{value.name}</option>)}{projectId && !project && <option value={scopeChoice}>Unavailable folder</option>}</select></label>
      <label className="records-search"><Search size={16} /><input aria-label="Search saved work" placeholder="Find work, sources or decisions" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <label><span>Record type</span><select aria-label="Work memory record type" value={kind} onChange={event => setKind(event.target.value as WorkMemoryKind | "all")}><option value="all">Every type</option>{workMemoryKinds.map(value => <option key={value} value={value}>{workMemoryKindLabels[value]}</option>)}</select></label>
      <div className="records-view"><button type="button" aria-label="List view" aria-pressed={view === "list"} className={cn(view === "list" && "is-selected")} onClick={() => setView("list")}><List size={16} /></button><button type="button" aria-label="Graph view" aria-pressed={view === "graph"} className={cn(view === "graph" && "is-selected")} onClick={() => setView("graph")}><Globe2 size={16} /></button></div>
      <Button variant="ghost" size="sm" disabled={loading || busy} onClick={() => void reload()}><RefreshCw data-icon="inline-start" />{loading ? "Reading…" : "Refresh"}</Button>
    </div>
    <p className="work-memory-summary"><span><strong>{filtered.length.toLocaleString()}</strong> matching records{activeSnapshot?.truncated ? ` of ${activeSnapshot.knownNodeCount.toLocaleString()} known` : ""}</span><span><strong>{activeSnapshot?.edges.length.toLocaleString() || 0}</strong> saved connections</span><span>{projectId ? "Context rules belong to this folder." : "Context rules here apply to personal work only."}</span>{activeSnapshot && <span>{loading ? "Refreshing saved index…" : `Index captured ${new Date(activeSnapshot.capturedAt > 100_000_000_000 ? activeSnapshot.capturedAt : activeSnapshot.capturedAt * 1000).toLocaleTimeString()}`}</span>}</p>
    {error && !adding && !deleting && <p className="settings-notice is-error" role="alert">{error}</p>}
    {indexError && <p className="settings-notice is-error" role="alert">{activeSnapshot ? "This index may be out of date. " : "Work memory could not be read. "}{indexError}</p>}
    {Boolean(activeSnapshot?.warnings.length) && <details className="work-memory-notices"><summary>Source availability & scope notices · {activeSnapshot!.warnings.length}</summary><ul>{activeSnapshot!.warnings.slice(0, 30).map((warning, index) => <li key={`${index}:${warning}`}>{warning}</li>)}</ul>{activeSnapshot!.warnings.length > 30 && <p>Showing the first 30 notices. Context previews include their own source warnings.</p>}</details>}
    <div className="work-memory-layout">
      <div className="work-memory-stage" aria-busy={loading}>
        {!activeSnapshot && loading ? <div className="work-memory-loading" role="status"><Boxes size={24} /><strong>Reading saved work</strong><p>Building connections from your actual records.</p></div> : filtered.length === 0 ? <div className="work-memory-empty"><Boxes size={24} /><h2>{query || kind !== "all" ? "No matching records" : "Your work will connect here"}</h2><p>{query || kind !== "all" ? "Try another search or record type." : indexError ? "Refresh after resolving the index error." : "Save a task, source or memory, or work in a folder to begin."}</p></div> : view === "graph" ? <WorkMemoryGraph nodes={filtered} edges={activeSnapshot?.edges || []} selectedId={selected?.id} onSelect={setSelectedId} onOpen={id => void openNode(id)} /> : <>
          <div className="work-memory-list" role="list" aria-label="Saved work records">{filtered.slice(listPage * 100, (listPage + 1) * 100).map(node => <div role="listitem" key={node.id}><button type="button" className={cn("work-memory-row", selected?.id === node.id && "is-selected")} aria-pressed={selected?.id === node.id} onClick={() => setSelectedId(node.id)}>{node.kind === "project" ? <Folder size={16} /> : <FileText size={16} />}<span><strong>{node.title}</strong><p>{node.excerpt || "Saved metadata"}</p><small>{workMemoryKindLabels[node.kind]}{node.status ? ` · ${node.status}` : ""}{!node.available ? " · Unavailable for context" : ""}{node.coreMemory && <span className="work-memory-core-label"> · <Pin size={10} />Core memory</span>}</small></span></button></div>)}</div>
          {listPages > 1 && <footer className="work-memory-graph-footer"><span>100 records per page</span><div><button type="button" disabled={listPage === 0} onClick={() => setSelectedId(filtered[(listPage - 1) * 100].id)}>Previous</button><span>{listPage + 1} / {listPages}</span><button type="button" disabled={listPage + 1 >= listPages} onClick={() => setSelectedId(filtered[(listPage + 1) * 100].id)}>Next</button></div></footer>}
        </>}
      </div>
      <aside className="work-memory-inspector-pane" aria-label="Work record and context rules"><WorkContextInspector request={request} snapshot={activeSnapshot} selectedNode={selected} onInspectNode={selectNode} nodeActions={selectedFact && <div className="work-context-record-actions"><Button variant="outline" disabled={!isDesktop || busy} aria-pressed={selectedFact.pinned} onClick={() => void togglePin()}><Pin data-icon="inline-start" />{selectedFact.pinned ? "Unpin core" : "Pin to core"}</Button><Button variant="outline" disabled={!isDesktop || busy} onClick={() => { setEditing(selectedFact); setSubject(selectedFact.subject); setValue(selectedFact.value); setAdding(true); setError(null) }}><Pencil data-icon="inline-start" />Edit memory</Button><button type="button" disabled={!isDesktop || busy} onClick={() => { setError(null); setDeleting(selectedFact) }}><Trash2 size={14} />Delete memory</button></div>} /></aside>
    </div>
    {adding && <div className="monitor-modal" role="dialog" aria-modal="true" aria-labelledby="memory-add-title"><form onSubmit={event => void add(event)}><header><h2 id="memory-add-title" className="page-heading">{editing ? "Edit memory" : "Add memory"}</h2><button type="button" aria-label="Close" disabled={busy} onClick={() => setAdding(false)} autoFocus><X size={20} /></button></header><label className="settings-field">Subject<input required maxLength={160} value={subject} onChange={event => setSubject(event.target.value)} placeholder="Writing preferences" /></label><label className="settings-field">Remember<textarea aria-label="Remember" className="records-textarea" required maxLength={8000} rows={4} value={value} onChange={event => setValue(event.target.value)} placeholder="Use short paragraphs and plain language." /></label>{error && <p className="settings-notice is-error" role="alert">{error}</p>}<div className="records-modal-actions"><button type="button" className="quiet-action" disabled={busy} onClick={() => setAdding(false)}>Cancel</button><button type="submit" className="primary-action" disabled={busy || !subject.trim() || !value.trim()}>{busy ? "Saving…" : "Save memory"}</button></div></form></div>}
    {deleting && <div className="monitor-modal" role="dialog" aria-modal="true" aria-labelledby="memory-delete-title"><div className="records-dialog"><h2 id="memory-delete-title" className="page-heading">Delete this memory?</h2><p>{deleting.value}</p><p className="records-note">This removes the saved fact. It cannot be undone.</p>{error && <p className="settings-notice is-error" role="alert">{error}</p>}<div className="records-modal-actions"><button type="button" className="quiet-action" disabled={busy} onClick={() => setDeleting(null)} autoFocus>Keep memory</button><button type="button" className="primary-action" disabled={busy} onClick={() => void remove()}>{busy ? "Deleting…" : "Delete memory"}</button></div></div></div>}
  </section>
}
export default MemoryTab
