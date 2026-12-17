# ADR 050: Independently verified Office resource provisioning

- Status: Accepted; explicit setup/repair/cancel is registered and mounted. Reviewed document actions, publication/preview and live engine checks remain required.
- Date: 1 December 2026.
- Extends: ADR 049.

## Context

The hash-pinned Harness 0.2.2rc2 Windows wheel supplies twenty exact Office npm archive URLs, SHA-512 integrity values and extraction destinations. It does not supply a standalone Node archive pin. A completion marker or a fingerprint computed from an existing installation cannot establish executable provenance. Office cannot be exposed as ready until every executable dependency is derived from verified archive inputs and revalidated before use.

## Decision

FRIDAY owns explicit, serialized Office setup and repair. Normal application startup, status inspection, session startup and Office operations never acquire packages implicitly. Use the wheel's exact twenty package pins, including LibreOffice Kit and its Windows x64 engine at 0.2.3. Ship their immutable input manifest as application source. Do not enable the opaque upstream Office executor.

Choose an independent FRIDAY Node pin: the official Windows x64 Node 22.23.5 archive, `node-v22.23.5-win-x64.zip`, 35,630,346 bytes, SHA-256 `4a191082e9706866830379d577d2cc8a50c776fcd9436a8d061b063ed0d9a0e3`. The direct official `SHASUMS256.txt` supplies that hash. The actual archive was acquired into isolated scratch storage, checked for exact size and SHA-256, and inspected for the exact Node executable and license entries without execution or installation. This is FRIDAY's deliberate supported Node choice, not a value attributed to the Harness wheel. Extract only its exact `node.exe` and `LICENSE` entries to the adapter's private Node layout.

Promote existing locked crates to explicit dependencies, with exact versions: `flate2` 1.1.10, `tar` 0.4.46, `zip` 2.4.2 with only its deflate feature, `sha2` 0.10.9 and `base64` 0.22.1. All five versions already exist in the current Cargo lockfile. These provide maintained bounded archive readers and streaming hashes instead of a custom archive decoder or an unreviewed package-manager install. No npm lifecycle script or system/global package manager runs.

Acquisition permits only the immutable manifest's HTTPS URLs and denies redirects. Bound each download, archive entry count, individual extracted file and aggregate extracted bytes. Verify the full archive before examining or extracting it. Reject traversal, absolute/drive/UNC paths, links, reparse points, alternate streams, reserved Windows names, case-fold collisions and file/directory conflicts. Use a newly reserved staging directory and exclusive file creation. Preserve package license files. The complete inventory is derived from the verified archive contents, never from the installed directory or caller-supplied data.

Use the FRIDAY-owned resource cache and a locked Windows backup/promote/rollback sequence, not atomic directory replacement. Stage and verify before moving installed paths; observe cancellation before publication and retain previous-generation backups after successful repair. Failed promotion attempts reverse the completed moves. If rollback cannot finish, report explicit recovery and preserve the previous-generation directories rather than claiming a usable installation or reinstalling over them. A later operation must revalidate installed files against archive-derived trusted inventory and hold the executable/resource handles for its lifetime, as defined by ADR 049. A mutable inventory file next to the installation is an optimization only and cannot mint trust. Setup remains separate from model credentials, Harness home and workspace authority.

## Plan and verification gates

1. Freeze source-linked package and Node archive pins. Check: wheel manifest comparison plus actual official Node archive size/hash.
2. Implement bounded acquisition and archive-derived inventory. Check: corrupt inputs, traversal/links/collisions, exact Node selection, bounds and missing/unexpected files.
3. Wire explicit serialized setup and repair. Check: interruption, offline acquisition, retained prior installation and no implicit downloads.
4. Integrate captured native Office authority and binary publication through existing inverse receipts. Check: actual convert/recalculate/render, exact preview/read-back, stale ownership, cancellation and undo.
5. Freeze source, run application checks and package the requested Windows alpha. Record genuine platform/provider/hardware limits separately.

Compilation or resource download alone does not complete Office adoption or the Windows release. Archive extraction and a full native build may contend for this machine's limited disk and memory, so heavy checks remain serialized.

## Primary evidence

- Cached official `deepseek_harness_runtime_bin-0.2.2rc2-py3-none-win_amd64.whl`, `deepseek_harness_runtime/runtime/win-x64/downloads.json`.
- https://nodejs.org/dist/v22.23.5/SHASUMS256.txt
- https://nodejs.org/dist/v22.23.5/node-v22.23.5-win-x64.zip
- `scratch/office-acquisition-2026-12-01/node-pin-evidence.json`: actual archive hash, byte count and selected entry sizes.
- Current `src-tauri/Cargo.lock` for all promoted crate versions.

Implementation and live verification results belong in the current handoff; this ADR does not claim the remaining checks have run.

## Superseding implementation evidence — 1 December 2026

The original phrase "atomic installation pattern" is superseded by the locked backup/promote/rollback decision above. Publication and successful repair retain `*-previous-*` generations. Direct regressions check refusal without repair, retained prior bytes, restoration after final-promotion failure, and cleanup preserving untracked entries. This is not a guarantee against process interruption or unsuccessful rollback.

Resource acquisition, core and manager are registered; explicit setup/repair/cancel is mounted after Harness Runtime Setup. A shared active owner/gate survives detached callers and blocking verification. Global Stop cancels exact archive/run ownership and joins settlement; the exit barrier prevents new claims and waits once before preserving the requested exit code. Normal status/startup does not download packages.

The first native run remains failed evidence: **37/40 passed, three failures, exit 101**. Two core rename assertions exposed metadata-only directory access `0x80`; the status assertion expected eight fields instead of seven. The saved single std-only Windows probe in `scratch/office-lock-sharing-probe-418f78536a714ae58fb8f6e71d5d560a/run.log` shows `0x80` permits rename while held, whereas `0x81` with share `3`/flags `0x02200000` rejects it with OS error **32** and permits rename after release. Office-local ancestor and stage locks now use `0x81`; the global helper is unchanged. Both direct rename regressions and all original resource tests pass in the final native run.

`scratch/harness-office-2026-12-01/native-office-final.log`/`.exit` records session `98515` terminal at exit **0**, **148 passed / 0 failed / 3 opt-in ignored in 17.52s**, including **42 Office tests** (14 core, 19 resources, 9 manager). All seven actual native hashes matched `native-source-freeze-final.json` during evidence review. Saved frontend evidence records **25 unit tests** and **eight completed synthetic browser groups**, with the initial fixture-race failure and resumed groups retained. These are inspected saved results, not new executions.

No actual Office installation, convert/recalculate/render or fresh release is established. Concrete host authority, reviewed binary publication/read-back/preview/inverse receipts, real engine tests and a frozen Windows release remain required. The current handoff is authoritative for any later source changes and verification.
