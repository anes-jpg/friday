import React from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

let revision = 0
let packages: unknown[] = []
let windowsReads = 0
const scenario = new URLSearchParams(location.search).get("scenario")
mockIPC((command, payload) => {
  const args = (payload || {}) as Record<string, unknown>
  if (command === "extension_list") return {revision,packages}
  if (command === "extension_save") { if (revision !== args.revision) throw new Error("Fixture revision mismatch"); packages = args.packages as unknown[]; revision++; return {revision,packages} }
  if (command === "mcp_list") return {revision:0,servers:[]}
  if (command === "mcp_registry") return {servers:[],metadata:{}}
  if (command === "desktop_app_inventory") {
    if (scenario === "invalid-apps") return [{name:"Malformed fixture app"}]
    if (scenario === "large") return Array.from({length:125}, (_, index) => ({name:`Fixture app ${String(index + 1).padStart(3,"0")}`,appId:`Fixture.App${index + 1}!App`}))
    return [{name:"Fixture Editor",appId:"Test.Editor!App"},{name:"Fixture Notes with a very long name",appId:"Test.Notes!App"}]
  }
  if (command === "list_windows") {windowsReads++; return [{hwnd:100,title:`Fixture editor window ${windowsReads}`,process_name:"fixture-editor.exe",pid:123,is_active:true},{hwnd:101,title:`Fixture editor window ${windowsReads}`,process_name:"fixture-editor.exe",pid:124,is_active:false}]}
  if (command === "submit_utterance") {localStorage.setItem("desktop-fixture-request",JSON.stringify(args)); return {say:"Fixture request captured.",show:"No Windows app was opened by this test fixture.",tools:[],run_id:"fixture-run"}}
  if (command === "create_thread") return {id:args.id ?? "fixture-thread",title:"Fixture thread"}
  if (["add_message","set_active_thread","rename_thread","save_setting"].includes(command)) return null
  if (["get_facts","get_threads","get_messages","get_thread_tool_history"].includes(command)) return []
  if (command === "get_active_thread") return null
  throw new Error(`Unexpected fixture IPC: ${command}`)
})
const { SkillsTab } = await import("../../src/surfaces/console/SkillsTab")
const { useSettings } = await import("../../src/lib/settings")
const { useFriday } = await import("../../src/lib/store")
useFriday.setState({mode:"command"})
useSettings.setState(s => ({saved:{...s.saved,appearance:{...s.saved.appearance,motion:"reduced"}}}))
const theme = new URLSearchParams(location.search).get("theme") || "dark"
document.documentElement.classList.toggle("dark",theme === "dark")
document.documentElement.classList.toggle("light",theme === "bright")
document.documentElement.dataset.theme = theme
document.documentElement.classList.add("reduce-motion")
createRoot(document.getElementById("root")!).render(<main className="friday-workspace h-screen flex flex-col"><p>Isolated UI fixture — sample data, no apps opened or servers connected.</p><SkillsTab/></main>)
