# Native run recovery — 16 November 2026

The command-center work adds restart recovery from durable run evidence. Recovery creates one fresh child run with new model reasoning and new approvals. It retains the original conversation, project, folder, provider, shared sources, task and selected skill IDs. It never serializes `ModelContinuation`, provider configuration or credentials, and never reopens an old approval or replays a started/completed mutation.

This checkpoint is on the inherited dirty/untracked `master` checkout at `3af2d0210d2e4020a877bc9b6526ebc4fdb87821`. No reset, source cleanup, new dependency, real provider call, release build, installation or private-profile edit occurred.

## Changes

- `src-tauri/src/agent/recovery.rs` and `agent/recovery/tests.rs`: bounded, consistent recovery snapshots; Windows SHA-256 freshness fingerprints; local file receipt inspection/reconciliation; single-use atomic continuation links; original-context checks; fresh model entrypoint and focused tests.
- `src-tauri/src/agent/mod.rs`: module export.
- `src-tauri/src/agent/runs.rs`: internal recovery request path, captured recovery context, selected-skill provenance in the initial event, request identity for early cancellation, and mutation guards before execution.
- `src-tauri/src/agent/loop_legacy.rs`: sibling access to existing in-memory continuation/model execution and mutation guards before tool previews.
- `src-tauri/src/memory/runs.rs`: additive reconciliation/link tables, atomic startup interruption of runs/actions/old approvals, and attention rows limited to genuine uncertain side effects.

The shared files contain substantial earlier work outside this slice. Root owns command registration, TypeScript IPC/store and UI integration.

## Recovery behavior

The inbox contains at most 20 interrupted runs that have no continuation. An already-linked parent remains in history, and its interrupted child may become a new inbox item. Freshness fingerprints cover progress, current owning context and reconciliation evidence. A stale fingerprint or a second continuation attempt is rejected before creation.

Only the registered local inspections `fs.read`, `fs.list`, `fs.find`, `code.search`, `review.diff` and `review.scan` may refresh a previously started inspection. Green risk alone grants no exemption: timers and directory creation mutate. No external/web/browser tool receives a blanket exemption. Mutation guards apply before preview and execution across bounded continuation ancestry. File-write equivalence includes exact arguments, existing canonical targets and lexical Windows case/slash/parent aliases.

Only `fs.write` currently has supported independent reconciliation. Its durable receipt must describe a bounded regular file, and current bytes must match the recorded before or after state. The read itself is capped at 16 MiB plus one byte, even if the file grows after metadata inspection. A before-state match does not prove the historical write never happened; the old action remains blocked. Reconciled targets are inspected again on subsequent snapshots, so a later conflict blocks continuation. Unsupported uncertain actions remain blocked.

Missing/changed original project, folder, thread, sources, task or provider blocks recovery. Selected skills resolve freshly. Synthetic model fixtures verified the real native execution path with original ownership, fresh approvals and cancellation; they do not establish real provider or microphone performance.

## Fresh verification

All gates below ran sequentially through the supported Windows test helper after the final capped-read edit and `rustfmt --edition 2021 src-tauri/src/agent/recovery.rs`.

| Command | Result | Evidence |
| --- | --- | --- |
| `powershell -NoProfile -ExecutionPolicy Bypass -File src-tauri/test-native.ps1 -Filter agent::recovery::tests` | Exit 0; 16 passed, 0 failed, 0 ignored; whole test library recompiled in 52.37 s | `scratch/native-run-recovery-2026-11-16/recovery-tests-final.log` |
| Same helper, `-Filter memory::runs::tests` | Exit 0; 4 passed, 0 failed, 0 ignored | `scratch/native-run-recovery-2026-11-16/memory-runs-tests-final.log` |
| Same helper, `-Filter agent::continuation_tests` | Exit 0; 4 passed, 0 failed, 0 ignored | `scratch/native-run-recovery-2026-11-16/continuation-tests-final.log` |
| Scoped `git diff --check` over the six native paths above | Exit 0; only existing LF→CRLF warnings | Observed final command output |
| Static scan of new production recovery module | No `.unwrap()`, debug print or TODO match | Observed final command output |

