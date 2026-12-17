import React from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks"
import { emit, TauriEvent } from "@tauri-apps/api/event"
import type { WorkspaceProject } from "../../src/lib/projects"
import type { RunRecord } from "../../src/lib/workspace-native"
import type { SavedAutomation } from "../../src/lib/automations"
import type { ConsoleTab } from "../../src/lib/store"
import type { DailyPreferences } from "../../src/lib/daily-work"
import type { WorkspaceSearchResult } from "../../src/components/work/WorkspaceSearch"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/frosted-shell.css"
import "../../src/styles/frosted-chat.css"
import "../../src/styles/frosted-workspaces.css"
import "../../src/styles/brand-studio.css"
import "../../src/styles/client-follow-ups.css"
import "../../src/styles/run-recovery.css"
import "../../src/styles/command-center.css"

// Real Console/workbench/launch components, isolated browser state and native command mocks.
// No provider, microphone, installation or private workspace is used.
const calls:Array<{command:string;args:Record<string,unknown>}>=[],unexpected:string[]=[]
const params=new URLSearchParams(location.search)
let searchResults: WorkspaceSearchResult[] = []
let automations: SavedAutomation[] = []
let runHistory: RunRecord[] | null = []
let releaseCreation: (() => void) | undefined
let failCreation = params.get("create") === "fail"
let shortcutConflict=params.get("shortcut")==="conflict", releaseShortcut:(()=>void)|undefined, shortcutPending=false
let heldShortcut:Promise<void>|undefined
const registeredShortcuts=new Set<string>(),shortcutPrefsKey="command-shell-fixture:daily-preferences"
let captureSession="",captureOwner="",captureChord=""
const timestamp="2026-11-16T13:00:00Z"
const project:WorkspaceProject={id:"command-shell-project",name:"Atelier Atlas · أطلس",directive:"Prepare the supplied bilingual client handoff and verify local deliverables.",kind:"design",status:"active",tags:[],instructions:"",responseLanguage:"auto",contextLinks:[],providerId:"",expanded:false,threadId:"command-shell-thread",created_at:timestamp,updated_at:timestamp}
mockIPC((command,payload)=>{
  const args=(payload||{}) as Record<string,unknown>;calls.push({command,args})
  if(command==="workspace_create_project"){
    if(failCreation){failCreation=false;throw new Error("Unable to save this workspace. Retry when ready.")}
    if(params.get("create")==="hold")return new Promise<void>(resolve=>{releaseCreation=resolve})
    return null
  }
  if(command==="capture_shortcut_claim"){registeredShortcuts.delete(captureChord);captureChord="";captureOwner="";captureSession=crypto.randomUUID();return captureSession}
  if(command==="capture_shortcut_register"){
    const conflict=shortcutConflict,held=heldShortcut;heldShortcut=undefined
    const register=()=>{if(args.session!==captureSession)throw new Error("Stale shortcut session");if(conflict)throw new Error("Shortcut already registered by an isolated fixture owner.");registeredShortcuts.delete(captureChord);captureChord=String(args.shortcut);captureOwner=String(args.owner);registeredShortcuts.add(captureChord);return null}
    if(held){shortcutPending=true;return held.then(register).finally(()=>{shortcutPending=false})}
    return register()
  }
  if(command==="capture_shortcut_release"){if(args.session!==captureSession||args.owner!==captureOwner)return false;registeredShortcuts.delete(captureChord);captureChord="";captureOwner="";return true}
  if(command==="plugin:global-shortcut|register"){
    const conflict=shortcutConflict,held=heldShortcut;heldShortcut=undefined
    const register=()=>{if(conflict)throw new Error("Shortcut already registered by an isolated fixture owner.");for(const value of args.shortcuts as string[])registeredShortcuts.add(value);return null}
    if(held){shortcutPending=true;return held.then(register).finally(()=>{shortcutPending=false})}
    return register()
  }
  if(command==="plugin:global-shortcut|unregister"){for(const value of args.shortcuts as string[])registeredShortcuts.delete(value);return null}
  if(command==="plugin:global-shortcut|is_registered")return registeredShortcuts.has(String(args.shortcut))
  if(command==="mcp_list")return {revision:0,servers:[]}
  if(command==="get_automations")return structuredClone(automations)
  if(command==="harness_schedule_list"||command==="get_automation_history")return []
  if(command==="preview_reminder")return {description:"Synthetic schedule preview"}
  if(command==="mcp_registry")return {servers:[],metadata:{}}
  if(command==="dsh_runtime_status")return {phase:"notInstalled",version:"0.2.2rc2",installed:false,integrityVerified:false,downloadedBytes:0,totalBytes:0,message:"Synthetic shell fixture; no runtime is installed or started."}
  if(command==="dsh_office_status")return {phase:"notInstalled",operationId:null,installed:false,version:"0.2.3",nodeVersion:"22.23.5",progress:null,message:"Synthetic shell fixture; no Office resource is installed."}
  if(command==="dsh_status")return {runtimeId:null,providerId:null,model:null,running:false,initialized:false,profile:null,cwd:null,pendingRequests:0,diagnostics:[],eventCount:0}
  if(command==="dsh_session_list")return []
  if(["desktop_app_inventory","list_windows"].includes(command))return []
  if(command==="save_daily_preferences"){if(params.has("shortcut"))localStorage.setItem(shortcutPrefsKey,JSON.stringify(args.preferences));return null}
  if(["app_is_maximized","app_toggle_maximize"].includes(command))return false
  if(command==="workspace_search")return searchResults.filter(result=>result.title.toLowerCase().includes(String(args.query).toLowerCase()))
  if(command==="get_run_history"){
    if(runHistory===null)throw new Error("Fixture history unavailable")
    return runHistory.filter(run=>(!args.projectId||run.project_id===args.projectId)&&(!args.threadId||run.thread_id===args.threadId))
  }
  if(["get_recovery_inbox","get_reconcile_actions","get_facts","get_messages","get_threads","get_thread_tool_history","list_client_leads"].includes(command))return []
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
// Route readiness precedes async native listener registration. Expose only the
// installed mock's actual subscriptions so drop checks wait for a live receiver.
const eventListeners = new Map<string, Set<number>>()
const tauriMock = (window as unknown as { __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>, options?: unknown) => Promise<unknown>; callbacks: Map<number, unknown> } }).__TAURI_INTERNALS__
const invokeMock = tauriMock.invoke
tauriMock.invoke = async (command, args, options) => {
  const result = await invokeMock(command, args, options)
  if (command === "plugin:event|listen" && typeof args?.event === "string" && typeof args.handler === "number") {
    const listeners = eventListeners.get(args.event) || new Set<number>()
    listeners.add(args.handler); eventListeners.set(args.event, listeners)
  }
  if (command === "plugin:event|unlisten" && typeof args?.event === "string" && typeof args.eventId === "number") eventListeners.get(args.event)?.delete(args.eventId)
  return result
}
mockWindows("main")
localStorage.setItem("friday_earcon_enabled","false")
const [{Console},{DailyWorkHost},{useFriday},{useProjects},{useDailyWork},{useWorkbench,emptyWorkbench},{useSettings,defaultSettings},{useExtensions},{useLiveActivities},{applyMotionPreference},{openConsoleApp,createWorkProject,openDailyPreferences}]=await Promise.all([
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
if(params.has("shortcut")){const stored=localStorage.getItem(shortcutPrefsKey);if(stored)useDailyWork.setState({preferences:JSON.parse(stored) as DailyPreferences})}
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
  seedAutomations(rows:SavedAutomation[]){automations=structuredClone(rows)},
  seedRunHistory(rows:RunRecord[]|null){runHistory=structuredClone(rows)},
  nativeDropReady(){return [...eventListeners.get(TauriEvent.DRAG_DROP) || []].some(id => tauriMock.callbacks.has(id))},
  seedSearchResults(){
    useProjects.setState(state=>({projects:[...state.projects,{...project,id:"command-shell-search-project",name:"Search destination workspace",threadId:"command-shell-search-thread"}]}))
    useDailyWork.setState({contextProjectId:project.id,selectedSourceIds:["command-shell-note"],selectedTaskId:"command-shell-source-task"})
    useFriday.setState({threads:[{id:"command-shell-thread",title:"Atlas handoff",messages:[],updated_at:timestamp},{id:"command-shell-search-thread",title:"Atlas search conversation",messages:[{id:"command-shell-search-message",role:"assistant",content:"Atlas search message with the reviewed handoff.",show:"Atlas search message with the reviewed handoff.",created_at:timestamp}],updated_at:timestamp}]})
    searchResults=[{source:"thread",kind:"thread",id:"command-shell-search-thread",title:"Atlas search conversation"},{source:"message",kind:"assistant",id:"command-shell-search-message",threadId:"command-shell-search-thread",title:"Atlas search message"}]
  },
  seedReferenceWorkspace(){
    const definitions: Array<{name:string;kind:WorkspaceProject["kind"];tags:string[]}> = [
      {name:project.name,kind:"design",tags:["figma","github"]},
      {name:"Marketing campaigns",kind:"research",tags:["notion","slack"]},
      {name:"Engineering & tech docs",kind:"code",tags:["github","vercel"]},
      {name:"Sales & onboarding",kind:"general",tags:["notion"]},
      {name:"Brand & creative",kind:"design",tags:["figma"]},
      {name:"Launch materials",kind:"research",tags:["trello","slack"]},
      {name:"Operations",kind:"general",tags:["notion","dropbox"]},
      {name:"Finance & planning",kind:"research",tags:["notion"]},
    ]
    const projects=definitions.map((value,index)=>({...project,...value,id:index?`reference-project-${index}`:project.id}))
    const notes=projects.map((value,index)=>({id:`reference-note-${index}`,projectId:value.id,type:"note" as const,title:index?`${value.name} brief`:"Owner-confirmed facts",description:"Synthetic visual reference fixture; no private workspace or provider action.",status:"done" as const}))
    const tasks=[
      {id:"reference-task-1",projectId:project.id,type:"task" as const,title:"Review landing page specifications",description:"Synthetic visual fixture",status:"in-progress" as const,priority:"high" as const},
      {id:"reference-task-2",projectId:project.id,type:"task" as const,title:"Approve the brand handoff",description:"Synthetic visual fixture",status:"todo" as const,priority:"medium" as const},
      {id:"reference-task-3",projectId:project.id,type:"task" as const,title:"Document the component decisions",description:"Synthetic visual fixture",status:"todo" as const,priority:"medium" as const},
      {id:"reference-task-4",projectId:project.id,type:"task" as const,title:"Prepare the project brief",description:"Synthetic visual fixture",status:"done" as const,priority:"low" as const},
    ]
    useProjects.setState({projects,items:[...notes,...tasks],activeId:project.id,ready:true})
    for(const [index,title] of ["Project roadmap.md","Campaign brief.txt","Design specifications.md"].entries())useWorkbench.getState().open({id:`reference-file-${index}`,title,projectId:projects[index].id,kind:index===1?"text":"markdown",content:"Synthetic reference fixture\n",pane:"main",readOnly:false})
  },
  shortcutConflict(value:boolean){shortcutConflict=value},
  holdShortcut(){heldShortcut=new Promise<void>(resolve=>{releaseShortcut=resolve})},
  releaseShortcut(){releaseShortcut?.();releaseShortcut=undefined},
  get shortcutPending(){return shortcutPending},
  registeredShortcuts(){return [...registeredShortcuts]},
  shortcutState(){const state=useDailyWork.getState();return {status:state.shortcutStatus,recording:Boolean(state.shortcutRecording),preferences:{...state.preferences},pendingSettings:state.settingsRequest||null}},
  reviewShortcut(){openDailyPreferences()},
  updateNavigation(){useDailyWork.setState(state=>({preferences:{...state.preferences,previousView:"chat",previousWorkView:"notes"}}))},
  editOtherSettings(){useSettings.getState().edit(current=>({...current,dailySpendCapUsd:current.dailySpendCapUsd+1}))},
  state(){const workbench=useWorkbench.getState(),daily=useDailyWork.getState();return {tab:useFriday.getState().tab,activeThreadId:useFriday.getState().activeThreadId,contextProjectId:daily.contextProjectId,selectedSourceIds:[...daily.selectedSourceIds],selectedTaskId:daily.selectedTaskId,documents:structuredClone(workbench.documents),closed:structuredClone(workbench.closed),mainId:workbench.mainId,sideId:workbench.sideId,layout:{...workbench.layout},ready:useProjects.getState().ready,launchReady:daily.launchReady,preferences:{...daily.preferences},workView:sessionStorage.getItem("friday-work-view"),pendingRecord:sessionStorage.getItem("friday-open-work-record"),hydrationPending}},
  releaseHydration(){releaseHydration?.();releaseHydration=undefined},
  route(tab:ConsoleTab){openConsoleApp(tab)},
  createProject(){createWorkProject()},
  creation(){const {projects,items,activeId,loadError}=useProjects.getState();return {projects,items,activeId,loadError,pending:Boolean(releaseCreation),writes:calls.filter(value=>value.command==="workspace_create_project")}},
  releaseCreation(){releaseCreation?.();releaseCreation=undefined},
  selectOther(){useProjects.setState({projects:[project]});useProjects.getState().select(project.id)},
  personal(){useProjects.setState({activeId:null,projects:[],items:[]})},
  focusFile(id:string){const file=useWorkbench.getState().documents.find(value=>value.id===id);if(file)useWorkbench.getState().select(file.pane,id)},
  closeSide(){useWorkbench.getState().close("command-shell-side",true)},
  async nativeDrop(){
    const bounds=document.querySelector(".friday-command-center h1")?.getBoundingClientRect()
    if(!bounds)throw new Error("Home drop target is not mounted")
    await emit(TauriEvent.DRAG_DROP,{paths:["C:/command-shell-fixture/dropped.txt"],position:{x:(bounds.x+bounds.width/2)*devicePixelRatio,y:(bounds.y+bounds.height/2)*devicePixelRatio}})
  },
  enableRoot(){useProjects.setState(state=>({projects:state.projects.map(value=>value.id===project.id?{...value,rootPath:"C:/command-shell-fixture"}:value)}))},
  setTheme(next:"dark"|"bright"){useFriday.getState().setTheme(next);useSettings.setState(state=>({saved:{...state.saved,appearance:{...state.saved.appearance,theme:next}},draft:{...state.draft,appearance:{...state.draft.appearance,theme:next}}}))},
}
declare global {interface Window {commandShellFixture:typeof fixture}}
window.commandShellFixture=fixture
const client=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}})
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}><Console/><DailyWorkHost/></QueryClientProvider>)
