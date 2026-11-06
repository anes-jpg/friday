import { useEffect, useRef, useState } from "react"
import { motion } from "motion/react"
import { Cable, ArrowUpRight, Server, Terminal, Globe, ShieldCheck, Plus, Unplug } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { WorkspaceNavigation, useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation"
import { useMcp, registryConfig, readRegistry, parseArgumentList, parseEnvironment, type McpConfig, type RegistryServer } from "@/lib/mcp"
import { isDesktop } from "@/lib/ipc"
import { requestFileAction } from "@/lib/workbench-files"
import { useProjects } from "@/lib/projects"

export function McpSection({ view, query, visible, addRequest, onSaved }: { view: string; query: string; visible: boolean; addRequest: number; onSaved?: () => void }) {
  const { servers, error, ready, busy } = useMcp()
  const { reduced, transition } = useWorkspaceMotion()
  const [catalog, setCatalog] = useState<RegistryServer[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [registryError, setRegistryError] = useState("")
  const [notice, setNotice] = useState("")
  const [draft, setDraft] = useState<McpConfig | null>(null)
  const [metadata, setMetadata] = useState<RegistryServer | null>(null)
  const [args, setArgs] = useState("[]")
  const [bearer, setBearer] = useState("")
  const [env, setEnv] = useState("{}")
  const [replaceCredentials, setReplaceCredentials] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const [tool, setTool] = useState("")
  const [toolArgs, setToolArgs] = useState("{}")
  const generation = useRef(0)
  const controller = useRef<AbortController | null>(null)
  const openSetup = (config: McpConfig, entry: RegistryServer | null = null) => {
    setDraft(config); setMetadata(entry); setArgs(JSON.stringify(config.args, null, 2)); setBearer(""); setEnv("{}"); setReplaceCredentials(false); setNotice("")
  }
  const closeSetup = () => { setDraft(null); setMetadata(null); setBearer(""); setEnv("{}"); setNotice("") }
  useEffect(() => { if (addRequest) openSetup(registryConfig()) }, [addRequest])
  useEffect(() => {
    void useMcp.getState().hydrate()
    if (!isDesktop) return
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void useMcp.getState().hydrate() }, 2500)
    return () => window.clearInterval(timer)
  }, [])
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
    if (!visible || view !== "marketplace") return
    const timer = window.setTimeout(() => void load(null, request), 350)
    return () => { window.clearTimeout(timer); controller.current?.abort() }
    // load belongs to this query generation; stale native replies are ignored.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, view, visible])
  const report = async (action: () => Promise<void>) => { setNotice(""); try { await action() } catch (e) { setNotice(String(e)) } }
  const server = servers.find(s => s.config.id === selected)
  const selectedTool = server?.status.tools.find(t => t.name === tool)
  const installed = servers.filter(s => `${s.config.name} ${s.config.source} ${s.config.url} ${s.config.program}`.toLowerCase().includes(query.toLowerCase()))
  return <>
    {visible && <motion.section key={view} className="mcp-section" aria-label="MCP servers" initial={{opacity:0,y:reduced ? 0 : 8}} animate={{opacity:1,y:0}} transition={transition}>
      <div className="market-section-heading"><div><span className="instrument-label">{view === "marketplace" ? "Open ecosystem" : "Your connections"}</span><h2>MCP servers <span>{view === "marketplace" ? catalog.length : installed.length}</span></h2></div><Button variant="outline" size="sm" onClick={() => openSetup(registryConfig())}><Plus />Custom server</Button></div>
      <p className="market-section-copy">{view === "marketplace" ? "Browse the official MCP Registry. Review the publisher’s setup, then connect the tools you need." : "Connections start when you choose Connect. Discovered tools are available to FRIDAY through reviewed calls."}</p>
      {!isDesktop && <p className="market-runtime-note"><Server size={15} />Browse here. Connect servers and store credentials in the Windows app.</p>}
      {(notice || error) && <p className="settings-notice" role="status">{notice || error}</p>}
      {view === "marketplace" ? <>
        <div className="market-grid">{catalog.map(entry => <article className="market-card mcp-card" key={`${entry.name}@${entry.version}`}>
          <div className="market-card-top"><span className="market-icon"><Cable size={22} /></span><span className="market-kind">MCP server</span></div>
          <h3>{entry.title || entry.name.split("/").at(-1)}</h3><p>{entry.description}</p>
          <div className="market-card-meta"><span>{entry.remotes?.some(r => r.type === "streamable-http") ? "Remote HTTP" : entry.packages?.length ? "Local package" : "Custom setup"}</span><span>v{entry.version}</span></div>
          <small className="market-provenance">{entry.name}</small>
          <Button variant="ghost" className="market-card-action" onClick={() => openSetup(registryConfig(entry), entry)}>Review setup<ArrowUpRight size={16} /></Button>
        </article>)}</div>
        {loading && <p role="status" className="market-loading">Reading MCP Registry…</p>}
        {registryError && <div className="market-empty" role="status"><h3>Registry unavailable</h3><p>{registryError}</p><Button variant="outline" onClick={() => void load(null, generation.current)}>Try again</Button></div>}
        {!loading && !registryError && !catalog.length && <div className="market-empty"><h3>No servers found</h3><p>Try a different search, or add a custom connection.</p></div>}
        {cursor && <Button variant="outline" disabled={loading} onClick={() => void load(cursor, generation.current)}>Load more servers</Button>}
        <p className="market-footnote">Source: registry.modelcontextprotocol.io · Publisher descriptions are unverified. Registry listing does not grant tool permissions.</p>
      </> : <>
        <div className="market-grid">{installed.map(item => <article className="market-card" key={item.config.id}>
          <div className="market-card-top"><span className="market-icon">{item.config.transport === "http" ? <Globe /> : <Terminal />}</span><span className="market-status" data-state={item.status.state}>{item.status.state}</span></div>
          <h3>{item.config.name}</h3><p className="market-provenance">{item.config.transport === "http" ? item.config.url : item.config.program}</p>
          <div className="market-card-meta"><span>{item.status.state === "connected" ? `${item.status.tools.length} tools discovered` : item.hasCredentials ? "Credentials saved" : "No credentials"}</span><span>{item.config.transport === "http" ? "HTTP" : "stdio"}</span></div>
          {item.status.error && <p className="wb-error">{item.status.error}</p>}
          <div className="market-card-footer"><Button variant="outline" size="sm" onClick={() => {setSelected(item.config.id); setTool(""); setToolArgs("{}"); setNotice("")}}>Manage</Button><Button variant="ghost" size="sm" disabled={busy} onClick={() => void report(() => useMcp.getState().connection(item.config.id, !["connected", "connecting"].includes(item.status.state)))}>{["connected", "connecting"].includes(item.status.state) ? <><Unplug />Disconnect</> : <><Cable />Connect</>}</Button></div>
        </article>)}</div>
        {ready && !installed.length && <div className="market-empty"><Cable size={28} /><h3>Your tools, connected.</h3><p>Add a server from the registry or use your own MCP endpoint.</p><Button variant="outline" onClick={() => openSetup(registryConfig())}>Add MCP server</Button></div>}
      </>}
    </motion.section>}
    <Dialog open={Boolean(draft)} onOpenChange={open => {if (!open) closeSetup()}}><DialogContent className="market-dialog"><DialogHeader><DialogTitle>{draft?.name || "Add MCP server"}</DialogTitle><DialogDescription>Save a connection, then connect explicitly from Installed. Local servers run with your Windows user permissions.</DialogDescription></DialogHeader>
      {draft && <form className="market-form" onSubmit={event => {event.preventDefault(); void report(async () => {
        await useMcp.getState().save({...draft, args: draft.transport === "stdio" ? parseArgumentList(args) : []}, replaceCredentials || bearer || env !== "{}" ? {bearer:bearer || null,env:parseEnvironment(env)} : null)
        closeSetup()
        onSaved?.()
      })}}>
        <label>Name<Input required maxLength={160} value={draft.name} onChange={e => setDraft({...draft,name:e.target.value})} /></label>
        <WorkspaceNavigation label="MCP transport" items={[{id:"http",label:"Remote HTTP",icon:<Globe size={16}/>},{id:"stdio",label:"Local process",icon:<Terminal size={16}/>}]} value={draft.transport} onChange={transport => setDraft({...draft,transport})} />
        {draft.transport === "http" ? <><label>MCP endpoint<Input required type="url" placeholder="https://service.example/mcp" value={draft.url} onChange={e => setDraft({...draft,url:e.target.value})} /></label><label>Bearer token <small>Optional · Credential Manager</small><Input type="password" autoComplete="new-password" value={bearer} onChange={e => setBearer(e.target.value)} placeholder="Leave blank to keep saved credentials" /></label><p>Streamable HTTP with an optional bearer token. OAuth sign-in and custom HTTP headers are not supported yet.</p></> : <><label>Executable<Input required placeholder="C:\path\to\node.exe" value={draft.program} onChange={e => setDraft({...draft,program:e.target.value})} /></label><label>Arguments · JSON array<Textarea rows={3} value={args} onChange={e => setArgs(e.target.value)} spellCheck={false}/></label><label>Environment variables · JSON object<Textarea rows={3} value={env} onChange={e => setEnv(e.target.value)} spellCheck={false}/></label><p>Use an installed runtime executable and separate arguments. Put tokens in environment variables, which are stored in Credential Manager. FRIDAY does not install packages automatically.</p></>}
        {servers.some(s => s.config.id === draft.id && s.hasCredentials) && <label className="market-checkbox"><input type="checkbox" checked={replaceCredentials} onChange={e => setReplaceCredentials(e.target.checked)}/>Replace saved credentials (empty fields clear them)</label>}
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
      {server.status.error && <p role="status" className="wb-error">{server.status.error}</p>}
      <div className="market-tool-list">{server.status.tools.map(t => <button type="button" key={t.name} aria-pressed={tool === t.name} onClick={() => {setTool(t.name); setToolArgs("{}")}}><strong>{t.name}</strong><span>{t.description || "No description supplied"}</span></button>)}</div>
      {selectedTool && <div className="market-form"><details><summary>Input schema</summary><pre>{JSON.stringify(selectedTool.inputSchema,null,2)}</pre></details><label>Tool arguments · JSON object<Textarea aria-label="Tool arguments · JSON object" rows={5} value={toolArgs} onChange={e => setToolArgs(e.target.value)} spellCheck={false}/></label><Button variant="outline" onClick={() => void report(async () => {
        const args: unknown = JSON.parse(toolArgs)
        if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Tool arguments must be a JSON object")
        if (!server.status.sessionId || server.status.state !== "connected") throw new Error("Reconnect and select the tool again")
        await requestFileAction(`${server.config.name}: ${tool}`, "mcp.call", {serverId:server.config.id,sessionId:server.status.sessionId,tool,arguments:args},useProjects.getState().activeId || undefined)
        setSelected(null)
      })}><ShieldCheck />Review tool call</Button></div>}
      {!server.status.tools.length && <p className="market-section-copy">{server.status.state === "connected" ? "This server advertised no tools." : "Connect to discover this server’s tools."}</p>}
      {notice && <p role="alert" className="wb-error">{notice}</p>}
      <div className="market-dialog-actions"><Button variant="ghost" onClick={() => {setRemoving(server.config.id); setSelected(null)}}>Remove</Button><Button variant="outline" disabled={["connected","connecting"].includes(server.status.state)} onClick={() => {openSetup(server.config); setSelected(null)}}>Edit connection</Button><Button disabled={busy} onClick={() => void report(() => useMcp.getState().connection(server.config.id, !["connected","connecting"].includes(server.status.state)))}>{["connected","connecting"].includes(server.status.state) ? "Disconnect" : "Connect"}</Button></div>
    </>}</DialogContent></Dialog>
    <Dialog open={Boolean(removing)} onOpenChange={open => {if (!open) setRemoving(null)}}><DialogContent><DialogHeader><DialogTitle>Remove MCP connection?</DialogTitle><DialogDescription>Disconnect this server and remove its saved configuration and credentials.</DialogDescription></DialogHeader>{notice && <p role="alert">{notice}</p>}<Button variant="outline" disabled={busy} onClick={() => void report(async () => {if (removing) await useMcp.getState().remove(removing); setRemoving(null)})}>Remove connection</Button></DialogContent></Dialog>
  </>
}
