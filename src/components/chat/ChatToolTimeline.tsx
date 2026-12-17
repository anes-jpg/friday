import { useId, useMemo, useRef, useState } from "react"
import { ChevronDown } from "lucide-react"
import type { ToolCall } from "@/lib/types"
import { ToolCallCard } from "@/surfaces/console/ToolCallCard"
import { ChatWorkSteps } from "./ChatWorkSteps"
import { Input } from "@/components/ui/input"
import { findRecordedTools, toolNeedsAttention } from "@/lib/chat-tool-history"
import { fromToolCalls } from "@/lib/chat-work-steps"
import "@/styles/chat-reference-patterns.css"

/** ToolUsed reference: icon rows retain real calls, statuses and expandable payloads. */
export function ChatToolTimeline({ calls }: { calls: ToolCall[] }) {
  const [expanded, setExpanded] = useState(false)
  const [query, setQuery] = useState("")
  const [attentionOnly, setAttentionOnly] = useState(false)
  const searchInput = useRef<HTMLInputElement>(null)
  const rowsId = useId()
  const active = calls.some(call => call.status === "running")
  const attention = calls.filter(toolNeedsAttention).length
  const visible = useMemo(() => findRecordedTools(calls, query, attentionOnly), [calls, query, attentionOnly])
  return <section className="chat-tool-timeline" aria-label="Recorded tool activity">
    <ChatWorkSteps steps={fromToolCalls(calls)} compact defaultOpen={active || attention > 0}>
    <button type="button" className="chat-tools-toggle" aria-expanded={expanded} aria-controls={rowsId} onClick={() => setExpanded(!expanded)}>
      <span>{expanded ? "Hide tool details" : "Inspect tool details"}</span>
      <ChevronDown size={14} aria-hidden="true" className={expanded ? "is-expanded" : ""} />
    </button>
    </ChatWorkSteps>
    {expanded && <div id={rowsId}>
      <div className="chat-tool-filters"><div role="group" aria-label="Tool result filter"><button type="button" aria-pressed={!attentionOnly} onClick={() => setAttentionOnly(false)}>All {calls.length}</button><button type="button" aria-pressed={attentionOnly} onClick={() => setAttentionOnly(true)}>Needs attention {attention}</button></div><Input ref={searchInput} type="search" aria-label="Search recorded tools" placeholder="Find tool or result…" value={query} onChange={event => setQuery(event.target.value)} maxLength={240} /></div>
      {visible.length ? <ol className="chat-tool-rows">{visible.map(call => <li key={call.id}><ToolCallCard call={call} /></li>)}</ol> : <p className="chat-tool-empty" role="status">{query.trim() ? "No recorded tools match this search." : "No failed, refused or interrupted tools."}</p>}
      {(query.trim() || attentionOnly) && <button type="button" className="chat-tool-clear" onClick={() => { setQuery(""); setAttentionOnly(false); searchInput.current?.focus() }}>Show all tools</button>}
    </div>}
  </section>
}
