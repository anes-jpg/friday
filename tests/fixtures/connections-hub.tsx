import React from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { McpOAuthStatus } from "../../src/lib/mcp-setup"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/marketplace.css"

const calls:string[]=[]
let signedIn=false, cancelled=false
let delayStart=false,releaseStart:(()=>void)|undefined
let status:McpOAuthStatus={state:"idle",authorizationUrl:null,issuer:null,scopes:[],error:null}
const server={config:{id:"fixture-connection",name:"Project documents",transport:"http",url:"https://documents.example/mcp",program:"",args:[],source:"Local verification fixture",version:"1.0.0"},hasCredentials:false,status:{state:"disconnected",sessionId:null,tools:[],error:null,serverVersion:null}}
let revision=1
mockIPC(async(command,args)=>{
  calls.push(command)
  if(command==="mcp_list")return {revision,servers:[server]}
  if(command==="mcp_oauth_status")return status
  if(command==="mcp_oauth_start"){
    if(delayStart)await new Promise<void>(resolve=>{releaseStart=resolve})
    const attemptId=String(args.attemptId)
    cancelled=false;status={attemptId,state:"discovering",authorizationUrl:null,issuer:null,scopes:[],error:null}
    setTimeout(()=>{if(!cancelled && status.attemptId===attemptId)status={attemptId,state:"authorizing",authorizationUrl:"https://auth.example/authorize?state=fixture",issuer:"https://auth.example/",scopes:["documents:read"],error:null}},300)
    return status
  }
  if(command==="mcp_oauth_open"){if(status.attemptId!==args.attemptId)throw new Error("Sign-in attempt changed");signedIn=true;status={...status,state:"authorized",authorizationUrl:null};server.hasCredentials=true;revision++;return null}
  if(command==="mcp_oauth_cancel"){if(status.attemptId===args.attemptId){cancelled=true;status={state:"idle",authorizationUrl:null,issuer:null,scopes:[],error:null}}return null}
  if(command==="mcp_oauth_signout"){signedIn=false;server.hasCredentials=false;status={state:"idle",authorizationUrl:null,issuer:null,scopes:[],error:null};revision++;return {revision,servers:[server]}}
  if(command==="mcp_runtime_inventory")return [{kind:"npm",program:"C:\\Program Files\\nodejs\\node.exe",packageRunner:"C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js"}]
  if(command==="mcp_save"){Object.assign(server.config,args.config);revision++;return {revision,servers:[server]}}
  if(command==="mcp_connect" || command==="mcp_disconnect"){server.status.state=command==="mcp_connect"?"connected":"disconnected";return null}
  throw new Error(`Unexpected Connections fixture command: ${command}`)
})
const [{McpSection},{useMcp}]=await Promise.all([import("../../src/components/extensions/McpSection"),import("../../src/lib/mcp")])
useMcp.setState({revision,servers:[],ready:false,busy:false,error:null})
declare global{interface Window{connectionsFixture:{calls:string[];signedIn:()=>boolean;delay:()=>void;release:()=>void;foreign:()=>void;state:()=>string}}}
window.connectionsFixture={calls,signedIn:()=>signedIn,delay:()=>{delayStart=true},release:()=>{delayStart=false;releaseStart?.()},state:()=>status.state,foreign:()=>{status={attemptId:crypto.randomUUID(),state:"authorizing",authorizationUrl:"https://auth.example/authorize?state=foreign",issuer:"https://auth.example/",scopes:[],error:null}}}
createRoot(document.getElementById("root")!).render(<main className="h-screen w-full overflow-auto bg-background p-4 text-foreground"><McpSection view="installed" query="" visible addRequest={0}/></main>)
