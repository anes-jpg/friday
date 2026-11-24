import React from "react"
import { createRoot } from "react-dom/client"
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import type { PageSnapshot } from "../../src/lib/browser-session"

let sequence=0, cancelPicker=false, pickerDelay:Promise<void>|null=null, releasePicker:(()=>void)|null=null
const calls:Array<{command:string;args:Record<string,unknown>}>=[]
const label="browser-session-550e8400-e29b-41d4-a716-446655440009",other="browser-session-550e8400-e29b-41d4-a716-446655440008"
const page:PageSnapshot={label,url:"https://example.test/contact",title:"Atelier Atlas · contact",snapshotId:"",text:"Contact us · Nous contacter · تواصل معنا",actions:[
  {node:1,label:"Votre nom",role:"input",kind:"fill",value:"Renée",disabled:false,options:[],frame:"main",frameUrl:"https://example.test/contact"},
  {node:2,label:"Pièce jointe · المرفق",role:"input",kind:"upload",value:"",disabled:false,options:[],frame:"frame-1",frameUrl:"https://example.test/form",accept:".pdf,.png",multiple:false},
  {node:3,label:"Ouvrir la confirmation",role:"button",kind:"click",value:"",disabled:false,options:[],frame:"main",frameUrl:"https://example.test/contact"},
],frames:[{id:"frame-1",label:"Contact form",url:"https://example.test/form",status:"readable"},{id:"frame-2",label:"Client portal",url:"https://portal.example.test/widget",status:"cross-origin"}],activity:[{kind:"popup",status:"blocked",url:"https://example.test/confirmation"},{kind:"download",status:"blocked",url:"https://example.test/receipt.pdf"},{kind:"download",status:"verified",url:"https://example.test/previous.pdf",path:"C:\\FRIDAY\\browser-downloads\\receipt\\résumé.pdf",sha256:"a".repeat(64),size:12}]}
mockIPC(async(command,payload)=>{
  const args=(payload||{}) as Record<string,unknown>;calls.push({command,args})
  if(command==="list_browser_sessions")return[{label,url:page.url,title:page.title},{label:other,url:"https://example.test/second",title:"Other window"}]
  if(command==="read_browser_session")return{...page,label:String(args.label),snapshotId:`snapshot-${++sequence}`}
  if(command==="open_browser_session")return label
  if(command==="choose_browser_upload"){if(pickerDelay)await pickerDelay;return cancelPicker?null:{token:"selected-by-native-picker",files:[{name:"résumé · ملف.pdf",size:231456,type:"application/pdf",lastModified:123,sha256:"b".repeat(64)}]}}
  if(command==="submit_utterance")return{run_id:`fixture-${calls.length}`,say:"Review the full details and say confirm to continue.",show:JSON.stringify(args.toolCall),tool_calls:[],tokens:0}
  if(["create_thread","add_message","rename_thread","barge_in"].includes(command))return null
  throw new Error(`Unexpected browser fixture command: ${command}`)
},{shouldMockEvents:true});mockWindows("main")
const [{BrowserTab},{useDailyWork},{useFriday}]=await Promise.all([import("../../src/surfaces/console/BrowserTab"),import("../../src/lib/daily-work"),import("../../src/lib/store")])
useDailyWork.setState({ready:true,error:null,contextProjectId:"starting-project"});useFriday.setState({threads:[],activeThreadId:null,orb:"idle"})
const fixture={calls,cancelPicker(value:boolean){cancelPicker=value},holdPicker(){pickerDelay=new Promise<void>(resolve=>{releasePicker=resolve})},releasePicker(){releasePicker?.();pickerDelay=null},switchProject(){useDailyWork.setState({contextProjectId:"other-project"})},resetProject(){useDailyWork.setState({contextProjectId:"starting-project"})}}
declare global{interface Window{browserWorkflowFixture:typeof fixture}}
window.browserWorkflowFixture=fixture
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient()}><div className="friday-workspace h-screen flex flex-col"><nav className="flex gap-4 p-4 shrink-0" aria-label="Fixture controls"><button onClick={()=>useFriday.getState().toggleTheme()}>Toggle light theme</button></nav><div className="flex-1 min-h-0"><BrowserTab/></div></div></QueryClientProvider>)
