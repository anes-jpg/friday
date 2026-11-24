# Apps, plugins and MCP integration checkpoint — 12 November 2026

Goal: stabilize the saved frontend checkpoint while the parent handles chat and OpenUI.

1. Wire MCP browse/clear-search callbacks and preserve invalid plugin drafts across Preview/Edit and ID remounts. Remove duplicate command JSON while editing. Check labelled field errors and installation gating in the isolated native-IPC fixture.
2. Complete semantic, neutral 8px-grid styles for connection overview, counts, tool search, setup steps and source actions; correct 4px desktop gaps. Reuse the existing Atmospheric Halftone OS and Watermelon integrations/filter references documented in the apps/plugin plan. No redesign or dependencies.
3. Add focused helper regressions for connection filters/overview, source provenance and escaping, existing draft append/limits/storage failure. Extend real rendered fixture checks for the setup handoff, explicit connect boundary and session changes.
4. Run focused Vitest and browser scripts against the parent's source Vite server, inspect screenshots, scoped diff checks, and report exact evidence. Parent owns combined typecheck/build and canonical continuity integration.

Risks: invalid raw arguments must never replace the last valid command package or enable Install; saving must not silently connect; stale sessions must discard prepared arguments; source text must append without overwriting another thread's draft. Browser fixtures prove rendered/state behavior with isolated IPC, not real Windows opening, accounts or server execution.

Scope: AppsSection, PluginCommandsEditor, desktop-apps.css, McpSection, McpSourceResult, mcp-view/source/draft helpers, SkillsTab and mcp-hub.css. McpContentBrowser receives only removal of its serialized result key. Preserve inherited dirty/untracked work. No ChatTab, ToolCallCard, intelligent-ui, native, account, send, open/install/release or dependency work.
