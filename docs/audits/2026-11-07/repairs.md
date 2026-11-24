# FRIDAY repair log — updated 9 November 2026

The user requested sequential audit repairs and removal of the workbench toolbar while retaining AI work elsewhere, then asked to continue. **All 35 findings now have scoped repairs and verification**: F01–F17, N1–N10 and CR-01–CR-08. The 9 November continuation finishes the 24 previously open findings and closes additional cancellation/fallback gaps discovered while reviewing the earlier fixes. This is closure of the recorded audit defects, not a claim that every preview feature, hardware flow or release installation is complete. The original audit remains a historical baseline.

## 9 November — completed repair pass

- [Frontend continuation](repairs-frontend-continuation.md): Settings save/test ownership, capture/attachment ownership, Studio conflict recovery, empty/stale code results, actual split-pane sizing and editor/focus accessibility. All 27 Settings category/size cases fit their visible host; a 415px route now gives the provider form 381px.
- [Generated UI continuation](repairs-openui-continuation.md): event-only Copy actions, repeated-reference arithmetic, keyboard flashcards/sorting/segments, neutral completed state, and removal of audited decorative gradients/spinners. Visual review also exposed and fixed shared Button text-color removal by ambiguous size classes; actual text contrast is now **16.76:1**. Completed timers return to neutral and require Reset before starting again.
- [Native continuation](repairs-native-continuation.md): model reasoning resumes through successive approvals and routine prompts; failures terminalize; Git/code/review use captured roots; unique memory IDs preserve facts and persistence errors; MCP destination changes require an explicit credential decision. Request routers retain eligible configured fallbacks and their own credentials. Model continuations live in their owning active RunContext; restart still interrupts instead of replaying approvals.
- [Companion/release continuation](repairs-companion-release-continuation.md): strict Android endpoint parsing, ticking Doing time, valid requirements encoding, complete source/notices selection, Windows source/frontend/resource build provenance and actual APK signer metadata. Its follow-up closes outer voice/phrase-bank late-playback races and native Piper's unpolled-command gap with prepare tickets. Physical stop latency remains unmeasured.
- **ReviewTab integration:** root also added captured project arguments, refetch on project changes, late-result rejection, selection reset on empty results and failure recovery. `verify-review-ownership.mjs` passes all cases with mock IPC.

### Final verification

| Check | Result |
| --- | --- |
| `pnpm build` after the final timer edit | **Passed**, TypeScript + Vite **42.95s**. Main JS **2,143.22kB / 630.94kB gzip**. Regex worker emitted (**0.89kB**). Existing mixed-import/large-chunk warnings remain. An earlier 1m02s build predates the timer correction and is superseded. |
| `pnpm exec vitest run --maxWorkers 2 --reporter json --outputFile scratch/audit-2026-11-07/repairs-2026-11-09-vitest.json` | **355/355 tests, 54 files**, no failures/skips. |
| Safe native filters via `test-native.ps1` | **91 distinct tests passed**, including providers, continuation/cancellation, daily runs, memory, Piper/playback, credential policy, scaffold, path resolution and scheduler. See native note for exact filters; full native suite intentionally excludes uncontrolled desktop/audio/clipboard effects. |
| `.companion-venv/Scripts/python.exe -m unittest discover -s tests -p '*_test.py' -v` | **37 passed**, covering companion22, packaging8, requirements1 and speech-pipe6; existing Starlette/httpx deprecation warning. |
| Android `:app:testDebugUnitTest :app:lintDebug --console=plain --offline` | **14 tests passed**, lint **0 errors / 18 existing warnings**. |
| Browser regressions | **All ten scripts passed:** Settings pane/races, capture races, Studio recovery, code-search races, Delphi, OpenUI actions, Review ownership, Workbench and assistant integration. Workbench passed unchanged after a cold navigation timeout; assistant passed unchanged on fresh Vite1422 after an observed HMR duplicate-store fixture issue. |
| Visual review | Repaired Settings Providers/Voice and generated controls inspected. OpenUI computed motion **180ms**, Friday easing, reduced-motion **0s**, no idle completion spinner/gradient. |
| `git diff --check` | **Passed** after documentation updates (per-command `core.safecrlf=false` suppresses conversion notices only). |

Browser fixtures use isolated data and the provisioned Playwright/Chrome against Vite1421 (fresh1422 for final assistant integration). ChatTab's HMR import had a timestamped store URL while the script seeded the unversioned store; a fresh server removed the duplicate module instances. The old owned1421 server was stopped; **1422 remains for preview**. Initial sandbox loopback/config access failures required normal local access. One screenshot font-load timeout passed on a later unchanged normal-access run. Assertions/deadlines were not weakened. Reports remain ignored under `scratch/workbench-qa/` and `scratch/audit-2026-11-07/`; key Settings/OpenUI screenshots are durable in `assets/`.

### Artifact and remaining product boundaries

`dist/` is current. Native tests compile the test profile only; installed Windows binaries/installers and the APK remain older. The new packaging gate correctly refuses old artifacts lacking build provenance. The next actual Windows release must run `scripts/build-windows-installers.ps1`; no record was fabricated for existing binaries. No installation, publication, commit/push, dependency addition, real provider/MCP call or microphone/camera activation occurred. The inherited marketing/sound-pack work remains intact.

