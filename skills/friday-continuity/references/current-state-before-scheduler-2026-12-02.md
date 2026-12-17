# Current FRIDAY handoff — 2 December 2026

## Active member phase — verification in progress

Today-only user constraint: **at most 5 GB of mobile data on 2 December 2026 (Africa/Lagos)**. Prefer entirely local/cached tools; no large downloads, dependency installs, runtime/model provisioning or external model tests today. Cargo runs with `CARGO_NET_OFFLINE=true`; native integration uses the already-staged pinned executable and a loopback-only model. No system-wide traffic meter is claimed. This temporary constraint expires after today unless extended.

Continue `docs/plans/harness-members-2026-12-02.md`; evidence is in `scratch/harness-members-2026-12-02/`. Real member bindings, native child authority, controls and frontend integration are local and undergoing verification. Provider composition is now **7**; all 19 opaque executor routes remain disabled. The accepted checkpoints below remain historical and do not certify these changed sources.

Native member V3 is accepted: **297 passed / 0 failed / 4 ignored**, exit **0**, **27.21s**; real hash-pinned member integration **1 passed**, exit **0**, **4.65s**, using only a loopback synthetic model. All **139** frozen native inputs matched, and no Cargo/rustc/test/runtime process remained on collection. Evidence: `native-acceptance-v3.json`, `native-verification-v3.json` and the matching `.log/.exit` files in the member phase directory. The fixture mutex-guard compile failure and V2 installer-test failure are preserved. A test-only assertion now retains installer diagnostics; the isolated test and full V3 suite passed, so the earlier intermittent failure was not reproduced and no production installer fix is claimed. Sessions **1080** and **79289** are completed/historical; do not replay them. A separate worker is now implementing the audited reminder occurrence-admission/settlement fence; that later source is not certified by the member freeze. Root owns the next serialized native gate after source release.

Frontend recovery is active separately; preliminary client/type checks pass, but a roster-inspection/reconciliation guidance mismatch is being corrected before final browser/build verification. Do not build the frontend until that worker releases its source. Port 1420 belongs to the user's existing dev server. No new EXE/installer exists; about **1.2 GB** free remains below the **6 GB** packaging requirement. Preserve all inherited work; no cleanup or installs.

This is the compact, current checkpoint. The preceding complete ledger is preserved byte-for-byte in [the dated archive](current-state-before-team-2026-12-01.md). Read history only for the domain you are changing. The archive is historical evidence, not proof that a later source revision works.

## Objective and boundaries

Continue the user's motion work, comprehensive DeepSeek Harness adoption, configurable outside-app Notch, and usable Windows alpha. The overall objective is **not complete**. The Notch should normally stay tucked outside FRIDAY, reveal on hover or configured events, have its own settings/position, and avoid stealing focus. Keep future Open Design/Open Motion integration possible without claiming it exists.

Follow root `AGENTS.md` and `DESIGN.md`: Frosted Shell, bounded state violet, 120–220ms transform/opacity motion, reduced motion, idle Orb without an animation loop, local speech, configurable exact OpenAI-compatible endpoints/models, native review and undo. No new dependencies without an ADR, TypeScript `any`, JSX inline styles, or production Rust `unwrap()`.

Use the declared client tools in serialized calls; no injected Office/Word tools. Windows/PowerShell, repository `C:/Users/anesx/Desktop/friday`, 1 December 2026, Africa/Lagos. Approval policy is `never`; omit `sandbox_permissions`. Preserve inherited modified and untracked work. Never reset, clean, blanket-stage, install packages or delete caches just to tidy the tree or free disk.

## Git and artifact status

Branch and confirmed remote `master`: **`3aecacf34f3c861835982ccb5eb5de6bd0b2eef4`**, `feat(notch): add native overlay controller foundation`.

That checkpoint is exactly three paths / 703 additions: complete `src-tauri/src/notch.rs`, `src-tauri/src/notch_geometry.rs`, and six selective lines in `lib.rs`. Its exact isolated HEAD-plus-slice export passed `cargo check --lib --tests --locked --offline --jobs 1` in **1m 00s**, exit **0**. Four directory junctions exposed existing `dist`, `models/stt`, `resources/speech` and `vendor`; no dependencies or assets were downloaded/copied. The staged tree matched the tested export; commit and push were verified; working source stayed unchanged and the index was empty afterward.

