# Versioned reminder occurrence admission — 2 December 2026

Goal: bind every existing reminder run to its exact saved definition, scheduled occurrence and attempt, preserving Stop and restart behavior before any Harness scheduling is enabled.

Scope: `src-tauri/src/scheduler/mod.rs`, `src-tauri/src/memory/schedule_history.rs`, narrow automation persistence changes in `src-tauri/src/memory/db.rs`, and exact post-mutation caretaker receipts/conditional rollback in `src-tauri/src/website_caretaker.rs` (explicitly authorized after source inspection). No UI, dependencies, provider requests, or Harness production changes. Work stays offline. The integration owner runs Cargo/native gates after each explicit source release.

## Steps

1. Add a deterministic regression for a captured due reminder edited before delayed admission. Release the failing-before-fix source to the integration owner and retain its output; check that failure identifies the stale claim rather than an unrelated setup error.
2. Migrate existing SQLite automation/history rows additively. Preserve IDs, user definitions, history and interrupted/no-replay recovery; add a revision, active-attempt ownership, retained latest-admission identity, immutable admitted snapshot and exact scheduled-occurrence uniqueness. Check migration/backward-compatibility cases in in-memory fixtures.
3. Fence all definition/occurrence replacement paths and make admission compare exact expected revision and due identity. Dispatch the admitted snapshot while retaining disabled manual runs, the current reviewed action allowlist, and the active-lock/Stop-epoch ordering. Check stale edits, duplicate occurrences, toggles and Stop races deterministically.
4. Bind settlement to the automation's exact active attempt and revision. Make duplicate/mismatched/interrupted finishes harmless, retain transactional audit persistence, and preserve restart interruption with no action replay. Check stale/duplicate completion and a failed settlement transaction.
5. Review the narrow diff and run only permitted local static checks. Release final source hashes, exact scheduler/history test filters, migration notes and limitations to the integration owner for serialized native verification. Do not claim passing Rust tests before its results are available.

## Risks and decisions

- Existing databases predate revisions and immutable snapshots. Additive columns receive compatible defaults; old history remains provenance, not a fabricated executable snapshot. Recovery must not convert an old uncertain run into completion or replay it.
- `INSERT OR REPLACE` can reset identity and overwrite newer state. Replace it only in the automation path and preserve inherited changes elsewhere. A stale editor/tick must fail closed rather than recalculate a user's new schedule.
- Manual runs intentionally allow a disabled reminder. They still need exact definition/attempt fencing, and must not repopulate its next run or bypass a global Stop that happened after capture.
- Timestamps and visible summaries are not admission identities. A paused or future-due manual run can settle in the same second with the same result and unchanged next run; retain `last_attempt_id` after settlement/recovery and include it in exact receipts and definition-write CAS so this ABA cannot authorize stale rollback or replacement.
- Stop notifications are requests, not confirmed completion. Preserve current cancellation gates and do not broaden the report/UI in this bounded increment.
- Native build inputs are shared. This worker runs no Cargo or full build; source is frozen during the integration owner's requested gates. Canonical continuity is updated by the parent owner after verified evidence, not by this worker.
- Harness Schedule/plugin APIs remain unverified and disabled. No upstream scheduling method, catch-up policy, or execution authority is invented here.

Evidence basis: `scratch/harness-members-2026-12-02/scheduled-followup-audit.md`. Acceptance requires the stale-snapshot test to fail against the old claim predicate and pass with the new fences, plus the existing scheduler Stop/cancellation cases and new deterministic migration/admission/settlement cases.

Before-fix gate collected by the integration owner: `schedule_admission_rejects_stale_edited_snapshot` failed exactly at the stale-admission assertion, **0 passed / 1 failed / 0 ignored**, exit **101**; all 139 frozen native inputs matched. Evidence is `scratch/harness-schedule-admission-2026-12-02/native-red-v1.log/.exit`, `native-source-red-v1.json`, and `native-red-result-v1.json`. The owner released native source after collection. No Cargo was run by this worker.

## Implemented source with collected native acceptance

