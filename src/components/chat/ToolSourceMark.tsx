import { FileText, Terminal, Globe, ArrowUpRight, Wrench } from "lucide-react"
import { useMcp } from "@/lib/mcp"
import { identifyMcpPreset } from "@/lib/mcp-catalog"
import { McpServiceMark } from "@/components/extensions/McpServiceMark"
import type { ToolCall } from "@/lib/types"
import "@/styles/mcp-hub.css"

/** Provider marks require an actual configured endpoint; generic actions retain category icons. */
export function ToolSourceMark({ call, active = false }: { call: ToolCall; active?: boolean }) {
  const servers = useMcp(state => state.servers)
  const server = typeof call.args.serverId === "string" ? servers.find(item => item.config.id === call.args.serverId) : undefined
  const preset = server?.config.transport === "http" ? identifyMcpPreset(server.config.url) : undefined
  const kind = call.name.split(".")[0]
  const Icon = kind === "fs" ? FileText : kind === "shell" || kind === "code" ? Terminal : kind === "browser" || kind === "web" ? Globe : kind === "agent" ? ArrowUpRight : Wrench
  return <span className="chat-tool-icon" data-source={kind} data-active={active} aria-hidden="true">{server ? <McpServiceMark id={preset?.id} /> : <Icon size={16} />}</span>
}
