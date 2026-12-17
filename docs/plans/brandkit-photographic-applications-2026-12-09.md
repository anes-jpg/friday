# Brandkit photographic applications — 9 December 2026

Goal: bring the current editable identity into the device and real-world contexts shown in the user's `wanted result/` references.

## Continuation correction

Shipping-v5 finished successfully with no source-input drift (`scratch/credible-release-2026-12-07/shipping-v5/result.json`). Preserve its receipts; it becomes historical when this feature changes production inputs. Inspection found 32 supplied mockup archives in addition to the twelve moodboard JPGs. Prioritize preparing a small complete set of those actual source scenes (signage, packaging and stationery/device where supported), rather than treating the four existing stock-photo compositions as reference fidelity. Preserve the scratch-only stock-photo bridge draft.

1. Inspect selected PSD layers/transforms/licenses using isolated development tooling under ADR 052; retain source hashes and inspect prepared neutral plates against the original scenes.
2. Add a bounded local scene manifest and renderer using existing perspective/Canvas code. Create surface-specific editable SVG artwork from the displayed recipe; preserve original-logo bytes/colors/proportions.
3. Integrate applications into the existing identity workspace with shared controls, exact request ownership, cancellation and stale-result suppression. Keep existing identity pages, history and recovery intact.
4. Export actual scene PNGs, editable surface artwork and complete placement/source metadata. Preserve third-party source-template boundaries.
5. Verify real renders/exports, edits, ownership/cancel/error cases, narrow/wide layouts, focused tests, typecheck and frontend build. Update continuity with actual evidence and remaining unsupported sources.

The dated stock-photo proposal below is retained as context, not the implementation scope.

1. Preserve the running shipping-v5 source freeze until its terminal result and provenance check. Stage proposals in scratch only; mark that candidate historical once new production changes land.
2. Reuse the four already bundled photographic templates and their perspective renderer. Generate native-size editable artwork from the displayed recipe, including exact supplied-logo colors and proportions. Keep composition ephemeral; no automatic asset writes or provider calls.
3. Add an identity-pages / photo-applications view in the existing maker. Keep recipe controls shared. Suppress stale canvas results, block missing originals, and snapshot recipe, media and project ownership for exports.
4. Export individual PNGs and matching editable artwork SVGs, plus a presentation ZIP containing the identity kit, four rendered mockups, original photographs, composition dimensions/coordinates and source credits. Clearly identify editable artwork and raster photographs.
5. Verify all four actual renders, live recipe edits, original-byte preservation, stale-owner/cancel/unmount behavior, ZIP contents and wide/narrow controls. Run focused tests, typecheck and production frontend build; inspect the rendered artifacts.

Sources: direct inspection of supplied Pixeri/Lyrid references and the current identity boards. 21st.dev searches for brand identity mockup showcase returned product heroes (4710/1492) and a logo-cloud (43964); Watermelon returned unrelated auth blocks. None provides editable identity-to-photograph composition. Reuse the existing `brand-mockups.ts`, `brand-mockup-perspective.ts`, local photos and FRIDAY pressed-state controls; no dependency or third-party component added. The Impeccable context launcher failed downloading its engine; existing DESIGN.md and skill references remain the design authority.

Risks: photo context is fixed to the shipped image, not a newly generated business location. Perspective and optical reflections make PNG pixels differ from original-logo pixels; original logo bytes and editable source retain their own colors. Photos stay raster; exported artwork stays editable SVG. Private source templates retain the existing library/export rules. This slice does not implement the later standalone logo generator or certify installed Windows/Android behavior.
