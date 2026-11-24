import { useId, useMemo, useState } from "react"
import { ChevronDown } from "lucide-react"
import type { ToolCall } from "@/lib/types"
import { ToolCallCard } from "@/surfaces/console/ToolCallCard"
import { ToolSourceMark } from "./ToolSourceMark"
import { Input } from "@/components/ui/input"
import { findRecordedTools, recordedToolStatusSummary, toolNeedsAttention } from "@/lib/chat-tool-history"
import "@/styles/chat-reference-patterns.css"

/** ToolUsed reference: icon rows retain real calls, statuses and expandable payloads. */
export function ChatToolTimeline({ calls }: { calls: ToolCall[] }) {
  const [expanded, setExpanded] = useState(false)
  const [query, setQuery] = useState("")
  const [attentionOnly, setAttentionOnly] = useState(false)
  const rowsId = useId()
  const active = calls.some(call => call.status === "running")
  const attention = calls.filter(toolNeedsAttention).length
  const visible = useMemo(() => findRecordedTools(calls, query, attentionOnly), [calls, query, attentionOnly])
  return <section className="chat-tool-timeline" aria-label="Recorded tool activity">
    <button type="button" className="chat-tools-toggle" aria-expanded={expanded} aria-controls={rowsId} onClick={() => setExpanded(!expanded)}>
      <span className="chat-tool-stack" aria-hidden="true">{calls.slice(0, 4).map(call => <ToolSourceMark key={call.id} call={call} active={call.status === "running"} />)}</span><span>{active ? "Using" : "Recorded"} {calls.length} tool{calls.length === 1 ? "" : "s"}</span>
      <ChevronDown size={14} aria-hidden="true" className={expanded ? "is-expanded" : ""} />
    </button>
    <p className="chat-tool-status-summary">{recordedToolStatusSummary(calls)}</p>
    {expanded && <div id={rowsId}>
      <div className="chat-tool-filters"><div role="group" aria-label="Tool result filter"><button type="button" aria-pressed={!attentionOnly} onClick={() => setAttentionOnly(false)}>All {calls.length}</button><button type="button" aria-pressed={attentionOnly} onClick={() => setAttentionOnly(true)}>Needs attention {attention}</button></div><Input type="search" aria-label="Search recorded tools" placeholder="Find tool or result…" value={query} onChange={event => setQuery(event.target.value)} maxLength={240} /></div>
      {visible.length ? <ol className="chat-tool-rows">{visible.map(call => <li key={call.id}><ToolCallCard call={call} /></li>)}</ol> : <p className="chat-tool-empty" role="status">{query.trim() ? "No recorded tools match this search." : "No failed, refused or interrupted tools."}</p>}
      {(query.trim() || attentionOnly) && <button type="button" className="chat-tool-clear" onClick={() => { setQuery(""); setAttentionOnly(false) }}>Show all tools</button>}
    </div>}
  </section>
}
