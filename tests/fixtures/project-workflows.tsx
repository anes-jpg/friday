import React from "react"
import {createRoot} from "react-dom/client"
import {QueryClient,QueryClientProvider} from "@tanstack/react-query"
import {mockIPC} from "@tauri-apps/api/mocks"
import type {WorkspaceProject, ProjectItem} from "../../src/lib/projects"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
const calls:string[]=[]
const project:WorkspaceProject={id:"project-qa",name:"Kora Studio",directive:"A clear client website and launch film",rootPath:"C:\\Projects\\Kora",kind:"code",status:"active",tags:[],instructions:"",responseLanguage:"en",contextLinks:[],providerId:"",expanded:false,created_at:new Date().toISOString(),updated_at:new Date().toISOString()}
const other={...project,id:"other-qa",name:"Other workspace"}
const items:ProjectItem[]=[{id:"brief-qa",projectId:project.id,type:"note",title:"Client accessibility brief",description:"The website needs keyboard navigation and readable captions.",status:"todo"}]
let slow=false,finish:(()=>void)|undefined
mockIPC(async(command,args)=>{
  calls.push(command)
  if(command==="inspect_project_metadata")return {framework:"Next.js",totalFilesCount:8,gitBranch:"main"}
  if(["save_daily_preferences","workspace_save","workspace_select","project_knowledge_cancel"].includes(command))return null
  if(command==="get_active_thread")return null
  if(command==="list_client_leads")return []
  if(command==="caretaker_load")return {revision:0,url:null,reports:[],schedule:null}
  if(command==="project_knowledge_search"){
    if(slow)await new Promise<void>(resolve=>{finish=resolve})
    return {requestId:args.requestId,projectId:args.projectId,root:args.expectedRoot,results:[{sourceId:"file:README.md",kind:"file",title:"README.md",path:"README.md",url:null,line:4,excerpt:"The website needs keyboard navigation and readable captions.",score:10}],filesScanned:8,sourcesScanned:1,skipped:0,truncated:false}
  }
  if(command==="project_knowledge_read")return {path:"C:\\Projects\\Kora\\README.md",content:"# Kora Studio\n\nClient brief\nThe website needs keyboard navigation and readable captions."}
  throw new Error(`Unexpected project fixture command: ${command}`)
})
sessionStorage.setItem("friday-work-view","knowledge")
const [{ProjectWorkspace},{useProjects},{useDailyWork},{useWorkbench}]=await Promise.all([import("../../src/surfaces/console/ProjectWorkspace"),import("../../src/lib/projects"),import("../../src/lib/daily-work"),import("../../src/lib/workbench")])
useProjects.setState({projects:[project,other],items,activeId:project.id,ready:true,loadError:null})
useDailyWork.setState({ready:true,launchReady:true,error:null,captures:[],routines:[],resumes:[]})
declare global{interface Window{projectFixture:{calls:string[];slow:()=>void;release:()=>void;documents:()=>unknown;view:()=>string}}}
window.projectFixture={calls,slow:()=>{slow=true},release:()=>{slow=false;finish?.()},documents:()=>useWorkbench.getState().documents,view:()=>useDailyWork.getState().preferences.previousWorkView}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><div className="h-screen w-full"><main className="wb-route-host"><div className="workspace-route"><ProjectWorkspace/></div></main></div></QueryClientProvider>)
