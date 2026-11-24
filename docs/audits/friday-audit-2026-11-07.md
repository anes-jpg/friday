# FRIDAY audit — 7 November 2026

FRIDAY needs a reliability and completion pass before more features are added. This audit identifies **35 actionable findings: 8 P1, 25 P2 and 2 P3**, plus explicitly unfinished capabilities and verification gaps. The most consequential problems concern file safety, cancellation, asynchronous edit ownership, multi-step execution and local speech. The clearest demonstrated layout defect is Settings inside a split workbench.

Application checkpoint: `master`, `3af2d0210d2e4020a877bc9b6526ebc4fdb87821`. This was an audit, not a repair. Application source and configuration were not edited. Existing marketing, sound-pack and handoff work was preserved. The frontend production build and ignored test/build artifacts were regenerated; installed Windows binaries and installers were not rebuilt or launched.

Subsequent repairs are tracked separately in [the repair log](C:/Users/anesx/Desktop/friday/docs/audits/2026-11-07/repairs.md). The findings below describe the audited baseline; the repair log records which have since been reproduced, fixed and verified.

## Evidence and coverage

The review followed UI → state/IPC → native execution/storage → displayed result, with separate frontend, native and companion/release inspections. It covered the 19 main workspace destinations, all nine Settings categories, all five Studio editors, workbench panes, palette, guide, selected dialogs and timer/music states. The browser sweep saved **96 route/category/editor screenshots** at 1280×720, 960×720 and 800×600, plus targeted screenshots at the native minimum 960×640 and with split files/AI dock. The 800px cases are stress tests below the native window minimum, not claims about normal Windows sizing.

Isolated browser storage contained synthetic projects/tasks/documents. Local assets were allowed; external map/registry requests were blocked, so their data availability was not tested. No real model request, third-party MCP connection, credential read, microphone/camera activation, real user-file write or installer action was used to prove a finding. Source-traced findings are labelled separately from executed reproductions. This is broad coverage, not proof that every branch or hardware condition has executed.

Detailed inventories, exact triggers, confidence and suggested repairs:

- [Frontend, state and UI findings](C:/Users/anesx/Desktop/friday/docs/audits/2026-11-07/frontend-code.md): F01–F17.
- [Native execution and persistence findings](C:/Users/anesx/Desktop/friday/docs/audits/2026-11-07/native.md): N1–N10.
- [Python, Android and release findings](C:/Users/anesx/Desktop/friday/docs/audits/2026-11-07/companion-release.md): CR-01–CR-08, plus experimental-code inventory.

P1 means fix first because the described trigger can lose work, invalidate a safety control, freeze the UI or break a primary voice path. P2 means a material correctness, usability, accessibility or release issue. P3 means lower-impact polish. These are repair priorities, not vulnerability scores or measured frequency.

## Fix first: the eight P1 findings

