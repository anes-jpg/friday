import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { readMcpPrompt, readMcpResource, useMcp, type McpServer } from "@/lib/mcp"
import { McpSourceResult } from "./McpSourceResult"
import { mcpToolSourceUris } from "@/lib/mcp-source"

export function McpContentBrowser({ server, onDraftAdded }: { server: McpServer; onDraftAdded?: () => void }) {
  const [tab, setTab] = useState<"resources" | "prompts">("resources")
  const [promptName, setPromptName] = useState("")
  const [args, setArgs] = useState<Record<string, string>>({})
  const [uri, setUri] = useState("")
  const [result, setResult] = useState<Record<string, unknown> | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  const resources = server.status.resources || [], templates = server.status.resourceTemplates || [], prompts = server.status.prompts || []
  const linked = mcpToolSourceUris(server.status.tools).filter(source=>!resources.some(resource=>resource.uri===source.uri))
  const prompt = prompts.find(item => item.name === promptName)
  const invalidate = () => {generation.current++;setResult(null);setError("");setBusy(false)}
  useEffect(() => { generation.current++; setResult(null); setError(""); setBusy(false); setPromptName(""); setArgs({}); setUri(""); return () => { generation.current++ } }, [server.config.id, server.status.sessionId])
  const read = async (run: (session: string) => Promise<Record<string, unknown>>) => {
    const request = ++generation.current
    const live = useMcp.getState().servers.find(item => item.config.id === server.config.id)
    if (!live || live.status.state !== "connected" || !live.status.sessionId || live.status.sessionId !== server.status.sessionId) { setError("Reconnect and select this source again"); return }
    setBusy(true); setError(""); setResult(null)
    try { const next = await run(live.status.sessionId); const current = useMcp.getState().servers.find(item => item.config.id === server.config.id); if (request === generation.current && current?.status.sessionId === live.status.sessionId && current.status.state === "connected") setResult(next) }
    catch (e) { if (request === generation.current) setError(String(e)) }
    finally { if (request === generation.current) setBusy(false) }
  }
  return <section className="mcp-content-browser" aria-label="Server resources and prompts">
    <div className="mcp-content-tabs"><button type="button" aria-pressed={tab === "resources"} onClick={() => {invalidate();setTab("resources")}}>Resources <span>{resources.length}</span></button><button type="button" aria-pressed={tab === "prompts"} onClick={() => {invalidate();setTab("prompts")}}>Prompts <span>{prompts.length}</span></button></div>
    {Object.entries(server.status.discoveryErrors || {}).map(([channel, message]) => <p key={channel} role="status" className="wb-error">{channel}: {message}</p>)}
    {tab === "resources" ? <>
      <div className="mcp-source-list">{resources.map(resource => <div key={resource.uri}><div><strong>{resource.title || resource.name}</strong>{resource.description && <p>{resource.description}</p>}<small>{resource.uri}</small></div><Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void read(session => readMcpResource(server.config.id, session, resource.uri))}>Read resource</Button></div>)}</div>
      {!!linked.length&&<div className="mcp-source-list"><p>Tool UI source · {linked.length}</p>{linked.map(source=><div key={source.uri}><div><strong>{source.name}</strong><small>{source.uri}</small></div><Button type="button" variant="outline" size="sm" disabled={busy} onClick={()=>void read(session=>readMcpResource(server.config.id,session,source.uri))}>Read tool source</Button></div>)}<p>Source inspection shows the returned content. Remote HTML is displayed as text.</p></div>}
      {!!templates.length && <details><summary>Resource templates · {templates.length}</summary><div className="mcp-template-list">{templates.map(template => <p key={template.uriTemplate}><strong>{template.title || template.name}</strong><code>{template.uriTemplate}</code>{template.description}</p>)}</div><label>Resource URI<Input value={uri} onChange={event => {invalidate();setUri(event.target.value)}} placeholder="Enter a URI matching a template"/></label><Button type="button" variant="outline" disabled={busy || !uri.trim()} onClick={() => void read(session => readMcpResource(server.config.id, session, uri.trim()))}>Read template resource</Button></details>}
      {!resources.length && !templates.length && !linked.length && <p>{server.status.discoveryErrors?.resources ? "Resources could not be discovered." : "This server has not advertised resources."}</p>}
    </> : <>
      <div className="market-tool-list">{prompts.map(item => <button type="button" key={item.name} aria-pressed={promptName === item.name} onClick={() => {generation.current++;setBusy(false);setPromptName(item.name);setArgs({});setResult(null);setError("")}}><strong>{item.title || item.name}</strong><span>{item.description}</span></button>)}</div>
      {prompt && <div className="market-form">{(prompt.arguments || []).map(argument => <label key={argument.name}>{argument.name}{argument.required && <small>Required</small>}<Input aria-label={argument.name} value={args[argument.name] || ""} onChange={event => {invalidate();setArgs(current => ({...current,[argument.name]:event.target.value}))}}/>{argument.description && <small>{argument.description}</small>}</label>)}<Button type="button" variant="outline" disabled={busy || (prompt.arguments || []).some(argument => argument.required && !args[argument.name]?.trim())} onClick={() => void read(session => readMcpPrompt(server.config.id, session, prompt.name, Object.fromEntries(Object.entries(args).filter(([,value]) => value !== ""))))}>Read prompt</Button></div>}
      {!prompts.length && <p>{server.status.discoveryErrors?.prompts ? "Prompts could not be discovered." : "This server has not advertised prompts."}</p>}
    </>}
    {busy && <p role="status" className="market-loading">Reading from this server…</p>}
    {error && <p role="alert" className="wb-error">{error}</p>}
    {result && <McpSourceResult result={result} serverName={server.config.name} onDraftAdded={onDraftAdded}/>}
  </section>
}
