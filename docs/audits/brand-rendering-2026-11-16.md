# Brand rendering repair — 16 November 2026

The reported brand-kit rendering problem was investigated against the current source and the installed application. Existing source tests and the brand/client browser fixture first passed unchanged: 24 focused tests and 90 browser checks with 14 captures and five actual exports. This did not reproduce a universal renderer failure.

## Reproduced cause and repair

`BrandBoardMedia.load` loaded every image stored on a board, including unused application images and screenshots. An unavailable screenshot therefore rejected the **Personal identity** preview even though that layout only uses the logo. A new regression failed with “The unused screenshot is unavailable” before the repair and passed afterward.

- `brandBoardMediaEntries` now follows each renderer's actual application/fallback selection. Unused originals remain in the saved draft and remain individually downloadable; they do not gate unrelated layouts.
- `BrandStudio` retains decoded media across text, palette, logo-mode and other composition-only edits. Changed source bytes, namespace, required media or typeface cause a new preparation. The async completion draws the latest same-media draft, and cleanup still aborts/disposes obsolete media.
- Required missing images still block PNG export. Their error identifies the original filename and appears in a compact recovery card instead of a large empty canvas. **Retry board preview** reloads the source without changing the draft. Previous pixels and invisible board hit targets are hidden while the preview is unavailable.
- The fixture adds `assetId` to its existing call telemetry, allowing the browser verifier to check real asset reads rather than relying on a mocked load count.

## Verification

- Final `pnpm check`: exit 0 after the error-card refinement. The project defines no separate linter command.
- Red/green regression: `pnpm exec vitest run tests/brand-board.test.ts --maxWorkers 1 --configLoader runner`: new unused-image test failed before the source fix; final board tests passed.
- `pnpm exec vitest run tests/brand-board.test.ts tests/brand-board-editorial.test.ts tests/brand-board-persistence.test.ts tests/brand-mockups.test.ts tests/brand-generation.test.ts --maxWorkers 1 --configLoader runner`: 53 tests passed at the shared-tree checkpoint. After the final contextual error/card refinement, the three directly affected suites passed 28 tests.
- `scripts/verify-brand-layout-families.mjs`: 35 checks, 14 captures, eight downloads. All seven layouts still render and export. Evidence: `scratch/brand-render-repair-2026-11-16/families/`.
- New `scripts/verify-brand-render-recovery.mjs`: 13 checks, four captures, one real PNG export, zero unhandled errors. It removes persisted fixture screenshot bytes, reopens an unaffected layout, selects a layout requiring the missing image, restores the bytes, retries without editing the draft, inspects actual screenshot pixels, checks storage-read reuse, changes the font, exports and checks narrow containment. Final evidence: `scratch/brand-render-repair-2026-11-16/final-rendered/`.
- Inspected the actual exported personal board, narrow preview and missing-asset recovery card. The white test logo remains white in original-color mode, as intended; test artwork is synthetic and is not client-ready mockup photography.

The existing browser installation used is `C:/Users/anesx/node_modules/playwright`, with Chromium at `C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe`. The task-owned Vite origin is `http://127.0.0.1:1477`; it remains available to the coordinating agent. No dependency was added. Engram memory tools were unavailable; this audit records the cause and lesson instead.

## Installed-artifact distinction

Read-only checks found no running FRIDAY process. The installed executable is still the 13 November 05:05 UTC version, SHA-256 `75095d4b49cf17337534ed93a77fd515db89b4a4163fca2cbaa3c7402a9d6897`. The newer previously built 12:20 UTC executable is `1099901c5ff6158ce36dc6f0b34439fb5101ec26c4d792f4f7c0a07cbd4ceab3`. Current `BrandStudio`/`BrandKit` and newly added mockup source differ from that prior build. The source fixes require a fresh coherent Windows build and any separately authorized installed update before the installed application contains them. No build, installation or live-profile modification is claimed by this audit.