| ID | Problem and trigger | Evidence and repair direction |
| --- | --- | --- |
| N1 | **New-project scaffolding can overwrite an existing repository.** Reusing a populated destination/name writes package.json, configuration and source files over the existing files. | `src-tauri/src/tools/scaffold.rs:213`, `:265`; registered direct IPC in `lib.rs:1661` and model tool `project.scaffold`. Source trace confirms no existing-directory refusal, diff or inverse receipt on the direct path. The legacy `scaffoldProjectWorkspace` frontend helper has no live UI caller; current Projects uses `createDurableProject`. Reject collisions and validate the destination; intentional replacement must use reviewed changes. No destructive reproduction was performed during the audit. |
| N10 | **The approved file preview can refer to a different target from the actual write.** A project-relative path with leading whitespace is preserved by preview resolution but trimmed by execution. | `src-tauri/src/agent/runs.rs:301`; `src-tauri/src/tools/mod.rs:830`. For ` file.txt`, preview can show a new leading-space filename while the write replaces existing `file.txt`. Use one canonical resolved path throughout preview, comparison, execution and undo. Existing ordinary stale-file protection does not solve this target mismatch. |
| N2 | **A disconnected model stream can become a successful partial answer or tool call.** Chat Completions logs a read failure, breaks, repairs partial tool JSON and returns success without requiring a terminal marker. | `src-tauri/src/providers/glm.rs:515`, `:588`, `:714`. Source-proven control flow; the separate scratch transport probe was not completed. Require a valid completion boundary and reject truncated arguments. This is especially dangerous for generated replacement file contents. |
| F13 | **“Stop everything” does not stop everything.** The palette resets frontend state and calls an audio-only native interruption command. The panic shortcut cancels the visible request but claims automations are paused without pausing them. | `src/surfaces/palette/commands.ts:54`; `src/lib/store.ts:1288`; `src/App.tsx:338`; `src-tauri/src/lib.rs:149`. Unify stop handling across all owned runs, speech and intended schedules, and report the actual outcome. Do not clear the display in a way that conceals continuing work. |
| N3 | **Piper cannot receive cancellation while synthesis holds its mutex.** `piper_speak` holds the same lock that `piper_stop` needs to set the cancellation token. | `src-tauri/src/lib.rs:684`; `src-tauri/src/voice/piper.rs:296`. Source-proven lock ordering; actual audio/latency was not measured. Expose cancellation independently of inference ownership and move blocking inference off the async executor. The ≤200ms barge-in budget is not established. |
| F01 | **Importing a Studio package can erase a newer draft and its undo history.** Start an import from a saved project, then edit or create another project while media import is pending. | `src/surfaces/console/CreativeTab.tsx:22`. The early dirty check is followed by an unconditional document/history replacement; the import busy flag does not disable all changing controls. Use an import ownership/version check or a store-level lock. This is a traced race, not an executed data-loss test. |
| F06 | **Valid Unicode regex input can freeze the whole UI.** Pattern `(?:)`, flags `gu`, text containing one emoji repeatedly returns the same empty match because advancing one UTF-16 unit lands inside its surrogate pair. | `src/surfaces/console/DelphiTab.tsx:86`. A safe bounded six-iteration reproduction confirmed the nonadvancing loop; the app was not intentionally frozen. Advance by Unicode code point and move arbitrary regex execution into a bounded worker to address backtracking as well. |
| CR-01 | **Non-ASCII speech can break the Windows recognition pipe.** The Python speech helper emits non-ASCII text using the inherited pipe encoding while Rust requires UTF-8. | `core/stt_daemon.py:18`; `src-tauri/src/voice/capture.rs:53`, `:71`. Actual cp1252 subprocess probes emitted invalid UTF-8 for `café` and raised `UnicodeEncodeError` for Japanese text. Establish UTF-8 before any output and test raw pipe bytes. This concerns Windows environments using a legacy encoding; physical recognition was not tested. |

## UI, alignment and interaction

**F14 is visually confirmed at 1280×720.** Opening a Markdown file beside Settings and the AI dock leaves approximately 416px for the Settings route. Its sidebar still consumes 224px; the provider list retains its fixed column, the provider form lies outside the visible pane, and the Save button is partly clipped. Voice settings wrap descriptions almost word by word and clip the control column. Other Settings categories share the same sizing assumptions.

Cause: `src/styles/workspace.css:55`, `:88`, `:103` and `src/styles/operator-refinement.css:59`, `:69` adapt to the whole viewport rather than the actual pane. Use the existing workspace container width to collapse the sidebar, stack provider/form columns and wrap the save footer. Test each category with split and dock enabled; document-wide overflow checks alone did not detect this.

A second measured split configuration left a 514.7px route, a 224px Settings sidebar and a provider detail panel only 66.7px wide despite 290px of internal content. That confirms the same failure before the route becomes as narrow as the screenshots. Raw bounds are in `scratch/audit-2026-11-07/ui-last/settings-geometry.json`. The actual Control room Work surface was also opened and inspected; its embedded navigation and content rendered without a page exception.

