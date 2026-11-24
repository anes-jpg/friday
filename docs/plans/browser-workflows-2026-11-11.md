# Browser workflows — 11 November 2026

Goal: extend the existing isolated browser and Red reviewed-action pipeline with verified file selection, frame ownership, controlled popups and downloads.

1. Traverse visible same-origin frames with bounded depth/node counts. Bind controls to their document, frame ancestry, URL and snapshot; reject navigated/replaced frames. Report inaccessible frames explicitly. Verify with the real injected script in Chromium.
2. Select files through the existing Windows picker. Reserve bounded immutable bytes with a single-use token bound to the page/control/project; preview name, size and SHA-256. Assign via File/DataTransfer only after native Red review, then verify selected bytes/metadata without claiming submission. Test selection cancellation, stale targets, replaced files and request cancellation.
3. Keep unsolicited popups/downloads blocked. Allow reviewed exact popup/download targets with session caps and source ownership. Use installed Tauri/WebView2 APIs and an ADR if direct transitive packages are needed for bounded cancellation. Verify receipts, failure, expiry and navigation against local scratch HTTP fixtures.
4. Reuse BrowserTab's existing cards/fields. Add explicit evidence and useful unsupported-state copy. Test ownership during window/project switches and inspect desktop/narrow layouts.
5. Run focused/full checks, freeze application source, rebuild/install the Windows update and smoke-test. Update portable continuity with actual evidence and remaining boundaries.

Risks: website DOM/content is untrusted; external windows must retain the native IPC denial. Frame reloads at an unchanged URL must invalidate approvals. Download callbacks can outlive their source request, so completion must keep captured ownership and never target the selected project. No publication, provider/account or microphone tests. Preserve inherited dirty/untracked work and the recorded single-agent scope.
