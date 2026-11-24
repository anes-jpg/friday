# ADR 039: MCP resources, secure headers and owned local launch

Date: 11 November 2026

Status: Accepted; source implementation and focused native interoperability verified on 12 November 2026.

## Decision

Extend the existing pmcp 2.22.5 host without adding a dependency. Discover bounded resources, URI templates and prompts alongside tools. Reads and prompt retrieval bind exact server/session identifiers and discovered names, declared prompt arguments or RFC 6570 resource templates. Tool-associated MCP App resource URIs are also discoverable source identifiers. Content remains untrusted data. An HTML resource is not an interoperable embedded app by itself; the app protocol bridge is separate work.

Resources and prompts use Green protocol read surfaces; third-party tool calls retain explicit Red review regardless of remote annotations. Do not retry a failed, cancelled or timed-out mutation. Preserve original protocol results, including `isError`, structured content and host-only `_meta`, in receipts. The model-facing projection excludes host-only metadata. Discovery and responses retain page, item, depth, byte and timeout bounds; reconnect creates a fresh session and invalidates stale reads/calls.

Custom HTTP headers are stored with bearer/environment credentials in Windows Credential Manager, with a backward-compatible default empty map. Saved lists never return values. At most sixteen unique valid header names are allowed. Header names/values and combined credentials have bounds; control characters, Authorization (use bearer mode), MCP protocol headers, routing headers and hop-by-hop headers are rejected. Metadata and issuer requests never inherit these headers; only the configured MCP endpoint receives them.

Revise ADR 033's overly strict endpoint-equality requirement for the published protected-resource identity. RFC 9728 permits a resource identifier for an origin or an ancestor path. Require the same origin and an ancestor path at a segment boundary, with existing HTTPS/local-only URL restrictions. Keep the exact advertised string in authorization, token exchange and refresh `resource` parameters. Separately retain the exact configured endpoint in the OAuth credential and reject endpoint changes. Legacy credentials without that field preserve their previous exact endpoint binding. State, issuer, PKCE S256, owned callback, explicit open, no redirects, bounded requests and local signout rules are unchanged.

For Windows stdio, the application provides an early `--mcp-stdio-child` entry before GUI startup. It waits on a bounded length-prefixed UTF-8 launch frame. The host starts this waiting bootstrap with cleared environment and inherited runtime essentials, assigns it to the existing Windows Job Object implementation, then opens the gate with the exact executable/argument array. The bootstrap reads the raw OS stdin handle without read-ahead and spawns the server with inherited pipes; its descendants inherit the Job. Drop/disconnect/cancellation terminates the owned tree. This closes the race in assigning a Job after arbitrary server code has started.

## Verification plan

1. Check legacy credential decoding, rejected headers and exact advertised OAuth resource/endpoint boundaries.
2. Exercise local HTTP header emission, paginated source discovery, real resource/prompt retrieval, error metadata retention and stale session rejection.
3. Exercise the same native gate source through a scratch helper: no execution before the frame, coalesced launch/MCP stdin preservation and real child/descendant shutdown.
4. Run the focused native MCP suite once source is stable and an explicit read-only public-server proof separately; record results and remaining limitations in the handoff.

## Verification evidence

Evidence is retained in `scratch/mcp-interoperability-2026-11-11/`. The manifest-equipped native MCP filter passed 25 tests with zero failures; its one explicitly opt-in public test was ignored in the ordinary suite. This covers legacy credential decoding, header validation/emission, exact OAuth resource and endpoint binding, paginated source discovery, resource/prompt retrieval, stale sessions, result metadata, launch framing and real owned descendant shutdown. The reviewed local stdio error test also proves that a Red call cannot run without explicit confirmation and that an `isError` response fails its plan/run, clears the remaining authorization and prevents a subsequent scratch file write.

The separate read-only public proof passed through actual in-memory AgentCore execution with explicit Red confirmation against `https://mcp.deepwiki.com/mcp`: DeepWiki 4.0.2 negotiated protocol 2025-11-25, discovered three tools and returned real text plus structured content for `read_wiki_structure` on `modelcontextprotocol/rust-sdk` in 2.53 seconds. `native-checks.json` records the six additional filters, including that public proof; `native-mcp-final.log` and `live-deepwiki.log` retain the underlying results. The shipping binary target also passed `cargo check --manifest-path src-tauri/Cargo.toml --bin friday` in 20.42 seconds (`native-bin-check.log`).

This does not verify an embedded MCP App protocol bridge, legacy SSE transport, live OAuth account login, Windows release packaging or installation. Existing release executables and installers remain older than this source pass. No personal database, account or installed application was changed by the tests.

## References

- [RFC 9728: protected resource metadata](https://www.rfc-editor.org/rfc/rfc9728.html)
- [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
- [MCP resources](https://modelcontextprotocol.io/specification/2025-11-25/server/resources)
- [MCP prompts](https://modelcontextprotocol.io/specification/2025-11-25/server/prompts)
- [MCP Apps](https://modelcontextprotocol.io/docs/extensions/apps)

Installed APIs checked in pmcp 2.22.5 source: `list_resources`, `list_resource_templates`, `read_resource`, `list_prompts`, `get_prompt`, `with_header` and `UriTemplate::match_uri`. Job ownership reuses `better_tstack::ProcessTree`; no Cargo dependency or feature changes are introduced.
