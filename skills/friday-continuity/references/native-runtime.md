# Native execution, providers and data

## Exact abandoned-asset cleanup — 16 November manual follow-up

`creative_asset_remove(documentId, assetId)` validates UUIDs and removes only the exact pair, refusing case-insensitive asset-ID references in any saved creative/workspace record. Its transaction and existing DB mutex preserve save/removal ordering; missing assets are idempotent. Only newly created unpublished import IDs are eligible at the frontend. Never sweep by current saved-document references: native cannot inspect WebView drafts/recovery. Seven creative_document regressions pass, including three new capacity/namespace/reference guards. See docs/brand-asset-cleanup-verification-2026-11-16.md; current package status is in current-state.

## Durable interrupted-run recovery — 16 November

`agent/recovery.rs`, `agent/recovery/tests.rs` and `memory/runs.rs` now inspect the durable action/event journal after startup interruption. The registered commands are `get_recovery_inbox`, `inspect_run_recovery`, `reconcile_run_action` and `continue_recovered_run`; inspect `lib.rs` and the current frontend caller before using their arguments. A displayed SHA-256 fingerprint gates reconciliation/continuation, and an atomic link allows one fresh child with original project/thread/folder/source/task/provider ownership and new planning/approvals. Never serialize the credential-bearing in-memory `ModelContinuation`.

Only receipt-backed `fs.write` has independent outcome reconciliation. Current bounded file bytes must match the recorded before/after state; later conflicts block recovery. A before match does not prove no prior write occurred. Started/completed mutations remain guarded across continuation ancestry; unsupported uncertain actions stay blocked. Exact effective endpoint/model/ordered fallback route hashes prevent profile-ID reuse from redirecting work, while permitting key rotation without storing secrets. Historical runs without a route hash require a new reviewed request.

Final isolated native evidence: 80 passing tests across 11 supported gates and shipping-bin compile. The authoritative six source/log hashes are `scratch/native-run-recovery-2026-11-16/independent-final/frozen-source-verification.json`; `docs/audits/native-recovery-2026-11-16.md` documents scope and earlier reproduced fixes. Private-profile restart, real provider calls and hardware speech remain separate. Root's latest current-state entry governs package status and source-freeze ownership.

## Managed website preview prerequisite status — 11 November

`website_preview_status` adds `setup: { state: ready | needs_install | unavailable, message }` without altering execution receipts or actual preview state. It uses the same confined installed-framework launch validator and read-only Node discovery, and only inspects the current saved root matching the caller. Missing dependencies keep an unstarted preview stopped. This is prerequisite evidence, not a successful install/launch receipt. Red execution still rechecks the captured root and launches no package install automatically. Ten focused native preview tests include real Node readiness/process ownership/cancellation/Stop plus read-only setup cases; see `docs/screenshot-repairs-2026-11-11.md`.

## Latest real website verification — 10 November

All four official presets now pass native creation/attachment, local install/check/build, actual managed preview and browser/Stop checks; Portal and Dashboard also pass schema setup. This supersedes the historical external-generation limitation below. See `docs/website-live-verification-2026-11-10.md` for original receipts, later scratch layout diffs and exact evidence.

The Node stdin gate clears its own bootstrap execArgv before importing frameworks so Next does not copy `--eval` into child NODE_OPTIONS. Checked `command_path` conversion is shared by generator/preview entries and the TSX source argument; canonical paths remain for ownership. Generation records one `grid-cols-1` adjustment for the known Next/TanStack root layout alongside the existing Hono adapter, refusing unexpected template shapes. Reviewed install commands explicitly invoke receipt-declared `env:generate` after successful installation, without enabling dependency lifecycle scripts. Final focused tests: 10 Better T Stack, 8 preview and 3 command-runner; actual Dashboard web/backend HTTP and immediate closed-port checks pass.

## 10 November: product workflows and website runtime

New `client_acquisition.rs`, `project_knowledge.rs`, `website_caretaker.rs`, `mcp_runtime.rs` and MCP `oauth.rs` extend existing SQLite, scheduler, credentials and reviewed tools. ADR 033 documents OAuth public-client compatibility. Sources and reports are evidence, not tool instructions. Caretaker performs bounded HTTP checks, not JavaScript/browser certification; Knowledge is bounded keyword search, not embeddings.

`better_tstack.rs` downloads pinned official generator 3.49.0 into an exclusively reserved staging area after Red review, verifies output, promotes without replacement and attaches through the durable owning receipt and conditional project update. Explicit configs omit `yes`: official validation rejects it alongside core stack choices. Use `addons:["none"]`; an empty input list can select default Turborepo. Dashboard generation discloses/records its exact Hono PORT/HOST template adaptation. Never silently substitute a hand-written scaffold for failed official generation.

`website_preview.rs` owns the installed framework processes, captured project/root, loopback ports and readiness; a dashboard needs both server and web. Runtime environment aligns auth/CORS/API origins. Job Objects own process descendants. Stop preview and global Stop All await zero active job members **and signaled retained process handles**: Windows job accounting alone can become empty before process/socket teardown finishes. Status reconciles an obsolete saved root without allowing an old expectedRoot to stop a newer preview. `tools/daily.rs` project commands preserve reviewed shell semantics using a fixed UTF-8 input gate, owned process tree, 15-minute bound and bounded output/logs. ADR 034 and the combined verification record contain exact tests and limitations.

The resumed 10 November verification passed all 62 focused native tests, including preview shutdown, durable attachment, scratch Git/undo and the MCP HTTP handshake previously affected by restricted filesystem/TLS-store access. Current normal workspace execution needed no privilege override or relaxed checks. The real official generator requests were historically rejected before execution by automatic approval review (`content-blocked`, review-service failure); that generator tool is unavailable in the resumed session and no equivalent CLI bypass was attempted. Real generation, installation, database setup and generated-framework checks remain unverified. Installed release remains older.

## Preserve the existing harness

Start at `src-tauri/src/agent/runs.rs`, `agent/loop_legacy.rs`, `tools/mod.rs` and `memory/runs.rs`. `RequestContext`/`RunContext` capture request ownership and progress; `execute_request`, `confirm_plan_explicit` and `cancel_run` are existing entrypoints. Find current signatures before calling them.

Keep request, thread, project, plan, tool-call and receipt identities attached to their originating work. Background completion cannot target the currently selected chat by accident. Cancellation must reach model/tool work and prevent late updates from reviving a cancelled request.

The 9 November audit repair stores `ModelContinuation` in the owning active `RunContext`; `confirm_plan_explicit` resumes the model with exact tool-call results, may return another approval, and advances a routine Prompt only after synthesis. This is in-memory continuation, not restart replay. Post-creation failures use durable terminal cleanup. Native Git/code/review inspection and corresponding direct IPC use a captured project root; absent folders return an actionable error. Keep request-level selected-provider promotion separate from eligible fallback preferences.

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
