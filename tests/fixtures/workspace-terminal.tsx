import { useState } from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { WorkspaceTerminal } from "../../src/lib/workspace-terminal"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

const encoder=new TextEncoder(),requests:{command:string;args:Record<string,unknown>}[]=[]
const projectA="550e8400-e29b-41d4-a716-446655440011",projectB="550e8400-e29b-41d4-a716-446655440012"
const session=(id:string,projectId:string,root:string,state:WorkspaceTerminal["state"]):WorkspaceTerminal=>({session_id:id,project_id:projectId,project_root:root,run_id:`run-${id}`,state,started_at:"2026-11-11T18:00:00Z",exit_code:state==="running"?null:0,error:null,evidence_path:`${root}/.friday/terminal-${id}.txt`})
const shells=[session("terminal-a",projectA,"C:/fixture/atlas","running"),session("terminal-a-stopped",projectA,"C:/fixture/atlas","stopped"),session("terminal-b",projectB,"C:/fixture/second","running")]
const output=new Map(shells.map(shell=>[shell.session_id,encoder.encode(`\u001b[1;34mFRIDAY fixture ${shell.session_id}\u001b[0m\r\nArabic: مرحبا\r\nFrench: café\r\nPS ${shell.project_root}> `)]))
const append=(id:string,text:string)=>{const before=output.get(id)||new Uint8Array(),after=encoder.encode(text),bytes=new Uint8Array(before.length+after.length);bytes.set(before);bytes.set(after,before.length);output.set(id,bytes)}
let heldInput:Promise<void>|undefined,releaseInput:(()=>void)|undefined,inputPending=false
mockIPC(async(command,args)=>{
  requests.push({command,args:{...args}})
  if(command==="workspace_terminal_list")return shells.filter(shell=>shell.project_id===args.projectId).map(shell=>({...shell}))
  const shell=shells.find(value=>value.session_id===args.sessionId&&value.project_id===args.projectId)
  if(!shell)throw new Error(`Unexpected terminal fixture IPC: ${command}`)
  if(command==="workspace_terminal_read"){
    const bytes=output.get(shell.session_id)||new Uint8Array(),after=Number(args.after),end=Math.min(bytes.length,after+32768)
    return {...shell,start_offset:after,next_offset:end,total_offset:bytes.length,bytes:Array.from(bytes.slice(after,end)),truncated:false}
  }
  if(command==="workspace_terminal_input"){
    if(shell.state!=="running")throw new Error("Fixture session is stopped.")
    const pending=heldInput;heldInput=undefined
    if(pending){inputPending=true;await pending;inputPending=false}
    append(shell.session_id,String(args.input).replaceAll("\r","\r\n"));return null
  }
  if(command==="workspace_terminal_resize")return null
  if(command==="workspace_terminal_stop"){shell.state="stopped";shell.exit_code=0;append(shell.session_id,"\r\nFixture shell stopped.\r\n");return null}
  throw new Error(`Unexpected terminal fixture IPC: ${command}`)
})
const [{InteractiveTerminal},{useProjects,projectFromDraft,emptyProjectDraft}]=await Promise.all([import("../../src/components/workbench/InteractiveTerminal"),import("../../src/lib/projects")])
useProjects.setState({projects:[{...projectFromDraft({...emptyProjectDraft,name:"Atelier Atlas",rootPath:"C:/fixture/atlas"}),id:projectA},{...projectFromDraft({...emptyProjectDraft,name:"Second project",rootPath:"C:/fixture/second"}),id:projectB}],activeId:projectA,ready:true,loadError:null})
const fixture={
  get requests(){return requests},
  clearRequests(){requests.length=0},
  holdNextInput(){heldInput=new Promise<void>(resolve=>{releaseInput=resolve})},
  get inputPending(){return inputPending},
  releaseInput(){releaseInput?.();releaseInput=undefined},
  switchProject(){useProjects.setState({activeId:useProjects.getState().activeId===projectA?projectB:projectA})},
  appendOutput(text:string){append(useProjects.getState().activeId===projectA?"terminal-a":"terminal-b",text)},
}
declare global {interface Window {workspaceTerminalFixture:typeof fixture}}
window.workspaceTerminalFixture=fixture
const client=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}})
function Fixture(){
  const [active,setActive]=useState(true),[mounted,setMounted]=useState(true)
  return <QueryClientProvider client={client}><main className="min-h-screen w-full p-6">
    <nav className="flex flex-wrap gap-4 mb-4" aria-label="Terminal fixture controls">
      <button type="button" onClick={()=>setActive(value=>!value)}>{active?"Hide terminal fixture":"Show terminal fixture"}</button>
      <button type="button" onClick={()=>setMounted(value=>!value)}>{mounted?"Unmount terminal fixture":"Mount terminal fixture"}</button>
      <button type="button" onClick={()=>fixture.switchProject()}>Switch terminal fixture project</button>
      <button type="button" onClick={()=>{document.documentElement.dataset.theme=document.documentElement.dataset.theme==="bright"?"dark":"bright"}}>Toggle terminal fixture theme</button>
    </nav>
    <p className="mb-4">Isolated terminal fixture. All input goes to mocked native IPC; no shell commands execute.</p>
    {mounted&&<InteractiveTerminal active={active}/>}
  </main></QueryClientProvider>
}
createRoot(document.getElementById("root")!).render(<Fixture/> )
