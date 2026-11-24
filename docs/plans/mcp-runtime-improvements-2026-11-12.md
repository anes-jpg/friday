# MCP runtime reliability — 12 November 2026

Goal: Keep working MCP integrations usable after a definite source request rejection, and apply consistent bounded pagination to all discovered catalogs.

Observed gaps: the native worker treats a JSON-RPC resource-not-found or rejected prompt argument as a transport failure, closes the entire connection and substitutes an unknown-outcome message. Tool discovery also accepts a larger pagination token than the 2 KB limit already imposed on resources/templates/prompts.

1. Use one session-local opaque-cursor/page guard for tools, resources, templates and prompts. Preserve the existing 16-page bound and reject repeated or over-2 KB cursors without parsing, modifying or persisting them.
2. Keep the session connected only for definitive resource/prompt rejection codes (-32601, -32602, and resource -32002). Return a bounded local explanation and next action. Never echo server error data/messages, retry a request, reinterpret a failed action as success, or relax reviewed tool execution. Tool failures, invalid payloads, unknown errors, timeout and cancellation keep the conservative disconnect path.
3. Add pure guard/classification tests and actual local HTTP source/prompt rejection followed by successful requests in the same session. Run the supported manifest-equipped focused native suite after source is stable, shipping-bin compilation, and the existing account-free public DeepWiki read separately if useful.

Scope: `src-tauri/src/mcp_host/mod.rs`, `src-tauri/src/mcp_host/tests.rs`, this plan. No new dependency, IPC registration, frontend edit, account, private database, external mutation, release build or installation.

APIs checked in installed pmcp 2.22.5: `Client::{list_tools,list_resources,list_resource_templates,list_prompts,read_resource,get_prompt}`, `Error::Protocol {code,message,data}`, `ErrorCode(pub i32)` and `Error::from_jsonrpc_error`. Context7 had no pmcp entry; its rmcp result was not used as an API authority. Current MCP documentation was retrieved through Context7, with the negotiated 2025-11-25 generation checked separately from the newer stateless protocol.

References:

- https://modelcontextprotocol.io/specification/2025-11-25/server/resources
- https://modelcontextprotocol.io/specification/2025-11-25/server/utilities/pagination
- https://modelcontextprotocol.io/specification/2025-11-25/server/tools
- https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/pagination

Risks: error codes can have generation-specific meanings, so diagnostics state that a resource is unavailable rather than inventing the server's reason; unknown and tool errors remain conservative. Source rejections still return `Err` and failed receipts. Cursor limits may reject unusually large tokens by design and must be reported as a discovery limitation rather than an empty successful catalog.

Verification completed for this source checkpoint:

- `src-tauri/test-native.ps1 -Filter mcp_`: 26 passed, zero failed, one opt-in public proof ignored; compile 2m06s, tests 1.46s. The filter includes the new guard/classification regressions, real local HTTP rejection/recovery and one-request-only assertions, existing owned stdio teardown, OAuth binding and failed Red-plan semantics. It omits the unrelated scaffold test matched by the earlier broad `mcp` filter.
- Separate manifest-equipped native DeepWiki proof: one passed in 2.65s; actual DeepWiki 4.0.2 negotiated 2025-11-25, discovered three tools and returned successful text/structured content for `read_wiki_structure` after exact explicit Red confirmation, with an in-memory database.
- `cargo check --manifest-path src-tauri/Cargo.toml --bin friday`: exit zero in 42.68s; hashes of all six MCP host source files remained unchanged around verification.
- Scoped diff check: exit zero. No production Rust `unwrap()` was introduced. No source change was made after passing checks.

Evidence: `scratch/mcp-runtime-2026-11-12/{native-mcp-runtime.log,native-mcp-runtime-check.json,native-live-deepwiki.log,native-live-deepwiki-check.json,native-bin-check.log,native-bin-check.json,scoped-diff-check.json}`.

Remaining limits: recovery is restricted to the specified definitive read/prompt rejections. Tool/unknown errors, timeout and cancellation still disconnect without automatic retry. Catalog list-change notification handling/refresh is a separate improvement; catalog discovery remains connect-time. This checkpoint does not add legacy SSE, an embedded MCP App bridge, private-account login, release packaging or installation. Root owns canonical handoff integration and the wider UI/workflow verification.
