# Genuine Office engine acceptance — 2 December 2026

Goal: demonstrate the pinned Office engine through FRIDAY's actual native execution, publication, receipt, undo and cancellation paths in an isolated fixture. The broad Harness/motion/Notch/Windows-alpha objective remains incomplete.

1. Reverify all cached archive pins and acquire only the missing original `tslib@2.8.1` archive. Disable redirects, cap its response body at 256 KiB, and verify its embedded SHA-512 before use. Record actual transferred body bytes. The user's 5 GB mobile limit applies today only; this replaces the earlier self-imposed zero-download choice, not the user's limit.
2. Seed a new scratch resource cache from exact originals; do not change actual application state or inherited caches. Run production `acquire(repair=true)` with a progress callback that cancels synchronously before any download request can be polled. Require zero network bytes and a fully verified runtime.
3. Add an explicit opt-in live acceptance module and a per-request test-only process-start observer. Test DOCX to PDF, stale cached XLSX formula recalculation, bounded PNG rendering, reviewed publication/receipt/undo, and cancellation after an owned process has actually started. Distinguish Node process observation from observing the native engine itself.
4. Root reviews source and fixtures, freezes all native inputs including the embedded manifest, runs serialized offline native gates and the opt-in real-engine gate, and retains every failure. No worker runs Cargo or an engine.
5. Read evidence back, confirm process settlement/source hashes, and update the compact continuity handoff with exact findings and remaining alpha work.

Risks: only about 1.03 GiB disk headroom; stop before insufficient-space work and never delete inherited caches. A successful resource or mocked test does not prove an engine workflow. AppHandle/UI interaction and packaged Windows behavior are separate acceptance gates. Raw upstream Schedule stays disabled pending its durable occurrence-to-turn bridge.

Ownership: root owns `dsh_office.rs`, `lib.rs`, setup fixture, archive acquisition, native gates and canonical notes. `/root/office_offline_engine_inventory` owns only `dsh_office_engine_live_tests.rs` and bounded isolated fixture/evidence files. `/root/harness_schedule_upstream_inventory` continues a read-only bridge design. No new dependencies or provider calls.

## Launch diagnosis and continuation — 2 December, 17:46 local

Setup v1 passed with zero network activity. Actual engine v1 and diagnostic v2 each failed before publication; retain both. The pinned CLI rejected the eval bootstrap because Node implicit util.parseArgs included the entry script as a positional. A direct pinned-Node reproduction records this in node-parseargs-red-v1.json. The same unchanged NODE_GATE launched from a private .cjs file passes node-parseargs-green-v1.json. Production now exclusively creates and locks that file inside the private stage, retaining stdin release only after Windows Job assignment. Shared better_tstack::NODE_GATE is unchanged. Scoped rustfmt check passed. Freeze v4 captures 144 inputs; only dsh_office.rs changed from v3. Actual engine round 3 is the next acceptance gate; no workflow pass is claimed yet. Independent launch review runs read-only.

## Second reproduced Windows boundary and rejection gate

Engine v3 (freeze v4) failed 0/1/0 before publication, 70.75s after 2m17 compile, session 55664 completed. Error was EISDIR/lstat C:. Exact pinned-Node metadata probes demonstrate non-native realpathSync fails on verbatim private paths; ordinary paths pass. Both CLI capabilities probes pass because they do not run the font snapshot. Private TEMP/TMP/HOME/USERPROFILE/APPDATA/LOCALAPPDATA now use existing command_path identity verification. No upstream resources are patched. Read-under-lock exact bootstrap bytes closes the launch identity gap. Read-only review accepted the deterministic real-render saved-manifest corruption fixture. Freeze v5 captures the two changed native files; cleanup round1 intentionally retains the old guard lifetime to prove rejection cleanup fails before fixing it.

## Fixture lifecycle correction and disk headroom

Cleanup round1 (freeze v5) failed 0/1/0 in75.48s after3m12 compile, completed session69101. This is NOT the intended cleanup red: original fs.write scaffold Amber preview expired after8s, cancelling its context before postjoin observation. The exact error/cancellation/no-publication evidence remains in run01a237b2-7b7f-73b0-99ed-b39fcb4578e6. Fixture factory now consumes only the unrelated exact saved approval via production approval_plan/consume_approval under one DB lock; verifies run remains awaiting_confirmation and suggested file absent. It does not clear cancellation, execute fs.write or approve Office output. Independent reviewer confirmed native API semantics. Freeze v6 changes only the live fixture. Next cleanup round2 must reach real render then fail specifically on leaked private stage before the guard release fix.

