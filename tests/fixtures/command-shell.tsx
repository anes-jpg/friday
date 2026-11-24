import React from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks"
import { emit, TauriEvent } from "@tauri-apps/api/event"
import type { WorkspaceProject } from "../../src/lib/projects"
import type { ConsoleTab } from "../../src/lib/store"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/frosted-shell.css"
import "../../src/styles/frosted-chat.css"
import "../../src/styles/frosted-workspaces.css"

// Real Console/workbench/launch components, isolated browser state and native command mocks.
// No provider, microphone, installation or private workspace is used.
const calls:Array<{command:string;args:Record<string,unknown>}>=[],unexpected:string[]=[]
const params=new URLSearchParams(location.search)
const timestamp="2026-11-16T13:00:00Z"
const project:WorkspaceProject={id:"command-shell-project",name:"Atelier Atlas · أطلس",directive:"Prepare the supplied bilingual client handoff and verify local deliverables.",kind:"design",status:"active",tags:[],instructions:"",responseLanguage:"auto",contextLinks:[],providerId:"",expanded:false,threadId:"command-shell-thread",created_at:timestamp,updated_at:timestamp}
mockIPC((command,payload)=>{
  const args=(payload||{}) as Record<string,unknown>;calls.push({command,args})
  if(["app_is_maximized","app_toggle_maximize"].includes(command))return false
  if(["get_run_history","get_recovery_inbox","get_reconcile_actions","get_facts","get_messages","get_threads","get_thread_tool_history","list_client_leads"].includes(command))return []
  if(command==="get_speech_runtime_status")return {available:true,source:"bundled",error:null}
  if(command==="get_speech_service_status")return {ready:true,error:null}
  if(command==="get_speech_status")return {status:"stopped",error:null,rms:0,partial_available:true,startup_ms:null,metrics:null,generation:1}
  if(command==="inspect_project_tree")return [{name:"existing.txt",path:"C:/command-shell-fixture/existing.txt",is_dir:false,children:[]}]
  if(command==="inspect_project_metadata")return {name:"Fixture folder",description:"Synthetic command-shell tree",framework:"none",packageManager:"none",uncommittedChangesCount:0,dependenciesCount:0,devDependenciesCount:0,scripts:[],totalFilesCount:1,lastModified:timestamp}
  if(command==="workbench_read_bytes")return Array.from(new TextEncoder().encode("Existing local fixture file\n"))
  if(command==="workbench_choose_files")return ["C:/command-shell-fixture/chosen.txt"]
  if(["workspace_save","workspace_select","save_daily_preferences","get_active_thread","set_active_thread","app_minimize","app_close","app_start_dragging","get_run_receipt","show_console","plugin:global-shortcut|register","plugin:global-shortcut|unregister"].includes(command))return null
  unexpected.push(command);throw new Error(`Unexpected command shell fixture IPC: ${command}`)
},{shouldMockEvents:true})
mockWindows("main")
localStorage.setItem("friday_earcon_enabled","false")
const [{Console},{DailyWorkHost},{useFriday},{useProjects},{useDailyWork},{useWorkbench,emptyWorkbench},{useSettings,defaultSettings},{useExtensions},{useLiveActivities},{applyMotionPreference},{openConsoleApp,createWorkProject}]=await Promise.all([
  import("../../src/surfaces/console/Console"),import("../../src/components/work/DailyWorkHost"),import("../../src/lib/store"),import("../../src/lib/projects"),import("../../src/lib/daily-work"),import("../../src/lib/workbench"),import("../../src/lib/settings"),import("../../src/lib/extensions"),import("../../src/lib/live-activities"),import("../../src/lib/motion-preference"),import("../../src/lib/work-navigation"),
])
const theme=params.get("theme")==="bright"?"bright":"dark"
const settings=defaultSettings();settings.appearance={theme,motion:"system",reducedMotion:false}
useSettings.setState({loaded:true,saved:settings,draft:structuredClone(settings),hydrate:async()=>{}})
useFriday.getState().setTheme(theme);applyMotionPreference(settings.appearance)
useFriday.setState({tab:"home",orb:"idle",micMuted:true,wakeWord:{...useFriday.getState().wakeWord,enabled:false},activeThreadId:"command-shell-thread",hydrateThreadsFromBackend:async()=>{},threads:[{id:"command-shell-thread",title:"Atlas handoff",messages:[],updated_at:timestamp}]})
useWorkbench.setState({...emptyWorkbench(),storageError:null})
useExtensions.setState({ready:true,hydrate:async()=>{}})
useLiveActivities.setState({timers:[],media:null,timerError:null,mediaError:null,refreshTimers:async()=>{},refreshMedia:async()=>{}})
let releaseHydration:(()=>void)|undefined,hydrationPending=false
const opening=params.get("pending")==="1"?new Promise<void>(resolve=>{releaseHydration=resolve}):Promise.resolve()
useProjects.setState({projects:[project],items:[{id:"command-shell-note",projectId:project.id,type:"note",title:"Owner-confirmed facts",description:"Local bilingual copy and original artwork remain to be reviewed.",status:"done"}],activeId:project.id,ready:false,loadError:null,hydrate:async()=>{hydrationPending=true;await opening;hydrationPending=false;useProjects.setState({ready:true})}})
useDailyWork.setState({ready:false,launchReady:false,error:null,captures:[],routines:[],resumes:[],selectedSourceIds:[],selectedTaskId:undefined,contextProjectId:project.id,preferences:{...useDailyWork.getState().preferences,restoreView:params.get("restore")==="1",previousView:"projects",previousWorkView:"services"},hydrate:async()=>{useDailyWork.setState({ready:true})}})
function seedFiles(){
  useWorkbench.setState({...emptyWorkbench(),storageError:null})
  useWorkbench.getState().open({id:"command-shell-main",title:"Client brief.txt",projectId:project.id,kind:"text",content:"Saved main file\n",pane:"main",readOnly:false})
  useWorkbench.getState().update("command-shell-main",{content:"Unfinished main · عرض\n"})
  useWorkbench.getState().open({id:"command-shell-side",title:"Review notes.txt",projectId:project.id,kind:"text",content:"Saved side file\n",pane:"side",readOnly:false})
  useWorkbench.getState().update("command-shell-side",{content:"Unfinished side · révision\n"})
  useWorkbench.getState().configure({dock:true,explorer:true,direction:"horizontal",ratio:6,maximized:"side"})
}
const fixture={
  calls,unexpected,seedFiles,
  state(){const workbench=useWorkbench.getState(),daily=useDailyWork.getState();return {tab:useFriday.getState().tab,documents:structuredClone(workbench.documents),closed:structuredClone(workbench.closed),mainId:workbench.mainId,sideId:workbench.sideId,layout:{...workbench.layout},ready:useProjects.getState().ready,launchReady:daily.launchReady,preferences:{...daily.preferences},workView:sessionStorage.getItem("friday-work-view"),pendingRecord:sessionStorage.getItem("friday-open-work-record"),hydrationPending}},
  releaseHydration(){releaseHydration?.();releaseHydration=undefined},
  route(tab:ConsoleTab){openConsoleApp(tab)},
  createProject(){createWorkProject()},
  personal(){useProjects.setState({activeId:null,projects:[],items:[]})},
  focusFile(id:string){const file=useWorkbench.getState().documents.find(value=>value.id===id);if(file)useWorkbench.getState().select(file.pane,id)},
  closeSide(){useWorkbench.getState().close("command-shell-side",true)},
  async nativeDrop(){const bounds=document.querySelector(".command-home-heading h1")?.getBoundingClientRect();if(!bounds)throw new Error("Home drop target is not mounted");await emit(TauriEvent.DRAG_DROP,{paths:["C:/command-shell-fixture/dropped.txt"],position:{x:(bounds.x+bounds.width/2)*devicePixelRatio,y:(bounds.y+bounds.height/2)*devicePixelRatio}})},
  enableRoot(){useProjects.setState(state=>({projects:state.projects.map(value=>value.id===project.id?{...value,rootPath:"C:/command-shell-fixture"}:value)}))},
  setTheme(next:"dark"|"bright"){useFriday.getState().setTheme(next);useSettings.setState(state=>({saved:{...state.saved,appearance:{...state.saved.appearance,theme:next}}}))},
}
declare global {interface Window {commandShellFixture:typeof fixture}}
window.commandShellFixture=fixture
const client=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}})
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}><Console/><DailyWorkHost/></QueryClientProvider>)
