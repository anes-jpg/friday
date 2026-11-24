import { useState, type ReactNode } from "react"
import { ChevronDown, Wrench } from "lucide-react"
import { ToolSourceMark } from "@/components/chat/ToolSourceMark"
import { useMcp } from "@/lib/mcp"
import { toolSummary } from "@/lib/chat-tool-history"
import type { ToolCall } from "@/lib/types"
import "@/styles/chat-reference-patterns.css"

export type ToolPhase = "queued" | "running" | "verifying" | "complete" | "failed" | "refused" | "cancelled" | "interrupted"
export type ToolCallCardProps =
  | { name: string; target?: string; phase: ToolPhase; summary: string; expanded: boolean; onExpandedChange: (value: boolean) => void; children?: ReactNode; call?: never }
  | { call: ToolCall; name?: never; target?: never; phase?: never; summary?: never; expanded?: never; onExpandedChange?: never; children?: never }
const labels: Record<ToolPhase, string> = { queued: "Queued", running: "Running", verifying: "Verifying", complete: "Complete", failed: "Failed", refused: "Refused", cancelled: "Cancelled", interrupted: "Interrupted" }

/** ToolCallCard reference adapted to FRIDAY's actual result and neutral completion state. */
export function ToolCallCard(props: ToolCallCardProps) {
  const [internalExpanded, setInternalExpanded] = useState(false)
  const servers = useMcp(state => state.servers)
  const call = props.call
  const name = call?.name || props.name || "Tool"
  const phase: ToolPhase = call ? call.status === "pending" ? "queued" : call.status === "ok" ? "complete" : call.status : props.phase || "queued"
  const expanded = call ? internalExpanded : props.expanded
  const setExpanded = call ? setInternalExpanded : props.onExpandedChange
  const busy = phase === "running" || phase === "verifying"
  const failed = phase === "failed" || phase === "refused" || phase === "interrupted"
  const prefix = name.split(".")[0]
  const serverId = call?.args.serverId
  const toolName = call?.args.tool
  const server = typeof serverId === "string" ? servers.find(item => item.config.id === serverId) : undefined
  const title = typeof toolName === "string" ? server?.status.tools.find(item => item.name === toolName)?.title || toolName : name
  const source = server?.config.name || (prefix === "mcp" ? "MCP" : prefix === "fs" ? "Files" : prefix === "shell" ? "Terminal" : prefix === "browser" || prefix === "web" ? "Browser" : prefix === "agent" ? "Agent" : "Desktop tool")
  return <article className="chat-tool-card" data-tool-status={call?.status || phase}>
    <button type="button" className="chat-tool-toggle" aria-expanded={expanded} onClick={() => setExpanded?.(!expanded)}>
      {call ? <ToolSourceMark call={call} active={busy} /> : <span className="chat-tool-icon" data-active={busy}><Wrench size={16} aria-hidden="true" /></span>}
      <span className="chat-tool-label"><strong>{title}</strong><small>{source}</small></span>
      {call?.duration_ms !== undefined && <span className="chat-tool-state">{call.duration_ms} ms</span>}
      <span className="chat-tool-state" data-active={busy} data-failed={failed}>{labels[phase]}</span><ChevronDown size={14} aria-hidden="true" />
    </button>
    <p className="chat-tool-summary">{call ? toolSummary(call) : props.summary}</p>
    {expanded && <div className="chat-tool-payload">{call ? <><small>Arguments</small><pre>{JSON.stringify(call.args, null, 2)}</pre><small>Recorded result</small><pre>{call.output ?? "No result text recorded"}</pre>{call.started_at && <small>Started: {call.started_at}</small>}{call.undoable && <small>Undo support was recorded. Open Run history for its current receipt.</small>}</> : props.children}</div>}
  </article>
}