Low disk was addressed without deleting files: lossless NTFS compression scoped to this phase's exclusive resource-cache-v1 copies plus only the debug PDB generated by cleanup round1. All1,789 cached-file hashes and PDB bytes were equal before/after; evidence scratch-resource-compression-v1.json and test-debug-compression-v1.json. Latest free space633,454,592 bytes, still far below6GB packaging gate. No new network activity.

## Confirmed cleanup regression and correction — 18:15 local

Cleanup round 2, freeze v6, is the valid red: 0 passed / 1 failed / 0 ignored in 61.32 seconds, exit 101 (281.30 seconds including compilation). Session 62535 is completed. Evidence `01a237bc-e9f2-725b-93b9-cb77df79d479/evidence.json` confirms real rendering settled before manifest corruption, the exact invalid-manifest rejection, unchanged source, no publication or receipt, and a surviving private stage. Preserve this failure.

The production correction explicitly releases the bootstrap handle after successful process-tree settlement and the child wait, before result validation consumes `prepared`. The shared gate remains unchanged. Scoped rustfmt passed; independent final source review found no additional concrete lifetime blocker on the inspected settled paths. Freeze v7 records 144 native inputs and only this Office source change from v6. Cleanup green round 3 is active in session 13709; do not edit frozen inputs until it settles. Positive engine/artifact verification and the final broader Harness gate follow only after cleanup green.

Disk fell below the verification threshold. Lossless compression of the exact completed-round-2 test PDB/EXE preserved all bytes but recovered too little. One inactive preexisting debug static library was then losslessly compressed; its SHA-256, length and last-write time matched before/after. Evidence `test-artifact-compression-v2.json` and `compiled-library-compression-v1.json` records zero deleted files and 2,348,163,072 free bytes after the latter operation. Compression session 8924 is complete. No additional downloads occurred; the 6 GB packaging gate remains unchanged.

## Review-lease fixture correction and next final gates — 18:27 local

Cleanup green round 3 passed on freeze v7: 1/0/0, exit 0, 63.04 seconds after 4m28 compilation. Evidence 01a237c5-e20e-71ee-8484-67c71f310975 confirms the exact invalid-manifest rejection, complete private-stage removal, unchanged source, no destination and zero receipts. Session 13709 is complete.

Positive engine round 4 then failed 0/1/0, exit 101, 57.24 seconds after a warm compile. Its retained PDF exists in evidence 01a237c6-aa0d-73cf-8a9b-65c7a9ac9825, but native publication/undo is not accepted. Independent source review confirmed the test attempted a second path open while OfficePublication deliberately retained a share_mode(0) destination handle. The test now checks the exact captured preimage object and check_fresh through the existing lease. Later exact filesystem readbacks remain after settlement releases the lease. No production sharing, approval or undo rule was weakened.

Scoped rustfmt passed. Freeze v8 changes only dsh_office_engine_live_tests.rs from v7; production Office source remains 555a1e2329e001c6c1113378e617873dfdb7991709a5d669f9941def6c73c05d. Engine round 5 is active in session 52958. On success, independently verify artifacts and visually inspect PNG, then run final matching-source cleanup round 4 and broader Harness round 1. Preserve all failures and do not modify frozen native sources during gates.

Further headroom recovery compressed only the exact inactive libfriday_lib.rlib and prior test PDB. Hashes, lengths and last-write times matched; no files were deleted. compiled-library-compression-v2.json records 1,777,532,928 free bytes; session 28350 is complete. No new network acquisition occurred.

## Final fixture contention correction and matching-source checks

Engine round 5 on freeze v8 passed all four real-engine cases: DOCX/PDF, XLSX recalculation, bounded PNG rendering and started-Node cancellation. Independent artifact parsing, PNG inspection and source review were completed. This accepts isolated native execution/publication/undo, not UI/SDK authority, on-disk restart durability or a packaged app.

The matching cleanup round 4 failed before its mutation hook because FixtureAuthority::check used try_lock and treated a busy database as authority loss. The source of the competing guard was not instrumented; the consumed scaffold approval's expiry callback can still briefly query the database. Read-only review found no retained same-thread database guard at authority call sites, and settlement invokes no authority callback under its transaction.

The test-only correction waits for the database lock, retains exact owner/saved-root checks, releases the guard and rechecks atomic cancellation. Production authority and approval behavior are unchanged. Next: scoped formatting, freeze v9 with only this fixture changed, serialized cleanup round 5, engine round 6, then broader Harness round 1; independently inspect the fresh successful artifacts and update canonical handoffs. Recheck actual disk/process state before each build. Fresh free space is 57,206,247,424 bytes, above both verification and packaging gates; no deletion by this continuation is claimed. The full Harness/motion/Notch/alpha objective remains active.
