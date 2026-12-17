# BrandKit mark exploration and reference comparison — 10 December 2026

Goal: make the existing editable identity workflow offer meaningful mark choices, preserve them through review/history/export, and assess the resulting art honestly against the supplied references.

1. Extend the existing recipe with a bounded variation index and a default for saved recipes that predate the field.
2. Offer four named visual choices for each existing orbit, ribbon and monogram family. Carry the selected geometry through signatures and repeated motifs; preserve supplied original artwork.
3. Verify selection, persistence, reviewed generation, Apply, undo/redo, reload, export and narrow layout through the existing Brand Studio fixture. Run identity regressions, TypeScript and production checks.
4. Compare actual generated boards against the actual Serro, INOVA, NARKA and Typography & Color System images. Record the creative gap separately from functional checks and Windows release acceptance.

Risks: preserve the inherited dirty/untracked worktree. Fixed geometric constructions provide exploration, not bespoke symbol invention or custom lettering. A browser fixture does not establish installed Windows behavior. Source edits invalidate the earlier v7 package as a current-source candidate until fresh release gates/package provenance bind them.

## Implemented

- `src/lib/brand-identity-kit.ts`: `markVariation` defaults to zero for old recipes; four named variations per existing family; small SVG previews; selected geometry in signatures/motifs and exported recipe data. Orbit cutouts use transparent geometry rather than a paper-colored overlay.
- `src/components/project/BrandIdentityGenerator.tsx` and `src/styles/brand-identity-generator.css`: selectable previews, accessible selected state, family switching reset and responsive layout within the existing inspector.
- `tests/brand-identity-kit.test.ts` and `scripts/verify-brand-identity-kit.mjs`: legacy defaults, deterministic distinct choices, exported selection, selection persistence, reviewed request, Apply/history/reload and narrow-layout coverage.

Prior source discovery is recorded in `brand-identity-kit-generator-2026-12-08.md`: 21st.dev, ReUI and Watermelon did not provide a suitable complete editable identity generator; this slice extends FRIDAY's existing original vectors without dependencies or copied reference logos.

## Evidence and limits

- Latest identity browser run, terminal 56183, exited 0: **119 checks, 24 screenshots, seven actual exports**. Report: `scratch/brand-mark-exploration-2026-12-10/rendered-v2/report.json`. It covers all 18 direction/page combinations, difficult names, geometry, actual SVG/PNG/ZIP/HTML handoff, A4 print layout and recovery. Native storage/clipboard remain mocked.
- The first browser run's exact accessible-name selector failed before the new variation checks. Its evidence remains under `rendered-v1/`; the corrected verifier passed in `rendered-v2/`.
- Fresh focused identity/typography/preflight tests: **42/42 across three files**, exit 0. `pnpm check` exit 0. Production `pnpm build --configLoader runner` exit 0, 3,210 modules, Vite 57.30 seconds; existing mixed-import and large-chunk warnings remain.
- Full `pnpm exec vitest run --maxWorkers 1 --configLoader runner`, terminal 69859, exited 0: **2,039/2,039 tests across 178 files**, duration 202.98 seconds.

## Reference assessment

Direct visual inspection of all three latest generated boards and the four supplied reference images, plus an independent read-only review, places current visual quality around **6/10 relative to these examples**. This is subjective, not a market benchmark. The system offers useful editable assets, portable font support, recovery and export; static reference images cannot establish comparative workflow superiority.

Serro has stronger silhouette and mark-derived pattern cohesion. INOVA carries a distinctive symbol/wordmark relationship through a wider set of applications. NARKA has custom letterform geometry and more deliberate material/context choices. Typography & Color System is stronger in type specimens, scale and visual pacing. FRIDAY still uses a common board structure across directions, a finite set of mark constructions, typeset names, separate fixed campaign illustrations and two photographic scenes. The pink/yellow supplied-art fixture demonstrates preservation/compositing, not generated identity quality. The open `identity-v2` guide is an older system-font export; newer portable fonts improve available typography without resolving the custom-wordmark gap.

Next creative milestone: make the selected symbol, wordmark treatment, campaign graphics and application compositions derive from one brand-specific idea. Keep release acceptance and public distribution explicitly separate from this creative milestone.
