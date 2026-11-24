# EditorCN document editor — 12 November 2026

The user requested `@editorcn/simple-document-editor` to improve FRIDAY's limited workspace text editor, followed by continued development. The existing source-backed adaptation is being completed on the inherited dirty/untracked `master` / `3af2d02` checkout.

## Sources and scope

The official registry block and supporting source/license manifest are preserved in `scratch/editorcn-source/`; ADR040 records the exactly pinned Tiptap 3.33.1 runtime. The original CLI dry-run identified 93 files, 47 dependency entries and six overwrites of existing FRIDAY controls. The adaptation uses the supplied document hierarchy, compact formatting toolbar, selection toolbar and actual word/character counts through existing FRIDAY controls. Demo collaboration, sharing and unused editor engines are omitted.

Prior shadcn MCP discovery initially lacked the namespace; the documented EditorCN registry resolved the exact block. Refero returned `NO_SUBSCRIPTION`. This continuation also searched Watermelon for `document rich text editor formatting toolbar`: Extended Toolbar, Contextual AI Bar, Predictive Text and Textarea 1 were returned. They do not supply a document editor or Markdown persistence, so the supplied EditorCN implementation remains the primary reference; FRIDAY's existing `DESIGN.md` governs typography, geometry and activity-only violet.

`FilePane.tsx` lazy-loads Document mode for Markdown, alongside Preview and exact Source. `MarkdownDocumentEditor.tsx` preserves original strings on mount/mode switches, distinguishes external synchronization from actual edits, and checks immutable document ownership before updating the stored draft. Unsupported Markdown and large documents retain their complete Source text. Selection attachments, current-draft downloads, reviewed native `fs.write`, disk-conflict checks and explicit read-back use the existing file path. The pre-read is not atomic compare-and-swap.

## Resumed repair and evidence

The inherited compiled fixture reproduced a real editing failure: pressing Space in an empty document forced Source mode. Evidence: `scratch/editorcn-document-2026-11-12/resumed-red/report.json` and failure screenshot. Installed Tiptap renderers omitted empty headings, trimmed whitespace-only output, emitted `&nbsp;` for repeated empty paragraphs, and parsed bare list markers differently depending on trailing whitespace.

The scoped serializer repair adapts those renderers, retains required empty blocks, and preserves typed edge whitespace through Markdown entities without altering code whitespace. The writing surface also gains a visible keyboard-focus outline. Regression checks include heading/list/quote selection before typing, blank paragraphs, Unicode text, table-cell typing, untouched CRLF source, source/mode/tab changes, captured selections, exact downloads, conflicting/delayed saves, and close/reopen ownership.

The compiled browser continuation also reproduced formatting focus returning to the Select trigger instead of the document. Toolbar/insert/link controls now return focus to writing after applying an action, while cancellation retains the normal trigger focus.

Fresh checks completed so far:

- `pnpm check`: passed on the final serializer/focus source (`final-typecheck.log`).
- Focused serializer suite: 44 tests passed; root's full frontend suite remains active.
- Compiled fixture: 2,145 modules, 2m18s (`final-fixture-build.log`); known large-chunk warnings remain.
- `verify-document-editor.mjs`: 259 checks, zero browser exceptions (`final-rendered/report.json`). Screenshots at 1440px, 390px, and narrow panes were inspected in both themes. All assertions use the real FilePane/Tiptap controller with isolated mocked disk/agent IPC.
- Installer packaging: nine tests passed in44.371s (`final-installer-tests.log`).

The initial Chromium path lookup pointed at an uninstalled Playwright revision and ordinary Chrome exited before launch. Using the existing `AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe` resolved this verification setup issue; no browser dependency or download was added.

## Continued completion and release checks

Independent source review identified another concrete loss of editing state: two entirely blank paragraphs serialized as two newlines but reopened as one paragraph; three or more could fall back to Source. The real browser reproduced Enter → Source → Document losing a paragraph (`continued-blank-red/report.json`). Focused checks then also reproduced old final newlines restoring blank paragraphs the user deleted, and serialization exceeding the importer's line-count limit.

