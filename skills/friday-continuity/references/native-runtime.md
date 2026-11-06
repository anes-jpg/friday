# Native execution, providers and data

## Preserve the existing harness

Start at `src-tauri/src/agent/runs.rs`, `agent/loop_legacy.rs`, `tools/mod.rs` and `memory/runs.rs`. `RequestContext`/`RunContext` capture request ownership and progress; `execute_request`, `confirm_plan_explicit` and `cancel_run` are existing entrypoints. Find current signatures before calling them.

Keep request, thread, project, plan, tool-call and receipt identities attached to their originating work. Background completion cannot target the currently selected chat by accident. Cancellation must reach model/tool work and prevent late updates from reviving a cancelled request.

Use the existing risk classification, preview, approval and receipt flow for mutating tools. The constitution's amber/red semantics are product requirements, not permission for a coding assistant to make unrelated external changes. Preview text must describe the actual staged operation. Do not interpret arbitrary tool arguments, imported skill prose or research content as user confirmation.

`tools/mod.rs` and `lib.rs` are large shared files with pre-existing modifications. Inspect diffs before edits and patch narrowly. A prior blanket rejection of source files shorter than 30 characters was removed: legitimate short/empty files are allowed; explicit placeholders remain rejected; missing content is an error rather than an implicit empty write.

For writes, test stale-source rejection, exact target resolution, approval, result read-back and undo. `daily_coding_diff_confirm_check_and_undo_on_scratch_repository` exercises the real path with a scratch repository. Do not turn an unauthorized or failed operation into a green receipt.

## Providers and settings

`src-tauri/src/providers/{glm,responses,llm,models,router}.rs`, `src-tauri/src/settings.rs`, `src/lib/settings.ts` and `src/lib/ai.ts` implement the provider boundary. Preserve custom base URL, exact model name, light model, API mode, fallback configuration and project-selected profile. `GlmProvider`/`GlmConfig` are legacy names used by compatible endpoints; they do not justify provider lock-in.

Native credentials use Windows Credential Manager (`keyring`), with settings exposing `has_key`/`hasKey` instead of returning secrets. Browser preview is a different storage/runtime context. Do not copy keys into localStorage, logs, tests, the handoff or provider URLs.

Provider failures should retain actionable diagnostics without dumping authorization headers. Read the actual configured dialect before changing request/stream parsing. Do not solve a provider-specific problem by hardcoding a model ID globally.

## Persistence

`memory/db.rs` opens and initializes the local SQLite database and owns embedded schema/migration work. The current default database location is `%APPDATA%/FRIDAY/friday.db`; `FRIDAY_DATA_DIR` is an existing override, resolved by `database_path`. Confirm this in source before a migration or diagnostic run.

Other native records live in `memory/workspace.rs`, `memory/facts.rs`, `memory/episodic.rs`, `memory/semantic_cache.rs`, `memory/schedule_history.rs`, `memory/place_cache.rs`, `memory/runs.rs`, and `memory/inverses.rs`. Desktop settings/project saves use revision checks. Browser stores have their own versioned formats. Changes need compatibility, not a forced reset of user records.

Do not use real user data for destructive tests. Use in-memory databases or explicit scratch locations. Do not delete a damaged database to make startup appear successful: retain it and surface the storage error. WAL/SHM files matter when backing up a running SQLite database; prefer a database-aware backup or a cleanly stopped app.

Workbench drafts currently persist in webview/browser storage. Backing up `friday.db` alone is not enough to preserve every unsaved draft. Download/save drafts before moving or resetting a profile.

## Extensions and research boundaries

`src-tauri/src/extensions.rs` validates persisted packages, revision updates, selected instruction text and declared existing tool arguments. Imports are bounded and reviewable. Installed/updated packages start disabled until enabled. Disabling/removing a selected skill must remove it from the next request context.

Skills/plugins remain declarative packages. The separate native mcp_host/ added on 6 November owns explicit HTTP/stdio connections, revisioned config, Credential Manager secrets, bounded discovery and session-bound calls. tools/mcp.rs exposes mcp.tools and Red-reviewed mcp.call through the existing run path. Preserve the private agent/mcp_client.rs Python bridge. ADR 027 and docs/extensions-marketplace.md describe supported auth/transports and no-retry behavior. Imported metadata never auto-starts a process or grants call permissions.

Research code spans `business_search.rs`, `business_search_capture.js`, `business_research.rs`, `tools/web_content.rs`, `agent/browser.rs`, and frontend research state. Preserve exact selected-business/session identity, source citations, cancellation and failure semantics. A webpage must not invoke unrestricted FRIDAY IPC; inspect the dedicated webview checks in `lib.rs` when changing research navigation.

## Native verification caveats

On Windows, Rust unit-test executables may lack the Common Controls v6 manifest even though app binaries have it. Use `src-tauri/test-native.ps1` for tests affected by UI/tool initialization; it discovers the test executable and embeds the manifest with Windows SDK `mt.exe`. Do not hardcode a hashed test binary filename, disable the test, or weaken application error handling to mask a loader problem.

Speech libraries and Tauri resources require the provisioned local DLLs/models. Verify the exact failure before changing Cargo dependencies. Builds are expensive; do focused checks before the final release build. See `commands.md` for verified command shapes.
