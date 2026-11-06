# Useful native features — 5 November 2026

Goal: make FRIDAY remember important context, reuse successful workflows, and operate a real browser page from the existing app.

The user supplied `Downloads/rrt.md` as ideas to select from and chose both memory/workflows and browser/desktop actions. Its full 85-repository execution sequence is not the requested scope. Implement the useful behaviors in the current Tauri/Rust/SQLite and React app; no new dependencies or wholesale rewrite.

1. Add user-pinned core memory and conflict-aware editing to the existing memory view. Include pins in both native model paths; bound and rank other recalled facts. Verify persistence, selection, escaping and stale edits with native tests.
2. Add a completed-run-to-routine draft flow using the existing routine editor and native run ledger. Preserve project/source identity, exclude session-bound unsafe replay, and require a new reviewed run. Verify draft generation and editing in the app.
3. Replace the Browser Operator's fabricated snapshot/action outcomes with a native browser window, actual DOM snapshots, and actions through the existing approval/receipt path. Bind actions to a particular window/snapshot and reject stale pages. Verify real local-page reads, form input/clicks and failure cases.
4. Run focused tests, frontend checks/build and native checks; inspect the running UI and native behavior. Update continuity with exact results and release artifact status.

Risks: model context growth, stale edits, selecting a different browser/page during approval, accidental action replay, and remote content gaining IPC access. Use bounded context, compare-before-write, snapshot ownership, existing confirmations, and external-window IPC denial. Preserve all inherited changes and the source backup.

Implementation and verification completed in source on 5 November. See `docs/useful-native-features-2026-11-05.md`: 254 frontend tests, 29 focused native tests, actual DOM and native WebView2 checks, frontend build and UI flows passed. Existing Windows release artifacts remain older; release build/installation is a separate delivery step.
