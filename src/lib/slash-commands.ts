import type { ExtensionPackage } from "./extensions"
import type { CreativeView } from "./creative/schema"
import { serviceCatalog, type ServiceId } from "./service-catalog"
import { workspaceActions, type ProjectWorkspaceView } from "./workspace-actions"

export type SlashCommand = { id:string; name:string; description:string; group:"Create" | "Navigate" | "Plugins"; action:
  { kind:"editor"; view:CreativeView } | { kind:"navigate"; tab:"projects" | "skills" } | { kind:"workspace"; actionId:string } | {kind:"work";view:ProjectWorkspaceView} | {kind:"service";workflow:ServiceId} | {kind:"artifact";format:"markdown"|"code"|"csv"|"mermaid"|"json"|"text"} | { kind:"openmotion" } | { kind:"new" } | { kind:"help" } |
  { kind:"plugin"; extensionId:string; commandIndex:number } }
const builtins: SlashCommand[] = [
  {id:"openmotion",name:"/openmotion",description:"Make a video here with a reviewed brief and real export preview",group:"Create",action:{kind:"openmotion"}},
  {id:"document",name:"/document",description:"Start a temporary document in this conversation",group:"Create",action:{kind:"artifact",format:"markdown"}},
  {id:"note",name:"/note",description:"Keep a temporary note and decide where to save it",group:"Create",action:{kind:"artifact",format:"markdown"}},
  {id:"code",name:"/code",description:"Draft a code artifact without leaving this chat",group:"Create",action:{kind:"artifact",format:"code"}},
  {id:"table",name:"/table",description:"Draft a table to save or export as CSV",group:"Create",action:{kind:"artifact",format:"csv"}},
  {id:"diagram",name:"/diagram",description:"Draft an editable Mermaid diagram artifact",group:"Create",action:{kind:"artifact",format:"mermaid"}},
  {id:"json",name:"/json",description:"Draft structured JSON to inspect, save or export",group:"Create",action:{kind:"artifact",format:"json"}},
  {id:"text",name:"/text",description:"Start a temporary plain-text file in this chat",group:"Create",action:{kind:"artifact",format:"text"}},
  {id:"animation",name:"/animation",description:"Stage a temporary animation before opening the motion editor",group:"Create",action:{kind:"editor",view:"motion"}},
  {id:"nodes",name:"/nodes",description:"Edit a node workflow",group:"Create",action:{kind:"editor",view:"nodes"}},
  {id:"web",name:"/web",description:"Open Web Studio",group:"Create",action:{kind:"editor",view:"web"}},
  {id:"3d",name:"/3d",description:"Make and edit a 3D model",group:"Create",action:{kind:"editor",view:"scene"}},
  {id:"motion",name:"/motion",description:"Animate a sequence and export video",group:"Create",action:{kind:"editor",view:"motion"}},
  {id:"video",name:"/video",description:"Edit clips with the OpenCut video foundation",group:"Create",action:{kind:"editor",view:"video"}},
  {id:"studio",name:"/studio",description:"Open the creative workspace",group:"Create",action:{kind:"editor",view:"nodes"}},
  {id:"new",name:"/new",description:"Start a new conversation",group:"Navigate",action:{kind:"new"}},
  {id:"projects",name:"/projects",description:"Open your projects",group:"Navigate",action:{kind:"navigate",tab:"projects"}},
  {id:"extensions",name:"/extensions",description:"Manage skills, plugins and MCP",group:"Navigate",action:{kind:"navigate",tab:"skills"}},
  {id:"help",name:"/help",description:"Show available slash commands",group:"Navigate",action:{kind:"help"}},
]
export function slashCommands(packages: ExtensionPackage[]): SlashCommand[] {
  const workspaceCommands: SlashCommand[] = workspaceActions.map(action => ({ id: action.id, name: action.slash.name, description: action.slash.description || action.description, group: action.slash.group,
    action: action.entry === "workflow" && action.scope === "project" ? { kind: "work", view: action.view } : { kind: "workspace", actionId: action.id } }))
  return [...builtins,...workspaceCommands,...serviceCatalog.map(service=>({id:`service-${service.id}`,name:`/service/${service.id}`,description:service.title,group:"Create" as const,action:{kind:"service" as const,workflow:service.id}})),...packages.filter(p => p.enabled && p.kind === "plugin").flatMap(p => p.commands.map((c,i) => ({ id:`plugin-${p.id}-${i}`,name:`/plugin/${p.id}/${i+1}`,description:`${p.name}: ${c.name} · review before execution`,group:"Plugins" as const,action:{kind:"plugin" as const,extensionId:p.id,commandIndex:i} })))]
}
export function slashQuery(value:string, cursor=value.length):string | null {
  const head=value.slice(0,cursor)
  if (!/^\/[a-z0-9/-]*$/i.test(head) || cursor !== value.length) return null
  return head.toLowerCase()
}
export function filterSlash(commands:SlashCommand[],query:string):SlashCommand[] {
  if(query === "/")return ["Create","Navigate","Plugins"].flatMap(group=>commands.filter(command=>command.group===group))
  return [...commands.filter(c=>c.name === query),...commands.filter(c=>c.name !== query && c.name.startsWith(query)),...commands.filter(c=>!c.name.startsWith(query) && c.description.toLowerCase().includes(query.slice(1)))]
}
export function exactSlash(commands:SlashCommand[],value:string):SlashCommand | undefined {
  return commands.find(c => c.name === value.trim().toLowerCase())
}
export function pluginRequest(command: SlashCommand, packages: ExtensionPackage[]) {
  if (command.action.kind !== "plugin") throw new Error("Choose a plugin command")
  const action=command.action, extension=packages.find(p => p.id === action.extensionId && p.enabled && p.kind === "plugin"), entry=extension?.commands[action.commandIndex]
  if (!extension || !entry) throw new Error("This plugin was disabled, changed or removed. Choose its command again.")
  return { text:`Run the reviewed ${entry.name} command from ${extension.name}.`,toolCall:{name:entry.tool,args:structuredClone(entry.args)} }
}