![Provider form and Save button clipped beside a file and AI dock](C:/Users/anesx/Desktop/friday/docs/audits/2026-11-07/assets/settings-provider-split.png)

![Voice settings squeezed and clipped in the same split layout](C:/Users/anesx/Desktop/friday/docs/audits/2026-11-07/assets/settings-voice-split.png)

The following are additional actionable UI/interaction findings. Full reasoning and source locations are in the frontend appendix.

| ID / priority | What needs attention | Primary location |
| --- | --- | --- |
| F02 / P2 | Native push-to-talk records `performance.now()` but the DOM release path subtracts it from `Date.now()`. A short tap can become a false long hold and stop capture. Unify clock/event ownership; native ordering remains to be tested. | `src/App.tsx:219`, `:419` |
| F03 / P2 | Saving Settings discards edits and credentials entered while the save reply is pending. A real-store delayed-reply test changed cap 5→27 and observed it revert to 5. Preserve newer versions or freeze the entire form. | `src/lib/settings.ts:98` |
| F04 / P2 | OpenUI Copy actions execute during rendering, then the resulting boolean does nothing when clicked. A render-only test invoked the clipboard spy with no click. Keep actions unevaluated until a user event. | `src/components/intelligent-ui/IntelligentUIRenderer.tsx:263`, `:628` |
| F05 / P2 | OpenUI arithmetic treats sibling uses of the same reference as a cycle. The real renderer displays 7 for `base=7; @Add(base,base)`. Track cycles per traversal branch. | `IntelligentUIRenderer.tsx:173` |
| F07 / P2 | Quick Capture clears the draft after saving an older snapshot; later typing can disappear. Late webpage extraction can also overwrite newer input. Preserve input generations. | `src/components/work/QuickCapture.tsx:42` |
| F08 / P2 | Attachment helpers capture project identity after asynchronous file reads, then select sources globally. Switching projects mid-import can attach A's file to B's next request. Capture the owner at the original event. | `src/lib/workbench-files.ts:30`, `:38` |
| F09 / P2 | Studio revision-conflict recovery says to export and reopen, but exporting leaves the draft dirty and all open/new/import paths reject it. Add explicit discard/reload or Save as new recovery. | `src/lib/creative/storage.ts:45`; `src/lib/creative/store.ts:14` |
| F10 / P2 | Generated flashcards and table sorting are mouse-only; segmented controls omit selected-state semantics. Use keyboard-operable buttons and pressed/expanded/sort state. | `src/components/intelligent-ui/primitives/InteractiveWidgets.tsx:20`, `:143`; `Controls.tsx:112` |
| F11 / P2 | JWT decoding uses plain `atob` directly as JSON text. Valid base64url variants can be rejected and Unicode claims become corrupted. Normalize base64url and decode UTF-8 bytes. | `src/surfaces/console/DelphiTab.tsx:109` |
| F12 / P3 | An empty code-search/chunk result leaves the previous selected detail visible. Clear selection on every result replacement. | `src/surfaces/console/BeastTab.tsx:53`, `:79` |
| F14 / P2 | Settings fields/footer clip in split panes; confirmed in the screenshots above. | `src/styles/workspace.css:55`; `operator-refinement.css:59` |
| F15 / P2 | An old connection-test reply can appear under a newly selected/edited provider and falsely validate it. Associate results with the tested configuration. | `src/surfaces/console/SettingsTab.tsx:72` |
| F16 / P2 | Active utility/generated UI uses decorative violet gradients, JSX inline styles, 300/500ms transitions and non-transform/opacity animation, contrary to the constitution. Global reduced-motion support does exist; this is not a blanket claim that it is missing. | `src/surfaces/console/BenchoWatermelonPrimitives.tsx:164`, `:186`; `InteractiveWidgets.tsx:25`, `:84` |
| F17 / P2 | Delphi text editors lack programmatic labels; Settings search removes its focus outline without a demonstrated replacement. Fix labels and visible keyboard focus. | `src/surfaces/console/DelphiTab.tsx`; `src/styles/workspace.css:58` |

