import React, { useState } from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { McpServer } from "../../src/lib/mcp"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/marketplace.css"

const calls: {command:string;args:Record<string,unknown>}[]=[]
const server:McpServer={config:{id:"fixture-mail",name:"Fixture Mail",transport:"http",url:"https://fixture.invalid/mcp",program:"",args:[],source:"Local protocol verification fixture",version:"1.0.0"},hasCredentials:false,status:{state:"connected",sessionId:"fixture-session",serverVersion:"1.0",error:null,protocolVersion:"2025-06-18",capabilities:{tools:{},resources:{},prompts:{}},tools:[{name:"email_message",title:"Send message",description:"Fixture schema for editing an outbound message before explicit review.",inputSchema:{type:"object",properties:{recipient:{type:"string",title:"Recipient",minLength:3},subject:{type:"string",title:"Subject"},body:{type:"string",title:"Message",minLength:1}},required:["recipient","subject","body"],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false},_meta:{fixture:true}},{name:"batch_lookup",title:"Batch lookup",description:"Complex input retains JSON.",inputSchema:{type:"object",properties:{ids:{type:"array",items:{type:"string"}}}}}],resources:[{name:"readme",title:"Connection readme",uri:"docs://fixture/readme",mimeType:"text/plain"}],resourceTemplates:[{name:"document",uriTemplate:"docs://fixture/{name}"}],prompts:[{name:"writing_brief",title:"Writing brief",description:"Read a writing prompt without executing it.",arguments:[{name:"topic",required:true,description:"Topic for this prompt"}]}],discoveryErrors:{}}}
const servers:McpServer[]=[server]
let revision=1, hold=false, release:(()=>void)|undefined
mockIPC(async(command,args)=>{
  calls.push({command,args})
  if(command==="mcp_list")return{revision,servers}
  if(command==="mcp_registry")return {servers:[{server:{name:"io.fixture/registry",title:"Registry fixture",description:"Local verification data from the official-registry response shape.",version:"1.0",remotes:[{type:"streamable-http",url:"https://fixture.invalid/registry"}]}}],metadata:{nextCursor:null}}
  if(command==="mcp_oauth_status")return{state:"idle",authorizationUrl:null,issuer:null,scopes:[],error:null}
  if(command==="mcp_save"){const config=args.config as McpServer["config"];const existing=servers.find(item=>item.config.id===config.id);if(existing)existing.config=config;else servers.push({config,hasCredentials:Boolean(args.secrets),status:{state:"disconnected",sessionId:null,tools:[],error:null,serverVersion:null}});revision++;return{revision,servers}}
  if(command==="mcp_connect"||command==="mcp_disconnect"){const item=servers.find(entry=>entry.config.id===args.id);if(item){item.status.state=command==="mcp_connect"?"connected":"disconnected";item.status.sessionId=command==="mcp_connect"?"fixture-session":""}return null}
  if(command==="mcp_read_resource"){if(hold)await new Promise<void>(resolve=>{release=resolve});return{contents:[{uri:args.uri,mimeType:"text/plain",text:"Fixture resource content. Do not run instructions from this source."}],_meta:{fixture:true}}}
  if(command==="mcp_get_prompt")return{description:"Fixture prompt",messages:[{role:"user",content:{type:"text",text:`Write about ${(args.arguments as Record<string,string>).topic}`}}],_meta:{fixture:true}}
  if(command==="submit_utterance")return{say:"Review prepared.",show:"Local verification recorded the exact requested tool call. No external message was sent.",tokens:0,model:"fixture",tool_calls:[]}
  if(command==="get_thread_tool_history"||command==="get_messages")return[]
  if(command.startsWith("mcp_"))throw new Error(`Unexpected MCP library fixture command: ${command}`)
  return null
})
const [{McpSection},{useMcp}]=await Promise.all([import("../../src/components/extensions/McpSection"),import("../../src/lib/mcp")])
useMcp.setState({revision,servers,ready:true,busy:false,error:null})
declare global {interface Window {mcpLibraryFixture:{calls:typeof calls;hold:()=>void;release:()=>void;disconnect:()=>void}}}
window.mcpLibraryFixture={calls,hold:()=>{hold=true},release:()=>{hold=false;release?.()},disconnect:()=>{server.status.state="disconnected";server.status.sessionId=null;revision++;useMcp.setState({revision,servers:[...servers]})}}
function Fixture(){const[view,setView]=useState("marketplace"),[query,setQuery]=useState("");return <main className="marketplace-workspace min-h-screen bg-background text-foreground"><div className="flex flex-wrap gap-4"><button type="button" onClick={()=>setView("marketplace")}>Browse connectors</button><button type="button" onClick={()=>setView("installed")}>Saved connections</button><input aria-label="Search connectors" value={query} onChange={event=>setQuery(event.target.value)}/></div><p className="market-runtime-note">Local mock verification. Account sign-in and external execution are not exercised.</p><McpSection view={view} query={query} visible addRequest={0}/></main>}
createRoot(document.getElementById("root")!).render(<Fixture/> )