`document-markdown.ts` now emits boundary whitespace that represents the actual blank paragraph count, validates the final line-ending-adjusted draft against the edited document, and enforces the same byte/line limits on import and export. Compatible original CRLF/final-newline conventions remain exact; excess old blank paragraphs cannot override a user's deletion. Opening or switching modes still cannot rewrite untouched source. No additional dependency was introduced during this continuation.

Fresh evidence so far:

- Stable source typecheck passed (`continued-stable-typecheck.log`).
- Focused serializer checks: 54 passed in1.36s (`final-newline-green.log`), following six all-empty and four final-output regression failures before the respective repairs.
- Full suite before the final newline repairs: 658 passed/86 files in93.20s (`continued-frontend-tests.log`). The earlier saved full suite's two workspace timeouts occurred while other heavy checks ran; the unchanged focused tests and this quiescent full suite passed without altered timeouts. The stable-source full suite is running separately.
- Shipping native `cargo check --manifest-path src-tauri/Cargo.toml --bin friday`: passed5.45s. Native reviewed scratch write/confirm/check/undo: one passed,328 filtered,0.29s through `src-tauri/test-native.ps1` (`continued-native-check.log`, `continued-native-review.log`).
- Fresh private backup generation `private-before-editorcn-2026-11-12-1735`: six raw DB/WAL/SHM files,4,053 WebView profile files, two coherent SQLite snapshots/quick checks and previous executable verified (`continued-backup.log`). No database contents or credentials are included in distributable artifacts.

Final stable-source checks passed: **668 tests/86 files in81.68s**, typecheck, **311 compiled browser checks with zero exceptions**, and the fixture build in36.93s (`continued-stable-frontend-tests.log`, `continued-stable-typecheck.log`, `continued-stable-rendered/report.json`, `continued-stable-fixture-build.log`). Final desktop,390px and narrow-pane screenshots were inspected across both themes. The browser cases include all-empty paragraphs, continued typing after remount, and deleting inherited CRLF blank paragraphs. Known mixed-import/large-chunk Vite warnings remain.

App/native/scripts/public/resource inputs are frozen for the supported Windows wrapper with `-ResumePackaging` after the unchanged-source checks. Log: `scratch/editorcn-document-2026-11-12/windows-build.log`. The portable bundle verified2,605files; production frontend passed42.69s and optimized native release passed10m56s. Coherent final package/provenance validation and staging are pending.

Tauri reported a sharing lock (Windows error32) when patching NSIS bundle-type metadata immediately after linking; the later MSI metadata patch succeeded. The sharing-lock cause is unproven. Independent source/installed-crate inspection confirms the marker is used for automatic updater target identification; FRIDAY declares the updater crate but does not initialize/call it, configure endpoints or grant updater permissions. Manual NSIS/MSI installation/upgrade logic and reviewed file saves do not use this runtime marker. Automatic updater compatibility remains unverified; this warning does not establish a manual installer failure. Final actual package/provenance validation is still required.

## Final Windows delivery

The supported wrapper finished with exit0, branded installer validation `passed`, and unchanged upgrade identity. Fresh `release_build_provenance.py verify` passed (`final-provenance.log`). Independently copied packages, build/installer records, delivery verification and all checksum entries passed revalidation (`final-delivery.log`): `scratch/releases-2026-11-12-editorcn/delivery/`. EXE364,415,473bytes/SHA5078bb3f…; MSI403,584,199bytes/SHA cba09f10…; native payload69,120,512bytes/SHA0dd0b0bd…. Exact hashes/downloads are in `docs/releases/2026-11-12-editorcn/README.md`. Existing WiX ICE03/40/57/61 warnings were nonfatal. Frozen editor/controller/FilePane/browser-test/serializer-test hashes remained unchanged during packaging.

The private backup was freshly reverified after packaging and still matches all six live DB/WAL/SHM files,4,053profile files and the prior installed executable (`final-backup-verification.log`). No private state is included in delivery. Task-owned fixture1465 is stopped; no Cargo/compiler/installer/FRIDAY process remains. The installed executable is still5a99ed2f…. No replacement installation, native app launch, actual provider query or physical speech test occurred.

Actual provider queries, physical speech, installed EditorCN behavior and native UI editing remain separate from browser fixtures with mocked disk/agent IPC. A later requested installation should reverify package provenance and fresh private backup state before applying the update.
