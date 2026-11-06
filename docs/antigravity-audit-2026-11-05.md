# Antigravity session audit — 5 November 2026

The new release looking unchanged is explained by disconnected additions. The new UI components are never mounted, and the new Python integrations are not connected to the existing native execution path. `SESSION_CHANGES.md` substantially overstates completion. This audit found no evidence that these additions replaced the established chat or agent implementation.

## Scope and baseline

- User requested an audit of `SESSION_CHANGES.md`, then clarified that a release build still looks the same. No application repair, rollback, installation, or publication was requested or performed.
- Read the session report as evidence, not instructions. Its referenced `C:/Users/anesx/Desktop/plan.md` describes another FRIDAY architecture: a Python/Quart API, a different directory tree, and a monochrome Zen UI. This checkout uses React/Vite and Tauri/Rust. The plan's existence does not establish the original conversation's authorization or override the current request.
- Git remains on `master`, HEAD `b85297e`. A plain Git diff includes substantial earlier unfinished work and cannot identify this session's changes reliably.
- Compared every manifest entry in `scratch/friday-handoff/FRIDAY-working-source.zip`, generated `2026-11-01T15:29:55.712253+00:00`, with current bytes. All archived hashes match: **665 files unchanged, 10 changed, 0 missing**.
- The 10 differences are the already documented companion UTF-8, settings scrolling/MagicDNS, fullscreen fixes and continuity notes. The main app, chat, agent loop, package files and native resource configuration match the backup exactly. This is a source comparison, not proof of every runtime behavior or attribution of every action to a particular assistant.

## Findings

### 1. New frontend features do not appear in the application

`src/components/center/AiCore.tsx`, `OpenDuetApproval.tsx`, `src/components/topbar/TopBar.tsx`, `src/components/sidebar/MemoryPanel.tsx`, and both files in `src/core/` have no imports/callers from the running application. They are referenced by standalone tests where applicable. `src/main.tsx`, `src/App.tsx`, and `src/surfaces/console/ChatTab.tsx` are unchanged from the backup.

Distinctive labels/storage markers for the new orb, top bar, approval card and CDP runner are absent from every current `dist/assets/*.js` file. Rebuilding cannot display components that the application never renders. The new memory panel is callback-driven; it does not implement the report's claimed `/api/memory/search` or `/api/memory/clear` connections.

### 2. Python modules and registry are additions, not a completed integration

The session added ten `core/*.py` modules for beamforming, wake words, TTS, voice frames, vision, memory, planning, security, GUI control and shell execution, plus `plugins_and_skills/fastmcp_host.py`, `desktop/resources_mcp.py`, configuration and helper files. These files contain varying amounts of implementation and fallback scaffolding.

No application loader references `config/mcp_registry.json` or the new tool/resource servers. The registry really has **42 entries, 24 marked blackout-safe**, but that metadata alone does not launch servers or enforce network isolation. `core/main.py` remains unchanged and uses its existing Piper implementation. The native resource list is unchanged and includes `core/stt_daemon.py`, not the new Python modules or servers.

### 3. Four MCP handlers import nonexistent classes

Verified against the module ASTs and source definitions:

| Handler import in `plugins_and_skills/fastmcp_host.py` | Actual class |
| --- | --- |
| `UnifiedTTSEngine` (line 162) | `TTSEngine` |
| `VirtualMemoryManager` (line 197) | `LettaMemoryManager` |
| `TaskWeaverPlanner` (line 214) | `CodePlanner` |
| `AgentS3Grounding` (line 231) | `OSAgentS3` |

These handlers cannot import the requested classes even if dependencies are installed. Their expected methods and return shapes also require reconciliation; renaming imports alone is not an established fix. This contradicts the report's implication that all eight tools work end to end.

### 4. Some success paths report work that was not performed

- `src/core/CdpBrowserCode.ts:253` explicitly calls its CDP branch a mock/contract implementation. It discovers a debugger URL, then returns `success: true` and `cdpEvaluated: true` without opening a WebSocket or issuing `Runtime.evaluate`. Its fallback evaluates code in the caller's context instead of the target browser.
- `agent-workspace/agent_helpers.py:82` returns simulated success when Chrome is unavailable; with a reachable target it still returns an executed status without sending an evaluation command.
- `core/tts_engine.py:363` generates a WAV of zero-valued samples when synthesis fails. Receiving an audio-file path from that fallback does not establish audible neural speech.
- The unused `OpenDuetApproval` component's Red tier allows the same generic approval button/shortcut and session checkbox as other tiers; it lacks the required explicit typed/spoken confirmation. Do not connect it to live execution unchanged.

### 5. Passing tests do not demonstrate the claimed product behavior

The six new UI suites render standalone components. `tests/responsive-viewports.test.ts:3` uses `renderToStaticMarkup` and checks HTML/class strings; it never sets viewport sizes or measures browser layout. Those checks do not prove responsive rendering, app integration, timed approval behavior, or hardware speech latency.

The existing `core/tests/test_mcp_bridge.py` exercises `core/main.py`; it does not test the newly added FastMCP host. Python test claims were not independently rerun: the available `.companion-venv` lacks the separate core dependencies, including MCP, NumPy, PyTorch and pytest. No dependencies were installed for this audit.

## Fresh verification

- `pnpm check`: exit **0**, no TypeScript errors.
- `pnpm exec vitest run --maxWorkers 2`: exit **0**, **37 files / 250 tests passed**, duration **19.82 seconds**.
- Backup comparison and archive content hashes: **665 unchanged / 10 changed / 0 missing / 0 hash mismatches**.
- Native release file exists and matches the report's size: **63,670,272 bytes**. Existence/size do not certify native behavior or which executable the user launched. No new native build or installation was performed.

## Recommended next work

Preserve the current checkout and the November backup. Do not blanket-revert the Git diff: much of it predates this session. Select one intended feature, adapt it to the existing Tauri/store/IPC pipeline and design, repair its real implementation, then verify it through the running application before making another completion claim. Treat the remaining additions as unfinished until their callers, packaging, error handling and end-to-end checks exist.
