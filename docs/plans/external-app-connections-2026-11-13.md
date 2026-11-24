# External app connections — implemented development slice, 13 November 2026

Latest status: account/Windows navigation bridge is implemented and browser verified. Installed release remains the earlier verified follow-up ownership release; this source slice has not been packaged or installed. Root owns combined final verification and continuity.

Goal: connect the Windows apps entry point to FRIDAY's existing external account connections and their real discovered tools. This audit changes no application sources, dependencies, native commands or private account configuration.

The initial audit below was read-only. Application changes described in the completion evidence are later, explicitly authorized implementation.

## Current implementation and limits

`src/components/extensions/AppsSection.tsx` reads actual installed Start-menu entries and open windows through `readDesktopApps`. Opening uses the existing reviewed `app.open` call with an exact discovered AppID; focusing uses `window.focus_exact` with HWND and PID. `src-tauri/src/desktop_apps.rs` rechecks AppID membership before dispatch. Opening an app does not grant account access or prove readiness.

`src/components/extensions/McpSection.tsx` already supports saved HTTP/stdio connections, vendor presets, the official MCP Registry, custom endpoints, bearer tokens, custom headers, local-runtime recipes, OAuth sign-in, Connect/Disconnect, discovered tools and published resources/prompts. `src/lib/mcp.ts` validates native snapshots and guards stale polling; native configuration is revisioned and credentials live in Windows Credential Manager. `McpSignIn.tsx` owns/cancels exact authorization attempts. ADR 033 documents the supported public-native PKCE flow and service-specific compatibility limits.

`src-tauri/src/tools/mcp.rs` exposes exact server/session discovery and Red-reviewed external tool calls. Tool metadata is untrusted data; discovered tool names are never permission to execute. No external email, SMTP, IMAP, Gmail or Outlook account integration is built in. The 14 curated MCP presets contain no mail-service endpoint. A generic custom or registry connector may expose mail tools after the user configures and authorizes that service, but no mail tool names or schemas can be hardcoded without inspecting the connected service.

The concrete navigation gap is in `SkillsTab.tsx`: Windows apps and Connections Hub use separate category/view controls. AppsSection explains that online access comes from MCP but provides no direct browse/manage action and no account capability overview. McpSection receives `onBrowse` and `onSaved` callbacks but exposes no external request to open an exact saved server's Manage dialog.

## Bounded first milestone

1. Add an external accounts summary to AppsSection using actual `useMcp` snapshots and existing `mcpConnectionOverview`, `mcpStateLabel`, `mcpNeedsAttention` and service marks. Show saved, connecting, connected and attention states explicitly, and count capabilities only for connected sessions. Keep Windows inventory independent if connections cannot load; an installed Windows app never implies an authorized account.
2. Wire Browse connectors and Manage saved connection actions through SkillsTab. Use an owned request `{id, generation}` or an equivalent incrementing request token to open the exact server in McpSection after setting the Installed/MCP view and clearing the app search. Revalidate the ID against the latest store; a removed connection produces a useful local notice. Reopening the same ID must work. Navigation itself must not save, connect, sign in, launch or call a tool.
3. Reuse the current Manage tools form, OAuth and confirmed call path; do not duplicate those actions in the summary. A user chooses a discovered tool and reviews its actual schema. Give an empty state a direct catalog/custom-setup path; account setup remains explicit and reviewable.
4. Verify actual rendered navigation and ownership at desktop and narrow widths. Preserve existing Windows app/open-window filtering, exact targets, pagination, plugin authoring and connection tools/source workflows.

Likely application files: AppsSection.tsx, McpSection.tsx, SkillsTab.tsx and narrow desktop-apps.css additions. Tests/fixtures/desktop-apps.tsx can add synthetic saved/connected/error sessions; extend the browser verifier in a new task-owned evidence directory rather than overwrite older release evidence. No native or dependency changes are required for this bridge.

## Design and API boundaries

Adapt the existing approved Frosted Shell primitives and Connections Hub patterns. Existing inspected code is the primary reference for this bounded integration; conduct Refero/Watermelon research before adding new UI. Use explicit state text/icons, with violet only during actual connection activity. Keep the Windows and account capabilities distinguishable through labelled sections, without showing every installed app as connected. No unverified brand logos or endpoint are introduced.

Existing APIs verified in source: `useMcp` with `{servers, ready, busy, error, hydrate}`, `mcpConnectionOverview(servers)`, `mcpStateLabel(server)`, `McpServiceMark({id})`, and `filterMcpConnections(servers, query, filter)`. `McpSection` currently has `{view, query, visible, addRequest, onSaved?, onBrowse?, onClearSearch?}` only; an exact-server Manage request is a proposed new prop, not an existing API.

