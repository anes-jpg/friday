# Workspace and UI verification — 30 October 2026

## Implemented behavior

- Persistent main and side file tabs, horizontal/vertical splits, resizing, pins, close/reopen, saved layouts and recoverable drafts.
- Project explorer, quick open, context attachments, reviewed native saves and text, Markdown, JSON, CSV/TSV, image, PDF and custom OpenUI previews.
- Right-side AI work panel with activity, context, changes and command sessions. Command sessions execute through FRIDAY's existing review/run pipeline; they are not an interactive shell/PTY.
- Skill/plugin package preview, installation, updates, enable/disable, uninstall and selection for the next request. The marketplace is a bundled catalog plus local/repository import. Packages contain declarative instructions and existing reviewed tools, not arbitrary executable plugins or an MCP server marketplace.
- Custom intelligent OpenUI input bounds, error containment, source inspection, incomplete-stream recovery, positional grid correction and reactive values retained across remounts. Reactive state is session-scoped, not a durable database.
- Watermelon-derived grouped workspace menu, command search rows/keycaps, welcome/action cards and companion cards/alerts, adapted to FRIDAY's existing tokens. No dependency additions.
- Compact welcome adapts to chat pane width and height; short panes retain a small heading and an accessible composer. Narrow desktop splits omit starter descriptions before they can overflow.
- Work dashboard columns, task input and filters now respond to the project pane width with the AI dock open. Project navigation collapses when its route is narrow.
- Companion errors retain real startup diagnostics, with an explicit user-triggered isolated Python package setup. Release builds resolve packaged scripts and the app-data runtime rather than the development checkout.
- Stock WiX artwork has light text regions for black native labels. Custom FridayUI uses separate dark artwork and explicit light labels.

## Evidence collected during implementation

- `pnpm check`: passed.
- `pnpm exec vitest run`: 217 tests in 31 files passed.
- Native `test_fs_write`: 2 passed, including short/empty source files and placeholder rejection.
- Native `daily_coding_diff_confirm_check_and_undo_on_scratch_repository`: passed with actual scratch repository edits, approval, stale-write rejection, command execution and undo.
- Native extension tests: 2 passed; companion test: 1 passed.
- Python companion tests: 21 passed, including real uvicorn/private-pipe subprocess tests.
- Python installer tests: 2 passed.
- `verify-workbench-ui.mjs`: passed file/draft/layout/context/marketplace/OpenUI/preview workflows.
- `verify-workspace-ui.mjs`: passed project switching, setup/onboarding, persistence and compact-window workflows.
- `verify-workspace-refinement.mjs`: passed at 1280×720 and 800×740, including explicit welcome bounds within its scroll area, no overlap with the composer, palette bounds, narrow-pane editing, dock behavior, a nonempty Work task queue beside the dock and no page errors.
- Refined split and compact screenshots inspected visually in `scratch/workbench-qa/`.
- Production preview built with the final pane-height CSS; existing large-bundle and mixed static/dynamic import warnings remain.
- `git diff --check`: passed; Git reports existing LF/CRLF conversion warnings.

## Remaining verification boundaries

Real phone pairing, package installation via Repair setup, native file-dialog selection and native drag/drop have not been exercised end to end. Native file operations have regression coverage, and browser file workflows have interaction coverage.

The original 30 October verification did not install changes or publish a release. See the continuation below for the later installation-progress observation.

## 1 November continuation

- Portable continuity skill validated; status-helper discovery, source anchors and output containment passed. Local source and skill ZIPs have per-file integrity manifests.
- `pnpm check` passed. Installer Python regressions: 2 passed. Full Vitest with `--maxWorkers 2`: 217 tests in 31 files passed; default concurrency twice timed out on one integration test, which also passed alone. No test assertion or timeout was weakened.
- Existing final CSS exactly matches the verified preview. Runtime app source was unchanged; only `src-tauri/windows/FridayUI.wxs` changed for shared WiX font styles and administrative exit handling.
- NSIS compilation and MSI linking/ICE validation passed after correcting ICE31/ICE20 failures. Existing Tauri warnings ICE03/40/57/61 remain. Both packages and checked hashes are recorded in `src-tauri/target/release/bundle/installer-verification.json`.
- During EXE inspection, a captured window unexpectedly showed installation in progress without an assistant Install-button action. The setup process had exited when checked. Installation completion was not verified. The user explicitly waived further visual inspection, so no more wizard actions were taken. No release was published.
- Latest handoff and next product direction: `skills/friday-continuity/references/current-state.md`.