- Additive schedule migration 5 adds automation revision/active attempt/latest attempt and history definition revision, due occurrence, admission kind and immutable JSON snapshot. Column detection is independent of the migration marker. Legacy rows keep null provenance and no executable snapshot; restart marks running history interrupted without replay, clears active ownership and advances the control revision while retaining the latest attempt identity and recurrence.
- Reminder admission compares the complete captured definition and uses an exact revision/due/enabled/active-owner SQL CAS inside one transaction. The immutable snapshot, occurrence uniqueness and summary claim commit together. Manual disabled runs retain a null next run; duplicate persisted occurrences roll back the summary claim.
- Dispatch uses the admitted snapshot and existing action allowlist/Stop gates. Finish binds immutable history to the exact attempt, definition revision and tool; duplicate, mismatched and interrupted finishes cannot add audit entries. Summary settlement requires the exact active pointer, never restores enabled/next-run values, and only disables an unchanged one-shot definition. History, summary and audit remain one transaction.
- Definition writes advance revision, reject active attempts and require retained admission identity. Tick initialization/disable and scheduler save/toggle paths use captured authority. Caretaker save/toggle receipts are captured under the committing database guard; restore/delete require that exact receipt and cannot roll back an intervening edit, toggle, admission or settled run.
- Parent final review identified identical-summary manual-run ABA. The retained `last_attempt_id` is assigned atomically at claim, preserved through finish/recovery/edits, defaults compatibly when deserializing old snapshots, and is included in record equality and definition-write CAS. A deterministic new test uses two runs with identical timestamps/results/next-run values for both paused and future-due reminders and rejects stale restore, delete, replacement and re-admission.

Verified regression coverage: **19 `schedule_admission` tests** across scheduler/history cover stale captured edits and dispatch, corrected tick state, exact caretaker receipts, immutable occurrence snapshots, raw payload changes, disabled manual behavior, persistent duplicates, attempt ownership/idempotence, Stop/pause, newer one-shot controls, restart/no replay, legacy migration, failed audit rollback, conditional receipt restoration/deletion, active overwrite/deletion, replacement definitions and identical-summary ABA. All passed against the final implementation, following the reproduced before-fix stale-admission failure.

Local static checks on 2 December 2026: scoped `rustfmt --edition 2021 --config skip_children=true` on the four owned Rust files returned **exit 0**. Scoped `git diff --check` returned **exit 0** with only Git LF/CRLF notices. Targeted constructor/signature search and read-back found no old claim/finish/setter call sites; latest-admission SELECT/read/new-record paths are present. Independent actual-source review found **no concrete blocker**, including the retained-admission ABA fix and production writer paths. No Cargo, full build, install, download, provider call or application run was performed by this worker.

Reviewer follow-up coverage suggestions, not implemented in this bounded source release: an admission-schema database missing only `last_attempt_id`, and forced caretaker failure after its first committed save but before its subsequent toggle. Existing legacy migration, exact-receipt rollback and caretaker snapshot tests remain in the requested native gate; these suggestions are not represented as passing tests.

Integration-owner gates after source release:

```powershell
$env:CARGO_NET_OFFLINE = 'true'
./src-tauri/test-native.ps1 -Filter schedule_admission -LowMemory
./src-tauri/test-native.ps1 -Filter scheduler::tests -LowMemory
./src-tauri/test-native.ps1 -Filter caretaker_schedule -LowMemory
```

The integration owner serialized compilation, reused the cached native executable and collected the affected DSH regressions. Harness scheduling stays disabled; this source increment does not claim upstream Harness Schedule compatibility or overall production readiness.

## Completed integration-owner acceptance — 2 December 2026

All five planned source/verification steps are complete for this bounded repair. Evidence is `scratch/harness-schedule-admission-2026-12-02/native-acceptance-v1.json` and `native-verification-v1.json`, with separate log/exit files for every gate. The source freeze is `native-source-green-v1.json`: **141 inputs**, all matched before and after the regression gates. No production source changed during verification. Scoped final `git diff --check` exited 0, with LF/CRLF notices only.

| Offline native gate | Passed | Failed | Ignored | Test time |
| --- | ---: | ---: | ---: | ---: |
| `schedule_admission` | 19 | 0 | 0 | 0.80s |
| `scheduler::tests` | 11 | 0 | 0 | 0.38s |
| `caretaker_schedule` | 2 | 0 | 0 | 0.11s |
| `dsh_` | 297 | 0 | 4 | 30.50s |
| `pinned_runtime_member_actions_roundtrip -IncludeIgnored` | 1 | 0 | 0 | 5.21s |

Every command exited **0**. Filter counts overlap; the logs contain **325 unique passing test names**. The fresh real-runtime integration used the existing SHA256-pinned 0.2.2rc2 executable, default stack and a synthetic loopback provider, with no download/install/external provider call. It renews member integration evidence after the shared-DB change; it does not validate a Windows application build. The plugin hash remained `7da0c7ce408b7e613411e84a8ab9369cca1518c190431a9cc997b8aad724e2d4`; no Cargo, rustc, native test or pinned-runtime process remained at collection.

Preserve the before-fix failure and earlier member failures. The two optional reviewer coverage suggestions above remain unimplemented and unclaimed. Comprehensive upstream scheduling/extensions, outside-app Notch checks, actual Office engine work, remaining motion and Windows alpha packaging remain open. Disk was **1.06 GB** free at acceptance versus the existing **6 GB** warm packaging gate; no new Windows EXE/installer was built or installed. The overarching FRIDAY objective remains active and incomplete.
