# Architecture and domain map

This is a navigation guide grounded in the 30 October 2026 checkout. Confirm wiring in source when working on a module; existence does not establish completeness. `README.md` describes preview boundaries. `docs/architecture/index.html` is an existing offline Floorplan, useful for exploration but older than the latest workbench additions.

## Main execution path

`src/main.tsx` mounts `src/App.tsx`. The app initializes settings, backend data, voice and window behavior. `src/surfaces/console/Console.tsx` routes surfaces inside the workbench. `src/lib/store.ts` holds conversation and request state; `src/lib/ai.ts` bridges a turn to native `submit_utterance` or browser behavior. `src/lib/ipc.ts` owns argument normalization and desktop detection.

Native startup is `src-tauri/src/main.rs` → `friday_lib::run()` in `src-tauri/src/lib.rs`. That file registers commands, owns setup and event integration, and is a large shared edit hotspot. `src-tauri/src/agent/runs.rs` supplies request/run context, cancellation, progress and confirmation around `AgentCore`; `agent/loop_legacy.rs` still contains active orchestration. Do not replace it on the assumption that its name means unused code.

The provider modules in `src-tauri/src/providers/` send configured model requests. `src-tauri/src/tools/mod.rs` registers and executes tools; `tools/security.rs` participates in tool controls. Native records and inverses live under `src-tauri/src/memory/`. Results and events return through the stores to chat, voice, run history and the AI work dock.

## Domain entrypoints

| Domain | Useful starting files |
| --- | --- |
| Shell/navigation/window modes | `src/App.tsx`, `src/surfaces/console/Console.tsx`, `navigation.ts`, `Rail.tsx`, `src/lib/window-mode.ts` |
| Chat, streaming, history, recovery | `src/lib/store.ts`, `ai.ts`, `message-display.ts`, `src/surfaces/console/ChatTab.tsx`, `src/components/chat/ChatHistorySidebar.tsx` |
| File workbench | `src/components/workbench/`, `src/lib/workbench.ts`, `workbench-files.ts`, `file-preview.ts`, `src-tauri/src/workbench_commands.rs` |
| Projects, tasks, sources, website build | `src/lib/projects.ts`, `business-workflow.ts`, `work-navigation.ts`, `src/surfaces/console/ProjectWorkspace.tsx`, `TodayView.tsx`, `src/components/project/` |
| Creative documents, Nodes/Web/3D/Motion/Video Studio, slash commands | `src/surfaces/console/CreativeTab.tsx`, `src/components/creative/`, `src/lib/creative/`, `src/lib/opencut/`, `src/lib/slash-commands.ts`, `src/components/chat/SlashPicker.tsx`, `src-tauri/src/creative_commands.rs`; see `docs/creative-suite.md` and ADRs 028–030 |
| Captures, routines, reminders | `src/lib/daily-work.ts`, `capture-input.ts`, `src/components/work/`, `src-tauri/src/daily_work.rs`, `src-tauri/src/tools/daily.rs`, `src-tauri/src/scheduler/` |
| Custom intelligent OpenUI | `src/components/intelligent-ui/` (parser, types, renderer, primitives, recovery, state) |
| Skill/plugin packages | `src/lib/extensions.ts`, `extension-catalog.ts`, `src/surfaces/console/SkillsTab.tsx`, `src-tauri/src/extensions.rs`; distinguish older `src-tauri/src/skills/` |
| Model/provider settings | `src/lib/settings.ts`, `src/surfaces/console/SettingsTab.tsx`, `src-tauri/src/settings.rs`, `src-tauri/src/providers/` |
| Tool execution/review/undo | `src-tauri/src/agent/runs.rs`, `agent/loop_legacy.rs`, `agent/review.rs`, `tools/mod.rs`, `memory/runs.rs`, `memory/inverses.rs` |
| SQLite/workspace persistence | `src-tauri/src/memory/db.rs`, `memory/workspace.rs`, `workspace_commands.rs`, `src/lib/workspace-native.ts` |
| Local speech | `src/lib/voice.ts`, `piper.ts`, `src/components/voice/`, `src/components/orb/`, `src-tauri/src/voice/`, `core/stt_daemon.py`, `scripts/piper_server.py` |
| Places/map/research | `src/lib/places.ts`, `place-transport.ts`, `business-search.ts`, `business-research.ts`, `business-research-session.ts`, `src/components/map/`, `src-tauri/src/places.rs`, `business_search.rs`, `business_search_capture.js`, `business_research.rs`, `tools/web_content.rs` |
| Spatial UI and telemetry | `src/surfaces/os/`, `src/surfaces/console/MonitorTab.tsx`, `src/lib/monitoring.ts`, `src-tauri/src/tools/hardware.rs`, `net_telemetry.rs`, `orbital_maritime.rs`; verify real versus demonstration paths |
| Optional Python agents/tools | `core/main.py`, `core/agent/`, `core/tools/`, `core/memory/`, `src-tauri/src/agent/mcp_client.rs` |
| Android/private gateway | `src/components/CompanionSettings.tsx`, `src-tauri/src/companion.rs`, `companion_setup.rs`, `scripts/remote_gateway.py`, `companion_gateway.py`, `companion_protocol.py`, `android-client/` |
| Packaging/release | `src-tauri/tauri.conf.json`, `build.rs`, `windows/`, `scripts/build-windows-installers.ps1`, `brand-windows-installers.py`, `prepare-preview-release.py`, `publish-preview-release.ps1` |

## Truth hierarchy inside the repository

- Actual source, installed lockfiles, observed runtime behavior and fresh checks establish current behavior.
- `AGENTS.md` and the current user's instructions establish requirements; `DESIGN.md` adds visual detail.
- ADRs explain choices. Current 022–024 describe companion/private networking/workbench extensions; 010 describes provider profiles; 011 component discovery; 020–021 browser/business research.
- Dated `docs/plans/` and verification notes explain intent and historical evidence.
- `FRIDAY_COMPLETE_ARCHITECTURE.md`, `SYSTEM_ARCHITECTURE_REPORT.md`, `friday_v2_expansion_blueprint.md`, the long original build plan, and `harness_spec.md` contain mixed historic/proposed architecture. They must not silently override the working product, provider freedom or current user priorities.

There is no root project license currently documented. Preserve notices on bundled assets and copied component sources. Do not invent a project license during unrelated work.

## Typical cross-module changes

- A new native UI command needs an implementation, `lib.rs` registration, typed IPC use, correct desktop/browser behavior, and relevant Tauri capability/CSP review. Browser fallback data is not native evidence.
- A new file action must carry project/root and run identity through preview, approval, execution, read-back and receipt. Never infer ownership from whichever tab happens to be selected later.
- A provider change must preserve endpoint, exact model ID, API dialect, credentials, selected project profile and failure behavior.
- A research change must preserve source links, useful excerpts and images, cancellation and selected-business identity. Treat website content as untrusted; embedded research webviews must not acquire desktop command authority.
- A persisted shape change needs version/revision handling and recovery for old or corrupt data. Never clear real storage just to make a migration test pass.