Remaining work is the audit's explicitly declared feature/verification scope: physical voice and phone/network checks, clean-machine installation, preview/unfinished product features and optional-core provisioning. See the audit's boundaries; do not reopen the 35 repaired defects merely because the release artifacts are old.

## Historical continued repairs — 7 November checkpoint

- **N2, incomplete Chat Completions:** `providers/glm.rs` rejects disconnected/malformed SSE, incomplete finish reasons and partial/non-object tool arguments. The whole batch validates before ToolCall/Done. Valid DONE-only/finish-only boundaries and nonstream compatibility remain. Six audited loopback regressions failed before repair; **15 GLM / 21 provider tests passed**. No real provider calls.
- **N3, Piper cancellation:** independent `PiperControl`, immutable request generations, blocking worker inference, guarded playback publication/cleanup and TS fallback ownership keep Stop independent of the engine lock. A cancelled worker exits even when output does not drain. **Piper5 + playback4 native tests**, **10 new TS cancellation tests** and **7 existing Piper/cartography tests** passed. Inference may finish its current ONNX batch; late audio is discarded. Physical 200ms interruption timing remains unmeasured.
- **F13, Stop everything:** palette/panic use one async kill switch, cancel every pending request including IDs without a run ID, abort browser fetches, stop speech/capture and call native `stop_all`. Native cancels runs, invalidates approvals, refuses late registration by epoch/tombstone and pauses persisted schedules while signaling active attempts. Schedule claims serialize against pause; delayed UI replies preserve newer automation records. Reporting says cancellation requested and warns an already executing action may need reconciliation. **4 TS regressions**, **stop_all5 / daily9 / scheduler6** native filter runs passed (overlapping counts). The full assistant browser script passed on fresh Vite1421, including actual palette click, missing-run-ID Stop and late reply suppression. Independent review found no remaining race in these paths.
- **F01, Studio import ownership:** package import belongs to the store and refuses stale adoption after edits, undo/redo or document navigation. Existing newer draft/history/recovery survive. The original actual-browser overwrite reproduced; **20 creative tests** and browser delayed-import/reload recovery passed. Package asset writes under a fresh UUID can leave unused imported assets after stale rejection; no broad deletion API was invented.
- **F06, regex freeze:** actual old loop hung for `/(?:)/gu` on an emoji in an isolated worker, terminated at400ms. Evaluation now runs only in disposable workers, advances empty matches by Unicode code point, terminates after1s and caps input/pattern/matches/result size. Replacement/navigation terminate workers and suppress stale replies. **8 TS tests** and real-browser Unicode/backtracking/responsiveness/cancellation/bounds checks passed. Worker bundle verification is pending the final production build.
- **CR-01, Windows speech encoding:** `core/stt_daemon.py` establishes UTF-8 stdin/stdout/stderr before output or optional recognizer imports. Actual raw-byte subprocess tests under cp1252/PYTHONUTF8=0 failed6/6 before repair and passed **6/6 afterward**. AST2/2 and diff check passed; no microphone/models loaded.
- **N4, selected project provider:** captured router promotes only the explicitly selected profile and uses its own endpoint/model/key for preflight and calls, independent of automatic fallback eligibility. Global selection/fallback remain intact. Missing-global-key regression failed before repair; selected-provider2, router2, daily10 and repeated-research1 checks passed (**13 distinct native tests**).
- **F11, JWT inspection:** base64url normalization, strict UTF-8 and JSON decoding preserve Unicode claims; Bearer prefix supported. UI says signature/claims are unverified and no `valid:true` claim is returned. **4 TS tests** and browser Unicode/base64url inspection passed. A test fixture initially lacked URL-safe alphabet characters; corrected to actually contain both variants before passing.
- **F02, push-to-talk ownership:** native and browser events share a monotonic-clock controller with one owner. DOM release cannot consume a native press, and repeated presses cannot restart/toggle capture. **5 synthetic event-order/clock tests** passed. Physical global-shortcut event delivery remains unverified.

Current browser evidence is under ignored `scratch/workbench-qa/` and `scratch/audit-2026-11-07/`. Delphi fixtures initially exceeded a newly introduced10s navigation deadline during cold Vite compilation; they use the existing suite's90s navigation deadline, while evaluation assertions retain10s. Browser checks passed with real workers. Source is ahead of `dist/` and installed/native release artifacts; no release rebuild/installation, dependency additions, commit/push or publication.

## Workbench toolbar removed

- Removed the full Files/Layout/Explorer/Extensions toolbar and unused `WorkspaceMenu` component/styles, recovering 56px of vertical space.
- Moved the AI work dock toggle into the main header beside Timers/Music and into the control-room header where a workbench is present. Pressed-state semantics and neutral styling are preserved.
- Retained file opening, explorer visibility, split orientation and saved layouts through Ctrl+P and the clickable Find anything command palette. Extensions remain under Library. Pane resizing, maximization, file tabs, drag/drop and shortcuts remain available.
- Fixed Quick Open returning focus to its keyboard opener and prevented AI work double-clicks from reaching the desktop header maximize action.
- Updated existing browser scripts for the relocated controls/current marketplace markup. Corrected the assistant fixture's native timestamp format and seeded its draft after selecting the intended conversation.