The 16 focused tests cover transactional startup rollback, old-approval invalidation, stale receipt evidence, reconciliation without a start event, honest preimage wording, single-use continuation/inbox behavior, original identity/context, changed/removed sources/task/project/root, fresh skills, missing provider, early cancellation, no serialized synthetic credential, fresh approvals, ancestry guards, local-read refresh, Windows aliases and accurate attention rows. Existing continuation tests cover multi-approval resumption, cancelled approvals, stop during resumed generation and provider credential ownership.

Earlier failures were investigated rather than counted as passes. The first nine-test gate had one incorrect test assumption that the recovery prompt was message zero; the router prepends guidance, so the test now searches delivered messages. A later gate reproduced two production defects: a reconciled action without a recorded start skipped later target inspection, and subsequent snapshots lost honest preimage wording. Both were fixed; the final 16-test gate above passed on current source.

## Build-cache incident

Compilation initially failed with a Rust LLVM no-space error. Automatic approval review rejected a checked recursive PowerShell cache deletion; it did not execute, and no equivalent-shell bypass was attempted. Root authorized managed Cargo package cleanup. The dry run of `cargo clean --manifest-path src-tauri/Cargo.toml --package friday --profile dev --dry-run --verbose` yielded 4714 checked absolute output paths, all within `src-tauri/target/debug`, with no release path. The managed cleanup exited 0 and reported 4681 generated files / 18.3 GiB apparent removed. Source, release deliveries, speech assets, private data and evidence were preserved. Dry-run evidence is `scratch/native-run-recovery-2026-11-16/cargo-clean-dry-run.log`.

Free C: space after the final gates was 13,234,016,256 bytes. No Cargo work from these gates remains running.

## Source checkpoint and remaining boundaries

The recovery-owned application source is frozen after these gates. SHA-256 at this checkpoint:

| Path | SHA-256 |
| --- | --- |
| `src-tauri/src/agent/recovery.rs` | `940cbf0bb8a3f30f0ee0dfafee53777593575d8f65e9a69f7716507c57405ee3` |
| `src-tauri/src/agent/recovery/tests.rs` | `c5456333eb83db07fca6e26f36fe4118a51b997c1d2b3345bb0c742cd88e30e1` |
| `src-tauri/src/agent/runs.rs` | `1c9607d811ad6c64ef17c6499a2468c1f7e09c75c9bdbd7001f274186208d654` |
| `src-tauri/src/agent/loop_legacy.rs` | `326c06e2d847dfb20426d1e77a0a2bfc69cc0d4ebd2f3be36d3abf52fc65fb7f` |
| `src-tauri/src/agent/mod.rs` | `97cd50bd55adffdff82e344718ae8f42424c64fa469f58688adb1ffcc74086d7` |
| `src-tauri/src/memory/runs.rs` | `a5ef623e46d821d3ff543f89a47d7933010a0b12172187c46ca2e320ef861cfc` |

Real-provider integration, a private-profile restart, unsupported external-action reconciliation, release packaging/installation and measured voice latency remain separate checks. The fixtures use synthetic loopback HTTP responses, temporary files and in-memory SQLite. Root will verify frontend integration and update the canonical handoff with this report and its own final evidence.

## Independent frontend integration follow-up

The serialized fields and IPC names/arguments match the native contract. Read-only probes used current source transpiled in memory, synthetic IPC/fetch fixtures and actual provider URL helpers. They made no provider requests or application source edits.

- An empty native recovery response with a valid new `run_id` originally fell through to direct HTTP and submitted the old instruction without a run identity. Root added an empty-channel guard and a regression. Repeating the independent probe produced the expected error, one continuation IPC call and zero intercepted fetch calls. The current recovery/command-turn suite passed 12 tests before the following additional approval cases were added.
- Stop before a run ID arrived originally sent only `barge_in`, which the native wrapper limits to speech/capture. Root added `cancel_request` with the captured request ID. The repeated independent probe confirmed both the local abort and native request tombstone, closing the registration gap.
- Successful confirmation and explicit old-plan cancellation erased the dashboard owner/contract. The independently owned `tests/command-approval-ownership.test.ts` exercises the actual store across completion, another returned approval, off-thread responses, newer requests before/after confirmation begins, errors and current/old-plan cancellation. Its expanded red gate reproduced five owner-clearing failures among eight tests; the other three passed. Evidence is `scratch/native-run-recovery-2026-11-16/command-approval-expanded-red.log` (exit 1). Root owns the store repair; the native recovery sources remain frozen. A green approval gate is pending at this documentation checkpoint.

