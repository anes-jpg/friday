# Android companion and private gateway

## Components and ownership

`android-client/` is Kotlin/Compose (JDK 17, current compile/target SDK 36, min SDK 24; confirm Gradle files). Main code is under `android-client/app/src/main/java/com/example/fridaymobile/`.

- `network/RemoteGatewayClient.kt`, `CompanionEndpoint.kt`: transport and endpoint handling.
- `data/Models.kt`, `PreferencesManager.kt`, `AnswerHistory.kt`, `ReadableAnswer.kt`: protocol/persistence/display.
- `ui/screens/`, `ui/components/`: pairing, dashboard, settings, approvals, answer history and desktop peek.
- `audio/LocalDictation.kt`: on-device dictation path. Android 12+ and an installed on-device recognizer are required for this feature; typed requests support the lower app minimum.

Desktop UI is `src/components/CompanionSettings.tsx`. Native process/run ownership is `src-tauri/src/companion.rs`; explicit environment setup is `companion_setup.rs`. Packaged Python is `scripts/remote_gateway.py`, `companion_gateway.py`, `companion_protocol.py`, with `companion-requirements.txt`.

The managed child process communicates with Rust over a private stdin/stdout bridge. A phone receives reviewed results, approval previews and receipt-specific undo; it does not get an unrestricted independent executor. Maintain run/device/request ownership and explicit red confirmation. A disconnected phone must not automatically replay side effects after reconnecting.

## Setup and failure behavior

Current new setup behavior (newer than parts of `android-client/README.md`): **Repair setup** creates an isolated Python venv under the Tauri app-data directory, installs the existing packaged companion requirements and verifies imports. The user clicks this download/setup action explicitly. It requires installed Python and is bounded by timeouts. It does not enable the gateway automatically.

Gateway startup uses the managed interpreter first. Only debug builds may fall back to the development `.companion-venv`. Releases use packaged script resources instead of the build checkout. Startup and setup share a mutex so they cannot race. Child processes are hidden on Windows and killed on drop. Startup collects bounded stderr; not every failure means missing packages.

On a new error, retain its actual diagnostic details. Distinguish missing Python, missing packages, missing packaged scripts, port conflicts, timeouts, and protocol failures. Check `ModuleNotFoundError` before telling the user to repair dependencies.

The private bridge uses UTF-8 in both directions. `companion_gateway.main()` explicitly reconfigures stdin/stdout/stderr in desktop-bridge mode. Preserve this: Windows Python otherwise defaults pipes to cp1252, and the ellipsis in the first status message caused Rust's UTF-8 line reader to stop while Uvicorn continued serving. Regression coverage in `LivePipeTests` deliberately inherits cp1252, reads raw bytes as UTF-8, and checks Unicode queries/results. A text-mode parent using the same legacy encoding can hide the defect.

## Network behavior

The local gateway port is 18420. The phone must reach the laptop's active local/hotspot adapter; a hotspot address can differ from its Wi-Fi address. Private Tailscale and optional Tailscale Serve HTTPS are supported by `scripts/configure_companion_tailscale.ps1`; inspect its effects before running. Public exposure is not implied by a request to fix UI.

Pairing codes expire/rotate; tokens expire or are revoked when the gateway stops. Gateway shutdown cancels device work. Read current protocol constants for exact lifetimes rather than copying old documentation into new code. Do not include live codes, tokens, tailnet details or personal addresses in screenshots or handoff notes.

`scripts/companion-local.json` is ignored local configuration. It is not source material to publish. Windows packages bundle scripts, not necessarily a Python interpreter or its installed packages. Development APK-download paths are not present in a normal installed desktop package.

## Verification and remaining limits

Use the Android Gradle and Python/native commands in `commands.md`. Python tests include actual uvicorn/private-pipe subprocess behavior. That still does not prove phone dictation, Wi-Fi/hotspot routing, Tailscale, native firewall handling, reconnection on real networks or hardware screenshots.

At the handoff, real phone pairing and the new Repair setup package download have not been tested end to end. Keep those boundaries visible. Do not automate a permission/security dialog or install onto the user's device just because a build completed; use the current harness/user authorization rules.

Relevant decisions: `docs/adr/022-android-companion.md`, `023-companion-private-remote-access.md`; plans and setup notes in `docs/plans/` and `docs/releases/INSTALL.md`. Older README claims about development venv fallback should be checked against `cfg!(debug_assertions)` in the implementation.
