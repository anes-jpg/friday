# BrandKit edited-content visibility — 14 December 2026

Goal: make the live and exported quality review identify edited text or artwork that sits entirely outside its page, without altering the user's composition.

## Observed defect and scope

The current `canvas-edit-integrity` check validates saved element addresses only. On the real default FORMA identity board (1200 × 1800), moving its name by `dx: 10000` produces bounds x=10056, y=56, width=928, height=140 and a matching SVG transform, yet the canvas check passes. The fixed-size page no longer shows the name. `exportIdentityKit` uses this same report.

This is a separate `canvas-visibility` review warning. Inspect explicit non-default position/scale edits on visible, nonempty text, artwork and images in active scenes, logo variants and mockup print faces. Use the existing centered-scale geometry helper and each canvas's own dimensions. An element needs positive-area intersection with the page; touching an edge alone is outside. Preserve partial crops, hidden content, empty text, background/shape changes, inactive reference templates and stale-edit reporting. Do not clamp coordinates, change SVG/descriptor identities, infer pixel visibility or block exports.

## Steps and checks

1. Reproduce with focused unit tests against actual built kits; save the failing output before changing production. Cover four edges, scaling, scene/logo/face dimensions and intentional exclusions.
2. Add the separate visibility check to the existing report, with page title/address, element label/address and transformed bounds. Direct the user to the existing Element selector and Reset selected element controls. Verify the red tests pass and retained classic SVG/descriptor baselines are unchanged.
3. Verify the actual editor and quality review at desktop/narrow sizes, reset/hidden/partial-overlap behavior, actual download reports and unchanged source/recipe. Reuse existing fixture/tooling; write larger browser evidence to D:.
4. Run typecheck, relevant adjacent regressions and production build once source is stable. Inspect screenshots/downloads, obtain independent source review, record exact receipts and update continuity.

## Sources and risks

Grounding: `brand-identity-canvas.ts` transform/bounds helpers, `brand-identity-kit.ts` scene/face/export creation, `brand-identity-preflight.ts`, `BrandIdentityCanvas.tsx` existing edit/reset controls and `BrandIdentityGenerator.tsx` existing report renderer. No new UI component or dependency is needed; existing report rows automatically display the check. The earlier HQ work already searched 21st, Watermelon and other catalogs; this bounded report repair adds no visual system.

Bounds are conservative descriptors, not painted-pixel measurement: an intersecting box does not prove legibility, internal clipping, photographic-mask visibility or print acceptance. Default/off-page template geometry is not diagnosed by this edit-specific check. Keep these limits in the evidence text. C: has less than 1 GiB free; no native build, cleanup or release publication is part of this increment. Supported external release layout remains a separate audited next step.

## Verification

Implemented in `src/lib/brand-identity-preflight.ts`, using `identityCanvasElementBounds` without changing canvas compilation, kit rendering, IDs or recipe data. Existing report renderers and archive exports automatically consume the new check. The check identifies page title/id, element label/id and transformed bounds, and points to existing reset controls.

- Baseline: `red-final.log` proves 19 new failures from the absent check while the existing ten tests pass.
- Focused green: **214/214** across preflight, canvas, kit, classic-layout revision and reference-template renderer suites. All saved classic SVG/descriptor hashes remain exact. After the final plural-copy adjustment, preflight passes **29/29** again. Logs: `focused-green.log`, `final-preflight.log`.
- `pnpm check` exits 0; `pnpm build --configLoader runner` exits 0, **3,225 modules**, Vite **54.70s**. Existing mixed-import and >800 kB chunk warnings remain. No lint script exists.
- Scoped production hashes match before/after build; canvas and kit hashes also match the original baseline. No new dependency, TypeScript `any` or JSX inline style. Verifier syntax passes; the scoped no-index diff contains no whitespace errors (its exit 1 denotes differing files).
- Independent source review found no scoped blocker. Independent saved-file audit confirms actual downloaded SVG equals its ZIP entry, standalone HTML equals its ZIP entry, escaped warning details and manifest counts/status agree, and the recipe retains its exact edit. The fixture's overall report fails for unrelated empty required copy; visibility itself is `warn`.

Final browser receipt `D:/friday-brand-canvas-visibility-2026-12-14/report.json` passes **27 checks**, eight screenshots, three actual downloads and an extracted standalone HTML report. App-page listeners record zero exceptions/external requests; they do not cover the offline report page. PNG comparison has zero differing pixels at 1200×1800; downloaded/archived SVG hashes match. Root inspected desktop/narrow warning rows, edited page and standalone report. The root light setting is toggled, but existing Studio scoped tokens retain the same dark palette; this does not certify a separate light Studio design. First verifier attempt assumed Identity was mounted before selecting its rail item; `attempt-v1` preserves the failed timeout and the final verifier follows actual navigation. Owned Vite server1481 is stopped and no listener remains. Combined evidence/cleanup is in `scratch/brand-canvas-visibility-2026-12-14/final-verification.json`. Browser/native persistence is mocked; descriptor intersection does not certify pixels, inner masks, legibility, print production or the installed Windows release. The confirmed extreme text-fit shrink gap remains separate follow-up work.

Final housekeeping corrects the verifier's reporting metadata: extracted HTML now belongs to `extractedReports`, its footer reports three downloads plus one extracted report, and exception/network labels explicitly cover the app page. Actions and assertion conditions are unchanged. The saved passing browser report predates these reporting-only edits and remains intact; verifier syntax and scoped whitespace checks were repeated without rerunning passing browser/build/test gates.
