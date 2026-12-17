# Current-source release after brand kit — 8 December 2026

Goal: deliver a current, reviewable FRIDAY Windows package while retaining the selected Android preview update identity and the broader credible-release scope.

1. Preserve inherited edits and prior packages/receipts. Reconfirm no live compiler or FRIDAY acceptance process; never replay an old launch.
2. Freeze source/resources/tests and run the existing source-bound full frontend gate under a fresh tag. Require actual terminal success and zero input drift.
3. Run the existing serialized native gates with the last successful low-memory codegen setting (512), binding the same complete inputs.
4. Preserve old shipping artifacts, bind exact current gate receipts in a new scratch runner, then use the existing shipping wrapper once. Require fresh package/provenance validation before an isolated app acceptance launch.
5. Continue Android identity recovery using metadata-only file discovery and existing SDK verification. Do not create/substitute a key, weaken the expected certificate, uninstall, clear data or publish. The selected key must sign a version-code-3 candidate before physical update acceptance.
6. Record exact results and remaining physical speech, live-provider, Notch, installation, public-source/license and phone acceptance requirements. Keep the full goal active until all required evidence exists.

Current evidence: brand source typecheck/build and focused browser/unit gates pass; installed EXE is stale. Existing shipping-v2/native-cgu512-v1 receipts are historical for previous inputs. No cargo/rustc/Java/FRIDAY process was found at the start of this pass; C: had about 11.5 GB free. Existing scripts/source were inspected before choosing flags. No dependency or installed toolchain change is planned.

Risks: the tree is extensively dirty/untracked; serialize heavy compiler work. Preserve existing APKs and historical failed receipts. The selected Android signer is `dd4ad2336e2afe01985ed58d93935c915a6408e221e687ec0563600a0473b98d`; usual Desktop/Documents/Downloads/Temp/.android locations currently expose only the other local debug keystore, with no selected private key established. File absence in those locations does not prove the key is unavailable elsewhere.