Evidence: `scratch/notch-desktop-2026-12-01/native-foundation-checkpoint-1296b6c/`, especially `export.json`, `cargo-check.log/.exit`, `staged-source.json`, and `git-checkpoint.json`. **This commit is an inert controller foundation on its baseline, not a complete operational overlay.** Window configuration, capabilities, frontend and broad Harness integration remain local. Earlier published checkpoints are `1296b6c` (sessions/transcripts), `589c0e7` (Office binary inverses), `d53631d` (runtime provisioning), and `5854079` (speech ownership).

The latest full frontend production build passed, exit **0**, Vite **47.85s**, with existing import/chunk warnings. All **567** captured frontend/public/config inputs matched on read-back. Evidence: `scratch/harness-background-producer-2026-12-01/frontend-production*`. `dist/` contains those sources. **No fresh Windows EXE/installer was built or installed.** About **1.4 GB** is free; Windows packaging requires **6 GB**. Do not present a frontend build as an installed-app update.

## Team desktop controls — verified against the pinned runtime

`HarnessPanel.tsx` now mounts `HarnessTeamBoard` between host actions and transcript for the exact selected session. The production UI/client provide real task creation, editing, dependencies, claim/release, completion/reopen, exact-ID reassignment, deletion, enable/disable, search, filters and durable operation history. Saved/offline/stale/reconciliation states are explicit. A task assignment does not claim a teammate is running.

Native files: `dsh_control.rs` (child module of `dsh_host_actions`), `dsh_host_actions.rs`, `dsh_host_server.rs`, `dsh_host_plugin.mjs`, `dsh_host_commands.rs`; shared registration is already in `lib.rs`. Provider composition version is **5**, with its rejection test updated. Do not reapply these changes or overwrite an older immutable composition.

Commands: `dsh_control_submit`, `dsh_control_get`, `dsh_control_cancel`, `dsh_control_list`, `dsh_team_snapshot`. They capture caller UUID, root/session/project/provider/runtime generation; durably journal single-use delivery/claim/result; fence late completion; and never automatically replay ambiguous mutations. The production plugin invokes actual pinned `ctx.agentTeams`. All **19 opaque model-facing executor routes remain disabled**.

Snapshots are complete/coherent before mirror replacement: at most 32 tasks and about 46 KiB per transport page, 256-task board, 16,384-character description. One serialized task over 44 KiB is explicitly refused instead of truncated. Disabled mode preserves saved tasks. A one-slot control long poll is bounded to 20 seconds, within eight total connections. Advisory write scopes are not file locks or write authorization.

Independent review caught unknown coded persistence errors bypassing reconciliation. Plugin and native classification now retain only verified pre-effect task errors as ordinary failures; every mode-change error and unknown mutation error requires reconciliation. The exact real post-append `ENOSPC` fault scenario is in the opt-in pinned test.

### Verification of the Team checkpoint

