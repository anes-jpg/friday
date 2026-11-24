# ADR 035 — Bounded WebView2 browser downloads

Date: 11 November 2026. Status: accepted for the authorized browser-workflow implementation.

Tauri 2.12.1 exposes requested/completed downloads, but its portable callback does not expose later cancellation or byte limits. FRIDAY must retain authenticated WebView2 requests while cancelling oversized, timed-out, navigated or cancelled operations and verifying the actual saved bytes.

Use the already locked WebView2 interfaces through direct, exact dependencies on `webview2-com = 0.39.1` and a `windows-webview` alias for `windows = 0.62.2`. Both versions are already transitive dependencies of installed Tauri/Wry. The existing Windows 0.58 APIs remain unchanged. These declarations add no new runtime DLL or browser engine.

Attach a fail-closed DownloadStarting handler before HTTP navigation. Unreviewed downloads are cancelled and reported. A single-use reviewed grant identifies the window, current snapshot, exact download URL, filename and captured run/project. Keep COM operations on the UI thread; poll cancellation/deadline even when no bytes arrive. A transfer is bounded to 16 MB and 30 seconds. Save into an exclusively reserved app-owned receipt folder, never overwrite a user file, fingerprint completed bytes off the UI thread, and publish success only after readback. Failures clean up only the exact owned file/folder. External browser windows keep the existing native IPC denial.

Exact-URL grants intentionally reject redirected download endpoints that have not been reviewed. File hashes identify received bytes, not trustworthiness; downloaded files are never launched automatically. Same-origin frames are inspected with document ownership; cross-origin DOM remains unavailable and is identified in the UI.

Verification: native unit tests for bounds/ownership/names and opt-in local WebView2 fixtures for completion, denial, cancellation, oversized/truncated responses and popup isolation. No live account/provider testing or external publication is needed.
