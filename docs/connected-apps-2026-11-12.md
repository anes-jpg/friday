# Connected apps and supplied conversation references

The 11–12 November pass adds real server setup and native Windows app workflows, with the supplied conversation patterns placed around actual request, tool and draft state. Preserve inherited uncommitted work on master/3af2d02. No dependencies were added.

## What changed

- Extensions now separates skills, plugins, connectors, MCP servers and Windows apps. Plugins can be authored as declarative, validated commands; imports/installations remain disabled until enabled. Windows inventory reads the real Start menu and visible windows. App opening rechecks the exact AppID, and a specific window row focuses only its freshly verified HWND/PID. Dispatch does not claim application readiness.
- The MCP library contains fourteen source-backed presets: DeepWiki, ReUI, GitHub, Notion, Linear, Figma, Canva, Supabase, Sentry, Vercel, Stripe, Context7, Cloudflare Docs and Cloudflare. Each exposes documented setup/account requirements. Saved, available and connected remain distinct. Custom HTTP/stdio servers and live official Registry browsing remain supported.
- MCP setup adds secure custom HTTP headers in Credential Manager. OAuth accepts legitimate same-origin origin/ancestor resource identifiers while separately retaining exact endpoint ownership. Tools, resources, URI templates, prompts, annotations and app-resource associations are preserved with bounds and session guards. Source readers render escaped text; protocol JSON is secondary. Every third-party tool action remains explicitly Red reviewed.
- Windows stdio servers wait behind a native input gate until assigned to an owned Job Object. First MCP input is preserved, and cancellation/disconnect terminates descendants. Failed MCP results stop remaining approved actions, remain failed in plans/runs and retain actual diagnostics. Host-only `_meta` stays in host receipts and is excluded from model context.
- Chat gains a conversation navigator, inline current-work status and a collapsible source-aware tool timeline. History restores real actions only through exact saved message/run/thread joins. Missing time/output/undo metadata remains absent. Approval cards retain typed Red confirmation, expiry, readable diffs and exact immutable arguments. Outreach has editable recipient/subject/body in its existing durable local draft, with actual copy/download actions.

## Reference evidence

See [implementation plan](plans/connected-apps-2026-11-11.md) and [chat reference lock](plans/chat-reference-patterns-2026-11-11.md). MCP searches found Message Scroller36527, Text Shimmer12338, Tool Calls Section20123, Email Draft44435 and Permission Grant36529. Email Draft source was retrieved; the remaining source quota was exhausted. Existing primitives were adapted from the supplied references, with fallback recorded. Watermelon integration sources informed service presentation; Refero returned NO_SUBSCRIPTION. Existing DESIGN.md remains the visual foundation. No sample send/publish/connected receipt was implemented as product behavior.

## Native verification

The supported manifest-equipped native suite passed25 MCP tests, with its opt-in public proof initially ignored and then explicitly executed. Additional filters passed: desktop apps3, recorded history2, web-content/model evidence7, agent continuation4 and agent runs16. Exact-window targeting passed4 tests; the final shipping-bin cargo check passed in7.91s with unchanged source hashes. These filters overlap: the evidence covers59 distinct native tests and62 passing invocations. The initial Job shutdown test used an incorrect membership predicate; independently signaled process handles corrected that assertion, and the final process-tree check passed. No native compilation remains running.

The real public DeepWiki4.0.2 server negotiated protocol2025-11-25 and advertised three tools. The in-memory AgentCore proof rejected non-explicit Red confirmation, then called the discovered `read_wiki_structure` for `modelcontextprotocol/rust-sdk` after exact explicit confirmation. Actual text/structured content and successful protocol status were returned. This verifies remote transport, discovery and reviewed execution without an account or private database.

Evidence: `scratch/mcp-interoperability-2026-11-11/{native-mcp-final.log,native-checks.json,live-deepwiki.log,native-exact-focus-check.json,native-exact-focus-bin-check.json}`. Architecture decisions are [ADR038](adr/038-desktop-apps-recorded-tools.md) and [ADR039](adr/039-mcp-resource-interoperability.md).

## Frontend verification

Final typecheck passed. The full frontend suite passed **558 tests across 79 files** in35.73s, and the production build passed in29.62s. The final compiled-fixture build passed in22.85s. Existing large-chunk warnings remain; no build error remains.

Rendered verification passed **77 chat checks** across both themes and desktop/narrow panes, **four Windows app/plugin scenario groups**, **24 MCP checks** and **eight OAuth/setup scenario groups**, with no browser exceptions. Exact HWND/PID review was checked using duplicate window titles; plugin validation, disabled installations and reachable controls were checked. Screenshots were independently inspected.

The navigation regression reproduced two auto-follow races. Deliberate jumps now disable auto-follow synchronously and use the existing immediate scroll API, with a reduced-motion native fallback. Wheel → jump → immediate response append retained scrollTop0 throughout both normal and reduced-motion checks. The old frontend journey also expected a fabricated completion sentence; its mock now supplies the actual result summary and a regression checks absent summaries. Focused37 checks and the full558-test suite passed after correction. Initial failures remain in the evidence rather than being overwritten.

Evidence:

- `scratch/connected-apps-2026-11-11/{typecheck-final.log,tests-green.log,production-build.log,fixture-build-ready.log,receipt-regressions.log}`.
- `scratch/connected-apps-2026-11-11/{chat-reference-patterns/report.json,navigation-motion/report.json,desktop/report.json}`; navigation red evidence is in `chat-reference-patterns/navigation-red-report.json` and `navigation-motion-red/report.json`, and the initial frontend failure is in `tests-final.log`.
- `scratch/mcp-library-2026-11-11/{report.json,oauth-regressions/report.json}`.

All task-owned previews and builds are stopped. No passing checks were repeated for documentation-only closeout.

## Delivery boundary

Account-specific sign-ins, token scopes and authorized third-party mutations require the user's own service setup; they were not exercised with private accounts. No email was sent and no account changed. MCP App HTML is inspectable source; an embedded interactive MCP App protocol bridge is not implemented. There was no new release executable build, installer, installation or actual app focus/open smoke. The installed app and earlier release artifacts remain stale relative to this source pass. Rebuild frozen source on the next requested Windows update, preserve fresh private data backups and verify installed behavior.

ReUI's earlier project-scoped Codex configuration and supported OAuth sign-in are development-tool setup. Its tools were absent from this chat, and that authorization does not connect ReUI inside FRIDAY. The new FRIDAY preset describes its separate service sign-in.

Legacy SSE server interoperability was not exercised in this pass.
