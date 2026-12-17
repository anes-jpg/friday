import { useId, useRef, useState, useEffect, type ReactNode, type RefObject } from "react"
import { LayoutGroup, motion } from "motion/react"
import { ArrowUp, AlignLeft, ChevronDown, List, Mic, MicOff, Paperclip, Plus, Send, Square, Slash } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Textarea } from "@/components/ui/textarea"
import { StateSwap } from "@/components/ui/state-swap"
import { useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation"
import { isDesktop } from "@/lib/ipc"
import { filterSlash, slashQuery, type SlashCommand } from "@/lib/slash-commands"
import { SlashPicker } from "./SlashPicker"
import "@/styles/composer-aura.css"

function AnswerMenu({ expanded, onToggle }: { expanded: boolean; onToggle: () => void }) {
  const label = expanded ? "Detailed" : "Concise"
  const Icon = expanded ? List : AlignLeft
  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <button type="button" className="hq-answer" aria-label={"Answer length, " + label} title={"Answer length, " + label}>
        <Icon size={15} aria-hidden="true" /><span>{label}</span><ChevronDown size={13} aria-hidden="true" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent side="top" align="center" collisionPadding={16} sideOffset={8} className="hq-answer-menu" aria-label="Answer length">
      <DropdownMenuRadioGroup value={label} onValueChange={value => { if (value !== label) onToggle() }}>
        <DropdownMenuRadioItem value="Concise"><AlignLeft size={14} />Concise</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="Detailed"><List size={14} />Detailed</DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>
}

/** Adapted from konsstepnov's Assistant Composer on 21st.dev (demo 38323).
 * https://21st.dev/@konsstepnov/components/assistant-composer
 * Retains FRIDAY's controlled draft and native actions. CSS bounds growth;
 * answer-mode radios use fixed geometry instead of spring/width animation.
 */
export function FridayComposer({ value, onValueChange, onSubmit, onVoice, onStop, busy,
  isListening = false, expanded = false, onToggleExpanded, textareaRef, onAttach, context, scopeControl, commands = [], onCommand,
  placeholder = "Ask FRIDAY, or type / for commands…", disabled = false,
}: {
  value: string; onValueChange: (value: string) => void; onSubmit: () => void
  onVoice: () => void; onStop: () => void; busy: boolean; isListening?: boolean
  expanded?: boolean; onToggleExpanded?: () => void; textareaRef?: RefObject<HTMLTextAreaElement | null>
  onAttach?: () => void; context?: ReactNode; scopeControl?: ReactNode
  commands?: SlashCommand[]; onCommand?: (command:SlashCommand)=>void
  placeholder?: string; disabled?: boolean
}) {
  const localRef = useRef<HTMLTextAreaElement>(null)
  const ref = textareaRef || localRef
  const id = useId()
  const formRef = useRef<HTMLFormElement>(null)
  const { reduced, transition } = useWorkspaceMotion()
  const [menuRequested, setMenuRequested] = useState(false)
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !formRef.current?.contains(event.target)) {
        setMenuRequested(false); setDismissed(true)
      }
    }
    document.addEventListener("pointerdown", dismiss)
    return () => document.removeEventListener("pointerdown", dismiss)
  }, [])
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    let intersecting = false
    const update = () => setVisible(intersecting && document.visibilityState === "visible")
    const observer = new IntersectionObserver(entries => { intersecting = entries.some(entry => entry.isIntersecting); update() })
    if (formRef.current) observer.observe(formRef.current)
    document.addEventListener("visibilitychange", update)
    return () => { observer.disconnect(); document.removeEventListener("visibilitychange", update) }
  }, [])
  const [cursor,setCursor]=useState(value.length), [dismissed,setDismissed]=useState(false), [active,setActive]=useState(0), [composing,setComposing]=useState(false), [focused,setFocused]=useState(false)
  const query=menuRequested ? "/" : slashQuery(value,cursor), results=query === null ? [] : filterSlash(commands,query)
  const locked = busy || disabled || (Boolean(scopeControl) && isListening)
  const open=Boolean(onCommand && query !== null && !dismissed && !composing && !locked && (focused || menuRequested))
  useEffect(() => { if (locked) setMenuRequested(false) }, [locked])
  const listId=`${id}-slash`
  useEffect(()=>{setActive(0);setDismissed(false);setCursor(value.length)},[value])
  useEffect(()=>{if(open)document.getElementById(`${listId}-${results[active]?.id}`)?.scrollIntoView({block:"nearest"})},[active,open,listId,results[active]?.id])
  const choose=(command:SlashCommand)=>{if(locked)return;setDismissed(true);setMenuRequested(false);onCommand?.(command)}
  const submit=()=>{if(locked)return;if(open && results[active])choose(results[active]);else if(value.trim())onSubmit()}
  const state = busy ? "working" : isListening ? "listening" : "ready"
  return <form ref={formRef} className="talk-composer assistant-composer" data-state={state} data-focused={focused} data-aura-motion={!reduced && visible && (focused || busy || isListening) ? "on" : "off"} aria-label="Compose a message"
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setMenuRequested(false) }}
    onSubmit={event => { event.preventDefault(); submit() }}>
    {open && <SlashPicker id={listId} commands={results} active={active} onActive={setActive} onSelect={choose}/>}
    <div className="composer-aura" aria-hidden="true"><div className="composer-aura-field" /></div>
    <div className="talk-composer-context" data-slot="composer-context">{context}</div>
    <Textarea ref={ref} value={value} readOnly={disabled} onChange={event => {setMenuRequested(false);onValueChange(event.target.value);setCursor(event.target.selectionStart)}}
      onSelect={event=>setCursor(event.currentTarget.selectionStart)} onFocus={()=>setFocused(true)} onBlur={()=>setFocused(false)}
      onCompositionStart={()=>setComposing(true)} onCompositionEnd={()=>setComposing(false)}
      aria-controls={open ? listId : undefined} aria-expanded={open} aria-autocomplete={onCommand ? "list" : undefined} aria-activedescendant={open && results[active] ? `${listId}-${results[active].id}` : undefined}
      onKeyDown={event => {
        if(event.nativeEvent.isComposing || event.keyCode === 229 || composing)return
        if(open && event.key === "Tab" && !results.length){setDismissed(true);setMenuRequested(false);return}
        if(open && ["ArrowDown","ArrowUp","Enter","Tab","Escape"].includes(event.key) && !event.shiftKey){event.preventDefault();event.stopPropagation();if(event.key === "Escape"){setDismissed(true);setMenuRequested(false)}else if(results.length){if(event.key === "ArrowDown")setActive((active+1)%results.length);else if(event.key === "ArrowUp")setActive((active-1+results.length)%results.length);else choose(results[active])}return}
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
          event.preventDefault(); submit()
        }
        if (event.key === "Escape" && busy) { event.preventDefault(); onStop() }
      }} rows={2} aria-label="Message FRIDAY" placeholder={placeholder}
      className="resize-none border-0 bg-transparent p-0 shadow-none focus-visible:ring-0 text-[hsl(var(--ink))]" />
    <div className="talk-composer-footer">
      <div className="composer-tools">
        {onCommand && <Button type="button" variant="ghost" size="icon" aria-label="Open slash commands" title="Commands (type /)" disabled={locked} aria-expanded={open} aria-controls={open ? listId : undefined} onMouseDown={event => event.preventDefault()} onClick={() => { setDismissed(open); setMenuRequested(!open); ref.current?.focus() }}>{scopeControl ? <Plus size={16} /> : <Slash size={16} />}</Button>}
        {scopeControl}
        {scopeControl && onToggleExpanded && <AnswerMenu expanded={expanded} onToggle={onToggleExpanded} />}
        {onAttach && <Button type="button" variant="ghost" size="icon" aria-label="Attach source" title="Attach files, links, or a saved source" onClick={onAttach}><Paperclip size={16} /></Button>}
        <Button type="button" variant="ghost" size="icon" className="composer-voice" onClick={onVoice} disabled={!isDesktop || (Boolean(scopeControl) && (disabled || busy) && !isListening)}
          aria-label={isListening ? "Stop listening" : "Start voice input"}
          title={isDesktop ? "Voice input (Alt+Shift)" : "Voice input requires the Windows app"}>
          <StateSwap state={isListening ? "listening" : "ready"}>{isListening ? <MicOff size={17} /> : <Mic size={17} />}</StateSwap>
          {scopeControl && <span className="hq-voice-label">{isListening ? "Stop" : "Voice"}</span>}
        </Button>
        {!scopeControl && onToggleExpanded && <LayoutGroup id={id}>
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
        aria-label={busy ? "Stop response" : "Send message"} disabled={!busy && (locked || !value.trim())} className="composer-send">
        <StateSwap state={busy ? "stop" : "send"}>{busy ? <Square size={15} fill="currentColor" /> : scopeControl ? <Send size={15} /> : <ArrowUp size={20} />}</StateSwap>
      </Button>
    </div>
    <div className="composer-caption"><span className="composer-state" role="status">{busy ? "Working on your request" : isListening ? "Listening to you" : isDesktop ? "Ready for your next request" : "Desktop preview"}</span><span className="composer-key-hint">{busy ? "Esc to stop" : "Enter to send · Shift + Enter for a new line"}</span></div>
  </form>
}