A separate **P3 ergonomic improvement**, not an additional broken-control finding: at 960×640 the Studio title/toolbars and vertically stacked editor panels separate the preview/transport from the timeline by a long scroll. The timeline is reachable and was inspected at the bottom; it is not missing. A compact header, sticky transport and adjustable panel heights would make editing much easier. The new-project dialog, first guide screen, palette, timers/music panels and add-camera dialog showed no comparable clipping in the inspected states. This does not certify every dialog step, long-data case or screen-reader interaction.

## Native execution, ownership and storage

| ID / priority | What needs attention | Primary location |
| --- | --- | --- |
| N4 / P2 | A project-selected provider is still filtered out as `NoTraffic` unless globally active or enabled as fallback. Explicit selection must make that captured profile eligible without changing global preferences. | `src-tauri/src/settings.rs:106`; `agent/runs.rs:198`; `providers/router.rs:133` |
| N5 / P2 | Approving model-generated tool calls finishes the run rather than resuming the model with their results. Requested later steps, such as testing an approved edit, are never reached. Persist and resume the reasoning continuation. | `src-tauri/src/agent/runs.rs:158`; `agent/loop_legacy.rs:2025` |
| N6 / P2 | Errors building a file preview, such as binary or oversized text targets, escape after run creation without terminal cleanup. History remains running and the companion can remain busy forever. Funnel all post-creation failures through terminalization. | `src-tauri/src/agent/runs.rs:255`, `:315`; `companion.rs:318` |
| N7 / P2 | Git status and code inspection use the application's working directory instead of the selected project's captured root. They can inspect FRIDAY itself or the installation folder. Pass the same project scope used by writes/shell runs. | `src-tauri/src/agent/local_actions.rs:70`; `tools/mod.rs:2141`, `:2529` |
| N8 / P2 | Same-second memory saves share an ID and `INSERT OR REPLACE` discards the first fact; a tool path also ignores persistence errors while claiming saved. Use unique IDs and propagate write failure. | `src-tauri/src/tools/mod.rs:2048`; `memory/facts.rs:236`; `memory/db.rs:741` |
| N9 / P2 | Editing an MCP URL to a new host silently keeps the old bearer credential, which is then sent to that host. Require an explicit credential decision when the endpoint identity changes. | `src-tauri/src/mcp_host/commands.rs:39`; `mcp_host/mod.rs:270` |

These six are source-traced findings, not claims of destructive/live-provider reproductions. They need focused regressions with scratch repositories, controlled timestamps, local transport fixtures and deliberate failure injection.

## Android, Python and release tooling

| ID / priority | What needs attention | Primary location |
| --- | --- | --- |
| CR-02 / P2 | Android accepts public HTTP hosts such as `10.0.0.1.attacker.example` as private addresses because it discards nonnumeric labels. The compiled Kotlin function reproduced this without network access. Require a strict literal-IP parse. | `android-client/app/src/main/java/com/example/fridaymobile/network/CompanionEndpoint.kt:13` |
| CR-03 / P2 | `core/requirements.txt` contains a UTF-16LE/NUL-corrupted appended requirement. The installed pip parser rejects it. Normalize to UTF-8 before optional-core provisioning. | `core/requirements.txt:29` |
| CR-04 / P2 | Current source-release selection includes adapted OpenCut code but excludes required `docs/notices` files. Validate license/attribution inclusion against selected source. | `scripts/prepare-preview-release.py:25`, `:103` |
| CR-05 / P2 | The same source archive omits `bench` scripts advertised by package.json and newer creative verification/docs files. Validate script entrypoints and local links against archive contents. | `scripts/prepare-preview-release.py:25`; `package.json` |
| CR-06 / P2 | Installer hash verification does not bind binaries to their embedded frontend or source snapshot. A changed source tree can be prepared beside older verified binaries. Record and verify build-input fingerprints. | `scripts/brand-windows-installers.py:98`; `scripts/prepare-preview-release.py:76`, `:181` |
| CR-07 / P2 | Android signer fingerprint/scheme metadata is a historical literal, not derived from the APK. A rebuild with another key can produce false release metadata. Inspect the actual APK signing certificate. | `scripts/prepare-preview-release.py:193`, `:225` |
| CR-08 / P3 | Phone Doing elapsed time only updates when a desktop event arrives, so it freezes during a long step. Compute display time locally from a stable start timestamp. | `scripts/companion_protocol.py:144`; Android `UtteranceContractView.kt:209` |