## Final provider identity repair and native freeze — 15:27 UTC

An independent restart test reproduced a remaining identity defect: editing an existing profile could redirect interrupted work to a different endpoint while retaining the same profile ID. `independent-final/provider-route-red.log` records that single failing test before the repair. The new guard captures a 64-character SHA-256 of the exact effective endpoint/model and ordered execution candidates in the initial durable event. It uses the inspected router candidate selection and local-edge model-ID rules. Only the opaque hash is stored; provider keys and raw endpoint configuration are excluded. Changing an endpoint, model or eligible fallback route blocks continuation. Key rotation is permitted. Historical runs without the hash require a new reviewed request.

The guard runs both during inspection and again against the captured execution router before creating the child, so a profile edit after displaying recovery cannot silently redirect it. The fresh ordinary-request regression also checks that a routed turn fingerprints its actual fleet rather than unrelated legacy configuration. Four additional tests bring the focused recovery gate to 20. No application source changed after final formatting at 15:23 UTC.

Fresh sequential supported-wrapper gates on the final source:

| Filter | Passed | Log under `scratch/native-run-recovery-2026-11-16/independent-final/` |
| --- | ---: | --- |
| `agent::recovery::tests` | 20 | `recovery-final-formatted.log` |
| `memory::runs::tests` | 4 | `memory-runs-tests.log` |
| `agent::continuation_tests` | 4 | `agent-continuation_tests.log` |
| `agent::runs::daily_tests` | 16 | `agent-runs-daily_tests.log` |
| `providers::router::tests` | 2 | `providers-router-tests.log` |
| `harness_` | 3 | `packaging-harness_.log` |
| `tools::web_content::tests` | 22 | `packaging-tools-web_content-tests.log` |
| `memory::semantic_cache::tests` | 4 | `packaging-memory-semantic_cache-tests.log` |
| `test_synthesize_operator_turn_` | 3 | `packaging-test_synthesize_operator_turn_.log` |
| `mixed_action_and_research_failure` | 1 | `packaging-mixed_action_and_research_failure.log` |
| `companion` | 1 | `packaging-companion.log` |

All 80 distinct native tests passed with zero failures/ignored tests and each command exited 0. `cargo check --manifest-path src-tauri/Cargo.toml --bin friday` also exited 0 in 29.15 seconds (`native-bin-check.log`). Scoped `git diff --check` exited 0; the production recovery module contains no `.unwrap()`, debug print or TODO. The earlier eight-case approval ownership green gate passed (`command-approval-green.log`); root subsequently verified its expanded frontend suite separately.

The authoritative final source and log hashes are in `independent-final/frozen-source-verification.json`. This supersedes the earlier source-hash table above for the three changed paths:

| Path | Final SHA-256 |
| --- | --- |
| `src-tauri/src/agent/recovery.rs` | `3720df1e3a8cc461de3422bad6c9c0654ef3ed55bb4dd57db66abdc8573e3fff` |
| `src-tauri/src/agent/recovery/tests.rs` | `4d9c525d9e48c5f706f0a7c9234767b3d00df1f03d02f0983990c44b6c616425` |
| `src-tauri/src/agent/runs.rs` | `777d3df25b5fcb3980a96c653334d17c5624bface59d0846156c38321aef0886` |

The other three owned native paths match the preceding table. All native gate processes completed; no release build was started by this agent. Root owns the Windows package and canonical handoff. Only receipt-backed file-write reconciliation is supported; uncertain external actions remain blocked. No real provider request, private-profile restart, microphone test, installation or live business edit occurred.
