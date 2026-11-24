# Brand editor recovery audit — 16 November 2026

The brand/client workflow audit found and repaired three local defects while the separate rendering and Resource Boy mockup work proceeded.

## Changes

- `src/components/project/BrandKit.tsx` waits for native workspace hydration before initializing its editor. The same project ID previously kept the empty or stale browser-cache draft after the native brand arrived. Later workspace errors disable editing while keeping the visible draft.
- `src/lib/brand-recovery.ts` reads legacy `{ draft, fingerprint }` recoveries, writes project-bound records, and compares the editor's observed recovery bytes before writing or removing them. Conflicting drafts stay in memory and remain exportable. Saving refuses a recovery that another editor has already changed; cleanup after a save retains any newer recovery. Empty, malformed, foreign and oversized recoveries are preserved for export.
- `BrandKit.tsx` clears outdated success notices on a failed edit/save and warns before browser unload when an unsaved draft has a recovery error. Recovery export errors are handled visibly.
- `src/lib/brand-kit.ts` preserves the original note's source IDs, source URLs, origin, priority, due date and status when saving changed brand content.

## Evidence

- Browser reproduction before repair: `scratch/brand-recovery-2026-11-16/before/report.json` records failures for the premature editor and stale post-hydration brand. The initial full probe also found a test selector issue because React textarea content changed its label match; the final verifier uses a stable prefix match.
- The new metadata-preservation test failed before the fix with all five provenance/metadata fields missing, then passed after preserving the original record.
- `pnpm check`: exit 0 after final source edits.
- `pnpm exec vitest run tests/brand-recovery.test.ts tests/brand-board-persistence.test.ts tests/brand-generation.test.ts --maxWorkers 1 --configLoader runner`: 33 tests passed in three files. Eight new recovery tests exercise legacy/foreign/corrupt records, storage errors and stale write/delete guards; one new persistence test covers metadata retention.
- `node scripts/verify-brand-recovery.mjs C:/Users/anesx/node_modules C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe http://127.0.0.1:1477 scratch/brand-recovery-2026-11-16/verified-final`: 11 assertions passed, zero page exceptions, two captures, one actual JSON download. The exported file retains `First editor's unsaved facts` while storage keeps the other editor's newer bytes. The captures show the hydrated brand and readable recovery conflict.
- Intermediate browser runs encountered shared Vite cold compilation and one hot-reload module error. The final run was clean. The verifier follows the existing fixture's `commit` navigation and up-to-180-second cold readiness wait; normal assertions retain a 20-second timeout.

All writes used browser fixtures or test memory. No installed app, live profile, provider, external account, installation or publication was changed. Native hydration is simulated by the existing IPC fixture; this does not certify the installed Windows build.

## Independent mockup integration review

Read-only review of `BrandMockupStudio.tsx`, `RealMockupLibrary.tsx`, `brand-mockup-kit.ts` and the parent `BrandStudio` found no blocking ownership or cleanup defect. Mockup activity locks sibling controls without disabling its own running operation; asynchronous actions check the captured draft and asset namespace; gallery previews abort and revoke object URLs; artwork ZIPs check original bytes and use fixed archive paths.

One existing storage limit remains: a batch cancelled or failed after an earlier asset has been stored may leave unreferenced stored bytes because board metadata is committed only after the batch succeeds. The UI preserves the prior board. No storage rollback is claimed.

The root agent owns the aggregate build and the shared continuity handoff. No new dependencies were added.
