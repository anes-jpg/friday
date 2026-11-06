# Commands and verification

Run from the repository root unless stated otherwise. Check `package.json`, `src-tauri/Cargo.toml`, the script and `--help` before adapting an unfamiliar option. Paths containing another developer's username are not portable configuration.

For the portable handoff itself, run the standard-library `scripts/package-friday-handoff.py` with an installed Python interpreter. It creates skill and working-source ZIPs plus SHA-256 checksums in `scratch/friday-handoff/`, validates local Markdown links and every archived file hash, and performs no upload. A bare `python` can be a nonfunctional Windows Store alias; prefer an explicit known interpreter when necessary.

## Frontend

```powershell
pnpm install --frozen-lockfile
pnpm dev
pnpm check
pnpm exec vitest run
pnpm build
```

Install only when dependencies are missing or changed. `pnpm dev` uses Vite port 1420; open `http://localhost:1420/?surface=console`. Existing package scripts include build/check/test but no separate lint script. Do not invent `pnpm lint` or call a formatter across unrelated files.

On 1 November, default Vitest concurrency twice exceeded the workspace integration test's 15-second limit on this machine; the isolated test and the complete suite with `pnpm exec vitest run --maxWorkers 2` passed. Use bounded workers when the machine is contended before diagnosing an assertion-free timeout as a product failure. Do not raise or remove the test's timeout to hide it.

For a stable production preview:

```powershell
pnpm exec vite preview --host 127.0.0.1 --port 4173 --strictPort
```

If another native build is embedding `dist`, avoid rewriting its input while testing. A separate preview can be built and served:

```powershell
pnpm exec vite build --outDir scratch/workbench-preview
pnpm exec vite preview --outDir scratch/workbench-preview --host 127.0.0.1 --port 4174 --strictPort
```

Production builds currently warn about a large main chunk and mixed static/dynamic imports. Report these accurately; they are not a successful performance audit. `pnpm build` builds frontend assets only, not the Windows executable.

## Browser interaction tests

For the running-companion settings regression, start Vite, then run `node scripts/verify-companion-settings.mjs '<existing-node_modules>' '<chromium-executable>' http://127.0.0.1:1420`. It loads `tests/fixtures/settings.html` with native IPC mocks before importing the app, uses both production stylesheets and fake pairing data, and checks actual scrolling/hit targets at short/narrow sizes and with the AI dock. This fixture requires the development server; it is not included in the production bundle. It takes no screenshots.

The repository scripts use an **existing** Playwright installation and Chromium binary, passed as arguments. Discover those on the current machine; do not assume Playwright is a project dependency or add it without considering the ADR rule.

```powershell
node scripts/verify-workbench-ui.mjs '<existing-node_modules>' '<chromium-executable>' http://127.0.0.1:4173
node scripts/verify-workspace-ui.mjs '<existing-node_modules>' '<chromium-executable>' http://127.0.0.1:4173
node scripts/verify-workspace-refinement.mjs '<existing-node_modules>' '<chromium-executable>' http://127.0.0.1:4173
```

- Workbench: tab drafts, close protection, move/resize/restore, context, marketplace, reactive OpenUI close/reopen, malformed/incomplete generated content, file/media previews and compact layout.
- Workspace: repeated project switches, presets/custom goals, language/provider, draft/discard behavior, onboarding progress, keyboard/focus and small windows.
- Refinement: welcome/composer bounds, palette bounds, compact split/dock, companion browser state, nonempty Work queue beside the dock and page errors.
- `scripts/verify-workspace-motion.mjs`: finite transform/opacity entrances, moving navigation, action cards, draft retention, idle settling and runtime reduced motion.
- `scripts/verify-assistant-interactions.mjs`: same Playwright/Chromium/origin arguments, requires Vite development server. Tests composer radios, multiline/IME, bounded growth, attachment focus and removal without submission, populated compact conversation layouts, dock keyboard/panels/terminal draft, history and menu focus. Its final `tests/fixtures/assistant-interactions.html` stage mocks native IPC to verify Stop cancels an announced run and suppresses a delayed reply. This does not test actual microphone/provider/native execution.
- `scripts/verify-creative-suite.mjs`: requires Vite and an existing Playwright package path, Chromium executable and optional origin. Checks slash/IME navigation, edited GLB import/export, decoded keyframed WebM pixels/audio, interactive responsive HTML, node editing, draft recovery and portable packages. It generates isolated `scratch/workbench-qa/creative/sequence.webm` footage.
- `scripts/verify-opencut.mjs`: same arguments and Vite requirement. Run after the creative script generates its footage. Checks trim/split source continuity, overlap rejection, undo/redo, playback, decoded output pixels, −6dB audio RMS, cancellation, saved tracks and portable media. Evidence is in `scratch/workbench-qa/opencut/`. Native persistence: `powershell -NoProfile -File src-tauri/test-native.ps1 -Filter creative_document` (4 tests at this checkpoint). These checks do not certify the installed Windows editor.

Screenshots are in `scratch/workbench-qa/` and other script-declared scratch locations. Inspect them. A browser preview cannot test native dialogs, Windows saves, microphone, keyring or phone pairing.

## Native development and tests

