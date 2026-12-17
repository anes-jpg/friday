import { useEffect, useRef, useState } from "react"
import { AppWindow, ArrowUpRight, Cable, CircleAlert, Monitor, RefreshCw, Star } from "lucide-react"
import { Button } from "@/components/ui/button"
import { readDesktopApps, type DesktopApp, type DesktopWindow } from "@/lib/desktop-apps"
import { isDesktop } from "@/lib/ipc"
import { requestFileAction } from "@/lib/workbench-files"
import { useProjects } from "@/lib/projects"
import { useMcp } from "@/lib/mcp"
import { filterMcpConnections, mcpConnectionOverview, mcpStateLabel } from "@/lib/mcp-view"
import { identifyMcpPreset } from "@/lib/mcp-catalog"
import { libraryFavoriteKey, libraryNameCompare, matchesLibraryConnection, useLibraryView } from "@/lib/library-view"
import { McpServiceMark } from "./McpServiceMark"
import "@/styles/desktop-apps.css"

function capabilityCount(count: number, label: string) { return `${count} ${label}${count === 1 ? "" : "s"}` }

export function AppsSection({ visible, query, showConnections = true, overviewPreview = false, onViewAll, onBrowseConnections, onManageConnection }: { visible: boolean; query: string; showConnections?: boolean; overviewPreview?: boolean; onViewAll?: () => void; onBrowseConnections?: () => void; onManageConnection?: (id: string) => void }) {
  const connections = useMcp(state => state.servers)
  const connectionsReady = useMcp(state => state.ready)
  const connectionsBusy = useMcp(state => state.busy)
  const connectionsError = useMcp(state => state.error)
  const status = useLibraryView(state => state.status)
  const order = useLibraryView(state => state.sort)
  const layout = useLibraryView(state => state.layout)
  const favorites = useLibraryView(state => state.favorites)
  const setOrder = useLibraryView(state => state.setSort)
  const toggleFavorite = useLibraryView(state => state.toggleFavorite)
  const [apps, setApps] = useState<DesktopApp[] | null>(null)
  const [windows, setWindows] = useState<DesktopWindow[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState("")
  const [view, setView] = useState<"all" | "installed" | "windows">("all")
  const [limit, setLimit] = useState(100)
  const [pending, setPending] = useState<string | null>(null)
  const generation = useRef(0)
  const actionGeneration = useRef(0)
  const pendingAction = useRef<string | null>(null)
  const refresh = async () => {
    const request = ++generation.current
    setBusy(true); setNotice("")
    try {
      const result = await readDesktopApps()
      if (generation.current !== request) return
      setApps(result.apps); setWindows(result.windows); setNotice(result.errors.join(" "))
    } catch (error) { if (generation.current === request) setNotice(String(error)) }
    finally { if (generation.current === request) setBusy(false) }
  }
  useEffect(() => {
    setPending(null); pendingAction.current = null
    if (visible && isDesktop) void refresh()
    return () => { generation.current++; actionGeneration.current++; pendingAction.current = null }
  }, [visible])
  useEffect(() => { setLimit(100) }, [query, order, status])
  if (!visible) return null
  const search = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matchesSearch = (text: string) => search.every(word => text.toLowerCase().includes(word))
  const compareNames = libraryNameCompare(order)
  const matches = (apps ?? []).filter(app => matchesSearch(`${app.name} ${app.appId}`) && (status !== "favorites" || favorites.includes(libraryFavoriteKey("app", app.appId)))).sort((left, right) => compareNames(left.name, right.name) || left.appId.localeCompare(right.appId))
  const active = (windows ?? []).filter(window => matchesSearch(`${window.title} ${window.process_name} ${window.pid}`)).sort((left, right) => Number(right.is_active) - Number(left.is_active) || compareNames(left.title || left.process_name, right.title || right.process_name) || left.pid - right.pid)
  const accounts = filterMcpConnections(connections, query, "all").filter(account => matchesLibraryConnection(account, status, favorites)).sort((left, right) => compareNames(left.config.name, right.config.name) || left.config.id.localeCompare(right.config.id))
  const connectionOverview = mcpConnectionOverview(connections)
  const showWindows = status === "active" || (status === "all" && view !== "installed")
  const showApps = status === "installed" || status === "favorites" || (status === "all" && view !== "windows")
  const previewMode = overviewPreview && status === "all" && !query.trim()
  const run = async (label: string, tool: string, args: Record<string, unknown>) => {
    if (pendingAction.current || busy) return
    const request = ++actionGeneration.current
    pendingAction.current = label; setPending(label); setNotice("")
    try { await requestFileAction(label, tool, args, useProjects.getState().activeId || undefined) }
    catch (error) { if (actionGeneration.current === request) setNotice(String(error)) }
    finally { if (actionGeneration.current === request) { pendingAction.current = null; setPending(null) } }
  }
  if (previewMode) return <section className="desktop-apps-section market-overview-group market-apps-overview" aria-label="Windows apps preview" data-library-layout={layout}>
    <div className="market-section-heading"><div><h2>Windows apps{apps !== null && <span>{Math.min(3,matches.length)} of {matches.length} installed</span>}</h2></div></div>
    {notice && <p className="settings-notice" role="status">{notice}</p>}
    {!isDesktop && <p className="market-section-copy">Open FRIDAY on Windows to read your actual installed apps and open windows.</p>}
    {busy && apps === null && <p className="market-footnote" role="status">Reading installed apps…</p>}
    {pending && <p className="market-footnote" role="status">Preparing {pending.toLowerCase()}…</p>}
    <div className="market-grid market-overview-grid" data-has-leading-row={matches.length >= 3}>{onViewAll && <button type="button" className="market-group-action" onClick={onViewAll}><span className="market-group-action-icon" aria-hidden="true"><AppWindow size={18}/></span><strong>Browse Windows apps</strong><span>Find installed apps and open windows.</span><ArrowUpRight size={16} aria-hidden="true"/></button>}{matches.slice(0,3).map(app => {
      const favoriteKey = libraryFavoriteKey("app",app.appId)
      const favorite = favorites.includes(favoriteKey)
      return <article className="market-card" key={app.appId}><div className="market-card-top"><span className="market-icon"><AppWindow size={20}/></span><span className="market-kind">Installed</span><Button type="button" variant="ghost" size="icon" className="market-favorite library-favorite" aria-label={`${favorite ? "Remove" : "Add"} ${app.name} ${favorite ? "from" : "to"} favorites`} aria-pressed={favorite} onClick={() => toggleFavorite(favoriteKey)}><Star size={16} aria-hidden="true"/></Button></div><h3>{app.name}</h3><p title={app.appId}>{app.appId}</p><div className="market-card-footer"><span className="market-card-detail">Windows app</span><Button type="button" variant="outline" size="sm" disabled={busy || pending !== null} onClick={() => void run(`Open ${app.name}`,"app.open",{appId:app.appId})}>Review open<ArrowUpRight size={14}/></Button></div></article>
    })}</div>
  </section>
  return <section className="desktop-apps-section" aria-label="Apps and external connections" data-library-layout={layout}>
    {showConnections && <section className="desktop-app-connections" aria-label="External app connections">
      <div className="market-section-heading desktop-apps-heading"><div><span className="instrument-label">Accounts & services</span><h2>External apps</h2></div>{onBrowseConnections && <Button type="button" variant="outline" size="sm" onClick={onBrowseConnections}><Cable size={14}/>Browse connectors</Button>}</div>
      <p className="market-section-copy">Connect an account to use its discovered tools and sources. Opening a Windows app does not grant account access.</p>
      {connectionsReady && <p className="market-footnote" role="status">{connectionOverview.total} saved · {connectionOverview.connected} connected{connectionOverview.connecting > 0 ? ` · ${connectionOverview.connecting} connecting` : ""}{connectionOverview.attention > 0 ? ` · ${connectionOverview.attention} need attention` : ""}</p>}
      {!connectionsReady && !connectionsError && <p className="market-footnote" role="status">Loading saved connections…</p>}
      {connectionsError && <div className="desktop-connection-error"><p role="status"><CircleAlert size={14}/>{connectionsError}</p><Button type="button" size="sm" variant="outline" disabled={!isDesktop || connectionsBusy} onClick={() => void useMcp.getState().hydrate()}>Retry connections</Button></div>}
      {connectionsReady && <>
        <div className="desktop-connection-list" role="list" aria-label="Saved external connections">{accounts.map(account => {
          const connected = account.status.state === "connected" && Boolean(account.status.sessionId)
          const favoriteKey = libraryFavoriteKey("mcp", account.config.id)
          const favorite = favorites.includes(favoriteKey)
          return <article role="listitem" key={account.config.id}>
            <span className="market-icon"><McpServiceMark id={identifyMcpPreset(account.config.url)?.id}/></span>
            <div><h3>{account.config.name}</h3><span className="market-status" data-state={account.status.state}>{mcpStateLabel(account)}</span><p>{connected ? [capabilityCount(account.status.tools.length,"tool"),capabilityCount(account.status.resources?.length || 0,"resource"),capabilityCount(account.status.resourceTemplates?.length || 0,"template"),capabilityCount(account.status.prompts?.length || 0,"prompt")].join(" · ") : account.status.state === "connecting" ? "Waiting for the service to connect…" : "Connect to discover this service’s tools and sources."}</p></div>
            <div className="desktop-app-actions">
              {onManageConnection && <Button type="button" variant="outline" size="sm" disabled={connectionsBusy} aria-label={`Manage ${account.config.name}`} onClick={() => onManageConnection(account.config.id)}>Manage<ArrowUpRight size={14}/></Button>}
              <Button type="button" variant="ghost" size="icon" className="library-favorite" aria-label={`${favorite ? "Remove" : "Add"} ${account.config.name} ${favorite ? "from" : "to"} favorites`} aria-pressed={favorite} onClick={() => toggleFavorite(favoriteKey)}><Star size={16} aria-hidden="true" /></Button>
            </div>
          </article>
        })}</div>
        {!accounts.length && <p className="market-footnote">{connections.length ? status === "all" ? "No saved connections match this search. Browse connectors to choose another service." : "No saved connections match this Library status and search." : "No accounts connected yet. Choose a connector, review its setup, then sign in or add your service token."}</p>}
      </>}
    </section>}
    <div className="market-section-heading desktop-apps-heading"><div><span className="instrument-label">This computer</span><h2>Windows apps {apps !== null && <span>{apps.length}</span>}</h2></div><Button variant="outline" size="sm" disabled={!isDesktop || busy || pending !== null} onClick={() => void refresh()}><RefreshCw size={14}/>{busy ? "Reading apps…" : "Refresh apps"}</Button></div>
    <p className="market-section-copy">Find an installed app or an open window, then review its next action. Online account access comes from a connected MCP server.</p>
    {!isDesktop && <div className="market-empty"><Monitor size={24}/><h3>Open FRIDAY on Windows</h3><p>This view reads your actual Start-menu apps and open windows.</p></div>}
    {notice && <p className="settings-notice" role="status">{notice}</p>}
    {status === "updates" && <p className="market-footnote" role="status">Windows app update availability is not reported. Check for updates in the app or its store.</p>}
    {status === "pending" && <p className="market-footnote" role="status">Windows apps do not report setup status here. Saved service connections needing setup appear in Connections Hub.</p>}
    {isDesktop && (showApps || showWindows) && <>
      <div className="desktop-apps-capabilities"><span><Monitor size={16}/>Windows Start menu</span><span><AppWindow size={16}/>Window focus and reviewed controls</span></div>
      {(status === "all" || showConnections) && <div className="desktop-apps-toolbar">
        {status === "all" && <div role="group" aria-label="Windows inventory view" className="desktop-apps-views">{([
          ["all", "All"], ["installed", "Installed apps"], ["windows", "Open windows"],
        ] as const).map(([id, label]) => <Button key={id} size="sm" variant={view === id ? "secondary" : "ghost"} aria-pressed={view === id} onClick={() => setView(id)}>{label}</Button>)}</div>}
        {showConnections && <label className="desktop-apps-sort">Sort names<select aria-label="Sort app and window names" value={order} onChange={event => setOrder(event.target.value === "desc" ? "desc" : "asc")}><option value="asc">A–Z</option><option value="desc">Z–A</option></select></label>}
      </div>}
      {busy && apps === null && windows === null && <p className="market-footnote" role="status">Reading installed apps and open windows…</p>}
      {pending && <p className="market-footnote" role="status">Preparing {pending.toLowerCase()}…</p>}
      {showWindows && windows !== null && <details className="desktop-active-windows" open={active.length > 0}><summary>Open windows · {active.length}</summary><div className="desktop-window-list">{active.map(window => <article key={`${window.hwnd}:${window.pid}`}><div><strong>{window.title || window.process_name}</strong><small>{window.process_name} · PID {window.pid}{window.is_active ? " · Foreground at last refresh" : ""}</small></div><Button size="sm" variant="ghost" disabled={busy || pending !== null || window.is_active} onClick={() => void run(`Focus ${window.title || window.process_name}`, "window.focus_exact", { hwnd: window.hwnd, pid: window.pid })}>{window.is_active ? "Foreground" : "Focus"}{!window.is_active && <ArrowUpRight size={14}/>}</Button></article>)}{!active.length && <p>{search.length ? "No open windows match this search." : "No visible app windows were found."}</p>}</div></details>}
      {showWindows && windows === null && !busy && <p className="market-footnote">Open windows could not be read. Refresh to try again.</p>}
      {showApps && apps !== null && <>
        <div className="desktop-app-list" role="list" aria-label="Installed apps">{matches.slice(0, limit).map(app => {
          const favoriteKey = libraryFavoriteKey("app", app.appId)
          const favorite = favorites.includes(favoriteKey)
          return <article key={app.appId} role="listitem">
            <span className="market-icon"><AppWindow size={20}/></span>
            <div><h3>{app.name}</h3><small title={app.appId}>{app.appId}</small></div>
            <div className="desktop-app-actions">
              <Button variant="outline" size="sm" disabled={busy || pending !== null} onClick={() => void run(`Open ${app.name}`, "app.open", { appId: app.appId })}>Review open<ArrowUpRight size={14}/></Button>
              <Button type="button" variant="ghost" size="icon" className="library-favorite" aria-label={`${favorite ? "Remove" : "Add"} ${app.name} ${favorite ? "from" : "to"} favorites`} aria-pressed={favorite} onClick={() => toggleFavorite(favoriteKey)}><Star size={16} aria-hidden="true" /></Button>
            </div>
          </article>
        })}</div>
        {!matches.length && <p className="market-footnote">{status === "favorites" ? "No favorite Windows apps match this search. Add a star to an installed app to keep it here." : search.length ? "No installed apps match this search. Try an app name or part of its Windows ID." : "Windows returned no Start-menu apps."}</p>}
        {!!matches.length && <div className="desktop-apps-pagination"><p className="market-footnote">Showing {Math.min(limit, matches.length)} of {matches.length} installed apps{search.length ? " matching your search" : ""}.</p>{matches.length > limit && <Button size="sm" variant="outline" onClick={() => setLimit(current => current + 100)}>Show more apps</Button>}{limit > 100 && <Button size="sm" variant="ghost" onClick={() => setLimit(100)}>Show fewer apps</Button>}</div>}
      </>}
      {showApps && apps === null && !busy && <p className="market-footnote">Installed apps could not be read. Refresh to try again.</p>}
    </>}
  </section>
}
