import { useEffect, useRef, useState } from "react"
import { AppWindow, ArrowUpRight, Cable, Download, Folder, Grid2X2, Layers, List, Puzzle, RefreshCw, Sparkles, Plus, Search } from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { WorkspaceNavigation, useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation"
import { McpSection, type McpManageRequest } from "@/components/extensions/McpSection"
import { AppsSection } from "@/components/extensions/AppsSection"
import { PluginCommandsEditor, pluginCommandDraftError } from "@/components/extensions/PluginCommandsEditor"
import { ExtensionSurfaceEditor } from "@/components/extensions/ExtensionSurfaceEditor"
import { LibraryFavorite } from "@/components/extensions/LibraryFavorite"
import { MarketplaceArtwork } from "@/components/extensions/MarketplaceArtwork"
import { hasLibraryUpdate, libraryFavoriteKey, libraryNameCompare, matchesLibraryConnection, useLibraryView, type LibraryStatus } from "@/lib/library-view"
import { useMcp } from "@/lib/mcp"
import "@/styles/marketplace.css"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription } from "@/components/ui/empty"
import { useExtensions, parseExtension, parseCatalog, extensionSchema, type ExtensionPackage } from "@/lib/extensions"
import { extensionCatalog } from "@/lib/extension-catalog"
import { useWorkbench } from "@/lib/workbench"
import { useProjects } from "@/lib/projects"
import { useFriday } from "@/lib/store"
import { invokeCommand, isDesktop } from "@/lib/ipc"
import { requestFileAction } from "@/lib/workbench-files"

type LibraryFilter = "all" | "skill" | "plugin" | "mcp" | "apps"
const libraryStatuses = [['all','All items'],['installed','Installed'],['active','Active'],['pending','Pending setup'],['favorites','Favorites'],['updates','Updates']] as const

