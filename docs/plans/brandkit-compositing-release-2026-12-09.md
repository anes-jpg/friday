# Photographic brandkit rendering and release continuation — 9 December 2026

Goal: remove visible perspective mesh seams from brandkit photography, verify the current editing/export workflow, and prepare a source-bound replacement for the historical shipping-v5 candidate.

1. Preserve a browser reproduction of the current multiply defect. Add a real-raster regression using a flat gray face, whose expected pixel values can be calculated independently from the supplied scene plate.
2. Flatten editable artwork over opaque white, warp it onto one white scene-sized surface using source-over, then multiply that surface onto the photograph once. White is neutral under multiply and preserves blank/partial-opacity artwork. Expand triangle edges perpendicular by one output pixel to cover acute-angle antialias gaps. Preserve perspective geometry, cancellation, source bytes and canvas cleanup; add no dependency.
3. Run the regression, focused brandkit suites, canvas and identity browser verification, typecheck and full frontend gate. Inspect actual photographic output and desktop/narrow screenshots. Keep browser evidence separate from native acceptance.
4. Freeze all build inputs, preserve shipping-v5 artifacts, and use the existing strict source-bound release paths for a fresh candidate. Record terminal results and remaining native/hardware/distribution requirements in continuity.

Root cause: `renderIdentityMockupPng` currently sets multiply on the final photographic canvas before `warpMockupArtwork` draws its slightly expanded triangles. Their overlap repeatedly multiplies the plate, producing dark mesh lines. The independent audit measured 13,947 interior pixels below 0.4 of the plate channel for an opaque #808080 surface that should be approximately 0.502.

Risks: this checkout contains extensive inherited dirty/untracked work; preserve it. Source-over triangle overlap is intentional to cover raster gaps and must not be removed. Arbitrary logo files remain exact originals; photo lighting changes rendered pixels. Current installed/package binaries omit newer canvas/mockup source and are historical. Windows Computer Use is unavailable, so a fresh package alone cannot establish GUI or full release acceptance.

## Verified checkpoint

- Fixed repeated multiply and acute-triangle light seams in `brand-identity-kit.ts` and `brand-mockup-perspective.ts`. Six independent real-raster probes pass for opaque, half-transparent and blank artwork on both photographs; maximum RGB-byte error is 0/1/0 respectively. The old opaque-signboard renderer had 77,319 mismatches. Evidence: `scratch/brand-identity-compositing-2026-12-09/{before,after-v1,after-v2}/`.
- Fixed first-doubleclick/drag selection movement by putting selection actions below the canvas and using focus with preventScroll. Restored compact textarea typography with sufficient selector specificity. Canvas verifier: 47/47, six screenshots, five actual exports, terminal32762 exit0. Identity verifier: 96/96, 24 screenshots, seven actual exports, terminal60346 exit0. Desktop/narrow screenshots and actual photographic PNGs inspected. Evidence: `canvas-final/` and `identity-v2/` under that same scratch directory. Browser storage/IPC remain mocked.
- Focused brandkit suites: 46/46 across four files. Verifier assertions now respect the existing reduced-motion .01ms collapse and derive photographic guideline chapter/image expectations from the actual manifest.
- Historical shipping-v5 passed packaging but predates these source changes. Preserved nine hash-verified artifacts/helpers at `scratch/windows-shipping-acceptance-2026-12-07/historical-release-v4/`, terminal14450 exit0. This is preservation, not current-source certification.
- Freeze source/resources/tests now for fresh `frontend-brand-v3`, then serialized `native-brand-v3`, then `shipping-v6` using scratch `shipping_brand_v3.py`. Future typography work is read-only planning during this freeze.
