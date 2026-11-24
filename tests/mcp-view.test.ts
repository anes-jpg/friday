import { describe, expect, it } from "vitest"
import type { McpServer, McpTool } from "../src/lib/mcp"
import { filterMcpConnections, filterMcpTools, mcpConnectionOverview, mcpStateLabel } from "../src/lib/mcp-view"

const tool: McpTool = { name: "read_document", title: "Read notes", description: "Find published project material", inputSchema: {} }
function connection(name: string, state: McpServer["status"]["state"], tools: McpTool[] = [], discoveryErrors = {}): McpServer {
  return { config: { id: name, name, transport: "http", url: `https://fixture.invalid/${name}`, program: "", args: [], source: "Fixture", version: "1" }, hasCredentials: false,
    status: { state, sessionId: state === "connected" ? name : null, tools, error: null, serverVersion: null, discoveryErrors } }
}
describe("MCP connection discovery views", () => {
  const saved = [connection("Service 10", "connected", [tool]), connection("Service 2", "connected", [tool], { resources: "Unavailable" }), connection("Offline", "disconnected", [tool]), connection("Waiting", "connecting"), connection("Rejected", "error")]
  it("counts only connected tools and keeps attention separate from connection status", () => {
    expect(mcpConnectionOverview(saved)).toEqual({ total: 5, connected: 2, connecting: 1, attention: 2, offline: 1, tools: 2 })
    expect(filterMcpConnections(saved, "", "attention").map(item => item.config.name)).toEqual(["Rejected", "Service 2"])
    expect(mcpStateLabel(saved[1])).toBe("Needs attention")
    expect(mcpStateLabel(saved[2])).toBe("Saved")
    expect(mcpStateLabel(saved[3])).toBe("Connecting")
  })
  it("searches all words across service and discovered tool metadata with natural sorting", () => {
    expect(filterMcpConnections(saved, "  SERVICE notes PUBLISHED ", "connected").map(item => item.config.name)).toEqual(["Service 2", "Service 10"])
    expect(filterMcpConnections(saved, "notes", "offline").map(item => item.config.name)).toEqual(["Offline"])
    expect(filterMcpConnections(saved, "unmatched", "all")).toEqual([])
    expect(saved[0].config.name).toBe("Service 10")
  })
  it("filters tools by exact data without dropping their schema or changing the source list", () => {
    const tools = [tool, { ...tool, name: "write", title: "Save", description: "Update document" }]
    expect(filterMcpTools(tools, "READ material")).toEqual([tool])
    expect(filterMcpTools(tools, "   ")).toEqual(tools)
    expect(filterMcpTools(tools, "not present")).toEqual([])
    expect(tools).toHaveLength(2)
  })
})
