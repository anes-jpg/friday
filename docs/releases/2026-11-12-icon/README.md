# FRIDAY Windows icon update — 12 November 2026

This fresh release fixes the obsolete icon embedded in the Windows executable and includes the verified EditorCN editor and chat/research improvements. The exact user-supplied logo is preserved. The build now watches the native icon directory so future artwork changes regenerate the Windows resource.

Continuation audit: current-source provenance now fails because five activity implementation/verification files changed after this build snapshot. These installers and the installed app remain the verified icon-release checkpoint, but do not contain those newer activity changes. Inspect `skills/friday-continuity/references/current-state.md` before preparing a subsequent update.

The clean production frontend and optimized native build completed, both branded installers were generated, MSI validation passed, and current provenance and independently staged checksums were verified. The final executable contains all six approved icon image payloads exactly. The original installed executable was independently shown to contain the old seven-frame dot logo.

| Download | Bytes | SHA-256 |
| --- | ---: | --- |
| [Windows EXE installer](../../../scratch/releases-2026-11-12-icon/delivery/friday_1.0.0_x64-setup.exe) | 364,416,523 | `7945d93970b9b05771e85026528cca7d713cb32969a6115d9166ab128fb121d4` |
| [Windows MSI installer](../../../scratch/releases-2026-11-12-icon/delivery/friday_1.0.0_x64_en-US.msi) | 403,588,295 | `70e384ae295a1cd643f03b80886ba5717bac179d281b9000d416199954099087` |

The final native executable is 68,791,808 bytes/SHA-256 `26ecbd0e83a7ce90e397ec9a9404aec811ca3868b8fe66257262b737f927e9cd`. [Checksums](../../../scratch/releases-2026-11-12-icon/delivery/SHA256SUMS.txt), [delivery verification](../../../scratch/releases-2026-11-12-icon/delivery/delivery-verification.json), build/installer records and actual embedded-icon evidence are included in the delivery.

Fresh typecheck, shipping native compilation and nine installer regressions passed. The production frontend built in45.69s and the clean optimized native build in31m57s. All other application, frontend, native runtime and script source matched the previous delivered build; the only application-source change is the icon watch in build.rs. The earlier668 frontend tests/86files and311 browser checks remain evidence on identical frontend source and were not rerun for this build-script fix.

A new private generation verified six DB/WAL/SHM files,4,074WebView profile files,two coherent SQLite snapshots and the earlier installed executable. Its live-state comparison passed again after packaging. Private backups are excluded from delivery. The authorized update completed with installer exit0, the installed executable matches the release SHA above, and all six database files and4,074 profile files were unchanged. A fresh continuation audit matches all six approved installed icon images and all seven staged delivery checksums.

The installed app launched successfully, but the user stopped Computer Use with physical Escape during its first window capture. No further UI input was issued. Native EditorCN editing/reviewed-save and light-mode visual checks remain pending; the app may remain open. Shell/taskbar icon attribution is still unverified and does not change the verified embedded icon result.

Existing Vite mixed-import/large-chunk and WiX ICE03/40/57/61 warnings remain. This clean rebuild did not report the previous NSIS bundle-type sharing lock. These are unsigned preview packages. Clean-machine installation, physical speech/latency and Android hardware behavior remain outside this verification. Windows resource compilation normalizes ICO container header fields; the icon check compares the complete multiset of dimensions and exact image payloads rather than requiring container-byte identity.

Evidence: `scratch/icon-release-2026-11-12/`; [EditorCN source checks](../../editorcn-verification-2026-11-12.md); [release plan](../../plans/icon-release-2026-11-12.md). Older EditorCN delivery artifacts preserve the obsolete embedded icon and are superseded by this release.
