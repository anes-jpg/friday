# Browser workflow verification — 11 November 2026

The isolated Windows browser now reads visible controls inside same-origin frames, stages selected local files, opens an exact reviewed popup address, and verifies bounded authenticated downloads. All mutations retain the existing Red confirmation and captured run/project ownership. The user requested continued progress on the approved feature-completion backlog; Friday Air remains parked.

## Behavior

- Frame traversal is limited to four nested levels, 24 frames, 160 controls and 10,000 inspected elements. Inaccessible frames are reported, with their address available for a separate window. Replaced or reloaded frame documents invalidate their controls. Top-level navigation during a read also rejects that read; popup creation retains the source navigation epoch through asynchronous window creation.
- The existing Windows picker reserves up to eight files and 4 MB of immutable bytes for ten minutes. Review includes names, sizes, MIME types and SHA-256. A single-use token binds the bytes to the exact page, field and project. Assignment checks retained File identities and metadata; it does not claim that the site received a submitted form.
- Unsolicited popups and downloads remain blocked. A reviewed popup can open one exact HTTP(S) address in a separate isolated window, with no opener communication or native IPC authority. Six browser windows may be open at once.
- Downloads use authenticated WebView2 requests and an exclusively reserved FRIDAY folder, capped at 16 MB and 30 seconds. Redirects, stale ownership, cancellation and incomplete transfers fail. Receipts include the actual saved size/SHA-256 and captured project/run; the existing durable inverse system provides conflict-checked, single-use undo. No downloaded file runs automatically.
- ADR 035 records direct exact declarations for the already-transitive WebView2/windows packages. No new browser engine or runtime DLL is introduced.

## Fresh verification

Evidence is in `scratch/browser-workflows-2026-11-11/`.

- `pnpm check`: passed (`resume-typecheck.log`).
- `pnpm exec vitest run --maxWorkers 1 --configLoader runner`: 491 tests across 68 files passed in 48.70 seconds (`resume-frontend-tests.log`).
- Compiled BrowserTab fixture: 13 checks, zero page exceptions (`resume-browser-ui-final.log`, `ui-report.json`), including selected upload metadata, cancelled picker, project-switch rejection, exact popup/download review, separate frame addresses and narrow layout. Desktop, narrow upload and light-theme screenshots were inspected.
- Real injected DOM script: input/select/click, replay and navigation refusal, long-value and replaced-control refusal, same-origin frame input, frame reload refusal, immutable selected files and page-rejected assignment passed (`resume-dom.log`).
- Manifest-aware native checks: 25 distinct unit/regression tests across browser sessions/downloads, durable inverse, release harness, web content, semantic cache, operator synthesis, mixed actions/research and companion passed (`final-native-*.log`).
- Real visible WebView2 workflow: one full native fixture passed in 93.82 seconds (`final-native-live.log`, `native-report.json`). It proves Red review, frame input, a real POST/readback of fixture bytes, popup IPC denial, authenticated download bytes/hash/project receipt and undo, declared and streamed oversize rejection, truncation, redirect rejection, callback-loss deadline, stalled-transfer timeout and cancelled partial cleanup. The earlier `native-picker.log` separately records actual Windows picker selection in the inherited run.
- Nine installer and 22 companion Python tests passed (`resume-installer-tests.log`, `resume-companion-tests.log`). Scoped whitespace checks passed.

A new callback-loss regression reproduces the old indefinite wait by consuming a pending grant before native operation registration. The old monitor failed the 35-second deadline in `resume-native-red-2.log`; the corrected monitor resolves it and cleans up. COM setup/completion errors now explicitly fail and remove owned files; completion metadata is read before claiming terminal state. A restoration with an older file timestamp initially caused Cargo to reuse the old test runner (`resume-native-green.log`); editing the source triggered a fresh compilation and the final suite passed. The expanded debug fixture also required an 8 MB test-worker stack and a boxed root future after a recorded stack overflow. Application stack settings were unchanged.

## Delivery status

The final frontend/native provenance build and branded Windows packaging are running. The installed app still contains the preceding Services/chat update until installation and smoke verification are complete. Private verified SQLite backups and the previous installed executable have been preserved locally for this update.

No external provider/account, microphone, audible playback, phone, client outreach or publication was used. Cross-origin frames, popup opener-dependent workflows, blobs/data URLs, arbitrary redirects and larger/longer transfers remain explicit unsupported boundaries. Native fixtures use scratch HTTP and in-memory user records; they do not prove clean-machine or live-account behavior.
