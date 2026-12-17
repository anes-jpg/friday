# Owned Harness background producer — 1 December 2026

## Goal

Make real reviewed background shell work usable from the pinned Harness and its owning FRIDAY session: admit once, preserve native Red review, stream output, stop the exact process tree, join producers/readers, and retain truthful restart history. This advances the comprehensive Harness objective; it does not replace the remaining subagent, schedule, extension, Office-engine or Windows-alpha requirements.

## Plan

1. Collect the already-finished Team gate and compare its source freeze. Evidence: `scratch/harness-jobs-2026-12-01/native-pinned-team-final.log/.exit` reports 1 passed, exit 0, 7.10s; all 136 frozen native inputs match. Preserve the earlier failed fixture run.
2. Add durable native job admission, exact upstream mapping and a bounded byte-offset output ledger. Use the existing host-action claim and native review pipeline. Check duplicate prepare/bind, owner isolation, generation revocation, pre-start cancellation, output retention and interruption.
3. Add one actual shell producer using the existing allowlist and reviewed arguments. Drain both channels concurrently; stop and join the Windows process tree and readers before recording settlement. Check real output, multibyte chunk boundaries, truncation and cancellation with a descendant.
4. Bind the pinned `ctx.jobs` producer/controller through the trusted plugin. Start only after durable native mapping; expose status/output/wait/stop with exact owner filters. Verify against the extracted hash-pinned 0.2.2rc2 source and an isolated synthetic provider.
5. Mount saved/live jobs in the owning Harness session, with independent output cursors, explicit gaps, reviews and stopping/interrupted states. Check navigation and late-response fencing, TypeScript, mounted browser behavior and the production frontend build.
6. Update compact continuity with actual results and preserve failures. Keep the overall objective active until its full requirements are verified.

## Boundaries and risks

No new dependency or opaque executor grant. `shell.run` remains Red and must enter AgentCore's original review path. Preparing or registering a job never authorizes process execution. A lost response must not replay a mutation. Cancel requests and wait timeouts are not proof of producer settlement. Captured root/session/provider/runtime ownership remains immutable; output must never be routed by the currently selected folder. Native job retention and upstream process-local observation have distinct identities. The Windows package gate still needs 6 GB free; this checkout currently has about 2 GB, so packaging remains a separate resource blocker.

Parallel ownership: native job journal in `dsh_jobs.rs`; process execution in `dsh_job_process.rs`; client/widget in new job frontend files. Root owns shared registration, transport/plugin composition, review integration, verification and continuity.

## Verification checkpoint

The durable journal, reviewed shell producer, private transport, pinned-service adapter and session-owned UI are implemented locally. Composition version 6 preserves earlier immutable compositions. Mandatory `spawnAttempted` separates an absent PID from durable proof that a process never started; terminal scheduling alone does not prove process settlement.

The production-plugin VM passes 20 lifecycle regressions, including observation outages, uncertain bind, exact stop, retired ownership and disposal. The client worker reported 26 passing unit tests; its compiled mounted fixture passes 11 browser groups with no page errors, external requests or downloads. Root inspected the desktop and narrow/light screenshots. The full-app `pnpm check` passed in 50.140 seconds with unchanged captured inputs. These are distinct checks, not proof of actual pinned/native execution.

The first native `dsh_` gate compiled in 2m 11s and ran 252 selected cases: 248 passed, one failed, three opt-in cases ignored. Preserve `scratch/harness-background-producer-2026-12-01/native-jobs.log/.exit`. The failed storage-cleanup regression exposed `finish_process` treating an admission-storage diagnostic as an unjoined process. The repair retains that diagnostic and the stop error, while only an unresolved native join barrier prevents release of a terminal child.

Independent source review also identified runnable spawn before Job Object assignment. The producer now requests `CREATE_SUSPENDED`, attaches and retains the process, validates the exact unique initial thread and authority, then resumes once. Every post-spawn error retains the existing tree/child/readers cleanup path. Three new Windows regressions cover withheld assignment, authority revocation and cancellation before resume. The only Cargo change is enabling the already-locked Windows crate's `Win32_System_Diagnostics_ToolHelp` feature; no dependency/version is added.

The final production aggregate passed **253 tests / 0 failures / 3 ignored**, exit **0**, **26.25s**, through `src-tauri/test-native.ps1 -Filter dsh_ -LowMemory`. The v3 direct-child wait-error repair is included. Evidence: `native-jobs-v3.log/.exit`, `native-result-v3.json`; no production source changed afterward.

On **2 December 2026**, the actual pinned host integration passed on normal stack settings: **1 passed / 0 failed / 0 ignored**, exit **0**, **9.26s** after **1m 45s** compilation. It exercised all **32** synthetic loopback-provider requests, real reviewed process execution, Unicode/stdout/stderr, independent output cursors, cancellation with joined settlement, and runtime shutdown with durable interruption. The test-only orchestration-size guard passed separately. Source freeze `native-inputs-v7.json` covers 137 paths; final read-back also matched all 567 frontend inputs. No gate/runtime process remains. The full frontend production build passed in **47.85s**; no Windows package was produced.

Preserved fixture failures and their narrow fixes are documented in `scratch/harness-background-producer-2026-12-01/stack-and-turn-fixture-repair.md`: explicit terminal-turn waits, exact native join observation, heap-pinned fixture phases, and a synthetic-provider ceiling aligned to the existing 32-call assertion. The accepted final record is `acceptance-final.json` beside the logs. This producer slice is accepted; broader subagents, scheduled execution, Office engines, actual outside-app Notch validation and Windows-alpha packaging remain open.

Primary launch references: [Microsoft process creation flags](https://learn.microsoft.com/en-us/windows/win32/procthread/process-creation-flags), [job assignment](https://learn.microsoft.com/en-us/windows/win32/api/jobapi2/nf-jobapi2-assignprocesstojobobject), and [suspending thread execution](https://learn.microsoft.com/en-us/windows/win32/procthread/suspending-thread-execution). Microsoft documents that the suspended primary thread does not run until resumed and that job association governs subsequently created children.
