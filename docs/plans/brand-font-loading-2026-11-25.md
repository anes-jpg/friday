# Brand font loading — 25 November 2026

Goal: keep unrelated brand compositions usable when a saved supporting font is unavailable, while preserving exact font verification where it is rendered.

1. Reproduce missing-font failures and stale preview-cache identity with focused regressions.
2. Share composition-aware supporting-font selection between media loading and its cache key; retain integrity checks in Personal identity and Type & color system.
3. Verify focused and full frontend tests, the production build, and browser preview/export using actual bundled font bytes.
4. Record evidence and remaining native/runtime limits in the continuity handoff.

Evidence: `BrandBoardMedia.load` currently reads every supporting font, although `brand-board-layouts.ts` and `brand-board-editorial.ts` render its face only in Personal identity and Type & color system. The media key also treats that font as a dependency of every layout. Existing image selection already scopes reads to visible originals. Preserve the approved compositions and reference lock; no new dependencies or visual redesign are needed.

Risks: switching from a composition without a supporting specimen to one with it must invalidate the media cache even if all image entries stay identical. Missing or corrupt visible fonts must still block preview/export rather than silently falling back. Legacy boards must remain readable.

## Result and verification

`supportingFontForComposition` now supplies the same dependency to both media loading and preview cache identity. Unused supporting fonts do not gate portrait, landscape/legacy, campaign, architecture or guidelines compositions. Personal identity and Type & color system retain size/SHA verification, decoding, failure reporting and retry. No assets or persisted metadata are removed by this change.

- Before the fix, the targeted suite reproduced seven failures: cache identity and all six unused-layout variants. After the fix, `pnpm exec vitest run tests/brand-board.test.ts tests/brand-board-editorial.test.ts tests/brand-asset-imports.test.ts tests/brand-board-persistence.test.ts --maxWorkers 2` passed 57 tests across four files, including visible missing/corrupt-font coverage.
- `pnpm exec vitest run --maxWorkers 2`: 950 tests / 110 files passed in 79.39s.
- `pnpm build`: TypeScript and the production Vite build passed; Vite finished in 56.78s. Existing mixed-import and large-chunk warnings remain.
- `node scripts/verify-brand-supporting-font.mjs <existing-playwright-node_modules> <existing-chromium-executable> http://127.0.0.1:1491 scratch/brand-font-loading-2026-11-25/browser-final`: 20 checks passed, three captures, two real 2× PNG exports and one byte-identical WOFF2 download. Uses the bundled Archivo Black TTF and IBM Plex Sans WOFF2 through the actual import/render workflow. Checks paired face use, saved reload, missing unused-font reads, visible failure, corruption rejection, retry and 390px stage containment. Desktop 1440px and narrow captures were inspected.
- `node --check scripts/verify-brand-supporting-font.mjs` and `git diff --check`: exit 0. Initial browser verifier attempts exposed an ambiguous label selector; the final verifier selects the primary combobox by role. No product workaround was required.

Browser evidence is under ignored `scratch/brand-font-loading-2026-11-25/browser-final/`. Native storage is mocked; real installed WebView/native storage, provider generation and external PSD editing remain unverified. The development preview is stopped at handoff. No dependency, Windows package, installation, commit or push was created in this continuation. Entry checkout was clean at `9142a9f`; prior checkpoint instructions to make that commit are superseded.