![Workspace at 960px with AI work in the header and the extra toolbar removed](C:/Users/anesx/Desktop/friday/docs/audits/2026-11-07/assets/workbench-toolbar-removed.png)

## N1 — scaffold overwrite refusal

`src-tauri/src/tools/scaffold.rs` validates Windows folder names and target components before creating directories, exclusively reserves a new final directory, and creates every generated file with `create_new`. Existing destinations are refused, including empty folders and files. A later file collision stops scaffolding and preserves the existing file and partial output for inspection.

A temporary sentinel regression demonstrated the overwrite before repair. Passing checks cover populated parent/exact destinations, empty folders/files, invalid/reserved/traversal names, fresh relative/exact destinations, concurrent requests and late file collisions, alongside successful archetype generation. This is collision protection, not a guarantee against hostile ancestor-directory replacement.

Reachability correction: registered native IPC and `project.scaffold` reach this code. The old `scaffoldProjectWorkspace` frontend helper has no current UI caller; current Projects uses `createDurableProject`. Its swallowed-error behavior must not be reintroduced into live UI.

## N10 — one target for file preview and execution

`src-tauri/src/tools/mod.rs` now has an internal resolver accepting the captured project root explicitly. Task-local execution uses the same resolver as `planned_path` in `src-tauri/src/agent/runs.rs`. This matters because preview/confirmation can run outside the task-local execution scope. Existing execution conventions for whitespace, quoted paths, home and aliases are preserved; no receipt schema change is needed.

The regression created distinct `sample.txt` and ` sample.txt` files under a UUID temporary directory. Before repair, the preview used the leading-space sentinel. After repair, it identifies the execution target and original bytes; an external edit blocks confirmation; restoring the original permits the write; the returned path and undo receipt target the same file; the sentinel stays untouched.

## Verification

| Check | Result |
| --- | --- |
| `pnpm check` | Passed before final palette additions; the final build reran TypeScript successfully. |
| `pnpm build` | Passed after final application edits; Vite 50.62s. Main JS 2,134.35kB / 628.17kB gzip. Existing mixed-import and large-bundle warnings remain. |
| `pnpm exec vitest run --maxWorkers 2 --reporter json --outputFile scratch/audit-2026-11-07/repairs-vitest-final.json` | 283 passed, 0 failed. |
| `scripts/verify-workbench-ui.mjs` | Passed: pointer-only palette/file chooser/explorer/split/save/restore, drafts, tab close protection, resizing, marketplace enable/disable, OpenUI close/reopen, text/CSV/JSON/image/PDF previews and compact layout; no page errors. |
| `scripts/verify-assistant-interactions.mjs` | Passed: modes, multiline/IME, attachments, drafts, dialog focus, header double-click propagation, dock keyboard state, history, reduced motion, compact populated layouts and mocked native cancellation/late-result suppression; no page errors. |
| `scratch/audit-2026-11-07/verify-toolbar-removal.mjs` | Passed at 1440, 1280, 960 and 800px: toolbar absent, one visible AI work toggle, dock controls, file chooser/Quick Open, Studio and control room. Screenshots visually reviewed. 800px is below native minimum. |
| `./src-tauri/test-native.ps1 -Filter tools::scaffold::tests::test_scaffold` | 9 passed; original overwrite regression failed before repair. Green compile 39.99s, tests 0.10s. |
| `./src-tauri/test-native.ps1 -Filter daily_file_write_whitespace_target_preserves_preview_confirmation_and_undo` | Failed before repair, passed afterward. Green compile 1m01s, test 0.19s. |
| `./src-tauri/test-native.ps1 -Filter agent::runs::daily_tests` | 7 passed, including target regression; tests 0.36s. |
| `./src-tauri/test-native.ps1 -Filter test_resolve_user_path` | 2 passed; tests 0.02s. Native batches cover 18 distinct tests total. |
| `git diff --check` | Passed. |

Browser scripts used provisioned Playwright and managed Chrome 152.0.7977.30 against `http://127.0.0.1:1420`. Raw reports/screenshots are ignored under `scratch/audit-2026-11-07/` and `scratch/workbench-qa/`. One earlier assistant fixture load timed out and a fresh rerun passed; no product cause was established for that attempt. An initial double-click probe observed a native ancestor before React's delegated listener; the final probe observes propagation after React. No assertions were disabled or timeouts increased.

## Historical first-batch artifact boundary

At this first-batch checkpoint N2 and F14 were still open. They are repaired and verified in the later entries above; this subsection preserves the earlier artifact boundary only.

Source and `dist/` contain this pass. The installed Windows app, native release executable and installers have **not** been rebuilt or updated. Native tests compiled the test profile only. Real providers, physical voice/device latency, installed title-bar behavior and full release installation remain unverified. No dependency additions, commit, push or publication occurred. Inherited marketing, sound pack and unrelated handoff work are preserved.