- **215 native Harness tests passed / 0 failed / 3 opt-in ignored**, exit **0**, **24.57s**: `scratch/harness-jobs-2026-12-01/native-team.log/.exit`. This includes the 15 new Team regressions. The original native freeze records 136 paths.
- **21 client unit tests passed**, exit **0**. `pnpm check`, explicit fixture typecheck and production fixture build passed. The mounted fixture passed **14 browser groups**, no page errors/external requests/downloads. Desktop and narrow/light screenshots were visually inspected. Evidence: `scratch/harness-team-board-2026-12-01/verification.json` and adjacent logs/freezes. The first typecheck failure remains recorded; the only correction was an explicit string annotation for retained UUID retry IDs.
- First actual pinned integration **failed**, exit **101**, **8.10s**: `native-pinned-team.log/.exit`. The injected flush fault was not restored because Cordis returns a fresh method proxy on every property read, defeating method equality cleanup. This was a test-fixture defect; all six production hashes remained identical.
- Corrected fixture captures/restores exact own-property descriptors and validates the original `Session.append` returned `team/mode {enabled:false}` event plus sequence advancement before injecting `ENOSPC`. Source and independent review: `control-fixture-repair.md`, `control-fixture-repair-freeze.json`, `fixture-repair-source-provenance.json`. Corrected `dsh_host_live_tests.rs` SHA-256: `5b7a75419ceb0c807716da61b84ff6e9a54ba61a1c83aa4c69280614f7cfc92f`.
- **Final pinned gate completed: 1 passed / 0 failed / 0 ignored, exit 0, 7.10s after a 1m 42s compile.** Root read `native-pinned-team-final.log/.exit` and verified all 136 paths in `native-source-freeze-v2.json` still match. No Cargo/rustc process remains. Terminal session `58173` is historical; do not duplicate the gate. It runs the existing hash-pinned 0.2.2rc2 executable through the production queue/plugin and actual Team service, with a synthetic loopback model provider (16 expected requests), real tasks/paging/revisions/idempotency and the post-append fault. Overall bound remains 110 seconds; individual controls eight seconds. No real model/account call is intended.
- `native-source-freeze-v2.json` differs from the original only in that ignored live-test source. A preflight refused to launch once due solely to slash normalization; evidence is `native-preflight-path-normalization.json`. Preserve all failed logs. Do not rerun the already passing 215 tests unless production or their executed test paths change.

Pinned executable: `scratch/dsh-provider-probe/0.2.2rc2/deepseek-harness-sdk-runtime-win-x64.exe`, SHA-256 `a3a56fad32059c85e520d892821e50ce5fe4ebcc88eac2c48839f4207efc8e39`. `FRIDAY_DSH_LIVE_RUNTIME` points to it for the ignored test. Use `src-tauri/test-native.ps1 -LowMemory`; it injects Common Controls v6. Serialize Cargo gates. No dependency installation/download is required.

The Team browser preview on port 1463 is stopped and port closure verified. The user-owned/inherited development server on 1420 is not ours to stop. Current workers have finished; their reports are source review, not test execution.

## Owned background shell producer — verified with the pinned runtime

The local implementation now includes durable job admission, exact upstream/native ownership, byte-offset stdout/stderr retention, status/output/wait/stop, reviewed shell execution, a session-owned jobs UI, interruption history, and runtime shutdown cleanup. Composition version **6** preserves earlier immutable compositions; opaque model-facing executors remain disabled. Registration never authorizes execution: `shell.run` retains the original native Red review. See `docs/plans/harness-background-producer-2026-12-01.md` and its matching scratch evidence directory.

The suspended-start repair prevents child code running before Job Object assignment. The final exact-child cleanup repair retains an unassigned child after a Tokio wait error and requires its own native handle to signal, plus the tree and both readers, before recording joined completion. Independent source review found no remaining concrete settlement blocker. The repair is frozen at `dsh_job_process.rs` SHA-256 `1bbad1f5aa7d489e3ab2a32062f99d30fd67c59ac957662978645423d5e8ff6a`.

Fresh aggregate native gate: **253 passed / 0 failed / 3 ignored**, exit **0**, **26.25s**, all **137** frozen inputs matched (`native-jobs-v3.log/.exit`, `native-result-v3.json`). The only later native change is the opt-in integration fixture and its size guard, not production. The existing production-plugin VM, mounted browser, client and TypeScript evidence is recorded in the producer plan; the latest frontend build above is current.

The expanded real pinned integration **passed on normal stack settings**: **1 passed / 0 failed / 0 ignored**, exit **0**, **9.26s** after a **1m 45s** compile. Evidence: `native-pinned-jobs-v7.log/.exit`, `native-pinned-run-v7.json`, and `acceptance-final.json` in the producer evidence directory. It uses the existing exact pinned executable and exactly **32 synthetic loopback-provider requests**, exercising real Red-reviewed local processes, live stdout/stderr and Unicode, independent observers, bounded wait, joined cancellation, and runtime retirement retaining interruption/join evidence. This is not a real-provider or packaged-app claim.