export function SkillsTab() {
  const { packages, ready, busy, error } = useExtensions()
  const selectedSkills = useWorkbench(s => s.selectedSkills)
  const projects = useProjects(state => state.projects)
  const activeId = useProjects(state => state.activeId)
  const workspacesReady = useProjects(state => state.ready)
  const activeProject = projects.find(project => project.id === activeId)
  const [view, setView] = useState("marketplace")
  const { status, sort, layout, favorites, storageError } = useLibraryView()
  const changeView = (next: string) => { setView(next); useLibraryView.getState().setStatus("all") }
  const changeStatus = (next: LibraryStatus) => { useLibraryView.getState().setStatus(next); if (next !== "all") setView("installed") }
  const [filter, setFilter] = useState<LibraryFilter>("all")
  const [query, setQuery] = useState("")
  const [source, setSource] = useState("")
  const [notice, setNotice] = useState("")
  const [loading, setLoading] = useState(false)
  const [catalog, setCatalog] = useState(extensionCatalog)
  const [preview, setPreview] = useState<ExtensionPackage | null>(null)
  const [editing, setEditing] = useState(false)
  const [commandError, setCommandError] = useState("")
  const [removing, setRemoving] = useState<ExtensionPackage | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [addMcp, setAddMcp] = useState(0)
  const [manageConnection, setManageConnection] = useState<McpManageRequest | null>(null)
  const mcpServers = useMcp(s => s.servers)
  const { reduced, transition } = useWorkspaceMotion()
  const fileInput = useRef<HTMLInputElement>(null)
  useEffect(() => { void useExtensions.getState().hydrate() }, [])
  useEffect(() => {
    useFriday.setState({ skills: packages.map(p => ({ id: p.id, name: p.name, description: p.description, version: p.version, enabled: p.enabled, permissions: [...new Set(p.commands.map(c => c.tool))], triggers: [], installed_at: "" })) })
  }, [packages])
  const report = async (action: () => Promise<void>) => { setNotice(""); try { await action() } catch (failure) { setNotice(String(failure)) } }
  const loadSource = async (asCatalog = false, savedSource = source) => {
    setLoading(true); setNotice("")
    try {
      if (!isDesktop) throw new Error("Repository and folder imports require Windows. Choose a local manifest or SKILL.md file in this preview.")
      const text = await invokeCommand<string>("extension_read_source", { source: savedSource.trim() })
      if (asCatalog) { setCatalog([...extensionCatalog, ...parseCatalog(text, savedSource).filter(p => !extensionCatalog.some(b => b.id === p.id))]); changeView("marketplace") }
      else { setCommandError(""); setPreview(parseExtension(text, savedSource)); setEditing(false) }
      setImportOpen(false)
    } catch (failure) { setNotice(String(failure)) }
    finally { setLoading(false) }
  }
  const install = async () => {
    if (!preview || (preview.kind === "plugin" && commandError)) return
    await report(async () => {
      const parsed = extensionSchema.parse({ ...preview, enabled: false })
      await useExtensions.getState().save([...packages.filter(p => p.id !== parsed.id), parsed])
      useWorkbench.getState().selectSkill(parsed.id, false)
      setPreview(null); changeView("installed"); setNotice(`${parsed.name} saved. Enable it when you are ready to use it.`)
    })
  }
  const candidates = status === "favorites" ? [...packages, ...catalog.filter(p => !packages.some(saved => saved.id === p.id))] : view === "installed" || status !== "all" ? packages : [...catalog, ...packages.filter(saved => !catalog.some(entry => entry.id === saved.id))]
  const updateFor = (p: ExtensionPackage) => catalog.find(candidate => hasLibraryUpdate(p, candidate))
  const searchablePackages = candidates.filter(p => {
    if (!`${p.name} ${p.description} ${p.source}`.toLowerCase().includes(query.trim().toLowerCase())) return false
    if (status === "active") return p.enabled
    if (status === "pending") return !p.enabled
    if (status === "favorites") return favorites.includes(libraryFavoriteKey("extension", p.id))
    if (status === "updates") return Boolean(updateFor(p))
    return true
  }).sort((left, right) => libraryNameCompare(sort)(left.name, right.name))
  const rows = searchablePackages.filter(p => filter === "all" || p.kind === filter)
  const overviewMode = filter === "all" && status === "all" && !query.trim()
  const packageKinds: ReadonlyArray<"skill" | "plugin"> = filter === "all" ? ["plugin", "skill"] : filter === "skill" || filter === "plugin" ? [filter] : []
  const packageGroups = packageKinds.map(kind => {
    const items = rows.filter(item => item.kind === kind)
    return {
      kind,
      label: kind === "skill" ? "Skills" : "Plugins",
      totalItems: items.length,
      items: overviewMode ? items.slice(0, 3) : items,
    }
  })
  const openPackageEditor = (kind: "skill" | "plugin") => {
    setCommandError("")
    setPreview({ id:`${kind}-${Date.now()}`, name:kind === "plugin" ? "My plugin" : "My skill", kind, version:"1.0.0", description:"", instructions:"", source:"Created in FRIDAY", enabled:false, commands:[], surfaces:[] })
    setEditing(true)
  }
  const categoryCount = (id: LibraryFilter) => {
    if (id === "skill" || id === "plugin") return searchablePackages.filter(item => item.kind === id).length
    if (id === "mcp") return mcpServers.filter(server => matchesLibraryConnection(server, status, favorites)).length
    return null
  }
  const categories = [
    { id: "all", label: "All items", icon: <Layers size={16} /> },
    { id: "skill", label: "Skills", icon: <Sparkles size={16} /> },
    { id: "plugin", label: "Plugins", icon: <Puzzle size={16} /> },
    { id: "mcp", label: "MCPs", icon: <Cable size={16} /> },
    { id: "apps", label: "Windows apps", icon: <AppWindow size={16} /> },
  ] as const
  const categoryControls = categories.map(item => {
    const count = categoryCount(item.id)
    const countDescription = count === null ? "" : item.id === "mcp" ? `${count} saved connections` : `${count} ${item.label.toLowerCase()} in this view`
    return <button key={item.id} type="button" aria-pressed={filter === item.id} aria-label={count === null ? item.label : `${item.label}, ${countDescription}`} onClick={() => setFilter(item.id)}>
      <span className="market-category-icon" aria-hidden="true">{item.icon}</span><span className="market-category-label">{item.label}</span>
      {count !== null && <span className={`market-category-count${item.id === "mcp" ? " market-category-count-saved" : ""}`} aria-hidden="true" title={countDescription}>{count}{item.id === "mcp" && <small>saved</small>}</span>}
    </button>
  })
  return <div className="extension-workspace marketplace-workspace" data-library-layout={layout} data-library-category={filter}>
    <div className="market-library-layout">
    <aside className="market-index" aria-label="Library index">
      <header><h1>Library</h1><p>Skills, plugins, MCP servers, and Windows apps.</p></header>
      <label className="market-search market-index-search"><Search size={17} aria-hidden="true"/><Input aria-label="Search library" placeholder="Search your library…" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <section className="market-index-views" aria-label="Library views">
        <WorkspaceNavigation label="Library view" value={view} onChange={changeView} items={[{id:"marketplace",label:"Marketplace"},{id:"installed",label:"Installed"}]} />
      </section>
      <section className="market-index-categories" aria-label="Library categories">
        <span className="instrument-label">LIBRARY</span>
        <nav className="market-categories market-index-category-list" aria-label="Filter library">{categoryControls}</nav>
      </section>
      <section className="market-index-workspaces" aria-label="Workspaces">
        <div className="market-index-section-heading"><span className="instrument-label">WORKSPACES</span>{projects.length > 0 && <span className="market-category-count" aria-label={`${projects.length} workspaces`}>{projects.length}</span>}</div>
        {projects.length > 0 ? <nav className="market-index-workspace-list" aria-label="Select workspace">{projects.map(project => {
          const selected = project.id === activeProject?.id
          return <button key={project.id} type="button" className="market-index-workspace-item" aria-pressed={selected} aria-current={selected ? "page" : undefined} disabled={!workspacesReady || selected} title={project.rootPath || `${project.kind} workspace`} onClick={() => void report(async () => { useProjects.getState().select(project.id) })}>
            <Folder size={16} aria-hidden="true" /><span><strong dir="auto">{project.name}</strong><small dir="auto">{project.rootPath || `${project.kind} workspace`}</small></span>{selected && <small className="market-index-active">Active</small>}
          </button>
        })}</nav> : <div className="market-index-context"><strong>{activeProject?.name || "Personal workspace"}</strong><small dir="auto" title={activeProject?.rootPath || undefined}>{activeProject?.rootPath || "Local skills and saved connections"}</small></div>}
      </section>
      <div className="market-index-actions" role="group" aria-label="Library controls">
        {filter === "skill" || filter === "plugin" ? <Button variant="ghost" size="sm" onClick={() => openPackageEditor(filter)}><Plus/>{filter === "plugin" ? "Create plugin" : "Create skill"}</Button> : null}
        <Button variant="ghost" size="sm" onClick={() => setImportOpen(true)}><Download />Import package</Button>
        <Button variant="ghost" size="sm" onClick={() => setAddMcp(n => n + 1)}><Plus />MCP server</Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => {void useExtensions.getState().hydrate(); void useMcp.getState().hydrate()}}><RefreshCw />Reload</Button>
      </div>
    </aside>
    <main className="market-library-content">
    <div className="market-display-toolbar">
      <div className="market-status-tabs" role="group" aria-label="Library status filters">{libraryStatuses.map(([id,label]) => <button key={id} type="button" aria-pressed={status === id} onClick={() => changeStatus(id)}>{label}</button>)}</div>
      <label className="market-select market-status-select">Status<select aria-label="Library status" value={status} onChange={event => changeStatus(event.target.value as LibraryStatus)}>{libraryStatuses.map(([id,label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      <label className="market-select market-sort-select"><span>Sort</span><select aria-label="Sort library names" value={sort} onChange={event => useLibraryView.getState().setSort(event.target.value === "desc" ? "desc" : "asc")}><option value="asc">A–Z</option><option value="desc">Z–A</option></select></label>
      <div role="group" aria-label="Library layout" className="market-layout-toggle"><Button type="button" size="icon" variant="ghost" aria-label="Grid view" aria-pressed={layout === "grid"} onClick={() => useLibraryView.getState().setLayout("grid")}><Grid2X2 size={16} /></Button><Button type="button" size="icon" variant="ghost" aria-label="List view" aria-pressed={layout === "list"} onClick={() => useLibraryView.getState().setLayout("list")}><List size={16} /></Button></div>
    </div>
    {status !== "all" && <p className="market-filter-summary" role="status">{status === "active" ? "Enabled instruction packages, connected or connecting servers, and open app windows." : status === "pending" ? "Disabled instruction packages and saved connections that are offline or need attention." : status === "favorites" ? "Your favorites on this device. Catalog favorites appear when their source is loaded." : status === "updates" ? "Newer numeric release versions found in the loaded package catalog from the same source. Imports can also be checked individually." : "Saved instruction packages, MCP connections and installed Windows apps."}<Button variant="ghost" size="sm" onClick={() => changeStatus("all")}>Clear status</Button></p>}
    {storageError && <p className="settings-notice" role="status">{storageError}</p>}
    <Dialog open={importOpen} onOpenChange={setImportOpen}><DialogContent className="market-dialog"><DialogHeader><DialogTitle>Bring your own abilities</DialogTitle><DialogDescription>Import SKILL.md instructions or a FRIDAY plugin manifest. Preview every package before installing.</DialogDescription></DialogHeader><section className="extension-import"><FieldGroup><Field><FieldLabel htmlFor="extension-source">Folder or repository</FieldLabel><Input id="extension-source" placeholder="Folder path or raw.githubusercontent.com URL" value={source} onChange={event => setSource(event.target.value)} /></Field></FieldGroup><div><Button variant="outline" disabled={loading || !source.trim()} onClick={() => void loadSource()}>{loading ? "Reading source…" : "Preview source"}</Button><Button variant="ghost" disabled={loading || !source.trim()} onClick={() => void loadSource(true)}>Load catalog</Button><Button variant="ghost" onClick={() => {fileInput.current?.click(); setImportOpen(false)}}><Download />Import file</Button></div><p>Plugins bundle instructions and reviewed commands. Imported packages stay disabled until you enable them.</p></section>{notice && <p role="status">{notice}</p>}</DialogContent></Dialog>
    <input type="file" accept=".md,.json" ref={fileInput} className="sr-only" aria-label="Import extension file" onChange={event => { const file = event.target.files?.[0]; if (file) void report(async () => { if (file.size > 1_000_000) throw new Error("Import supports files up to 1 MB."); const imported = parseExtension(await file.text(), `Imported file: ${file.name}`); setCommandError(pluginCommandDraftError(imported.commands)); setPreview(imported); setEditing(false) }); event.target.value = "" }} />
    {(notice || error) && <p className="settings-notice" role="status">{notice || error}</p>}
    {!ready && !error && <p role="status">Loading installed extensions…</p>}
    <McpSection view={view} query={query} visible={filter === "all" || filter === "mcp"} overviewPreview={overviewMode} onViewAll={() => setFilter("mcp")} addRequest={addMcp} manageRequest={manageConnection} onSaved={() => {changeView("installed"); setFilter("mcp"); setQuery("")}} onBrowse={() => {changeView("marketplace"); setFilter("mcp"); setQuery("")}} onClearSearch={() => {setQuery("");changeStatus("all")}}/>
    <AnimatePresence mode="wait" initial={false}><motion.div className="market-results" key={`${view}-${filter}`} initial={{opacity:0,y:reduced ? 0 : 8}} animate={{opacity:1,y:0}} exit={{opacity:0,y:reduced ? 0 : -4,transition}} transition={transition}>
      {packageGroups.map(group => <section className={`market-group${overviewMode ? " market-overview-group" : ""}`} key={group.kind} aria-label={`${group.label} catalog`}>
        <div className="market-section-heading"><div><h2>{group.label}<span>{overviewMode && group.items.length < group.totalItems ? `${group.items.length} of ${group.totalItems}` : group.totalItems}</span></h2></div></div>
        <div className="market-grid market-package-grid" data-has-leading-row={group.items.length >= 3}><button type="button" className="market-group-action" onClick={() => filter === group.kind ? setImportOpen(true) : setFilter(group.kind)}><span className="market-group-action-icon" aria-hidden="true">{filter === group.kind ? <Plus size={18}/> : group.kind === "skill" ? <Sparkles size={18}/> : <Puzzle size={18}/>}</span><strong>{filter === group.kind ? `Import ${group.kind}` : `Browse ${group.label.toLowerCase()}`}</strong><span>{filter === group.kind ? "Review an instruction package before adding it." : `Open the full ${group.label.toLowerCase()} catalog.`}</span><ArrowUpRight size={16} aria-hidden="true"/></button><AnimatePresence initial={false}>{group.items.map(p => {
          const installed = packages.find(item => item.id === p.id)
          const update = installed ? updateFor(installed) : undefined
          const previewPackage = status === "updates" && update ? update : p
          return <motion.article key={p.id} className="market-card market-package-card" initial={{ opacity: reduced ? 1 : 0, y: reduced ? 0 : 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: reduced ? 1 : 0, y: reduced ? 0 : -4 }} transition={transition}><MarketplaceArtwork id={p.id} name={p.name} label={p.kind === "plugin" ? "FRIDAY plugin" : "FRIDAY skill"}>{p.kind === "plugin" ? <Puzzle size={22} /> : <Sparkles size={22} />}</MarketplaceArtwork><div className="market-card-top"><span className="market-kind">{installed && (view === "installed" || status !== "all") ? installed.enabled ? "Enabled" : "Disabled" : installed ? "Installed" : p.kind}</span><LibraryFavorite itemKey={libraryFavoriteKey("extension", p.id)} name={p.name} /></div><h3>{p.name}</h3><p>{p.description}</p><div className="market-card-footer"><span className="market-card-detail" title={`${p.source} · ${p.commands.length ? `${p.commands.length} reviewed commands` : "Instruction skill"}`}>v{p.version}{update ? ` → ${update.version} available` : p.commands.length ? ` · ${p.commands.length} commands` : " · Instructions"}</span><Button variant="outline" size="sm" onClick={() => { setCommandError(pluginCommandDraftError(previewPackage.commands)); setPreview(previewPackage); setEditing(false) }}>{status === "updates" && update ? "Review update" : installed && view === "installed" ? "Details & edit" : installed ? "Review package" : "Preview install"}<ArrowUpRight size={14}/></Button>
            {installed && view === "installed" && <><Button variant="ghost" size="sm" disabled={busy} onClick={() => void report(async () => { await useExtensions.getState().save(packages.map(item => item.id === installed.id ? { ...item, enabled: !installed.enabled } : item)); if (installed.enabled) useWorkbench.getState().selectSkill(installed.id, false) })}>{installed.enabled ? "Disable" : "Enable"}</Button><Button variant="ghost" size="sm" disabled={!installed.enabled || (selectedSkills.length >= 8 && !selectedSkills.includes(p.id))} aria-pressed={selectedSkills.includes(p.id)} onClick={() => useWorkbench.getState().selectSkill(p.id, !selectedSkills.includes(p.id))}>{selectedSkills.includes(p.id) ? "Selected for request" : "Use in next request"}</Button><Button variant="ghost" size="sm" onClick={() => setRemoving(installed)}>Uninstall</Button></>}
          </div>{installed && view === "installed" && installed.enabled && installed.commands.map(command => <Button key={command.name} variant="outline" size="sm" disabled={!isDesktop} onClick={() => void report(() => requestFileAction(command.name, command.tool, command.args, useProjects.getState().activeId || undefined))}>{command.name}</Button>)}</motion.article>
        })}</AnimatePresence></div>
      </section>)}
      {!rows.length && (filter === "skill" || filter === "plugin") && <Empty><EmptyHeader><EmptyTitle>{query ? `No matching ${filter === "skill" ? "skills" : "plugins"}` : `No ${filter === "skill" ? "skills" : "plugins"} in this view`}</EmptyTitle><EmptyDescription>Search another term, switch views, or create a {filter}.</EmptyDescription></EmptyHeader></Empty>}
    </motion.div></AnimatePresence>
    <div className={`market-library-app-group${filter === "all" ? " market-library-app-group-all" : ""}`}><AppsSection visible={filter === "all" || filter === "apps"} overviewPreview={overviewMode} onViewAll={() => setFilter("apps")} showConnections={filter === "apps"} query={query} onBrowseConnections={() => {changeView("marketplace"); setFilter("mcp"); setQuery("")}} onManageConnection={id => {changeView("installed"); setFilter("mcp"); setQuery(""); setManageConnection(current => ({id,sequence:(current?.sequence || 0) + 1}))}}/></div>
    <footer className="market-footer"><span>Designed to work with your workspace.</span><Button variant="ghost" size="sm" onClick={() => useFriday.getState().setTab("settings")}>Model connections<ArrowUpRight size={14}/></Button></footer>
    </main>
    </div>
      <Dialog open={Boolean(preview)} onOpenChange={open => { if (!open) setPreview(null) }}><DialogContent className="extension-preview-dialog"><DialogHeader><DialogTitle>{preview?.name || "Extension details"}</DialogTitle><DialogDescription>Review the instructions, UI surfaces and commands before installation. Installation and updates leave the package disabled.</DialogDescription></DialogHeader>{preview && <>
      <p className="extension-source">{preview.source} · {preview.version}</p>
      {editing ? <FieldGroup><Field><FieldLabel htmlFor="extension-name">Name</FieldLabel><Input id="extension-name" value={preview.name} onChange={event => setPreview({ ...preview, name: event.target.value })} /></Field><Field><FieldLabel htmlFor="extension-id">ID</FieldLabel><Input id="extension-id" value={preview.id} onChange={event => setPreview({ ...preview, id: event.target.value })} /></Field><Field><FieldLabel htmlFor="extension-instructions">Instructions</FieldLabel><Textarea id="extension-instructions" rows={12} value={preview.instructions} onChange={event => setPreview({ ...preview, instructions: event.target.value })} /></Field></FieldGroup> : <pre className="extension-instructions">{preview.instructions}</pre>}
      {!editing && !!preview.surfaces?.length && <section className="extension-surface-preview-grid" aria-label="UI surface preview">{preview.surfaces.map(surface => <article className="extension-surface-preview" data-tone={surface.tone} key={surface.id}><span>{surface.slot} · {surface.kind}</span><strong>{surface.title}</strong><p>{surface.body}</p></article>)}</section>}
      {!editing && !!preview.commands.length && <details open><summary>Commands requiring review</summary><pre>{JSON.stringify(preview.commands, null, 2)}</pre></details>}
      {!editing && preview.kind === "plugin" && commandError && <p role="alert" className="wb-error">Command draft needs repair before installation. Return to Edit instructions to fix it. {commandError}</p>}
      {editing && preview.kind === "plugin" && <PluginCommandsEditor key={preview.id} commands={preview.commands} onChange={commands => setPreview({...preview,commands})} onError={setCommandError}/>}
      {editing && <ExtensionSurfaceEditor key={`${preview.id}-surfaces`} surfaces={preview.surfaces} onChange={surfaces => setPreview({...preview, surfaces})}/>}
      <div className="extension-actions"><Button variant="outline" onClick={() => setEditing(!editing)}>{editing ? "Preview instructions" : "Edit instructions"}</Button>{preview.source.startsWith("https://") && <Button variant="ghost" disabled={loading} onClick={() => void loadSource(false, preview.source)}>Check source for update</Button>}<Button disabled={busy || !ready || (preview.kind === "plugin" && Boolean(commandError))} onClick={() => void install()}>{busy ? "Saving…" : packages.some(p => p.id === preview.id) ? "Save replacement" : "Install"}</Button></div>
      {notice && <p role="alert" className="wb-error">{notice}</p>}
    </>}</DialogContent></Dialog>
    <Dialog open={Boolean(removing)} onOpenChange={open => { if (!open) setRemoving(null) }}><DialogContent><DialogHeader><DialogTitle>Uninstall {removing?.name}?</DialogTitle><DialogDescription>This removes the installed copy. Its original import source remains unchanged.</DialogDescription></DialogHeader><Button variant="outline" disabled={busy} onClick={() => void report(async () => { if (!removing) return; await useExtensions.getState().save(packages.filter(p => p.id !== removing.id)); useWorkbench.getState().selectSkill(removing.id, false); setRemoving(null) })}>Uninstall</Button></DialogContent></Dialog>
  </div>
}

export default SkillsTab
