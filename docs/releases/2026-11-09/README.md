# Local release — 9 November 2026

The user requested the remaining verification and a release build, then deferred phone checks because the phone is broken and asked to finish quickly. Live microphone, audible playback, latency and extended hardware testing are deferred. This is a local development release, not a public publication.

## Delivery status

The Windows EXE/MSI and Android artifacts are built, verified and staged in [the delivery folder](../../../scratch/releases-2026-11-09/delivery/). Both Windows packages are unsigned, confirmed with `Get-AuthenticodeSignature` (`NotSigned`). Package hashes and sizes are in [release-manifest.json](../../../scratch/releases-2026-11-09/delivery/release-manifest.json) and [SHA256SUMS.txt](../../../scratch/releases-2026-11-09/delivery/SHA256SUMS.txt).

| Artifact | Purpose |
| --- | --- |
| [FRIDAY-windows-1.0.0-x64-setup.exe](../../../scratch/releases-2026-11-09/delivery/FRIDAY-windows-1.0.0-x64-setup.exe) | Windows 10/11 x64, per-user setup; 288,342,805 bytes |
| [FRIDAY-windows-1.0.0-x64.msi](../../../scratch/releases-2026-11-09/delivery/FRIDAY-windows-1.0.0-x64.msi) | Alternative Windows MSI package; 314,621,952 bytes |
| [FRIDAY-android-1.1-debug.apk](../../../scratch/releases-2026-11-09/delivery/FRIDAY-android-1.1-debug.apk) | Installable companion with the existing debug signing identity |
| [FRIDAY-android-1.1-release-unsigned.apk](../../../scratch/releases-2026-11-09/delivery/FRIDAY-android-1.1-release-unsigned.apk) | Unsigned release variant; requires the intended release signing identity before installation |

## Verification

- All 35 recorded audit findings have scoped repairs; the [audit repair log](../../audits/2026-11-07/repairs.md) records the complete checks. Before packaging: 355 frontend tests, 91 distinct safe native tests, 37 Python tests, all ten browser regressions, and the production frontend build passed in this continuation.
- [Android verification](android-verification.md): fresh 14/14 unit tests; debug/release lint each had 0 errors and 18 existing warnings. APK signatures, metadata and ZIP alignment were checked. The debug signer matches the previous preview identity; physical installation was deferred.
- [Native readiness](native-readiness.md): silent Piper-to-Whistle inference and the actual speech adapter fixture passed. No microphone was opened or audio played. These one-shot synthetic checks do not prove hardware accuracy or latency budgets.
- Windows frontend build passed in 44.97s on the final packaging retry, retaining the known large-chunk and mixed-import warnings. The first native compilation completed in 22m53s; after the packaging helper fix, the final native build completed in 10m54s. Refreshing `dist/` triggered recompilation of the application crate even though its frontend bytes were unchanged; dependencies remained cached.
- The first provenance capture exposed a real packaging bug: a generated WiX runtime payload resolves to an external cached DirectML DLL. `scripts/release_build_provenance.py` now hashes such generated payload inputs under a canonical `external:` identity while retaining workspace restrictions for source/resources. A new regression reproduced the failure before the fix; all **9 packaging tests** passed afterward, including changed/missing external-runtime rejection. An independent review and focused rerun also passed. Packaging was rerun after this fix; provenance was not manufactured from the previous outputs.
- Final `scripts/build-windows-installers.ps1 -ResumePackaging` exited **0**. Source/resources/frontend/native-payload provenance, both branded packages and MSI validation passed. `release_build_provenance.py verify` passed independently, and staged copies matched their verified hashes. WiX retained nonfatal ICE03, ICE40, ICE57 and ICE61 warnings; none was suppressed. Further installer wizard inspection remains waived by the user's earlier instruction.

Windows SHA-256:

```text
708e3b097b94f6274c0e6acdebc60154d73dc2c7503b890519c7ac4ec591488b  FRIDAY-windows-1.0.0-x64-setup.exe
e7c9bd4551502ac7f7eb5f9c9a10e05a85ed9634f3eac7c286e4b3e0cb5539e5  FRIDAY-windows-1.0.0-x64.msi
```

## Local data and limits

Before installation, both existing FRIDAY SQLite databases were copied using SQLite's backup API into the private, ignored `scratch/releases-2026-11-09/private-pre-install-backup/`. Both backups passed `PRAGMA quick_check`. They are not part of the delivery folder.

The verified NSIS installer ran with `/S /UPDATE` and exited **0**. All six original DB/WAL/SHM file hashes remained unchanged by installation. The installed `C:/Users/anesx/AppData/Local/friday/friday.exe` matches the compiled payload, SHA-256 `6f821a1c3a9ad0313a36bfbf54c87217e86703355f8c1cbf180e8410fd23e0e2`. The exact installed path was launched through Computer Use; its native Work screen rendered with five saved workspaces, twelve tasks and Windows Ready. This is an observed in-place update and launch, not a clean-machine installation or full installed-app regression suite. FRIDAY is left open.

Local speech still requires the external Python packages and cached compatible models described in [native readiness](native-readiness.md). Clean-machine Windows installation, remote networking, physical Android behavior and native speech timing are unverified. Existing preview-feature limits remain; repaired audit findings are not a claim that every experimental feature is complete.

Source remains uncommitted on `master`, HEAD `3af2d02`. Inherited marketing and sound-pack work was preserved. No dependency was added and nothing was published or pushed.