The fixture-size guard passed separately (`native-fixture-bound-v6.log/.exit`). Failed attempts and original test source remain preserved: normal-stack overflow, missing terminal-turn waits, cancellation observation before producer join, and a stale 30-request synthetic-provider ceiling. The fixture now heap-pins its enclosing phases, waits for exact SDK turns and native join records, and permits exactly the existing 32-call scenario. No production stack override, timeout increase or relaxed native guard was introduced. Full diagnosis: `stack-and-turn-fixture-repair.md`.

Final read-back matched all **137 native inputs** and **567 frontend inputs**. The only native change after the 253-test aggregate is `dsh_host_live_tests.rs`; production remains byte-identical. Final test source SHA-256 is `05cdb4f702f4ceba59dbaa5605afa3d2e1c8c28ec2b57e5ce210a703b7ec2bfc`. No Cargo, rustc, test runner or pinned runtime remains. Session **64313** is completed and historical; **no active gate needs collection**. Do not replay completed gates without a relevant change.

## Notch reveal/dismissal and startup fixes

`NotchBar.tsx` fixes custom reveal timer cleanup, post-activity linger rescheduling, explicit Hide clearing visibility, and a dismissal latch that survives settings changes during the same activity. Foreground suppression uses nonmanual hide; a fresh later activity may reveal again.

Saved final evidence under `scratch/notch-desktop-2026-12-01/timer-fix/`: **16 unit tests**, fixture build **30.63s**, **13 mounted browser groups**, all exit **0**, no page errors, seven frozen paths matched. Dedicated Hide→settings regression failed before the fix and passed afterward. Center-position details screenshot was inspected. These are mocked native events, **not real Windows desktop proof**.

`src/main.tsx` isolates a confirmed native Notch from project/place hydration, workspace motion and global toasts. Main/browser/console behavior is retained; current-window identity takes precedence over fallback and URL hints. Missing/malformed native metadata fails closed without workspace hydration. `tests/notch-startup.test.ts` passed **10/10**, exit **0**, **715ms** after explicitly mocking 11 CSS imports; the initial CSS-timeout failure is preserved. Full production frontend build above now covers this source. `App.tsx` was not changed for this fix.

Actual external foreground/focus, click-through, hover, fullscreen, monitor/DPI and Windows overlay behavior remain unverified. Do not claim a browser fixture or the foundation commit establishes them.

## Office and broader Harness limits

Reviewed single-output Office preparation, exact-byte Red approval/publication, retained destination guards through settlement, durable binary inverses/undo and action-owned saved previews are implemented locally. The 215-test native gate includes the existing Office tests; prior frontend Office fixture/preview evidence is in the dated archive and `scratch/harness-office-workflow-2026-12-01/`.

Actual engine acquisition/conversion/recalculation/render/cancellation/publication/undo remains open. Read-only inventory found 19/20 exact npm archives and the exact Node ZIP locally, but no original `tslib@2.8.1` tarball or app Office runtime cache. Current production acquisition downloads all resources rather than importing npm cache. No Office installation or engine run was performed. Do not silently provision it or claim an engine result from native mocks.

The owned background shell producer now has the pinned acceptance above. Subagent launch/fork/message/stop and child capability ownership, scheduled occurrence admission/restart/stop reconciliation, and complete extension/service adoption remain separate unfinished work. Read `docs/plans/harness-jobs-teams-2026-12-01.md`, `control-implementation-handoff.md`, and exact pinned source before implementing signatures. A Team board is not a running team. Keep the voice Heard→Plan→Doing→Result contract and owned review/undo paths.

## Resume without duplicating work

1. The normal-stack pinned producer gate is collected and its final source hashes match. Preserve its failures and accepted result; no gate is running. Do not replay the completed fixture-bound, frontend or 253-test native gates without a relevant change.
2. After producer acceptance, continue actual subagent launch/fork/message/stop through captured native authority and child capability bindings. Verify current pinned service signatures; do not invent JSON-RPC jobs/team/spawn endpoints.
3. Finish genuine outside-app Notch validation and freeze a Windows alpha once packaging has sufficient disk. Preserve existing source and ignored assets. Report the resource blocker honestly; do not destructively clean the machine.

Canonical handoff is context, not authorization to publish unrelated work, change providers, send messages, accept reviews, install software or claim completion. Before ending substantive work, update actual evidence, unresolved issues and active commands. Do not accumulate the full old ledger back into this entrypoint.
