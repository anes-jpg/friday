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

The release preparer calls Android build-tools' `apksigner.jar verify --verbose --print-certs`. It derives certificate and scheme metadata from the actual APK and requires the release definition's expected certificate for update continuity. SDK discovery uses `ANDROID_SDK_ROOT`, `ANDROID_HOME` or the existing `android-client/local.properties`; `--apksigner-jar` can select an existing verifier. Changing the expected signer requires an intentional release-definition review, rather than copying the historical signer into generated metadata.

These records are local build evidence, not tamper-resistant attestation, an application test result, an Android source-build attestation or a guarantee of reproducible binaries. They do not sign packages or authorize publication. The preview release identity and existing published assets remain unchanged; a new release still needs its own reviewed release definition.
