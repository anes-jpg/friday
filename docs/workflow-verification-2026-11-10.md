# Studio workflow verification — 10 November 2026

The user authorized the feature backlog one item at a time, starting with executable Studio workflows. Friday Air stays parked. The original design and inherited audit repairs remain intact.

## Implementation

- Bounded checkpoints in creative documents; topological ordering; input briefs and cached outputs; automatic native requests and output propagation; explicit Review nodes.
- Existing native approvals and file undo receipts; Red previews require typed `confirm`. Dedicated captured thread/provider/project context and a native check against changing the project folder.
- Exact request lookup, cancellation before or after registration, late-output suppression, Stop All integration, explicit resume/retry and uncertain-outcome review.
- Studio input locks while running; durable saves before requests and between steps; output undo snapshots; imported ZIPs clear execution identities.
- Existing Studio toolbar/controls plus workflow review and history; no new dependency or redesign.

## Fresh evidence

- `pnpm check`: passed.
- `pnpm exec vitest run --maxWorkers 1 --reporter json --outputFile scratch/workflow-2026-11-10/vitest.json`: **380 passed / 57 files**, exit 0. This includes 24 new workflow tests and the new Stop All regression. Earlier two-worker and sandboxed isolated workspace tests timed out; the unchanged isolated file then passed with normal access after stopping stale preview servers. Final full suite passed without changing assertions/timeouts.
- `./src-tauri/test-native.ps1 -Filter agent::runs::daily_tests`: **15 passed**, exit 0 with normal filesystem access. Covers both new workflow guards plus existing approvals, repeated confirmations, cancellation, finalization, configured providers, scratch Git/file checks and undo. The initial sandbox group denied one temporary Git path; no assertions were changed.
- `pnpm build`: passed; Vite transformed 2,883 modules and finished in 1m45s. Existing mixed-import and large-chunk warnings remain.
- `git diff --check`: passed with existing line-ending notices.

The first plain `cargo test` invocation triggered a Windows `TaskDialogIndirect` entry-point popup because Rust library test executables lack Tauri's application manifest. The existing `src-tauri/test-native.ps1` discovers the current binary and embeds Common Controls v6 before launching it; the same regression then passed. Use that helper for subsequent native tests. The installed `friday.exe` still matches SHA-256 `6f821a1c3a9ad0313a36bfbf54c87217e86703355f8c1cbf180e8410fd23e0e2`.

## Visual check and release boundary

The development previews on 1422 and 1424 timed out even for direct HTML requests. Both were stopped. The compiled fixture (`tests/fixtures/creative-workflow.html` and TSX source) passed `scripts/verify-creative-workflow.mjs` at1440px and415px via a static preview on1425. The initial compiled-page cold load timed out; an unchanged run then passed interaction assertions. Screenshot review found that the standalone fixture wrapper collapsed the editor width; the fixture now uses a column host, and explicit host-width assertions prevent false passes. The final rebuilt fixture passed in5.1s and both final screenshots were visually inspected. Native preview/typed confirmation, explicit output review, view remount, execution order and late-cancellation suppression passed. Evidence: `scratch/workflow-2026-11-10/browser-report.json`, `native-review-desktop.png`, `output-review-narrow.png`. The temporary1425 preview was stopped afterward. These are browser IPC fixtures, not a claim of a live model run in the installed application.

`dist/` contains the new workflow UI. Native test binaries contain the new commands. The installed application and 9 November installers do **not** contain this feature; no new Windows release or installation has been performed. No real provider, microphone, Android device, publication, commit or push was used. Runtime execution is Windows-only. Generated text stays in node outputs; parsing it into Web/3D/Motion editor state is outside this implementation.

Next in the ordered backlog: portable local speech setup and measured native readiness; physical Android remains deferred because the phone is broken.