The published October packages are openly documented as older than current source. This report does not claim a newly mismatched release was published or that the old package contained later OpenCut code. The defects concern the current preparation process and the next release.

## Unfinished features and product boundaries

These need explicit product decisions or completion work. Most are already disclosed; they are not added to the 35 defect count.

| Area | Current boundary and next work |
| --- | --- |
| Voice | Real wake-word capture is unavailable. Recognition quality, endpoint latency, barge-in timing, local playback and device recovery need physical Windows tests. Push-to-talk remains the supported path pending repairs above. |
| Streaming/telemetry | Router TTFT uses `(total_ms / 3).max(50)` (`providers/router.rs:241`) rather than measuring first-token arrival, and main-loop callbacks do not establish visible token streaming. Replace derived numbers with measured timestamps before claiming the latency budgets. |
| Studio Nodes | One reviewed step at a time with manual output acceptance; no complete graph execution/automatic application of model output. |
| Web / 3D / Video | Web exports a standalone page and does not publish it. 3D accepts bounded embedded GLB assets. Video is the documented OpenCut Classic adaptation with 64 clips, 1–120 seconds, bounded local imports and WebM export; upstream masks, effects, retiming and cloud collaboration are excluded. |
| Creative storage | Native storage caps at 100 documents and 128 assets/document. There is no delete/garbage-collection flow; exporting does not free a slot. Add storage management and accurate recovery guidance. |
| Workbench terminal | Reviewed command sessions exist; an interactive PTY is not implemented. OpenUI state is bounded in process memory, not durable across restarts. |
| MCP/extensions | HTTP/stdio and reviewed calls exist; OAuth, custom HTTP headers and automatic runtime/package installation do not. Declarative skills and executable MCP servers have different capabilities and should remain clearly described. |
| Spatial/automation experiments | Iron Legion workers are explicitly simulated; some spatial/telemetry/automation surfaces are demonstration behavior. Unavailable legacy UIA operations must remain labelled unavailable. |
| Optional Python core | CrewAI kickoff/extraction/graph memory contain stubs or canned success responses; DeepEval tests contain unconditional passes; missing TTS may create silent WAVs. The separate host has path-containment, network-isolation and stdio-protocol gaps. See the companion appendix's experimental inventory before enabling it. These are not all active in FRIDAY's default native path. |
| Local code sandbox | The reviewed local Python fallback is not process/network isolation. The optional E2B helper also falls back to unrestricted local Python. Do not equate a temporary directory or timeout with a secure sandbox. |
| Android | Foreground-only connection and bounded in-memory answer history; offline dictation requires supported Android versions/models. Real pairing, reconnect, revocation and network transitions need device testing. |
| Release reproducibility | A plain clone lacks an ignored local speech-wrapper path dependency and model/runtime assets. No repository CI workflow was found. Windows packages are unsigned, Android uses debug signing, the project has no root license, and current installers lag current source. Decide/provision these before a release candidate; do not silently invent a license. |

## Fresh verification

