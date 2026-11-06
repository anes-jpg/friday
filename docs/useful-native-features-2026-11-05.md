# Memory, learned routines and live browser — 5 November 2026

The user selected better memory/reusable workflows and stronger browser/desktop actions from `Downloads/rrt.md`. Three features were implemented in the existing React/Tauri/Rust/SQLite app. The attached 85-repository proposal was treated as ideas, not an installation instruction. No application dependencies were added.

## What to use

- **Memory:** select a fact, choose **Pin to core memory**, or **Edit memory**. Pins and edits persist in SQLite. Up to eight pinned memories (8,000 characters combined) enter the shared local/remote model context before other relevant facts. Recall is capped at 12 records / 16,000 characters. Reloading keeps pins; stale edits are rejected instead of overwriting newer text. Adding, editing, pinning and deleting invalidate cached answers. Fact markup is escaped.
- **Work → Run history:** select a completed run and choose **Make routine**. Review/edit the draft in the existing routine editor and save it. Successful reusable native steps retain their exact arguments and project identity. Ephemeral browser/window targets and generated edits become a prompt for fresh planning. Deleted sources are omitted with a notice. Drafting executes nothing; each later run obtains fresh confirmations.
- **Browser:** open an HTTP(S) page in a visible FRIDAY window, then choose **Read page**. The page shows real text and main-frame controls. Select a control, prepare a fill/select/click, and choose **Review** to enter the existing Talk approval flow. Explicit confirmation is required. The action carries its exact window, snapshot, URL, label and node. Read again after each action. **Ask FRIDAY about this page** attaches the real snapshot as a source.

The model receives `browser.sessions`, `browser.open`, `browser.read` and `browser.interact`. Legacy HTML-index tools are omitted from the model's tool list. The new Browser UI no longer fabricates snapshots or successful actions when native calls fail. Legacy parser/IPC compatibility code remains; it is not the new live browser implementation.

## Boundaries

Browser control covers visible main-frame links, buttons, inputs, textareas and selects. It excludes password/file/hidden controls; embedded frames, shadow DOM, downloads, popups and arbitrary JavaScript are not automated by this feature. Read-only/disabled controls cannot be changed. A dispatched click is reported as a click; a new read is required to establish its website result. Page content is untrusted source material. External browser windows are rejected by the native command handler and receive none of the main/console capability grants.

No paid model calls, real-site submissions, user database edits, installer runs, publication or Git commits occurred during verification. Tests used in-memory/scratch data and a local webpage.

## Evidence

| Check | Result |
| --- | --- |
| `pnpm check` | Passed |
| `pnpm exec vitest run --maxWorkers 2` | 39 files, 254 tests passed; 51.31 seconds |
| `pnpm build` | Passed; 2,734 modules; existing mixed-import/large-chunk warnings remain |
| `scripts/verify-browser-dom.mjs` with existing Playwright/Chromium | Passed actual DOM read, whitespace preservation, fill/select/click readback, excluded/disabled controls, replay, replaced node, long-value changes, navigation and rejected input |
| `scripts/verify-useful-features.mjs` against Vite's native-IPC fixture | Passed pin/edit/reload/stale-edit flow, completed-run draft editing/saving, real error presentation, exact browser review request and request/thread identity, 1280×800 and 800×600 layouts |
| `src-tauri/test-native.ps1 -Filter 'memory::'` | 20 passed, including real database reopen, cache invalidation, bounds, escaped markup and existing storage/approval/undo regressions |
| Same freshly compiled runner, `routine_learning` | 3 passed |
| Same runner, `agent::runs::daily_tests` | 5 passed, including learned-routine fresh approvals, browser explicit confirmation/target preview, cancellation and scratch-file diff/check/undo |
| Same runner, `browser_session` | 1 passed |
| `src-tauri/examples/browser_session_check.rs`, isolated native harness | Passed real WebView2 open/list/read/fill/click/readback, target binding, replay and changed-control rejection |
| `git diff --check` | Passed; inherited LF/CRLF warnings only |

The first native build hit sandbox denial copying an existing speech DLL; the approved retry compiled. The initial unit executable needed Common Controls v6 activation; the existing `test-native.ps1` embedded the manifest and the tests above passed. No speech dependency was replaced.

UI screenshots were inspected at `scratch/useful-features-qa/browser-1280.png` and `browser-800.png`. They are test fixtures, not screenshots of the installed app. The UI fixture invokes the real frontend/store with mocked IPC; the isolated Windows test invokes the real browser module. A complete installed-app/model/voice scenario was not exercised.

Native harness: `scratch/browser-check/Cargo.toml`, using the source example above and a copy of the app lockfile. Built with `cargo build --manifest-path scratch/browser-check/Cargo.toml --target-dir src-tauri/target --offline --jobs 2`, then executed `src-tauri/target/debug/friday-browser-check.exe` while Vite served `tests/fixtures/browser-target.html`. It loads no FRIDAY services or personal data. The scratch harness and build output are local verification artifacts.

## Source and release status

Main additions: `src-tauri/src/memory/context.rs`, `routine_learning.rs`, `browser_session.rs`, `browser_dom.js`, `tools/browser.rs`; `src/lib/memory-record.ts`, `browser-session.ts`; memory, routine and browser view integration; focused tests and verification scripts. Existing shared files were patched narrowly, preserving inherited changes.

The **source and `dist/` contain these features**. Existing `src-tauri/target/release/friday.exe`, installers and installed app **predate them**. No Windows release was rebuilt or installed in this feature task. Next delivery step: build the Windows release from this verified source, verify the resulting executable, then update the installed app through the normal authorized installation process. A frontend build alone does not update the desktop executable.
