# Portable identity typography — 9 December 2026

Goal: carry explicitly selected, verified licensed board fonts through identity measurement, editable SVG, PNG, photographic applications and the offline kit without changing legacy system-only recipes.

1. Share abortable, bounded font/license verification with the existing font-only exporter. Verify metadata snapshots, tampering, licensing, cancellation and limits.
2. Inspect actual TTF OS/2 weight/style/embedding flags, weight-only fvar axes and Unicode cmap 4/12. Load the exact verified faces before measurement. Fail visibly for unsupported axes/containers and missing visible glyphs.
3. Add an explicit board-font choice using the existing typography form. Include role/source/license keys in async ownership checks, clean up owned faces and preserve board fonts on Apply.
4. Embed exact originals into self-contained SVGs; include original font/license files, descriptors and coverage notes in the ZIP. Keep old system-only outputs stable.
5. Run focused/full frontend checks, production build and real Chromium rendering/export/cancellation checks; update continuity with actual evidence and release status.

Risks: SVG-as-image uses an isolated font context; compare actual PNG pixels and editable SVG. Font decoding is not language/shaping acceptance. Repeated embedding is bounded to 2 MB combined identity originals, separate from the existing 16 MB font-only kit. Only normal/italic static TTF or weight-only variable TTF is initially supported; unsupported selected files block the portable identity path with a system-font escape. New production inputs invalidate shipping-v6 provenance for current-source distribution.

References read: Microsoft OpenType [OS/2](https://learn.microsoft.com/en-us/typography/opentype/spec/os2), [fvar](https://learn.microsoft.com/en-us/typography/opentype/spec/fvar), [cmap](https://learn.microsoft.com/en-us/typography/opentype/spec/cmap); the earlier SVG/OFL study in `scratch/brand-engine-audit-2026-12-09/typography-implementation.md`. Catalogs searched: 21st font-selection forms (Font Family Select, Label), Watermelon font-selection query (unrelated slider/calendar). Reuse the current native select and status pattern; no catalog component or dependency is needed for one new option and truthful readiness feedback.
