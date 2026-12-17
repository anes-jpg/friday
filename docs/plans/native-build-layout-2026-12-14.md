# Explicit native build storage — 14 December 2026

Goal: unblock a future fresh Windows build on a selected drive without selecting stale legacy outputs, weakening capacity checks, deleting user work or claiming a release from fixture evidence. Preserve the verified HQ and BrandKit changes.

1. Introduce one standard-library build-layout helper. Default outputs stay under `src-tauri/target/release`; an explicit absolute external target uses `x86_64-pc-windows-msvc/release`. Reject unsafe/link/overlapping target paths. The target and intermediate build directories must remain identical for Tauri resource placement.
2. Bind that caller-selected layout in versioned build provenance. Forward exact target/build directories and the Windows triple through CLI arguments and child environment; verify outputs only in the selected layout, never by fallback to legacy evidence.
3. Propagate selection through the Windows wrapper, native test runner, branding and release preparer. External mode keeps compiler temporary files and installer staging on the selected drive, preserves the 6 GiB target guard and checks workspace/tool-cache headroom. External mode does not permit cache deletion.
4. Add isolated regression tests for stale legacy outputs, layout tampering, wrong target, output mutation, failed builds, package promotion failure, staging selection and guarded capacity. Inspect PowerShell syntax and exercise its harmless preview/preflight paths. Run adjacent provenance, archive, installer and bundle checks once source is stable.
5. Independently review final source and receipts; document exact evidence and remaining build/install/hardware gates. Do not start a heavy native build until this path is verified and fresh resource/capacity checks pass.

Risks: dirty inherited worktree; installed Tauri helpers derive resources from OUT_DIR; vendored Sherpa uses CARGO_TARGET_DIR; Cargo supports an independently configurable intermediate build directory. CLI and child environment must agree. External paths must never authorize broad cleanup or select C: output implicitly. Existing installers remain stale until a fresh successful build binds current source. No new dependency.

Research: installed Tauri CLI 2.12.1 `build --help` supports `--target` and trailing runner arguments; installed Cargo 1.96 `build --help` supports `--target-dir` and `--config`. Current official Cargo configuration documents `build.build-dir` / `CARGO_BUILD_BUILD_DIR` and target-directory aliases. Installed tauri-build 2.7.1 derives resource output relative to OUT_DIR's build parent and covers triple nesting; vendored sherpa build.rs reads CARGO_TARGET_DIR. Context7 served current Tauri docs rather than exact requested 2.12.1, so installed help/source are the exact-version evidence.

## Release path follow-up

1. Exercise preparation with altered same-length copies of each document class and confirm exact release notes survive a valid promotion. Check that changed pending files and concurrent destination edits leave previous work recoverable.
2. Exercise default and external publisher and companion refusal paths in disposable PowerShell workspaces. Confirm the selected verifier runs before remote tools or local settings writes.
3. Reproduce the installer's default-layout test failure under the wrapper's external Cargo variables. Keep temporary storage on the selected drive while limiting compiler-specific values to the explicit native entry points. Check both injected and clean environments.
4. Run the scoped Python suites and syntax checks and record the remaining native gates. Compiler and signer fixtures only exercise routing, integrity and failure handling. Promotion spans multiple replacements and cannot provide a single atomic transaction across all files.

## Verification on 14 December 2026

Two regression cases failed before the fixes. A changed pending file was promoted after its first hash check. Promotion now rechecks the pending record before replacing its destination. A workspace installer fixture also refused to run when it inherited the external wrapper's Cargo configuration. The wrapper now shares only TEMP, TMP and TMPDIR with general checks, and passes the selected Python interpreter to native tests in both modes. Native entry points own their compiler overrides. The fixture isolates the four layout variables and restores them on cleanup.

The project Python interpreter ran 125 distinct tests successfully across the following suites. The installer suite also passed a second time with all four Cargo layout variables supplied. The final path, packaging and installer fixtures used temporary space on D.

| Scope | Passed |
| --- | ---: |
| Native layout | 10 |
| External build provenance | 9 |
| Embedded and resource provenance | 9 |
| Acceptance provenance | 21 |
| Planner source archive | 24 |
| Native packaging layout | 25 |
| External release paths | 12 |
| Installer packaging | 12 |
| Schedule bundle preflight | 3 |

The PowerShell fixtures exercised both layout modes with inert verifiers and an isolated executable search path. They checked the exact arguments sent by the publisher and companion, refusal before settings writes, and the environment seen by the wrapper's speech check. The schedule preflight read and hashed the actual staged planner and runtime. Python compilation, four PowerShell parser checks, Node syntax for the README verifier and scoped whitespace checks passed.

No native compiler, installer, live Tailscale configuration or publication ran in these checks. The December 10 binaries remain stale. At the capacity check, C had 1,468,280,832 free bytes and D had 128,475,930,624. C was below the 6 GiB target threshold. Recheck both target and support volumes before a full build. Native output, packaged resources, installation and hardware behavior still need verification on a fresh build.
