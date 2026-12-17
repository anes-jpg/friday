# MCP sign-in polling — 25 November 2026

Goal: reduce unnecessary Connections Hub work while preserving prompt account status, cancellation and request ownership.

The user asked about MCP completion and authorized further work anywhere in FRIDAY. Fresh host checks confirm configured Playwright, Chrome DevTools and OpenAI Docs entries. OpenAI Docs, Watermelon, 21st, Motion, ReUI and Cloudflare Docs respond in this chat. Browser MCP tools are not exposed here; the existing local Playwright installation works. Refero returns `NO_SUBSCRIPTION`. Plugin discovery reports Figma, Adobe and MagicPath not installed; each was already suggested on 24 November. No connection, account, permission or host configuration was changed. Configured host MCPs are separate from servers connected within FRIDAY.

Candidates inspected: guided package setup, connection-store refresh, and OAuth status polling. The selected defect is in `McpSignIn`: its 1.5s poll ignores window visibility and invokes `mcp_list` after every authorized response. The parent already polls server status while visible. This creates unnecessary background work and duplicate state refreshes.

1. Add a real-component browser fixture and reproduce hidden polling and repeated authorized-list refresh.
2. Pause status timers while hidden, refresh immediately on visibility return, prevent overlapping reads, and refresh the server list only on transition to authorized. Preserve generation/mutation guards and owned-attempt cancellation.
3. Verify error recovery, late-read/unmount ownership, existing Connections Hub actions, desktop/narrow behavior, frontend tests and production build.
4. Update the continuity handoff with evidence and MCP connection limits.

Risks: visibility changes during pending IPC must not create concurrent reads or revive an unmounted poller; sign-out and replacement authorization must invalidate stale reads. A successful poll should clear an earlier transient status error. No redesign, dependencies, automatic connections or live accounts are needed.

## MCP status

Read the configured server names and enabled/transport/launcher fields without printing credentials. All 13 configured entries are enabled: shadcn, Watermelon, Node REPL, Cloudflare, Context7, Next DevTools, 21st, Box, Better T Stack, Cloudflare Docs, Playwright, Chrome DevTools and OpenAI Docs. This is configuration evidence, not a live handshake for every server. The current chat exposes tools for Watermelon, 21st, Motion, ReUI, Cloudflare/Cloudflare Docs, Node REPL, OpenAI Docs and Refero, plus app/plugin tools.

Fresh read-only calls succeeded for OpenAI Docs, Watermelon, 21st usage, Motion documentation, ReUI components and Cloudflare Docs. Watermelon reports 849 catalog entries. 21st reports free tier, two component retrievals remaining and hosted AI disabled; no component retrieval or hosted generation was requested. Refero returned an inactive-subscription error. Figma, Adobe and MagicPath are available plugins but are not installed; existing suggestions were not duplicated. Playwright/Chrome DevTools are configured but their MCP tools are not exposed to this chat. Local Playwright/Chromium successfully ran the browser checks below.

Reference: fetched the current [official OpenAI MCP documentation](https://developers.openai.com/codex/mcp). Host integrations and FRIDAY's own Connections Hub are separate contexts. No saved FRIDAY server, credential, account connection, permission or Codex configuration was changed during this task.

## Implementation and evidence

`McpSignIn.tsx` now clears its scheduled status poll while hidden, refreshes on visibility return, allows at most one poll read in flight, and refreshes the connection store only when it first observes authorization. User actions reset the authorization marker on sign-out/cancel/new sign-in, so rapid reauthorization still refreshes credentials. Both successful and failed stale replies obey mutation/generation ownership; a successful read clears a transient polling error. Existing owned-attempt cancellation remains intact.

- Added `tests/fixtures/mcp-oauth-polling.html`, its TSX fixture and `scripts/verify-mcp-oauth-polling.mjs`. The pre-fix browser run failed specifically on hidden status polling; the first navigation-only attempt had timed out before the assertion and is not regression evidence.
- Final browser verifier: **13 checks passed**, including hidden inactivity, immediate foreground refresh, one-time authorization refresh, rapid reauthorization, no automatic connect, transient error recovery, in-flight visibility changes, stale sign-out/status-error protection and unmount cleanup. Captures at 1440 × 1000 and 415 × 900 were inspected. Report: `scratch/mcp-sign-in-polling-2026-11-25/final/report.json`.
- Existing `scripts/verify-connections-hub.mjs`: **eight recorded scenarios passed** at 1440/415px, including consent link, explicit connection boundary, local signout, cancellation, late-start cleanup, passive observer ownership and runtime discovery. Report: `scratch/mcp-sign-in-polling-2026-11-25/connections/report.json`; narrow signed-in capture inspected. Both browser scripts use the existing Playwright modules and Chromium executable with origin `http://127.0.0.1:1492` and their output directory as positional arguments.
- Focused frontend suites (`mcp`, `mcp-setup`, `mcp-source`, `mcp-view`, `mcp-tool-form`, `mcp-catalog`): **26 tests / six files passed**.
- `pnpm exec vitest run --maxWorkers 2`: **950 tests / 110 files passed**, 84.44s.
- `pnpm build`: TypeScript and production build passed; Vite 1m12s. Existing mixed-import and large-chunk warnings remain. `node --check scripts/verify-mcp-oauth-polling.mjs` and `git diff --check`: exit 0.

Browser fixtures mock native OAuth/storage and control visibility through fixture events. Real account consent, installed Windows visibility/lifecycle and WebView behavior remain unverified. No native source changed, so native tests were not rerun. The owned Vite 1492 preview is stopped at handoff. The frontend build is current; Windows executable/installers remain older. Existing uncommitted brand changes are preserved. No dependency, new schedule, account modification, release, install, publication, commit or push.