| Check | Result and limits |
| --- | --- |
| Type check | `pnpm check` exited 0. |
| Full frontend suite | Final `pnpm exec vitest run --maxWorkers 2 --reporter json --outputFile scratch/audit-2026-11-07/vitest-final.json`: **283/283 passed, 45 files, exit 0**. |
| Timing investigation | Earlier full run was 282/283 with a workspace integration timeout. An isolated run during load timed out both cases; after the competing work ended, the same unchanged file passed 2/2 in 3.39s, followed by the green full suite. Retain this as a load-sensitive test concern, not a proven product defect. No timeout values were changed. |
| Audit regression probes | Three real-code intended-behavior assertions deliberately failed: Settings edit retention, clipboard side effects on render and repeated-reference math. The bounded Unicode-regex probe also reproduced the nonadvancing algorithm. These are separate from the green ordinary suite. |
| Production frontend build | `pnpm build` exited 0; Vite completed in 3m41s during machine load. Main JS was **2,148.13kB minified / 631.44kB gzip**, CSS 387.30kB / 60.01kB gzip. Mixed static/dynamic imports prevent several intended splits. Investigate startup cost and actual lazy-loading boundaries; this is not a measured startup-latency failure. |
| Native | **62 distinct focused tests have passing evidence**, covering owned runs, providers, memory, creative storage, scheduler, business validation, extensions, live activities and MCP. An MCP HTTP sandbox timeout passed when rerun with normal Windows certificate-store access. The 172-test whole suite was not run because some tests actuate real clipboard/media or desktop paths. |
| Python companion / installers | **21 companion tests and 2 installer tests passed**. These do not establish clean installation or source/binary provenance. |
| Android | Fresh forced unit rerun: **10 tests, 4 classes, zero failures**. Lint: **0 errors, 18 warnings**. No phone/emulator installation. |
| Python syntax | 49 relevant files parsed successfully without importing optional service/hardware integrations. |
| Browser | The broad and focused sweeps recorded no page exceptions. Screenshots and DOM inventories were inspected; scrollable content below the fold was not automatically counted as a defect. Local preview is not proof of Windows tool behavior. |

The source review also ruled out several preliminary suspicions: focusing another camera does not terminate an active recording; idle Orb code does not continually schedule frames; ordinary after-preview file changes are checked; owned shell runs convert nonzero exit codes into errors; disabled music fallback buttons are honestly disabled. These should not become repair tickets without new evidence.

## Recommended repair sequence

1. **File safety and emergency stop:** scaffold collision refusal, canonical preview/write paths, truncated-stream rejection, all-run cancellation and Piper interruption. Add controlled failure tests before trusting write workflows.
2. **Data ownership:** Studio import/conflict recovery, Settings and Quick Capture saves, attachments, unique memory IDs and persistence failure reporting.
3. **Complete the operator loop:** resume after approval, guarantee terminal events, use selected project roots/providers, then fix STT encoding/PTT and measure real voice timing.
4. **UI/accessibility:** container-responsive Settings, keyboard/label/focus repairs, correct OpenUI action/math handling and the design-law deviations; then improve compact Studio ergonomics.
5. **Release gate:** strict Android endpoint parsing, MCP credential rebinding, dependency/source/license completeness, source-bound installers/signing metadata, hardware tests and repeatable CI.

Every repair should repeat its specific trigger with synthetic/local fixtures, then run the relevant existing checks. No product fix was made during this audit, and passing existing tests does not invalidate the uncovered missing cases.

## Evidence files

Raw logs, screenshots, probes and synthetic fixtures remain under `scratch/audit-2026-11-07/` (ignored local evidence). The three domain reports and two key layout screenshots are copied alongside this report for durable review. Important raw files include `vitest-full.json`, `vitest-final.json`, `frontend-repro.test.ts`, `python-probes.py/json`, `EndpointProbe.java`, and the `ui`, `ui-focused`, `ui-more` directories. The optional `native-probe` build was interrupted and is not passing evidence. Some diagnostic screenshot names reflect the requested route before a delayed startup-route restoration; the report relies on the visible screen, not the filename alone.