Account connectivity beyond the bridge still requires a user-chosen service and successful native authorization. Do not silently choose a third-party mail gateway, store credentials, request paid service access, or invent Gmail/Outlook MCP endpoints. Connecting a service does not itself authorize external communication.

## Fresh audit evidence

Read-only source inspection covered native desktop discovery, reviewed app/window tools, MCP config/store/setup/catalog/Manage/sign-in and tool registration. Existing focused command `pnpm exec vitest run tests/desktop-apps.test.ts tests/desktop-app-discovery.test.ts tests/mcp-view.test.ts tests/mcp-catalog.test.ts tests/mcp-setup.test.ts --maxWorkers 1 --configLoader runner` passed 17 tests in 5 files on 13 November (3.08 seconds). This proves those regression cases only; no new implementation, browser run, live provider login, native account call, build, release or installation is claimed.

Implementation gate: run typecheck, focused related tests, then actual desktop-app and MCP connection fixtures with same-name connections, stale/removed IDs, repeated Manage navigation, no automatic mutation IPC, disconnected/attention states and 415px controls. If native code remains unchanged, fresh native account login is a separate user-driven exercise; do not count browser mocks as native connectivity evidence. Root owns combined verification, source freeze, delivery and continuity updates.

## Reference lock and completed development evidence

Design brief: help a FRIDAY user find actual external account abilities from the Windows apps page, preserving the existing Frosted Shell and reviewed tool workflows. Existing Connections Hub and Windows cards supply dominant typography/interaction structure. Three live Refero style searches (`restrained monochrome productivity software integrations settings`, `Linear editorial developer tools connected apps`, `Attio quiet software account integration hierarchy`) returned `NO_SUBSCRIPTION`. No subscription or paid workaround was introduced. Bundled Refero craft-details guidance supplies explicit labels, accessible focus and local errors.

Watermelon search `connected applications integration account list settings` found integrations 1–5 and Dropdown Menu 1. Full [integrations-3 source](https://registry.watermelon.sh/r/integrations-3.json) was retrieved; its compact icon/name/description list and trailing explore action were adapted to real saved connections. Its marketing copy, sample apps, custom logo SVGs, react-icons dependency, oversized spacing and decorative shadows were omitted. Existing local service marks and Button are reused. Source path: `src/components/watermelon-ui/integrations-3.tsx`, [preview](https://ui.watermelon.sh/block/integrations-3). A get_component call initially used the wrong key (`name`), returned only input validation error, and was immediately corrected to the documented `slug` field before reading source.

Decision ledger: saved connections supply exact IDs and state text; connected sessions supply capability counts; disconnected stale metadata is hidden. AppsSection retains independently working Windows discovery when MCP loading fails. Compact cards use existing glass tokens, 16px radius, 8px grid rhythm, sharp text and static materials. Narrow cards move Manage beneath the content for readable text. Connected-state labels explicitly use ink; violet is limited to the active Connecting state. No new animation, dependency, provider endpoint or native command is introduced.

Changed application paths: `src/components/extensions/AppsSection.tsx`, `McpSection.tsx`, `src/surfaces/console/SkillsTab.tsx`, `src/styles/desktop-apps.css`. New verification paths: `tests/fixtures/external-app-connections.html`, `.tsx`, `scripts/verify-external-app-connections.mjs`. The optional `McpManageRequest` carries exact ID and increasing sequence; requests are consumed once after the current saved list is ready. A removed selected connection closes and shows a local notice rather than transferring to another same-name service. Existing OAuth, schemas, sources and reviewed calls remain in the original Manage dialog.

Fresh final `pnpm check` exited 0. Earlier focused app/MCP suite during implementation passed 17 tests/5 files. Final actual browser command:

`node scripts/verify-external-app-connections.mjs C:/Users/anesx/node_modules C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe http://127.0.0.1:1475 scratch/external-app-connections-2026-11-13/rendered-final`

It passed 6 scenario groups, with zero runtime exceptions: bright/dark × 1280/415px plus empty/failed connection loading. Checks cover exact second same-name account selection, repeated reopening, clear app search on Manage/Browse, removal while open, stale offline capability suppression, busy guards, no account mutation/submission, reachable controls and no horizontal overflow. Computed colors confirm static connected labels differ from activity violet. Four final PNGs were visually inspected; narrow text and controls remain fully readable. The report and PNGs are in that final evidence directory. The verifier reuses root's owned Vite 1475; it starts and stops only its own headless browser.

No real provider login, credential change, server connection, remote tool/source call, Windows app launch, native build, package or installation was exercised. Native implementation is unchanged. Root's combined suite/build and installed native smoke remain the next release gate.
