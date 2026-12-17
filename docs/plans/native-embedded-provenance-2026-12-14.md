# Native embedded-input provenance — 14 December 2026

Goal: bind release evidence and source selection to every currently observed local Rust embedded input without sweeping private reference or example directories into a source archive.

1. Reproduce the omission with focused Python regressions: embedded Office manifest byte changes currently escape `source_inputs`, and the archive omits required embedded files.
2. Add one explicit ten-file native embedded-input inventory shared by release capture and source archive selection. Require every file to exist within the workspace and survive archive filtering.
3. Check the current direct-literal `include_str!` / `include_bytes!` closure, mutation/removal, and mocked build/verification rejection. Preserve existing planner subtree/configuration provenance.
4. Run the focused provenance, acceptance-config and installer/source-selection suites; inspect the patch and update continuity with exact results.

Nine inputs were previously omitted from source/resource capture: the production Office downloads manifest, seven civic-assembly native test fixtures, and the activity-artwork PNG. Planner inventory was already covered by its complete bundled subtree but omitted from source archive selection; include it as the tenth shared inventory entry. Four embedded JS/MJS files are already under native source roots. The historical cached runner's seven omitted inputs are a different set; this repair cannot retroactively certify it.

Risks: silently filtered required files, symlinks escaping the workspace, same-size content drift, and accidentally broad archive inclusion. Use exact files, existing required-file hashing and focused regression checks. All compilers in these tests are mocked. No executable/package/archive is generated. Existing December 10 release evidence is already stale and remains so. Native build remains subject to the wrapper's 6 GiB free-space guard (C: currently about 0.92 GiB); do not bypass it or delete user files.

Research: actual local Rust include sites and existing release scripts were inspected. Official Rust documentation lookup returned no usable result, so no external documentation is claimed as verified. No new dependency or new Rust API is needed.

Reproduced before implementation: both missing-manifest and same-size manifest-change regressions failed because capture raised no error. Actual archive selection also failed its new Office-manifest inclusion assertion.

Implemented: exact shared inventory, required-file capture, archive selection validation, conservative current literal-include closure guard, per-input byte drift, Office removal and workspace-escaping symlink cases, mutation during either mocked compiler, previous-evidence invalidation before compilers, all-input post-build drift, and filtered-required-source rejection. No real compiler or archive construction is part of these tests. Final verification: 9/9 provenance, 20/20 acceptance-config and 12/12 installer/source-selection tests passed. Scoped diff checks passed. Independent review found no blocking production issue; its recommended guard correction was applied and verified: compare literal includes against actual `source_inputs()` records and scan `src-tauri/build.rs` too. This guard covers today's ordinary literal includes; it is not a Rust parser. The provenance log is `scratch/native-embedded-provenance-2026-12-14/provenance-tests.log`; acceptance/installer results were read from their session output.

Separate remaining source-distribution limitation: planner runtime/dependency source and prepared speech-resource provisioning are not made self-contained by this patch. Preserve that distinction.
