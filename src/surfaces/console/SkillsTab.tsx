import { useEffect, useRef, useState } from "react"
import { ArrowUpRight, Cable, Download, Puzzle, RefreshCw, Sparkles, Plus, Search } from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { WorkspaceNavigation, useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation"
import { McpSection, type McpManageRequest } from "@/components/extensions/McpSection"
import { AppsSection } from "@/components/extensions/AppsSection"
import { PluginCommandsEditor, pluginCommandDraftError } from "@/components/extensions/PluginCommandsEditor"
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

export function SkillsTab() {
  const { packages, ready, busy, error } = useExtensions()
  const selectedSkills = useWorkbench(s => s.selectedSkills)
  const [view, setView] = useState("marketplace")
  const [filter, setFilter] = useState("all")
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
      if (asCatalog) { setCatalog([...extensionCatalog, ...parseCatalog(text, savedSource).filter(p => !extensionCatalog.some(b => b.id === p.id))]); setView("marketplace") }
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
      setPreview(null); setView("installed"); setNotice(`${parsed.name} saved. Enable it when you are ready to use it.`)
    })
  }
  const rows = (view === "installed" ? packages : catalog).filter(p => (filter === "all" || p.kind === filter) && `${p.name} ${p.description} ${p.source}`.toLowerCase().includes(query.toLowerCase()))
  return <div className="extension-workspace marketplace-workspace">
    <header className="market-header"><div className="market-wordmark"><span className="instrument-label">FRIDAY / Extensions</span><span className="market-installed-count">{packages.length + mcpServers.length} installed</span></div><div className="market-header-actions"><Button variant="ghost" size="sm" disabled={busy} onClick={() => {void useExtensions.getState().hydrate(); void useMcp.getState().hydrate()}}><RefreshCw />Reload</Button><Button variant="outline" size="sm" onClick={() => setImportOpen(true)}><Download />Import package</Button><Button variant="outline" size="sm" onClick={() => setAddMcp(n => n + 1)}><Plus />MCP server</Button></div></header>
    <section className={view === "installed" || filter !== "all" || query ? "market-hero market-hero-compact" : "market-hero"}><div><span className="instrument-label">Built around the way you work</span><h1>Give FRIDAY<br/><span>new abilities.</span></h1><p>Teach it your process. Bring in your tools.<br/>Make this workspace yours.</p></div><div className="market-hero-index"><span className="instrument-label">Your workspace can do more</span><button type="button" onClick={() => setFilter("skill")}><Sparkles/><span><strong>Skills</strong><small>How FRIDAY thinks through a task</small></span><ArrowUpRight/></button><button type="button" onClick={() => setFilter("plugin")}><Puzzle/><span><strong>Plugins</strong><small>Repeatable workflows, ready to run</small></span><ArrowUpRight/></button><button type="button" onClick={() => setFilter("mcp")}><Cable/><span><strong>MCP servers</strong><small>Live connections to external tools</small></span><ArrowUpRight/></button></div></section>
    <div className="market-toolbar"><WorkspaceNavigation label="Extension view" value={view} onChange={setView} items={[{id:"marketplace",label:"Marketplace"},{id:"installed",label:`Installed (${packages.length + mcpServers.length})`}]} /><label className="market-search"><Search size={17}/><Input aria-label="Search marketplace" placeholder="Search abilities, tools, workflows…" value={query} onChange={event => setQuery(event.target.value)} /></label></div>
    <div className="market-categories" role="group" aria-label="Extension category">{[{id:"all",label:"Everything"},{id:"skill",label:"Skills"},{id:"plugin",label:"Plugins"},{id:"connectors",label:"Connectors"},{id:"mcp",label:"MCP servers"},{id:"apps",label:"Windows apps"}].map(item => <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>{item.label}</button>)}{(filter === "skill" || filter === "plugin") && <Button variant="ghost" size="sm" onClick={() => {setCommandError("");setPreview({id:`${filter}-${Date.now()}`,name:filter === "plugin" ? "My plugin" : "My skill",kind:filter === "plugin" ? "plugin" : "skill",version:"1.0.0",description:"",instructions:"",source:"Created in FRIDAY",enabled:false,commands:[]}); setEditing(true)}}><Plus/>{filter === "plugin" ? "Create plugin" : "Create skill"}</Button>}</div>
    <Dialog open={importOpen} onOpenChange={setImportOpen}><DialogContent className="market-dialog"><DialogHeader><DialogTitle>Bring your own abilities</DialogTitle><DialogDescription>Import SKILL.md instructions or a FRIDAY plugin manifest. Preview every package before installing.</DialogDescription></DialogHeader><section className="extension-import"><FieldGroup><Field><FieldLabel htmlFor="extension-source">Folder or repository</FieldLabel><Input id="extension-source" placeholder="Folder path or raw.githubusercontent.com URL" value={source} onChange={event => setSource(event.target.value)} /></Field></FieldGroup><div><Button variant="outline" disabled={loading || !source.trim()} onClick={() => void loadSource()}>{loading ? "Reading source…" : "Preview source"}</Button><Button variant="ghost" disabled={loading || !source.trim()} onClick={() => void loadSource(true)}>Load catalog</Button><Button variant="ghost" onClick={() => {fileInput.current?.click(); setImportOpen(false)}}><Download />Import file</Button></div><p>Plugins bundle instructions and reviewed commands. Imported packages stay disabled until you enable them.</p></section>{notice && <p role="status">{notice}</p>}</DialogContent></Dialog>
    <input type="file" accept=".md,.json" ref={fileInput} className="sr-only" aria-label="Import extension file" onChange={event => { const file = event.target.files?.[0]; if (file) void report(async () => { if (file.size > 1_000_000) throw new Error("Import supports files up to 1 MB."); const imported = parseExtension(await file.text(), `Imported file: ${file.name}`); setCommandError(pluginCommandDraftError(imported.commands)); setPreview(imported); setEditing(false) }); event.target.value = "" }} />
    {(notice || error) && <p className="settings-notice" role="status">{notice || error}</p>}
    {!ready && !error && <p role="status">Loading installed extensions…</p>}
    <AnimatePresence mode="wait" initial={false}><motion.div className="market-results" key={`${view}-${filter}`} initial={{opacity:0,y:reduced ? 0 : 8}} animate={{opacity:1,y:0}} exit={{opacity:0,y:reduced ? 0 : -4,transition}} transition={transition}>
    {!['mcp', 'connectors', 'apps'].includes(filter) && <><div className="market-section-heading"><div><span className="instrument-label">{view === "marketplace" ? "Made for FRIDAY" : "Ready when you are"}</span><h2>{filter === "skill" ? "Skills" : filter === "plugin" ? "Plugins" : "Skills & plugins"} <span>{rows.length}</span></h2></div></div>
    {view === "marketplace" && <p className="market-section-copy">Built-in recipes and your imported catalogs. Install, enable, then choose what FRIDAY uses in your next request.</p>}
    <div className="market-grid">{rows.map(p => {
      const installed = packages.find(item => item.id === p.id)
      return <article key={p.id} className="market-card"><div className="market-card-top"><span className="market-icon">{p.kind === "plugin" ? <Puzzle size={22} /> : <Sparkles size={22} />}</span><span className="market-kind">{view === "installed" ? p.enabled ? "Enabled" : "Disabled" : installed ? "Installed" : p.kind}</span></div><h3>{p.name}</h3><p>{p.description}</p><div className="market-card-meta"><span>{p.commands.length ? `${p.commands.length} reviewed commands` : "Instruction skill"}</span><span>v{p.version}</span></div><small className="market-provenance">{p.source.startsWith("Bundled") ? "FRIDAY collection" : p.source}</small><div className="market-card-footer"><Button variant="outline" size="sm" onClick={() => { setCommandError(pluginCommandDraftError(p.commands)); setPreview(p); setEditing(false) }}>{view === "installed" ? "Details & edit" : installed ? "Review update" : "Preview install"}<ArrowUpRight size={14}/></Button>
        {view === "installed" && <><Button variant="ghost" size="sm" disabled={busy} onClick={() => void report(async () => { await useExtensions.getState().save(packages.map(item => item.id === p.id ? { ...item, enabled: !item.enabled } : item)); if (p.enabled) useWorkbench.getState().selectSkill(p.id, false) })}>{p.enabled ? "Disable" : "Enable"}</Button><Button variant="ghost" size="sm" disabled={!p.enabled || (selectedSkills.length >= 8 && !selectedSkills.includes(p.id))} aria-pressed={selectedSkills.includes(p.id)} onClick={() => useWorkbench.getState().selectSkill(p.id, !selectedSkills.includes(p.id))}>{selectedSkills.includes(p.id) ? "Selected for request" : "Use in next request"}</Button><Button variant="ghost" size="sm" onClick={() => setRemoving(p)}>Uninstall</Button></>}
      </div>{view === "installed" && p.enabled && p.commands.map(command => <Button key={command.name} variant="outline" size="sm" disabled={!isDesktop} onClick={() => void report(() => requestFileAction(command.name, command.tool, command.args, useProjects.getState().activeId || undefined))}>{command.name}</Button>)}</article>
    })}</div>
    {!rows.length && <Empty><EmptyHeader><EmptyTitle>{query ? "No matching extensions" : "No extensions installed"}</EmptyTitle><EmptyDescription>Browse the marketplace, import a skill, or create your own instructions.</EmptyDescription></EmptyHeader></Empty>}</>}
    </motion.div></AnimatePresence>
    <McpSection view={view} query={query} visible={filter === "all" || filter === "mcp" || filter === "connectors"} addRequest={addMcp} manageRequest={manageConnection} onSaved={() => {setView("installed"); setFilter("mcp"); setQuery("")}} onBrowse={() => {setView("marketplace"); setFilter("connectors"); setQuery("")}} onClearSearch={() => setQuery("")}/>
    <AppsSection visible={filter === "apps"} query={query} onBrowseConnections={() => {setView("marketplace"); setFilter("connectors"); setQuery("")}} onManageConnection={id => {setView("installed"); setFilter("mcp"); setQuery(""); setManageConnection(current => ({id,sequence:(current?.sequence || 0) + 1}))}}/>
    <footer className="market-footer"><span>Designed to work with your workspace.</span><Button variant="ghost" size="sm" onClick={() => useFriday.getState().setTab("settings")}>Model connections<ArrowUpRight size={14}/></Button></footer>
    <Dialog open={Boolean(preview)} onOpenChange={open => { if (!open) setPreview(null) }}><DialogContent className="extension-preview-dialog"><DialogHeader><DialogTitle>{preview?.name || "Extension details"}</DialogTitle><DialogDescription>Review the instructions and commands before installation. Installation and updates leave the package disabled.</DialogDescription></DialogHeader>{preview && <>
      <p className="extension-source">{preview.source} · {preview.version}</p>
      {editing ? <FieldGroup><Field><FieldLabel htmlFor="extension-name">Name</FieldLabel><Input id="extension-name" value={preview.name} onChange={event => setPreview({ ...preview, name: event.target.value })} /></Field><Field><FieldLabel htmlFor="extension-id">ID</FieldLabel><Input id="extension-id" value={preview.id} onChange={event => setPreview({ ...preview, id: event.target.value })} /></Field><Field><FieldLabel htmlFor="extension-instructions">Instructions</FieldLabel><Textarea id="extension-instructions" rows={12} value={preview.instructions} onChange={event => setPreview({ ...preview, instructions: event.target.value })} /></Field></FieldGroup> : <pre className="extension-instructions">{preview.instructions}</pre>}
      {!editing && !!preview.commands.length && <details open><summary>Commands requiring review</summary><pre>{JSON.stringify(preview.commands, null, 2)}</pre></details>}
      {!editing && preview.kind === "plugin" && commandError && <p role="alert" className="wb-error">Command draft needs repair before installation. Return to Edit instructions to fix it. {commandError}</p>}
      {editing && preview.kind === "plugin" && <PluginCommandsEditor key={preview.id} commands={preview.commands} onChange={commands => setPreview({...preview,commands})} onError={setCommandError}/>}
      <div className="extension-actions"><Button variant="outline" onClick={() => setEditing(!editing)}>{editing ? "Preview instructions" : "Edit instructions"}</Button>{preview.source.startsWith("https://") && <Button variant="ghost" disabled={loading} onClick={() => void loadSource(false, preview.source)}>Check source for update</Button>}<Button disabled={busy || !ready || (preview.kind === "plugin" && Boolean(commandError))} onClick={() => void install()}>{busy ? "Saving…" : packages.some(p => p.id === preview.id) ? "Save replacement" : "Install"}</Button></div>
      {notice && <p role="alert" className="wb-error">{notice}</p>}
    </>}</DialogContent></Dialog>
    <Dialog open={Boolean(removing)} onOpenChange={open => { if (!open) setRemoving(null) }}><DialogContent><DialogHeader><DialogTitle>Uninstall {removing?.name}?</DialogTitle><DialogDescription>This removes the installed copy. Its original import source remains unchanged.</DialogDescription></DialogHeader><Button variant="outline" disabled={busy} onClick={() => void report(async () => { if (!removing) return; await useExtensions.getState().save(packages.filter(p => p.id !== removing.id)); useWorkbench.getState().selectSkill(removing.id, false); setRemoving(null) })}>Uninstall</Button></DialogContent></Dialog>
  </div>
}

export default SkillsTab
