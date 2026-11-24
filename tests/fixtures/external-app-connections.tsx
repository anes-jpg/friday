import React from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { McpServer } from "../../src/lib/mcp"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

const parameters = new URLSearchParams(location.search)
const calls: { command: string; args: Record<string, unknown> }[] = []
const scenario = parameters.get("scenario")
let revision = 1
function connection(id: string, name: string, state: McpServer["status"]["state"], count: number, attention = false): McpServer {
  return {config:{id,name,transport:"http",url:`https://fixture.invalid/${id}`,program:"",args:[],source:"Synthetic test connection",version:"1"},hasCredentials:false,status:{state,sessionId:state === "connected" ? `${id}-session` : null,tools:Array.from({length:count},(_,index)=>({name:`${id}-tool-${index}`,title:`${id} tool ${index}`,inputSchema:{type:"object",properties:{},additionalProperties:false}})),resources:[{name:"Fixture notes",uri:`fixture://${id}/notes`}],resourceTemplates:[{name:"Fixture documents",uriTemplate:`fixture://${id}/{document}`}],prompts:[{name:"Fixture prompt"}],error:null,serverVersion:"fixture",discoveryErrors:attention ? {resources:"Synthetic source unavailable"} : {}}}
}
let servers = scenario === "empty" ? [] : [connection("connected-first","Shared account","connected",2),connection("connected-second","Shared account","connected",1,true),connection("offline","Saved documents","disconnected",7),connection("waiting","Waiting service","connecting",3),connection("error","Service needing attention","error",8)]
mockIPC((command,payload)=>{
  const args = (payload || {}) as Record<string,unknown>
  calls.push({command,args})
  if(command === "extension_list")return {revision:0,packages:[]}
  if(command === "mcp_list") {if(scenario === "failed")throw new Error("Synthetic connection discovery failure");return {revision,servers}}
  if(command === "mcp_registry")return {servers:[],metadata:{}}
  if(command === "mcp_oauth_status")return {state:"idle",authorizationUrl:null,issuer:null,scopes:[],error:null}
  if(command === "desktop_app_inventory")return [{name:"Fixture Editor",appId:"Fixture.Editor!App"}]
  if(command === "list_windows")return []
  throw new Error(`Unexpected external connections fixture command: ${command}`)
})
const [{SkillsTab},{useMcp},{useSettings}] = await Promise.all([import("../../src/surfaces/console/SkillsTab"),import("../../src/lib/mcp"),import("../../src/lib/settings")])
await import("../../src/styles/frosted-shell.css")
await import("../../src/styles/frosted-workspaces.css")
useMcp.setState({revision:0,servers:[],ready:false,busy:false,error:null})
useSettings.setState(state=>({saved:{...state.saved,appearance:{...state.saved.appearance,motion:"reduced"}}}))
declare global {interface Window {externalAppsFixture:{calls:typeof calls;remove:(id:string)=>void;setBusy:(busy:boolean)=>void}}}
window.externalAppsFixture={calls,remove:id=>{servers=servers.filter(server=>server.config.id!==id);revision++;useMcp.setState({revision,servers})},setBusy:busy=>useMcp.setState({busy})}
const theme = parameters.get("theme") || "dark"
document.documentElement.classList.toggle("dark",theme === "dark")
document.documentElement.classList.toggle("light",theme === "bright")
document.documentElement.dataset.theme=theme
document.documentElement.classList.add("reduce-motion")
createRoot(document.getElementById("root")!).render(<main className="friday-workspace h-screen flex flex-col"><p>Isolated fixture — synthetic accounts, no app launch or external connection.</p><SkillsTab/></main>)
