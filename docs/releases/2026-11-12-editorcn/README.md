# FRIDAY Windows update — EditorCN, 12 November 2026

This update combines the completed EditorCN Markdown document editor with the previously verified chat escape and research-picture fixes. The editor adds actual formatting, headings, lists/tasks, tables, links, undo/redo and selection controls while preserving untouched source, owned drafts and reviewed native saves.

The frozen-source Windows build and branded NSIS/MSI validation completed successfully. Current source, bundled resources, embedded frontend and native payload match the build record. The independently copied delivery and all checksum entries were verified. Files are in `scratch/releases-2026-11-12-editorcn/delivery/`:

| Package | Size in bytes | SHA-256 |
|---|---:|---|
| [Windows EXE installer](../../../scratch/releases-2026-11-12-editorcn/delivery/friday_1.0.0_x64-setup.exe) | 364,415,473 | `5078bb3f58c942c03096e435be98b0d9c65c5577f1033238d02bca4d141393da` |
| [Windows MSI installer](../../../scratch/releases-2026-11-12-editorcn/delivery/friday_1.0.0_x64_en-US.msi) | 403,584,199 | `cba09f101f4accf7391e877baa82737d5a90bfd23680ebe0c1c55185082a9617` |

The delivery includes [checksums](../../../scratch/releases-2026-11-12-editorcn/delivery/SHA256SUMS.txt), [delivery verification](../../../scratch/releases-2026-11-12-editorcn/delivery/delivery-verification.json), build provenance and installer validation. The built native executable is 69,120,512 bytes/SHA-256 `0dd0b0bdcdcbd73d1be7d87d4c5c5a77e5f67d49520ef8be60fa4c1403adf14b`; the complete installers include its required runtime resources.

Stable final source passed typecheck, 668 frontend tests across 86 files, 54 focused serializer checks and 311 compiled browser checks with zero exceptions. Desktop, 390px and narrow-pane screenshots were inspected in both themes. The shipping native check and actual reviewed scratch write/confirm/check/undo passed. The production frontend built in 42.69s and optimized native release in 10m56s. No task-owned build or preview remains running.

A fresh private backup generation verified six raw DB/WAL/SHM files, 4,053 WebView profile files, two coherent SQLite snapshots and the prior executable. It was rechecked after packaging and still matches live state. Private backup data is excluded from delivery. The installed app remains the previous executable `5a99ed2f320ec7eb459922b9306f41790d2ab75cba8e91adc8e41de38204095e`; this continuation did not install or launch a replacement. A later requested installation should freshly verify both package provenance and private backup state before applying the update.

These are unsigned Windows 10/11 x64 preview packages. Existing Vite mixed-import/large-chunk and WiX ICE03/40/57/61 warnings remain. Tauri also reported Windows sharing error32 while patching NSIS bundle-type metadata; the later MSI metadata patch succeeded. FRIDAY does not initialize or use its declared automatic updater crate, and manual installer logic does not use this runtime marker. Automatic updater compatibility remains unverified. Final branded MSI validation passed, both installer hashes match verified evidence, and the sharing-lock cause remains unknown.

Verification details: [EditorCN evidence](../../editorcn-verification-2026-11-12.md), [chat follow-up](../../chat-research-verification-2026-11-12.md), [dependency decision](../../adr/040-editorcn-document-editor.md). Browser fixtures use isolated mocked disk/agent IPC; they do not establish installed native editing, microphone/latency, clean-machine installation or live provider behavior.
