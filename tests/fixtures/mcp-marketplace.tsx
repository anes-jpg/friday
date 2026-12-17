import React from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { McpServer } from "../../src/lib/mcp"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/marketplace.css"

// Isolated IPC fixture. Never reads credentials, launches processes or contacts a server.
const servers: McpServer[] = []
let revision = 0
mockIPC((command, payload) => {
  const args = (payload || {}) as Record<string, unknown>
  if (command === "mcp_save") {
    if (args.revision !== revision) throw new Error("Stale fixture revision")
    const config = args.config as McpServer["config"]
    const index = servers.findIndex(s => s.config.id === config.id)
    const entry: McpServer = {config,hasCredentials:Boolean(args.secrets),status:{state:"disconnected",sessionId:null,tools:[],error:null,serverVersion:null}}
    if (index >= 0) servers.splice(index,1,entry); else servers.push(entry)
    revision++
  }
  if (command === "mcp_remove") {servers.splice(servers.findIndex(s => s.config.id === args.id),1); revision++}
  if (command === "mcp_connect") {
    const server = servers.find(s => s.config.id === args.id)
    if (!server) throw new Error("Fixture connection missing")
    server.status = {state:"connected",sessionId:"fixture-session",serverVersion:"Fixture server 1",error:null,tools:[{name:"echo",description:"A test tool; no server connected",inputSchema:{type:"object",properties:{text:{type:"string"}},required:["text"]}}]}
    return null
  }
  if (command === "mcp_disconnect") {const server=servers.find(s => s.config.id===args.id); if (server) server.status={state:"disconnected",sessionId:null,tools:[],error:null,serverVersion:null}; return null}
  if (command === "mcp_oauth_status") return {state:"idle",authorizationUrl:null,issuer:null,scopes:[],error:null}
  if (["mcp_list","mcp_save","mcp_remove"].includes(command)) return structuredClone({revision,servers})
  if (command === "submit_utterance") {localStorage.setItem("mcp-fixture-call",JSON.stringify(args.toolCall)); return {say:"Fixture review prepared.",show:"Test fixture only; no tool was called."}}
  if (["create_thread","set_active_thread","add_message","rename_thread"].includes(command)) return {id:"fixture-thread"}
  if (command === "get_active_thread") return "fixture-thread"
  if (command === "get_facts") return []
  throw new Error(`Unexpected fixture command: ${command}`)
})
const { McpSection } = await import("../../src/components/extensions/McpSection")
const { useSettings } = await import("../../src/lib/settings")
useSettings.setState(s => ({saved:{...s.saved,appearance:{...s.saved.appearance,motion:"full"}}}))
document.documentElement.classList.add("dark","full-motion")
createRoot(document.getElementById("root")!).render(<React.StrictMode><main className="marketplace-workspace"><p>MCP fixture — sample states, no server connected</p><McpSection visible view="installed" query="" addRequest={0}/></main></React.StrictMode>)
