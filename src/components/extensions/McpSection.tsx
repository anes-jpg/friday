import { useEffect, useRef, useState } from "react"
import { AnimatePresence, motion } from "motion/react"
import { Cable, ArrowUpRight, Server, Terminal, Globe, ShieldCheck, Plus, Unplug } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { WorkspaceNavigation, useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation"
import { useMcp, registryConfig, readRegistry, parseArgumentList, parseEnvironment, parseMcpHeaders, type McpConfig, type RegistryServer } from "@/lib/mcp"
import { filterMcpCatalog, identifyMcpPreset, mcpCategories, mcpCatalog, mcpPresetConfig, type McpCategory, type McpPreset } from "@/lib/mcp-catalog"
import { parseMcpArguments } from "@/lib/mcp-tool-form"
import { filterMcpConnections, filterMcpTools, mcpConnectionOverview, mcpNeedsAttention, mcpStateLabel, type McpConnectionFilter } from "@/lib/mcp-view"
import { isDesktop } from "@/lib/ipc"
import { requestFileAction } from "@/lib/workbench-files"
import { useProjects } from "@/lib/projects"
import { McpGuidedSetup } from "./McpGuidedSetup"
import { McpSignIn } from "./McpSignIn"
import { McpToolForm } from "./McpToolForm"
import { McpServiceMark } from "./McpServiceMark"
import { MarketplaceArtwork, McpRegistryArtwork } from "./MarketplaceArtwork"
import { McpContentBrowser } from "./McpContentBrowser"
import { LibraryFavorite } from "./LibraryFavorite"
import { libraryFavoriteKey, libraryNameCompare, matchesLibraryConnection, useLibraryView } from "@/lib/library-view"
import "@/styles/mcp-hub.css"

export interface McpManageRequest { id: string; sequence: number }

export function McpSection({ view, query, visible, addRequest, manageRequest, overviewPreview = false, onViewAll, onSaved, onBrowse, onClearSearch }: { view: string; query: string; visible: boolean; addRequest: number; manageRequest?: McpManageRequest | null; overviewPreview?: boolean; onViewAll?: () => void; onSaved?: () => void; onBrowse?: () => void; onClearSearch?: () => void }) {
  const { servers, error, ready, busy } = useMcp()
  const { status: libraryStatus, sort, favorites } = useLibraryView()
  const showCatalog = (view === "marketplace" && libraryStatus === "all") || libraryStatus === "favorites"
  const showInstalled = view !== "marketplace" || libraryStatus !== "all"
  const previewMode = overviewPreview && libraryStatus === "all" && !query.trim()
  const { reduced, transition } = useWorkspaceMotion()
  const [catalog, setCatalog] = useState<RegistryServer[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [registryError, setRegistryError] = useState("")
  const [notice, setNotice] = useState("")
  const [draft, setDraft] = useState<McpConfig | null>(null)
  const [metadata, setMetadata] = useState<RegistryServer | null>(null)
  const [preset, setPreset] = useState<McpPreset | null>(null)
  const [category, setCategory] = useState<McpCategory>("All")
  const [args, setArgs] = useState("[]")
  const [bearer, setBearer] = useState("")
  const [env, setEnv] = useState("{}")
  const [headers, setHeaders] = useState("{}")
  const [showHeaders, setShowHeaders] = useState(false)
  const [replaceCredentials, setReplaceCredentials] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const [tool, setTool] = useState("")
  const [toolArgs, setToolArgs] = useState("{}")
  const [toolQuery, setToolQuery] = useState("")
  const [connectionFilter, setConnectionFilter] = useState<McpConnectionFilter>("all")
  const [navigationNotice, setNavigationNotice] = useState("")
  const handledManageRequest = useRef<number | null>(null)
  const generation = useRef(0)
  const controller = useRef<AbortController | null>(null)
  const openSetup = (config: McpConfig, entry: RegistryServer | null = null, vendor: McpPreset | null = null) => {
    setDraft(config); setMetadata(entry); setPreset(vendor); setArgs(JSON.stringify(config.args, null, 2)); setBearer(""); setEnv("{}"); setHeaders("{}"); setShowHeaders(false); setReplaceCredentials(false); setNotice("")
  }
  const closeSetup = () => { setDraft(null); setMetadata(null); setPreset(null); setBearer(""); setEnv("{}"); setHeaders("{}"); setNotice("") }
  useEffect(() => { if (addRequest) openSetup(registryConfig()) }, [addRequest])
  useEffect(() => {
    void useMcp.getState().hydrate()
    if (!isDesktop || !visible) return
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void useMcp.getState().hydrate() }, 2500)
    return () => window.clearInterval(timer)
  }, [visible])
  const load = async (next: string | null, request: number) => {
    controller.current?.abort(); const abort = new AbortController(); controller.current = abort
    setLoading(true); setRegistryError("")
    try {
      const result = await readRegistry(query, next, abort.signal)
      if (generation.current !== request || abort.signal.aborted) return
      setCatalog(current => [...(next ? current : []), ...result.servers].filter((entry, index, items) => items.findIndex(p => p.name === entry.name && p.version === entry.version) === index))
      setCursor(result.cursor === next ? null : result.cursor)
    } catch (e) { if (generation.current === request && !abort.signal.aborted) setRegistryError(String(e)) }
    finally { if (generation.current === request && !abort.signal.aborted) setLoading(false) }
  }
  useEffect(() => {
    const request = ++generation.current
    setCatalog([]); setCursor(null); setLoading(false); setRegistryError("")
    if (!visible || !showCatalog || previewMode) return
    const timer = window.setTimeout(() => void load(null, request), 350)
    return () => { window.clearTimeout(timer); controller.current?.abort() }
    // load belongs to this query generation; stale native replies are ignored.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, showCatalog, visible, previewMode])
  const report = async (action: () => Promise<void>) => { setNotice(""); try { await action() } catch (e) { setNotice(String(e)) } }
  const server = servers.find(s => s.config.id === selected)
  const selectedTool = server?.status.tools.find(t => t.name === tool)
  const installed = filterMcpConnections(servers, query, previewMode ? "all" : connectionFilter).filter(item => matchesLibraryConnection(item, libraryStatus, favorites)).sort((left, right) => libraryNameCompare(sort)(left.config.name, right.config.name))
  const overview = mcpConnectionOverview(servers)
  const visibleTools = filterMcpTools(server?.status.tools || [], toolQuery)
  const curated = filterMcpCatalog(query, previewMode ? "All" : category).filter(item => libraryStatus !== "favorites" || favorites.includes(libraryFavoriteKey("connector", item.id))).sort((left, right) => libraryNameCompare(sort)(left.name, right.name))
  const previewCount = showCatalog ? curated.length : installed.length
  const registryEntries = catalog.filter(item => libraryStatus !== "favorites" || favorites.includes(libraryFavoriteKey("registry", item.name))).sort((left, right) => libraryNameCompare(sort)(left.title || left.name, right.title || right.name))
  useEffect(() => { setTool(""); setToolArgs("{}"); setToolQuery(""); setNotice("") }, [server?.config.id, server?.status.sessionId])
  useEffect(() => {
    if (!manageRequest || !ready || !visible || view !== "installed" || handledManageRequest.current === manageRequest.sequence) return
    handledManageRequest.current = manageRequest.sequence
    setConnectionFilter("all"); setNavigationNotice(""); setTool(""); setToolArgs("{}"); setToolQuery("")
    const target = useMcp.getState().servers.find(item => item.config.id === manageRequest.id)
    setSelected(target?.config.id || null)
    if (!target) setNavigationNotice("This connection is no longer saved. Choose a connection from the current list.")
  }, [manageRequest, ready, view, visible])
  useEffect(() => {
    if (!selected || !ready || servers.some(item => item.config.id === selected)) return
    setSelected(null); setNavigationNotice("This connection is no longer saved. Choose a connection from the current list.")
  }, [selected, ready, servers])
  return <>
    {visible && previewMode && <section className="mcp-section market-overview-group market-mcp-overview" aria-label="MCP servers preview">
      <div className="market-section-heading"><div><h2>MCPs<span>{Math.min(3,previewCount)} of {previewCount} {showCatalog ? "services" : "saved"}</span></h2></div></div>
      {navigationNotice && <p className="settings-notice" role="status">{navigationNotice}</p>}
      {!showCatalog && !ready && <p className="market-footnote" role="status">Loading saved connections…</p>}
      {(notice || error) && <p className="settings-notice" role="status">{notice || error}</p>}
      <div className="market-grid market-overview-grid" data-has-leading-row={previewCount >= 3}>
        <button type="button" className="market-group-action" onClick={() => {setCategory("All");setConnectionFilter("all");if(onViewAll) onViewAll(); else openSetup(registryConfig())}}><span className="market-group-action-icon" aria-hidden="true"><Cable size={18}/></span><strong>Browse MCPs</strong><span>Review available services and saved connections.</span><ArrowUpRight size={16} aria-hidden="true"/></button>
        {showCatalog && curated.slice(0,3).map(entry => {
          const saved = servers.find(item => identifyMcpPreset(item.config.url)?.id === entry.id)
          return <article className="market-card" key={entry.id}><div className="market-card-top"><span className="market-icon"><McpServiceMark id={entry.id}/></span><span className="market-kind">{entry.category}</span><LibraryFavorite itemKey={libraryFavoriteKey("connector",entry.id)} name={entry.name}/></div><h3>{entry.name}</h3><p>{entry.description}</p><div className="market-card-footer"><span className="market-card-detail" title={`${entry.publisher} · ${saved ? mcpStateLabel(saved) : "Available for setup"}`}>{saved ? mcpStateLabel(saved) : "Available"}</span><Button type="button" variant="outline" size="sm" onClick={() => {if(saved){setSelected(saved.config.id);setTool("");setToolArgs("{}");setNotice("")}else openSetup(mcpPresetConfig(entry),null,entry)}}>{saved ? "Manage connection" : "Review setup"}<ArrowUpRight size={14}/></Button></div></article>
        })}
        {!showCatalog && installed.slice(0,3).map(item => <article className="market-card" key={item.config.id}><div className="market-card-top"><span className="market-icon">{item.config.transport === "http" ? <McpServiceMark id={identifyMcpPreset(item.config.url)?.id}/> : <Terminal/>}</span><span className="market-status" data-state={item.status.state}>{mcpStateLabel(item)}</span><LibraryFavorite itemKey={libraryFavoriteKey("mcp",item.config.id)} name={item.config.name}/></div><h3>{item.config.name}</h3><p title={item.config.transport === "http" ? item.config.url : item.config.program}>{item.config.transport === "http" ? item.config.url : item.config.program}</p><div className="market-card-footer"><span className="market-card-detail">{item.status.state === "connected" ? `${item.status.tools.length} tools` : item.hasCredentials ? "Credentials saved" : "No credentials"}</span><Button type="button" variant="outline" size="sm" onClick={() => {setSelected(item.config.id);setTool("");setToolArgs("{}");setNotice("")}}>Manage<ArrowUpRight size={14}/></Button><Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void report(() => useMcp.getState().connection(item.config.id,!["connected","connecting"].includes(item.status.state)))}>{["connected","connecting"].includes(item.status.state) ? "Disconnect" : "Connect"}</Button></div></article>)}
      </div>
    </section>}
    {visible && !previewMode && <motion.section key={view} className="mcp-section" aria-label="MCP servers" initial={{opacity:0,y:reduced ? 0 : 8}} animate={{opacity:1,y:0}} transition={transition}>
      <div className="market-section-heading"><div><span className="instrument-label">{view === "marketplace" ? "Open ecosystem" : "Your connections"}</span><h2>Connections Hub <span>{view === "marketplace" ? "" : installed.length}</span></h2></div><Button variant="outline" size="sm" onClick={() => openSetup(registryConfig())}><Plus />Custom server</Button></div>
      <p className="market-section-copy">{view === "marketplace" ? "Find a service, review its setup and connect the tools you need." : "Search by service or discovered tool. Open a connection to review a tool call or read its sources."}</p>
      {navigationNotice && <p className="settings-notice" role="status">{navigationNotice}</p>}
      {!isDesktop && <p className="market-runtime-note"><Server size={15} />Browse here. Connect servers and store credentials in the Windows app.</p>}
      {(notice || error) && <p className="settings-notice" role="status">{notice || error}</p>}
      {showCatalog && <>
        <section className="mcp-marketplace-banner" aria-label="MCP marketplace introduction"><div className="mcp-marketplace-copy"><span className="instrument-label">THE MCP MARKETPLACE</span><h2>Bring your tools into FRIDAY.</h2><p>Connect real services to FRIDAY, or search the live open server registry. Each connection gets its own access review.</p><div className="mcp-marketplace-facts"><span><strong>{mcpCatalog.length}</strong> curated services</span><span><strong>Live</strong> MCP registry</span><span><strong>Access</strong> reviewed with you</span></div><Button type="button" variant="outline" onClick={() => document.querySelector(".mcp-registry-heading")?.scrollIntoView({block:"start"})}>Explore the full registry<ArrowUpRight size={14}/></Button></div><div className="mcp-marketplace-art" aria-hidden="true"><div className="mcp-marketplace-orbit mcp-marketplace-orbit-one"/><div className="mcp-marketplace-orbit mcp-marketplace-orbit-two"/><div className="mcp-marketplace-logo-cloud">{mcpCatalog.slice(0,8).map(entry=><span className="mcp-marketplace-logo" key={entry.id} data-tone={entry.id}><McpServiceMark id={entry.id}/></span>)}</div></div></section>
        <section className="mcp-curated-catalog" aria-label="Recommended integrations"><div className="mcp-catalog-heading"><div><span className="instrument-label">RECOMMENDED INTEGRATIONS</span><h3>Connect the tools your work already uses</h3></div><span className="market-kind">{curated.length} ready to review</span></div><p className="market-section-copy">Real service endpoints, published setup guidance and an explicit connection review before anything can access your account.</p>
          <div className="mcp-category-filter" aria-label="Connector categories">{mcpCategories.map(item => <button type="button" key={item} aria-pressed={category === item} onClick={() => setCategory(item)}>{item}</button>)}</div>
          <div className="market-grid mcp-vendor-grid"><AnimatePresence initial={false}>{curated.map(entry => {
            const saved = servers.find(item => identifyMcpPreset(item.config.url)?.id === entry.id)
            return <motion.article className="market-card mcp-vendor-card" key={entry.id} initial={{ opacity: reduced ? 1 : 0, y: reduced ? 0 : 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: reduced ? 1 : 0, y: reduced ? 0 : -4 }} transition={transition}><MarketplaceArtwork id={entry.id} name={entry.name} label={entry.publisher}><McpServiceMark id={entry.id}/></MarketplaceArtwork><div className="market-card-top"><span className="market-kind">{entry.category}</span><LibraryFavorite itemKey={libraryFavoriteKey("connector", entry.id)} name={entry.name} /></div><h3>{entry.name}</h3><p>{entry.description}</p><div className="market-card-meta"><span>{entry.auth === "none" ? "Public documentation" : entry.auth === "bearer" ? "Token setup" : entry.auth === "oauth-or-bearer" ? "Sign-in or token" : "Browser sign-in"}</span><span className="market-status" data-state={saved?.status.state || "available"}>{saved ? mcpStateLabel(saved) : "Available"}</span></div><small className="market-provenance">{entry.publisher} · vendor endpoint</small><Button type="button" variant="ghost" className="market-card-action" onClick={() => {if(saved){setSelected(saved.config.id);setTool("");setToolArgs("{}");setNotice("")}else openSetup(mcpPresetConfig(entry),null,entry)}}>{saved ? "Manage connection" : "Review setup"}<ArrowUpRight size={16}/></Button></motion.article>
          })}</AnimatePresence></div>{!curated.length && <p className="market-section-copy">No vendor connectors match this search and category. The registry below may have more options.</p>}
        </section><div className="mcp-catalog-heading mcp-registry-heading"><div><span className="instrument-label">LIVE OFFICIAL CATALOG</span><h3>Browse the live MCP server catalog</h3><p>Search the Model Context Protocol Registry, save a connection, then choose what access to grant.</p></div><span className="market-kind">Paginated live registry</span></div>
        <div className="market-grid"><AnimatePresence initial={false}>{registryEntries.map(entry => <motion.article className="market-card mcp-card" key={`${entry.name}@${entry.version}`} initial={{ opacity: reduced ? 1 : 0, y: reduced ? 0 : 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: reduced ? 1 : 0, y: reduced ? 0 : -4 }} transition={transition}>
          <McpRegistryArtwork server={entry}/><div className="market-card-top"><span className="market-kind">MCP server</span><LibraryFavorite itemKey={libraryFavoriteKey("registry", entry.name)} name={entry.title || entry.name} /></div>
          <h3>{entry.title || entry.name.split("/").at(-1)}</h3><p>{entry.description}</p>
          <div className="market-card-meta"><span>{entry.remotes?.some(r => r.type === "streamable-http") ? "Remote HTTP" : entry.packages?.length ? "Local package" : "Custom setup"}</span><span>v{entry.version}</span></div>
          <small className="market-provenance">{entry.name}</small>
          <Button variant="ghost" className="market-card-action" onClick={() => openSetup(registryConfig(entry), entry)}>Review setup<ArrowUpRight size={16} /></Button>
        </motion.article>)}</AnimatePresence></div>
        {loading && <p role="status" className="market-loading">Reading MCP Registry…</p>}
        {registryError && <div className="market-empty" role="status"><h3>Registry unavailable</h3><p>{registryError}</p><Button variant="outline" onClick={() => void load(null, generation.current)}>Try again</Button></div>}
        {!loading && !registryError && !registryEntries.length && <div className="market-empty"><h3>{libraryStatus === "favorites" ? "No favorite registry servers in these results" : "No servers found"}</h3><p>Try a different search, or add a custom connection.</p></div>}
        {cursor && <Button variant="outline" disabled={loading} onClick={() => void load(cursor, generation.current)}>Load more servers</Button>}
        <p className="market-footnote">Source: registry.modelcontextprotocol.io · Publisher descriptions are unverified. Registry listing does not grant tool permissions.</p>
      </>}
      {showInstalled && <>
        <section className="mcp-connection-overview" aria-label="Connection overview"><div><strong>{overview.connected}</strong><span>connected</span></div><div><strong>{overview.tools}</strong><span>tools available</span></div><div><strong>{overview.attention}</strong><span>need attention</span></div>{overview.connecting > 0 && <p role="status">{overview.connecting} connecting</p>}</section>
        <div className="mcp-category-filter" role="group" aria-label="Connection status">{([{id:"all",label:"All saved",count:overview.total},{id:"connected",label:"Connected",count:overview.connected},{id:"attention",label:"Needs attention",count:overview.attention},{id:"offline",label:"Not connected",count:overview.offline}] as const).map(item => <button type="button" key={item.id} aria-pressed={connectionFilter === item.id} onClick={() => setConnectionFilter(item.id)}>{item.label}<span className="mcp-filter-count">{item.count}</span></button>)}</div>
        {!ready && <p className="market-loading" role="status">Loading saved connections…</p>}
        <div className="market-grid"><AnimatePresence initial={false}>{installed.map(item => <motion.article className="market-card" key={item.config.id} initial={{ opacity: reduced ? 1 : 0, y: reduced ? 0 : 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: reduced ? 1 : 0, y: reduced ? 0 : -4 }} transition={transition}>
          <div className="market-card-top"><span className="market-icon">{item.config.transport === "http" ? <McpServiceMark id={identifyMcpPreset(item.config.url)?.id}/> : <Terminal />}</span><span className="market-status" data-state={item.status.state}>{mcpStateLabel(item)}</span><LibraryFavorite itemKey={libraryFavoriteKey("mcp", item.config.id)} name={item.config.name} /></div>
          <h3>{item.config.name}</h3><p className="market-provenance">{item.config.transport === "http" ? item.config.url : item.config.program}</p>
          <div className="market-card-meta"><span>{item.status.state === "connected" ? `${item.status.tools.length} tools discovered` : item.hasCredentials ? "Credentials saved" : "No credentials"}</span><span>{item.config.transport === "http" ? "HTTP" : "stdio"}</span></div>
          {item.status.error && <p className="wb-error">{item.status.error}</p>}
          {mcpNeedsAttention(item) && item.status.state === "connected" && <p className="mcp-discovery-notice">Some sources could not be discovered. Open Manage for details.</p>}
          <div className="market-card-footer"><Button variant="outline" size="sm" onClick={() => {setSelected(item.config.id); setTool(""); setToolArgs("{}"); setNotice("")}}>Manage</Button><Button variant="ghost" size="sm" disabled={busy} onClick={() => void report(() => useMcp.getState().connection(item.config.id, !["connected", "connecting"].includes(item.status.state)))}>{["connected", "connecting"].includes(item.status.state) ? <><Unplug />Disconnect</> : <><Cable />Connect</>}</Button></div>
        </motion.article>)}</AnimatePresence></div>
        {ready && !installed.length && <div className="market-empty"><Cable size={28} /><h3>{servers.length ? "No matching connections" : "Add your first connection"}</h3><p>{servers.length ? "Try another search or connection status." : "Choose a service from the catalog or use your own MCP endpoint."}</p>{servers.length ? <Button variant="outline" onClick={() => {setConnectionFilter("all");onClearSearch?.()}}>Clear filters</Button> : <>{onBrowse && <Button variant="outline" onClick={onBrowse}>Browse connectors</Button>}<Button variant="ghost" onClick={() => openSetup(registryConfig())}>Add custom server</Button></>}</div>}
        {libraryStatus === "updates" && <p className="market-footnote">MCP servers do not report package update availability here. Manage a saved connection to inspect its current service details.</p>}
      </>}
    </motion.section>}
    <Dialog open={Boolean(draft)} onOpenChange={open => {if (!open) closeSetup()}}><DialogContent className="market-dialog"><DialogHeader><DialogTitle>{draft?.name || "Add MCP server"}</DialogTitle><DialogDescription>Save a connection, then connect explicitly from Installed. Local servers run with your Windows user permissions.</DialogDescription></DialogHeader>
      {draft && <form className="market-form" onSubmit={event => {event.preventDefault(); void report(async () => {
        const savedId = draft.id
        await useMcp.getState().save({...draft, args: draft.transport === "stdio" ? parseArgumentList(args) : []}, replaceCredentials || (draft.transport === "http" ? bearer || headers !== "{}" : env !== "{}") ? {bearer:draft.transport === "http" ? bearer || null : null,env:draft.transport === "stdio" ? parseEnvironment(env) : {},headers:draft.transport === "http" ? parseMcpHeaders(headers) : {}} : null)
        closeSetup()
        onSaved?.()
        setSelected(savedId)
      })}}>
        <label>Name<Input required maxLength={160} value={draft.name} onChange={e => setDraft({...draft,name:e.target.value})} /></label>
        {preset && <section className="mcp-setup-requirements" aria-label="Service setup requirements"><div><McpServiceMark id={preset.id}/><strong>{preset.publisher} setup</strong></div><ul>{preset.requirements.map(requirement => <li key={requirement}>{requirement}</li>)}</ul><a href={preset.docs} target="_blank" rel="noopener noreferrer">Read the vendor’s setup guide <ArrowUpRight size={14}/></a></section>}
        {draft.transport === "stdio" && <McpGuidedSetup key={draft.id} metadata={metadata} onPrepared={recipe => {setDraft({...draft,...recipe});setArgs(JSON.stringify(recipe.args,null,2))}} />}
        <WorkspaceNavigation label="MCP transport" items={[{id:"http",label:"Remote HTTP",icon:<Globe size={16}/>},{id:"stdio",label:"Local process",icon:<Terminal size={16}/>}]} value={draft.transport} onChange={transport => setDraft({...draft,transport})} />
        {draft.transport === "http" ? <><label>MCP endpoint<Input required type="url" placeholder="https://service.example/mcp" value={draft.url} onChange={e => setDraft({...draft,url:e.target.value})} /></label><label>Bearer token <small>Optional · Credential Manager</small><Input type="password" autoComplete="new-password" value={bearer} onChange={e => setBearer(e.target.value)} placeholder="Optional service token" /></label><details className="mcp-header-editor"><summary>Custom HTTP headers · stored securely</summary><p>Supply a service-specific API key header when required. Authorization and transport headers are reserved. Values stay in Credential Manager.</p><label>Custom headers · JSON object{showHeaders ? <Textarea aria-label="Custom headers · JSON object" rows={3} value={headers} onChange={event => setHeaders(event.target.value)} spellCheck={false}/> : <Input type="password" autoComplete="new-password" aria-label="Custom headers · JSON object" value={headers} onChange={event => setHeaders(event.target.value)} />}</label><Button type="button" size="sm" variant="ghost" onClick={() => setShowHeaders(current => !current)}>{showHeaders ? "Hide header values" : "Show header values"}</Button></details><p>Streamable HTTP. After saving, open Manage to sign in through your browser, or use the service’s documented token setup.</p></> : <><label>Executable<Input required placeholder="C:\path\to\node.exe" value={draft.program} onChange={e => setDraft({...draft,program:e.target.value})} /></label><label>Arguments · JSON array<Textarea rows={3} value={args} onChange={e => setArgs(e.target.value)} spellCheck={false}/></label><label>Environment variables · JSON object<Textarea rows={3} value={env} onChange={e => setEnv(e.target.value)} spellCheck={false}/></label><p>Use an installed runtime executable and separate arguments. Put tokens in environment variables, which are stored in Credential Manager. FRIDAY does not install packages automatically.</p></>}
        {servers.some(s => s.config.id === draft.id && s.hasCredentials) && <label className="market-checkbox"><input type="checkbox" checked={replaceCredentials} onChange={e => setReplaceCredentials(e.target.checked)}/>Replace saved credentials (empty fields clear them)</label>}
        {servers.some(s => s.config.id === draft.id && s.hasCredentials) && <p>Leave all credential fields untouched to keep saved access. Entering new credentials replaces the saved credential set; empty fields in that replacement are cleared.</p>}
        {metadata && <details className="market-metadata"><summary>Publisher setup · {metadata.version}</summary><pre>{JSON.stringify(metadata, null, 2)}</pre></details>}
        <p className="market-provenance">{draft.source}</p>
        {(notice || error) && <p role="alert" className="wb-error">{notice || error}</p>}
        {!isDesktop && <p className="market-runtime-note">Saving and connecting require the Windows app.</p>}
        <div className="market-dialog-actions"><Button type="button" variant="ghost" onClick={closeSetup}>Cancel</Button><Button type="submit" disabled={!isDesktop || busy || !ready}>{busy ? "Saving…" : "Save connection"}</Button></div>
      </form>}
    </DialogContent></Dialog>
    <Dialog open={Boolean(server)} onOpenChange={open => {if (!open) setSelected(null)}}><DialogContent className="market-dialog"><DialogHeader><DialogTitle>{server?.config.name}</DialogTitle><DialogDescription>Inspect discovered tools and prepare a call for FRIDAY’s confirmation flow.</DialogDescription></DialogHeader>{server && <>
      <div className="market-card-meta"><span className="market-status" data-state={server.status.state}>{server.status.state}</span><span>{server.status.serverVersion}</span></div>
      <p className="market-provenance">{server.config.url || server.config.program}</p>
      <ol className="mcp-connection-steps" aria-label="Connection setup"><li data-complete="true"><span>1</span>Saved</li><li data-complete={server.status.state === "connected"}><span>2</span>{server.status.state === "connected" ? "Connected" : "Connect"}</li><li><span>3</span>Use tools & sources</li></ol>
      {server.config.transport === "http" && !["none","bearer"].includes(identifyMcpPreset(server.config.url)?.auth || "oauth") && <McpSignIn key={server.config.id} server={server} />}
      {identifyMcpPreset(server.config.url) && <section className="mcp-setup-requirements" aria-label="Service setup requirements"><ul>{identifyMcpPreset(server.config.url)?.requirements.map(requirement => <li key={requirement}>{requirement}</li>)}</ul><a href={identifyMcpPreset(server.config.url)?.docs} target="_blank" rel="noopener noreferrer">Vendor setup guide <ArrowUpRight size={14}/></a></section>}
      {server.status.error && <p role="status" className="wb-error">{server.status.error}</p>}
      <div className="mcp-protocol-summary"><span>{server.status.tools.length} tools</span><span>{server.status.resources?.length || 0} resources</span><span>{server.status.prompts?.length || 0} prompts</span>{server.status.protocolVersion && <span>Protocol {server.status.protocolVersion}</span>}</div>
      {server.status.tools.length > 0 && <label className="mcp-tool-search">Find a tool<Input value={toolQuery} onChange={event => setToolQuery(event.target.value)} placeholder="Search names and descriptions"/><span>{visibleTools.length} of {server.status.tools.length} tools</span></label>}
      <div className="market-tool-list">{visibleTools.map(t => <button type="button" key={t.name} aria-pressed={tool === t.name} onClick={() => {setTool(t.name); setToolArgs("{}");setNotice("")}}><strong>{t.title || t.name}</strong><span>{t.description || "No description supplied"}</span></button>)}</div>
      {!!server.status.tools.length && !visibleTools.length && <p className="market-section-copy">No tools match this search. <button type="button" className="mcp-text-action" onClick={() => setToolQuery("")}>Clear tool search</button></p>}
      {selectedTool && <div className="market-form"><details><summary>Tool schema and metadata</summary><pre>{JSON.stringify(selectedTool,null,2)}</pre></details><McpToolForm key={`${server.status.sessionId}:${selectedTool.name}`} schema={selectedTool.inputSchema} value={toolArgs} onChange={value=>{setToolArgs(value);setNotice("")}}/><p>Prepare this exact tool call, then approve or deny it in FRIDAY’s review. Server hints do not grant permission.</p><Button variant="outline" onClick={() => void report(async () => {
        const args = parseMcpArguments(toolArgs, selectedTool.inputSchema)
        const live = useMcp.getState().servers.find(item => item.config.id === server.config.id)
        if (!live?.status.sessionId || live.status.state !== "connected" || live.status.sessionId !== server.status.sessionId || !live.status.tools.some(item => item.name === tool)) throw new Error("Reconnect and select the tool again")
        await requestFileAction(`${server.config.name}: ${tool}`, "mcp.call", {serverId:server.config.id,sessionId:live.status.sessionId,tool,arguments:args},useProjects.getState().activeId || undefined)
        setSelected(null)
      })}><ShieldCheck />Review tool call</Button></div>}
      {!server.status.tools.length && <p className="market-section-copy">{server.status.state === "connected" ? "This server advertised no tools." : "Connect to discover this server’s tools."}</p>}
      {server.status.state === "connected" && <McpContentBrowser key={`${server.config.id}:${server.status.sessionId}`} server={server} onDraftAdded={() => setSelected(null)}/>}
      {server.status.capabilities && <details><summary>Server capabilities</summary><pre>{JSON.stringify(server.status.capabilities,null,2)}</pre></details>}
      {notice && <p role="alert" className="wb-error">{notice}</p>}
      <div className="market-dialog-actions"><Button variant="ghost" onClick={() => {setRemoving(server.config.id); setSelected(null)}}>Remove</Button><Button variant="outline" disabled={["connected","connecting"].includes(server.status.state)} onClick={() => {openSetup(server.config); setSelected(null)}}>Edit connection</Button><Button disabled={busy} onClick={() => void report(() => useMcp.getState().connection(server.config.id, !["connected","connecting"].includes(server.status.state)))}>{["connected","connecting"].includes(server.status.state) ? "Disconnect" : "Connect"}</Button></div>
    </>}</DialogContent></Dialog>
    <Dialog open={Boolean(removing)} onOpenChange={open => {if (!open) setRemoving(null)}}><DialogContent><DialogHeader><DialogTitle>Remove MCP connection?</DialogTitle><DialogDescription>Disconnect this server and remove its saved configuration and credentials.</DialogDescription></DialogHeader>{notice && <p role="alert">{notice}</p>}<div className="market-dialog-actions"><Button variant="ghost" disabled={busy} onClick={() => setRemoving(null)}>Cancel</Button><Button variant="outline" disabled={busy} onClick={() => void report(async () => {if (removing) await useMcp.getState().remove(removing); setRemoving(null)})}>Remove connection</Button></div></DialogContent></Dialog>
  </>
}
