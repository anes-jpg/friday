import type { Message, ToolCall, ToolStatus, RiskTier } from "./types"

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}
function outputText(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  return typeof value === "string" ? value : JSON.stringify(value, null, 2)
}
function risk(value: unknown): RiskTier {
  const tier = typeof value === "string" ? value.toLowerCase() : "green"
  return tier === "red" ? "red" : tier === "amber" ? "amber" : "green"
}
function startedAt(value: unknown): string | undefined {
  if (typeof value !== "number" && typeof value !== "string") return undefined
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined
}
export function normalizeToolResult(value: unknown, identity: string): ToolCall | undefined {
  const call = record(value)
  if (!call) return undefined
  const name = typeof call.tool_name === "string" ? call.tool_name : typeof call.name === "string" ? call.name : undefined
  if (!name) return undefined
  const rawStatus = call.status
  let output = record(call.output)
  if (!output && typeof call.output === "string") {
    try { output = record(JSON.parse(call.output)) } catch { /* Plain output has no MCP error flag. */ }
  }
  const known: ToolStatus[] = ["pending", "running", "ok", "failed", "refused", "cancelled", "interrupted"]
  const status = output?.isError === true ? "failed" : known.includes(rawStatus as ToolStatus) ? rawStatus as ToolStatus
    : call.allowed === false ? "refused" : call.allowed === true ? "ok" : "pending"
  return {
    id: typeof call.id === "string" ? call.id : identity, name, tier: risk(call.tier), status,
    args: record(call.args) || {}, output: outputText(call.output),
    duration_ms: typeof call.duration_ms === "number" && Number.isFinite(call.duration_ms) && call.duration_ms >= 0 ? call.duration_ms : undefined,
    started_at: startedAt(call.started_at),
    undoable: call.undoable === true,
  }
}
export function restoreThreadToolHistory(messages: Message[], history: unknown): Message[] {
  if (!Array.isArray(history)) return messages
  const byMessage = new Map<string, { runId: string; calls: ToolCall[] }>()
  for (const entry of history) {
    const row = record(entry)
    if (!row || typeof row.runId !== "string" || row.messageId !== `msg-${row.runId}-assistant` || !Array.isArray(row.actions)) continue
    const calls: ToolCall[] = []
    for (const value of row.actions) {
      const action = record(value)
      if (!action || typeof action.id !== "string" || typeof action.tool !== "string") continue
      const outcome = record(action.outcome)
      const wrapped = outcome && (outcome.tool_name === action.tool || outcome.name === action.tool) && "output" in outcome
      const state = action.reconcileRequired === true ? "interrupted" : action.status === "completed" ? "ok"
        : action.status === "failed" ? "failed" : action.status === "refused" ? "refused" : action.status === "running" ? "running"
        : action.status === "cancelled" ? "cancelled" : action.status === "interrupted" ? "interrupted" : "pending"
      const call = normalizeToolResult({ ...(wrapped ? outcome : {}), id: action.id, tool_name: action.tool,
        tier: action.tier, status: state, args: action.args,
        output: wrapped ? outcome?.output : action.outcome,
        started_at: action.startedAt }, action.id)
      if (call) calls.push(call)
    }
    byMessage.set(row.messageId as string, { runId: row.runId, calls })
  }
  return messages.map(message => {
    const row = byMessage.get(message.id)
    if (message.role !== "assistant" || !row) return message
    return { ...message, runId: row.runId, tool_calls: row.calls, toolCalls: row.calls }
  })
}

export function toolSummary(call: ToolCall): string {
  if (!call.output) return call.status === "pending" ? "Waiting to run" : call.status === "running" ? "Action in progress" : "No result text recorded"
  const text = call.output.trim()
  try {
    const value = record(JSON.parse(text))
    if (value && Array.isArray(value.content)) {
      const content = value.content.flatMap(item => {
        const block = record(item)
        return block?.type === "text" && typeof block.text === "string" ? [block.text] : []
      }).join("\n")
      if (content) return content.slice(0, 240)
    }
    if (value) for (const key of ["error", "message", "summary", "result"]) {
      if (typeof value[key] === "string") return value[key].slice(0, 240)
    }
  } catch { /* Plain output stays plain. */ }
  return text.slice(0, 240)
}

/** Searches retained screen and spoken content without changing the transcript. */
export function conversationSearchText(message: Message): string {
  const calls = message.toolCalls || message.tool_calls || []
  const fields = [message.say, message.show, message.content, ...calls.map(call => typeof call.args.tool === "string" ? `${call.name} ${call.args.tool}` : call.name)]
  return [...new Set(fields.filter((field): field is string => typeof field === "string" && Boolean(field.trim())))].join("\n")
}

function queryWords(query: string): string[] {
  return query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
}

export function findConversationMessages(messages: Message[], query: string): Message[] {
  const words = queryWords(query)
  if (!words.length) return messages
  return messages.filter(message => {
    const text = conversationSearchText(message).toLocaleLowerCase()
    return words.every(word => text.includes(word))
  })
}

export function conversationSearchExcerpt(message: Message, query = ""): string {
  const text = conversationSearchText(message).replace(/\s+/g, " ").trim() || "Tool activity"
  const match = queryWords(query).map(word => text.toLocaleLowerCase().indexOf(word)).find(index => index >= 0) ?? 0
  const start = Math.max(0, match - 40)
  return `${start > 0 ? "…" : ""}${text.slice(start, start + 160)}${text.length > start + 160 ? "…" : ""}`
}

export function toolNeedsAttention(call: ToolCall): boolean {
  return call.status === "failed" || call.status === "refused" || call.status === "interrupted"
}

/** Search full recorded results, including text beyond the compact card summary. */
export function findRecordedTools(calls: ToolCall[], query: string, attentionOnly = false): ToolCall[] {
  const words = queryWords(query)
  return calls.filter(call => {
    if (attentionOnly && !toolNeedsAttention(call)) return false
    if (!words.length) return true
    const text = `${call.name}\n${JSON.stringify(call.args)}\n${call.output || ""}`.toLocaleLowerCase()
    return words.every(word => text.includes(word))
  })
}

export function recordedToolStatusSummary(calls: ToolCall[]): string {
  const labels: Array<[ToolStatus, string]> = [["running", "running"], ["pending", "waiting"], ["ok", "complete"], ["failed", "failed"], ["refused", "refused"], ["interrupted", "interrupted"], ["cancelled", "cancelled"]]
  return labels.flatMap(([status, label]) => {
    const count = calls.filter(call => call.status === status).length
    return count ? [`${count} ${label}`] : []
  }).join(" · ")
}
