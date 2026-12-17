# Ultra Brand Kit Maker — Shared editor and optional bakery applications

## Goal

Keep the general identity generator as the default workspace for the supplied tech, finance, luxury and agency references. Connect the existing bakery application generator as an optional persisted specialization, with edits flowing through recovery, history, asset ownership, and client deliverables. The earlier bakery-first interpretation was corrected against `wanted result/` and the canonical December 8 handoff before completion.

## Plan

1. Inspect existing Brand Studio state flow, bakery exports, app assets, repository design and tests; reuse the existing generator and native asset lifecycle. Prior 21st.dev, ReUI and Watermelon searches found no suitable complete source-backed bakery editor; original procedural SVGs and FRIDAY primitives are the recorded fallback.
2. Add a validated persisted studio mode with backwards-compatible resolution for existing identity drafts; add bakery-specific reviewed deliverable context and persistence coverage.
3. Wire recipe edits and Apply to Brand Studio history/recovery. Save all six rendered bakery application previews as one ownership-checked, rollback-safe batch of board images; fix palette rendering and catch rejected callbacks.
4. Verify schema/recovery/history, exports, actual render/UI at wide and narrow pane sizes, focused tests, TypeScript and production build. Update the canonical FRIDAY handoff with real outcomes.

## Review corrections

- The shared generation button must validate the active displayed recipe name, including an untouched default, rather than the board's previously applied name. Browser coverage caught this when the active bakery name was cleared.
- Bakery previews, application images and complete-kit exports must use a supplied original logo with its colors and proportions intact. Load and hash-check the captured board asset, block output when it is unavailable, and include its exact bytes in the ZIP. Procedural marks remain the fallback only when no original was supplied.
- Explicitly cleared optional bakery copy stays empty across the preview, Apply, captured request and export.
- The identity browser verifier now compares the full draft structurally with its explicitly captured identity mode; adding a mode must not relax its other capture or ownership checks.
- Exact raster probes caught the counter-card's enclosing SVG shadow filter shifting source pink from RGB(241,54,117) to RGB(241,53,117). An in-memory sRGB control recovered 13,866 exact source pixels and eliminated the shifted color. Set the lift filter's interpolation explicitly to sRGB and retain the exact-color assertion for all six exports. Control evidence: `scratch/brand-studio-modes-2026-12-09/rendered-v6/counter-card-filter-control.json`.
- Full-resolution fixture PNGs exceeded localStorage only because the mock expanded binary media into JSON arrays. The opt-in `?binaryAssets=1` fixture uses actual IndexedDB transaction completion and rehydrates exact bytes across page loads; ordinary fixture consumers keep their existing default behavior.

## Risks

- Existing projects without explicit mode stay in identity mode, except bakery-only drafts. Both recipes remain intact when switching; the active mode alone controls generation.
- Generated application SVGs contain presentation features intentionally removed by the plain-SVG import sanitizer; save rendered PNG previews while keeping the downloadable SVG source editable.
- Do not replace the user's six existing application assets. The batch needs all six free slots and must publish a single history entry or retain none.
- Preserve unrelated dirty and untracked workspace content. This slice does not implement the separate standalone logo generator or update native/Android releases.

## Source check

21st.dev segmented mode controls (46527, 34763) and Watermelon ButtonGroup 12/1 were searched. FRIDAY already has pressed-state button groups and shared buttons, so no downloaded component, sliding thumb or dependency was needed. Palette chips reuse the existing 21st-derived `ColorChip` SVG primitive to avoid unpainted swatches and unsupported CSS `attr()` colors.

## Completion evidence

Implemented all four steps. Final mode browser run `rendered-v7/report.json` passed **70/70**, five UI screenshots and fifteen real artifacts, including both ZIPs and all six supplied-logo raster exports. Exact logo bytes/colors/proportions, mode/recipe recovery, active generation capture, atomic six-preview save, undo/redo, duplicate refusal and cancellation/unmount cleanup passed with no page errors or external requests. General identity regression after the fixture adapter change passed **96/96**, twenty-four screenshots and seven exports in `identity-fixture-final/`. Wide/narrow UI and original-logo exports were visually inspected.

Before the final sRGB filter attribute: fourteen suites188/188 and full suite1,969/1,969 passed. After that final production change: bakery21/21, typecheck0 and production build0 (3,202modules,72s). Existing mixed-import/large-chunk warnings remain. Exact receipt: `scratch/brand-studio-modes-2026-12-09/verification.md`. No installed native app, Android release or live provider execution was changed or certified. The standalone logo generator remains the next separately requested feature.
