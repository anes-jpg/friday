import { motion } from "motion/react"
import { useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation"
import type { SlashCommand } from "@/lib/slash-commands"
import "@/styles/slash-commands.css"
/** Adapted from Watermelon command-search: grouped results, keyboard selection.
 * https://ui.watermelon.sh/animated-components/command-search
 * No global shortcuts, blur, shared-layout animation or demonstration actions. */
export function SlashPicker({id,commands,active,onActive,onSelect}:{id:string;commands:SlashCommand[];active:number;onActive:(index:number)=>void;onSelect:(command:SlashCommand)=>void}) {
  const {transition}=useWorkspaceMotion()
  return <motion.div className="slash-picker" initial={{opacity:0,y:4}} animate={{opacity:1,y:0}} transition={transition}>
    <div className="slash-picker-caption"><span>Commands</span><span>↑ ↓ select · Enter open · Esc close</span></div>
    <div id={id} role="listbox" aria-label="Slash commands">{(["Create","Navigate","Plugins"] as const).map(group => {
      const items=commands.filter(c => c.group === group)
      return items.length ? <div role="group" aria-label={group} key={group}><span className="slash-group">{group}</span>{items.map(command => {const index=commands.indexOf(command);return <button type="button" role="option" id={`${id}-${command.id}`} aria-selected={index === active} key={command.id} onMouseDown={e=>e.preventDefault()} onMouseEnter={()=>onActive(index)} onClick={()=>onSelect(command)}><strong>{command.name}</strong><span>{command.description}</span></button>})}</div> : null
    })}{!commands.length && <p className="slash-empty">No matching commands. Edit your query or press Escape to send it as a message.</p>}</div>
  </motion.div>
}
