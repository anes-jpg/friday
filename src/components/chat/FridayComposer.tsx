import { useId, useRef, useState, useEffect, type ReactNode, type RefObject } from "react"
import { LayoutGroup, motion } from "motion/react"
import { ArrowUp, AlignLeft, List, Mic, MicOff, Paperclip, Square } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { StateSwap } from "@/components/ui/state-swap"
import { useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation"
import { isDesktop } from "@/lib/ipc"
import { filterSlash, slashQuery, type SlashCommand } from "@/lib/slash-commands"
import { SlashPicker } from "./SlashPicker"

/** Adapted from konsstepnov's Assistant Composer on 21st.dev (demo 38323).
 * https://21st.dev/@konsstepnov/components/assistant-composer
 * Retains FRIDAY's controlled draft and native actions. CSS bounds growth;
 * answer-mode radios use fixed geometry instead of spring/width animation.
 */
export function FridayComposer({ value, onValueChange, onSubmit, onVoice, onStop, busy,
  isListening = false, expanded = false, onToggleExpanded, textareaRef, onAttach, context, commands = [], onCommand,
}: {
  value: string; onValueChange: (value: string) => void; onSubmit: () => void
  onVoice: () => void; onStop: () => void; busy: boolean; isListening?: boolean
  expanded?: boolean; onToggleExpanded?: () => void; textareaRef?: RefObject<HTMLTextAreaElement | null>
  onAttach?: () => void; context?: ReactNode
  commands?: SlashCommand[]; onCommand?: (command:SlashCommand)=>void
}) {
  const localRef = useRef<HTMLTextAreaElement>(null)
  const ref = textareaRef || localRef
  const id = useId()
  const { reduced, transition } = useWorkspaceMotion()
  const [cursor,setCursor]=useState(value.length), [dismissed,setDismissed]=useState(false), [active,setActive]=useState(0), [composing,setComposing]=useState(false), [focused,setFocused]=useState(false)
  const query=slashQuery(value,cursor), results=query === null ? [] : filterSlash(commands,query)
  const open=Boolean(onCommand && query !== null && !dismissed && !composing && !busy && focused)
  const listId=`${id}-slash`
  useEffect(()=>{setActive(0);setDismissed(false);setCursor(value.length)},[value])
  useEffect(()=>{if(open)document.getElementById(`${listId}-${results[active]?.id}`)?.scrollIntoView({block:"nearest"})},[active,open,listId,results[active]?.id])
  const choose=(command:SlashCommand)=>{setDismissed(true);onCommand?.(command)}
  const submit=()=>{if(open && results[active])choose(results[active]);else if(value.trim() && !busy)onSubmit()}
  const state = busy ? "working" : isListening ? "listening" : "ready"
  return <form className="talk-composer assistant-composer" data-state={state} aria-label="Compose a message"
    onSubmit={event => { event.preventDefault(); submit() }}>
    {open && <SlashPicker id={listId} commands={results} active={active} onActive={setActive} onSelect={choose}/>}
    <div className="talk-composer-context">{context}</div>
    <Textarea ref={ref} value={value} onChange={event => {onValueChange(event.target.value);setCursor(event.target.selectionStart)}}
      onSelect={event=>setCursor(event.currentTarget.selectionStart)} onFocus={()=>setFocused(true)} onBlur={()=>setFocused(false)}
      onCompositionStart={()=>setComposing(true)} onCompositionEnd={()=>setComposing(false)}
      aria-controls={open ? listId : undefined} aria-expanded={open} aria-autocomplete={onCommand ? "list" : undefined} aria-activedescendant={open && results[active] ? `${listId}-${results[active].id}` : undefined}
      onKeyDown={event => {
        if(event.nativeEvent.isComposing || event.keyCode === 229 || composing)return
        if(open && ["ArrowDown","ArrowUp","Enter","Tab","Escape"].includes(event.key) && !event.shiftKey){event.preventDefault();event.stopPropagation();if(event.key === "Escape")setDismissed(true);else if(results.length){if(event.key === "ArrowDown")setActive((active+1)%results.length);else if(event.key === "ArrowUp")setActive((active-1+results.length)%results.length);else choose(results[active])}return}
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
          event.preventDefault(); submit()
        }
        if (event.key === "Escape" && busy) { event.preventDefault(); onStop() }
      }} rows={2} aria-label="Message FRIDAY" placeholder="Ask, create, or work on something…"
      className="resize-none border-0 bg-transparent p-0 shadow-none focus-visible:ring-0 text-[hsl(var(--ink))]" />
    <div className="talk-composer-footer">
      <div className="composer-tools">
        {onAttach && <Button type="button" variant="ghost" size="icon" aria-label="Attach source" title="Attach files, links, or a saved source" onClick={onAttach}><Paperclip size={16} /></Button>}
        <Button type="button" variant="ghost" size="icon" onClick={onVoice} disabled={!isDesktop}
          aria-label={isListening ? "Stop listening" : "Start voice input"}
          title={isDesktop ? "Voice input (Alt+Shift)" : "Voice input requires the Windows app"}>
          <StateSwap state={isListening ? "listening" : "ready"}>{isListening ? <MicOff size={17} /> : <Mic size={17} />}</StateSwap>
        </Button>
        {onToggleExpanded && <LayoutGroup id={id}>
          <fieldset className="composer-modes"><legend className="sr-only">Answer length</legend>
            {[{ value: false, label: "Concise", icon: AlignLeft }, { value: true, label: "Detailed", icon: List }].map(mode => <label key={mode.label} className="composer-mode">
              <input type="radio" className="sr-only" name={id} checked={expanded === mode.value} onChange={() => { if (expanded !== mode.value) onToggleExpanded() }} />
              {expanded === mode.value && <motion.span className="composer-mode-highlight" layoutId={reduced ? undefined : "answer-mode"} transition={transition} />}
              <mode.icon size={14} aria-hidden="true" /><span>{mode.label}</span>
            </label>)}
          </fieldset>
        </LayoutGroup>}
      </div>
      <Button type={busy ? "button" : "submit"} size="icon" onClick={busy ? onStop : undefined}
        aria-label={busy ? "Stop response" : "Send message"} disabled={!busy && !value.trim()} className="composer-send">
        <StateSwap state={busy ? "stop" : "send"}>{busy ? <Square size={15} fill="currentColor" /> : <ArrowUp size={20} />}</StateSwap>
      </Button>
    </div>
    <div className="composer-caption"><span className="composer-state" role="status">{busy ? "Working on your request" : isListening ? "Listening to you" : isDesktop ? "Ready for your next request" : "Desktop preview"}</span><span className="composer-key-hint">{busy ? "Esc to stop" : "Enter to send · Shift + Enter for a new line"}</span></div>
  </form>
}
