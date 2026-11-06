# Extension marketplace — 6 November 2026

Checkpoint before this work: `c69cd71` (desktop overhaul and title-bar timer/music overlays). Android and experimental folders remain outside that commit.

Goal: a crafted marketplace with real skills, plugins and configurable MCP server connections.

1. Add a native MCP connection manager using the installed pmcp client: Streamable HTTP and child-process stdio; save non-secret connection configuration, keep credentials in Windows Credential Manager, explicitly connect/disconnect, discover tools and report real status. Validate URLs/program arguments and cap responses/timeouts.
2. Add `mcp.tools` and reviewed `mcp.call` through the existing tool/run approval path. A remote tool's own annotations never downgrade permission requirements. Disconnect and timeout must not silently replay mutating calls.
3. Add official MCP Registry browsing/search using the documented `/v0.1/servers` API, preserving provenance, versions and cursor pagination. Review setup before saving/connecting. No fabricated installed state, ratings or tools. Local stdio setup names an executable and argument array; no automatic shell interpolation.
4. Reshape Library's extensions surface with Marketplace / Installed views and Skills / Plugins / MCP filters, a strong catalog header, source-backed tiles, details, imports, skill creation/editing, and MCP setup/status/tool details. Keep existing saved extension records compatible. Watermelon MCP `integrations-2` source was retrieved for the catalog composition; retain FRIDAY's monochrome identity, local typography and finite motion.
5. Verify native handshake/list/call, timeout/error/disabled behavior against an isolated test server, frontend install/filter/configuration states, keyboard/accessibility and responsive rendering. Build, update handoff and report actual limitations.

Evidence / API references:
- pmcp 2.22.5 is installed; `Client::new`, `initialize(ClientCapabilities::minimal())`, `list_tools(cursor)`, `call_tool(name, Value)` are confirmed in crate source. It re-exports `async_trait`. `StdioTransport` uses this process's stdin/stdout, so child processes need an adapter implementing `Transport` rather than reusing that transport directly.
- HTTP transport requires pmcp's `streamable-http` feature. Use its config builder and set the negotiated protocol version after initialize. Keep default v1 compatibility instead of silently opting into the newer v2 protocol.
- Registry API confirmed via Context7 official MCP docs: `https://registry.modelcontextprotocol.io/v0.1/servers?search=...&limit=...`, `metadata.nextCursor`, opaque cursor passed as `cursor`; server-name/version path parameters must be encoded.
- Current `extensions.rs` only stores declarative skills/plugins; existing `agent/mcp_client.rs` is a private Python-core bridge. Preserve it and add a separate generic host.

Implemented and verified: native HTTP/stdio host, owned Red-reviewed calls, official registry, marketplace UI, imports and connection management. Evidence: 268 frontend tests, 5 native MCP/approval tests, browser installation/connection/motion checks, live 24→48-entry registry pagination and production frontend build (35.52s). OAuth, legacy SSE, custom headers and automatic package installation are outside this release. See the current-state handoff and extension guide.

The user subsequently requested committing all remaining project source and updating README. Private conversation attachments and generated memory remain ignored; inherited Android/Python experiments are preserved as a checkpoint. No push was requested.
