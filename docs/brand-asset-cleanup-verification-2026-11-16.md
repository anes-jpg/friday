# Unpublished brand image cleanup — verified 16 November 2026

Cancelled imports, failed original-byte verification and abandoned batches now release only the new unpublished asset IDs from that operation. Late native writes settle before removal so they cannot recreate a hidden asset afterward. Saved/recovered artwork remains usable; no historical namespace sweep is performed.

The human resumed development with “Continue” after the completed command-center delivery. Root preserved inherited master/3af2d02 changes and coordinated independent library, native and browser work. The source differs from that immutable release; no new Windows package or installation was performed.

## Change and safety boundary

`brand-board-assets.ts` compensates failed imports and tracks batch candidates through `withBrandAssetImports`. A terminal `publish` marks retention before calling the draft editor: explicit rejection rolls back, while an uncertain throwing callback preserves artwork that may already be in memory/recovery. Pending or failed imports cannot silently complete a batch. Cleanup errors retain their original cause and remain visible after cancellation in a mounted editor.

`BrandStudio.tsx`, `BrandMockupStudio.tsx` and `BrandKit.tsx` connect every single/batch/photographic retain path to that lifecycle, with current owner/availability checks and an explicit acceptance result. In-memory acceptance retains images even when recovery persistence fails. Removed or replaced published images are retained for older saved/recovery revisions.

`creative/storage.ts` removes exact IndexedDB keys or invokes registered `creative_asset_remove`. The native command validates both UUIDs, deletes only their exact namespace pair, and refuses case-insensitive asset-ID references in any saved creative/workspace record, including opaque/corrupt nested brand text. Absence is idempotent. Native cannot inspect WebView draft storage; operation-owned candidate tracking supplies that additional boundary.

## Fresh evidence

Root reports and final source/log hashes: `scratch/brand-asset-cleanup-2026-11-16/final-verification.json`.

| Check | Result | Original evidence |
| --- | --- | --- |
| Frontend bug reproduction | Nine failures before library correction | `scratch/brand-asset-imports-red.log` |
| Final focused imports | 16 passed | `scratch/brand-asset-imports-green.log` |
| Final full frontend | 918 tests / 108 files passed, exit 0 | `scratch/brand-asset-cleanup-2026-11-16/frontend-final.log` |
| Initial TypeScript check | Exit 0; superseded by final build typecheck after helper guard | `scratch/brand-asset-cleanup-2026-11-16/typecheck.log` |
| Final production frontend | TypeScript + Vite exit 0, 3,078 modules, 55.86 seconds | `scratch/brand-asset-cleanup-2026-11-16/production-build.log` |
| Native runtime reproduction | Two assertion failures, exit 101 | `scratch/brand-asset-cleanup-2026-11-16/native/red.log` |
| Supported native creative_document gate | Seven passed, three new regressions, exit 0 | `scratch/brand-asset-cleanup-2026-11-16/native/green.log` |
| Shipping native bin check | Exit 0, 52.18 seconds | `scratch/brand-asset-cleanup-2026-11-16/native/bin-check.log` |
| Exact cleanup browser | 24 checks / four captures / three original exports, exit 0 | `scratch/brand-asset-cleanup-2026-11-16/browser-shell/report.json` |
| Existing real mockup workflow | 23 checks / four captures / three original exports, exit 0 | `scratch/brand-asset-cleanup-2026-11-16/mockup-workflow/report.json` |
| Scoped diff whitespace | Exit 0 with Windows CR-at-EOL handling | Root command output; warnings retained separately |

The browser checks exercise actual unmocked IndexedDB deletion, neighbor-byte preservation and idempotence, plus native-mock UI late-write cancellation, unmount, visible cleanup failure, read/hash failure and failed second-image rollback. At 127 physical rows, three cancelled imports each restore the remaining slot; a subsequent real image is accepted at row 128. Saved and recovery originals survive reload and export with their exact bytes. Opaque historical assets stay intact. Native in-memory SQLite tests independently verify restored capacity, namespace isolation and saved-reference refusal.

Both browser commands use the existing bundled Playwright packages and installed Chromium headless shell with the isolated Vite1479 fixture. No dependency was added. Root inspected desktop/narrow gallery and cleanup-error/quota captures; the browser auditor inspected all four focused captures. Six actual original/ZIP exports passed byte comparisons. Fixture photographs establish import/composition/retention, not finished custom PSD quality.

Failed initial browser attempts remain under `browser-final` (navigation timeout, zero checks) and `browser-second` (three IndexedDB checks followed by a UI navigation/source-reload interruption). They are not counted as passes. The final unchanged-source headless-shell commands exited 0. An earlier 916-test run preceded the final helper guard and is superseded by the 918-test result.

## Limits and next work

Existing Vite large-chunk/mixed-import warnings remain; this is not a performance audit. Cancellation waits for an outstanding non-abortable storage write before claiming cleanup completion. Historical orphan inventory/reclamation, real private-profile storage, installed app behavior, hardware speech and an external finished custom-artwork PSD sample remain separate work.

The current frontend `dist` contains this verified source; prior immutable Windows packages contain their recorded earlier source. A future local Windows delivery needs a coherent supported build/provenance checkpoint. No schedule was created or resumed. The preceding heartbeat's paused evidence is historical; its old configuration was absent at the final filesystem check. No paid provider call, communication, publication, installation or live business/profile edit occurred.
