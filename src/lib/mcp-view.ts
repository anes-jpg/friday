import type { McpServer, McpTool } from "./mcp"

export type McpConnectionFilter = "all" | "connected" | "attention" | "offline"

export function matchesMcpSearch(query: string, values: (string | undefined | null)[]): boolean {
  const text = values.filter(Boolean).join(" ").toLocaleLowerCase()
  return query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean).every(word => text.includes(word))
}

export function mcpNeedsAttention(server: McpServer): boolean {
  return server.status.state === "error" || Object.keys(server.status.discoveryErrors || {}).length > 0
}

export function filterMcpConnections(servers: McpServer[], query: string, filter: McpConnectionFilter): McpServer[] {
  return servers.filter(server => {
    const state = server.status.state
    const matchesState = filter === "all" || (filter === "connected" && state === "connected")
      || (filter === "attention" && mcpNeedsAttention(server)) || (filter === "offline" && state === "disconnected")
    return matchesState && matchesMcpSearch(query, [server.config.name, server.config.source, server.config.url,
      server.config.program, ...server.status.tools.flatMap(tool => [tool.name, tool.title, tool.description])])
  }).sort((a, b) => a.config.name.localeCompare(b.config.name, undefined, { numeric: true }))
}

export function filterMcpTools(tools: McpTool[], query: string): McpTool[] {
  return tools.filter(tool => matchesMcpSearch(query, [tool.name, tool.title, tool.description]))
}

export function mcpConnectionOverview(servers: McpServer[]) {
  const connected = servers.filter(server => server.status.state === "connected")
  return {
    total: servers.length,
    connected: connected.length,
    connecting: servers.filter(server => server.status.state === "connecting").length,
    attention: servers.filter(mcpNeedsAttention).length,
    offline: servers.filter(server => server.status.state === "disconnected").length,
    tools: connected.reduce((count, server) => count + server.status.tools.length, 0),
  }
}

export function mcpStateLabel(server: McpServer): string {
  if (server.status.state === "connecting") return "Connecting"
  if (mcpNeedsAttention(server)) return "Needs attention"
  return server.status.state === "connected" ? "Connected" : "Saved"
}
