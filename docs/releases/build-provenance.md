# Local release provenance

Use `scripts/build-windows-installers.ps1` for a new Windows package.

Since 10 November, the wrapper first verifies the prepared `resources/speech/` bundle with `scripts/prepare_speech_runtime.py verify`. Read [speech preparation and release boundaries](../speech-verification-2026-11-10.md) before packaging. It uses `src-tauri/test-native.ps1` for Windows native tests so their executable receives the Common Controls manifest.

The wrapper then invokes `scripts/release_build_provenance.py build`, which:

1. Invalidates the previous build record and fingerprints current source/configuration and configured bundled resources.
2. Runs the existing `pnpm build` and checks that those inputs did not change.
3. Captures `dist/`, then runs `pnpm tauri build --bundles nsis,msi` with a generated configuration override that disables the already-completed frontend hook.
4. Rechecks all captured inputs and records the executable, generated installer sources and actual WiX payload inputs only after the command succeeds.

`brand-windows-installers.py` verifies that record before compilation and before promoting the two branded packages. Its installer verification includes the build record. `prepare-preview-release.py` checks the package hashes and that embedded record against current source/resources/frontend/native payload before preparing assets, and rechecks after archive creation. A source, model, frontend or native-payload change requires another build. Dirty working trees are supported by hashing their bytes; Git HEAD alone is not the identity.

Run `python scripts/release_build_provenance.py verify` to check existing evidence without building. Historical installers without the new record are rejected. Do not write a record manually to make old artifacts appear current.

Tauri can reference runtime DLLs directly from an external dependency cache in its generated WiX payload. Those actual payload inputs are recorded with an `external:` absolute-path identity and their size/SHA-256, and are rechecked just like workspace payloads. Missing or changed cached DLLs invalidate verification. Source and configured resource inputs still must be inside the workspace.

Source selection includes `docs/`, notices, `scripts/`, `bench/` and the documented preserved experiment directories. It checks the package-script file entrypoints and local links in the main, Android, creative and OpenCut entry documents. Models, credentials, local data, environments and build outputs remain excluded from the archive. A passing source check establishes those selected files, not a working clean-machine environment.

The shared `NATIVE_EMBEDDED_INPUTS` inventory in `release_build_provenance.py` explicitly requires ten local Rust include inputs outside its source roots: the Office downloads manifest, planner inventory, seven civic-assembly test fixture files and activity-artwork PNG. They are hashed as source inputs and must survive source-archive selection. Missing, changed or workspace-escaping inputs invalidate build evidence; filtered required files reject source selection. The planner inventory remains separately bound by the complete configured planner resource subtree. A focused regression checks today's direct-literal Rust includes; it is not a Rust parser, so new include syntax needs explicit review. This adds exact files without including unrelated example/reference directories and does not retroactively certify old binaries.

Since 14 December, source selection also verifies and includes the complete pinned planner package: 27 files / 491,625 bytes, including ten exact vendored dependency files, seven license files and its source manifest/notices. `planner_source_records()` checks the native inventory pin, schema, path bounds, ordinary confined ancestors, exact package closure and every payload size/hash. Only those audited dependency paths pass the usual `node_modules` exclusion; unrelated resources and dependencies stay excluded. Filtering a required file is an error. The release and handoff writers recheck the pinned records before writing and bind the actual archived planner bytes to them. These checks concern source bytes, not runtime acceptance.

The source archive still needs external build resources. In particular, prepare the independently pinned Node 22.23.5 executable and complete license at `src-tauri/resources/harness-schedule-runtime/win-x64/node.exe` and `LICENSE`, as described in [ADR 051](../adr/051-harness-recurrence-planner.md). Their native size/hash pins live in `src-tauri/src/harness_schedule_planner/resources.rs`; arbitrary system Node or a package install cannot substitute for them. This source repair does not provide a runtime downloader or provisioner. Prepared speech resources and the other toolchain/model prerequisites remain governed by [speech preparation](../speech-verification-2026-11-10.md) and the root README. Source completeness for the planner does not establish a self-contained clean-machine build.

The release preparer calls Android build-tools' `apksigner.jar verify --verbose --print-certs`. It derives certificate and scheme metadata from the actual APK and requires the release definition's expected certificate for update continuity. SDK discovery uses `ANDROID_SDK_ROOT`, `ANDROID_HOME` or the existing `android-client/local.properties`; `--apksigner-jar` can select an existing verifier. Changing the expected signer requires an intentional release-definition review, rather than copying the historical signer into generated metadata.

These records are local build evidence, not tamper-resistant attestation, an application test result, an Android source-build attestation or a guarantee of reproducible binaries. They do not sign packages or authorize publication. The preview release identity and existing published assets remain unchanged; a new release still needs its own reviewed release definition.
