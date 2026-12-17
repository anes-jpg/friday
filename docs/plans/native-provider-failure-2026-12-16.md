# Native provider failure status — 16 December 2026

Goal: keep an unsuccessful provider request out of Home's completed work and mark its Heard → Plan → Doing → Result contract failed.

1. Reproduce the connection failure with the existing credential-isolated native fixture and a closed loopback endpoint. Check the returned outcome, durable run status, terminal events and active-run cleanup.
2. Propagate the initial provider error through the existing request failure path while retaining the actionable on-screen diagnostic. Do not infer failure by matching model prose.
3. Repeat the regression and the existing continuation, fallback and native run tests. Record actual evidence and update continuity.

Observed cause: the isolated candidate database contains a completed run whose final event contains a provider connection error. `agent/loop_legacy.rs` returns that diagnostic as `Ok(TurnResult)` with no failed tools; `finish_request` consequently records `Completed`.

Risks: preserve provider fallbacks, originating request/thread ownership, diagnostics and completed action receipts. Scope this change to an initial provider connection failure before any tools run. Later synthesis failures and missing-credential setup are separate paths requiring their own evidence.

The scene-picker candidate remains evidence for its frozen inputs. Once application source changes, it is stale for distribution until rebuilt. Its isolated native Studio draft and scene-import acceptance are still pending because user input is active in the test window. Preserve that profile and the running recovery monitor.

## Implementation and evidence

The new closed-loopback native regression reproduced the defect before the fix: `provider-failure-red-20261216.log` records exit 101 and `Provider failure returned a successful turn`. The prior native test runner compiled in 4m43s; the failing request itself took 11.79s under the existing provider retry policy.

The initial connection-error branch now returns its existing diagnostic through `Err(show)` after recording it in the owning thread. Existing request finalization marks the run failed and cleans up its active context. No response schema, matching of error prose, provider routing or fallback configuration changed. The scene-picker candidate is now stale relative to this source change.

`tests/command-turn-ownership.test.ts` exercises the rejected native turn, failed event, original project/run ownership, stopped activity, failed plan, preserved diagnostic and absence from Home completed work. All four focused frontend suites pass: 48 tests in 14.57s. `pnpm check` exits 0. All five native continuation tests pass in 12.48s after the corrected runner compiled in 4m07s, including provider failure, both cancellation paths, routine continuation and an enabled fallback with its own credentials.

The broader native run group records 20 passes and one failure: `native_continuation_project_inspections_use_captured_roots` reuses the default conversation for two project IDs. The second project is rejected by `work_context::validate_pending_owner` before reaching model execution. Its existing fixture does not supply distinct thread IDs. This change does not alter either that ownership check or fixture; the broader group is not claimed green. Evidence is under `D:/friday-stage-20261214/evidence/provider-failure-*-20261216.log`. A final supported restage matches 3,869 source/resource inputs. No new dependency, commit, installation or publication.

The refreshed six release-native groups now pass 158 tests with four ignored, recorded in `native-20261216-152732/summary.json`. The new `release-provider-failure.py` preserves the prior candidate and records the broader group failure before running release gates and the supported wrapper. Terminal session `20924` owns the rebuild, with evidence in `release-20261216-provider-failure/`. TypeScript has passed; full frontend gates remain in progress. New packaging is not yet verified.