Prerequisites: Windows toolchain, Rust, Microsoft C++ Build Tools/Windows SDK, WebView2, configured Tauri resources and local speech libraries/models. `src-tauri/Cargo.toml` includes a local `vendor/sherpa-onnx/...` path dependency. `vendor/` is ignored; a plain clone may lack it. Inspect the path dependency and source-package manifest before fetching/replacing it.

```powershell
pnpm tauri dev
cargo check --manifest-path src-tauri/Cargo.toml --lib
cargo test --manifest-path src-tauri/Cargo.toml --lib extensions -- --nocapture
cargo test --manifest-path src-tauri/Cargo.toml --lib companion -- --nocapture
powershell -NoProfile -File src-tauri/test-native.ps1 -Filter test_fs_write
powershell -NoProfile -File src-tauri/test-native.ps1 -Filter daily_coding_diff_confirm_check_and_undo_on_scratch_repository
```

The native test helper finds and patches the current test runner's Common Controls v6 manifest with Windows SDK `mt.exe`. Use it for affected Windows tests instead of hardcoding a hashed executable. Build success or zero selected tests is not a passing regression. Keep data writes inside scratch repositories/in-memory databases.

Do not run concurrent Cargo release builds. Release optimization is slow: one observed warm native build took about 14 minutes on the original machine. Check owned process/output status rather than restarting it repeatedly. Freeze app sources before this step; a later CSS change can require the native executable to be rebuilt because assets are embedded.

## Python companion and packaging checks

Use an existing environment with the requirements installed. The developer checkout convention is `.companion-venv`, not a guarantee it exists elsewhere.

```powershell
.\.companion-venv\Scripts\python.exe -m unittest discover -s tests -p 'companion*_test.py' -v
.\.companion-venv\Scripts\python.exe -m unittest discover -s tests -p 'installer*_test.py' -v
```

Inspect `scripts/companion-requirements.txt` and `companion-test-requirements.txt` when provisioning. Python optional-agent tests under `core/tests/` have separate dependencies/services; do not silently count them as passed with the companion suite.

## Windows packages

For a complete checked build with branding, read and run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-windows-installers.ps1
```

It checks the frontend, Python/native regressions, generates artwork, builds Tauri installers, then applies/validates the custom setup UI. It accepts `-PythonPath` and `-TauriToolsRoot` for existing tools. `-ResumePackaging` skips checks and is appropriate only when they passed on unchanged app sources. `-CleanDebugCache` is a deliberate cache deletion, not a normal first step; inspect `-WhatIf` and resolved paths before using it.

When checks already passed and packaging is being performed explicitly:

```powershell
pnpm tauri build --bundles 'nsis,msi'
.\.companion-venv\Scripts\python.exe scripts/brand-windows-installers.py --output src-tauri/target/release/bundle
```

Expected paths:

- `src-tauri/target/release/friday.exe`
- `src-tauri/target/release/bundle/nsis/friday_1.0.0_x64-setup.exe`
- `src-tauri/target/release/bundle/msi/friday_1.0.0_x64_en-US.msi`
- `src-tauri/target/release/bundle/installer-verification.json`

Confirm current names/version from config/output rather than assuming the values above remain current. The branding script preserves Tauri payload/upgrade identity and promotes **both** packages only after NSIS, WiX and MSI validation succeed. `LGHT0217` can indicate blocked Windows Installer service access in a sandbox. Use the harness's normal approval mechanism to retry when required; do not disable MSI validation.

Stock WiX labels are black, so fallback artwork has a light text region. Custom `src-tauri/windows/FridayUI.wxs` uses a separate dark background with explicit light text. Inspect actual wizard pages and cancel before installation if installation was not requested. A package hash proves identity, not visual correctness, signing, clean-machine install or runtime behavior.

The user waived further wizard inspection on 1 November; that instruction takes precedence for this continuation. Preserve the shared `WixUI_Font_Bigger` / `WixUI_Font_Title` definitions and administrative exit sequence in `FridayUI.wxs`: removing them breaks ICE31/ICE20 validation. The administrative success dialog is separate because importing WiX's stock `ExitDialog` also adds an ordinary installation exit sequence and conflicts with `FridayExitDialog`.

At least 6 GB free is checked by the packaging script for a warm build; clean builds may require more. Do not delete project files, models or user data to free space. Never mix computed PowerShell paths into a different shell for deletion.

## Android

From `android-client` with JDK 17 and the configured Android SDK:

```powershell
.\gradlew.bat :app:testDebugUnitTest :app:lintDebug :app:assembleDebug :app:assembleDebugAndroidTest --console=plain
```

APK: `android-client/app/build/outputs/apk/debug/app-debug.apk`. Building an instrumentation APK does not run it. Hardware/emulator tests and on-device local dictation remain separate. `android-client/local.properties` is machine-local and should not be copied into a portable handoff.

## Publication is a separate action

`scripts/prepare-preview-release.py` prepares checked local assets; `scripts/publish-preview-release.ps1` publishes externally. The current publisher refuses replacing an existing release asset with different bytes. Do not reuse a historical release identity for a changed preview or publish without the user's requested scope/authorization. Preserve unsigned/debug-package limitations. No commit, push, release or installer execution is authorized merely by this skill.
