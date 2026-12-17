# Supplied mockups in reference templates — 12 December 2026

The user rejected the flat vector application substitutes and explicitly requested their mockups. Use the photographic PSD scenes in `wanted result/mockups/` inside the reference boards, with independently editable brand artwork.

1. Inspect the exact supplied archives and prepare bounded local scene plates/placement metadata with the existing ADR 052 environment. Preserve originals and source hashes; inspect against source previews.
2. Add photographic layout revisions to boards containing application panels. Keep earlier layout versions and saved edits. Match each panel to a specific supplied scene; never silently fall back to a vector substitute in a photographic layout.
3. Render those scenes asynchronously with the existing compositor and place the finished images in their board panels. Capture project/assets/artwork ownership, abort stale renders and gate export on current results.
4. Expose the actual mockup face editor beside the board. Face edits must update the photograph. Export finished scenes/boards and separate editable SVG brand artwork; exclude original PSDs and blank reusable scene plates from kits.
5. Verify source correspondence, real edit/update/reload/export behavior, existing layouts, focused tests, typecheck and production build. Show an actual photographic result before a broad gate cycle. Update continuity with the user's rejection and the actual result.

Risks: PSD perspective/warps/masks, asynchronous stale results, photographic cropping and source licenses. Use the prepared scene path rather than runtime PSD parsing. No runtime dependency added.

Catalog search: Watermelon `image editor canvas` returned unrelated marketing heroes; 21st `mockup editor` returned generic SVG device frames. Neither matches the supplied photographic PSD scenes or offers the existing artwork editor's behavior. Reuse FRIDAY's compositor and canvas, processing the exact supplied assets.

## Coverage and final verification

Final private pack v3 contains40 readable PSD/PSB variants and107 visible editable print faces, across31 readable archives; one additional awning download is invalid (32 supplied archives total). Pack size63,518,178 bytes, SHA-256 ad8f9f0db67ce82efb81db83086f9938d776b69be718b10c6340d99765637626. It preserves v2 and all originals. Original PSD masks repair stacked-box leakage and restore one source-visible side; all106 old face IDs and all40 plates remain exact. All36 unrelated scenes are byte-identical.

Final actual-editor gate passed710 checks:40 scene renders,107 face SVGs,12 board PNG exports,17 actual downloads, face text/color pixel changes, exact SVG/PNG/ZIP contents, arbitrary scene assignment, reload and390/1536px layout checks. Final archive/module/fixture/pack/inventory hashes match; no browser exceptions, failed or external requests. Evidence: D:/friday-mockup-preparation-2026-12-12/browser-all40-v9/report.json and index.html. Root inspected corrected box scenes and actual UI crops; independent reviews are retained beside the evidence. Native persistence/clipboard are mocked; scene storage is real IndexedDB.

Frontend production build passed with zero drift across653 inputs (frontend-build-v1/result.json), reconfirmed by current-source-verification-v2.json. Default face art, some curved mappings, garment placement and tape joins still need art direction; this checkpoint does not establish print or native release acceptance. See docs/brandkit-reference-quality.md for limits. Next implementation plan: docs/plans/agency-design-profile-2026-12-12.md.

## Next phase — client design profiles for Agency HQ

The user clarified on 12 December that this work prepares FRIDAY for automated agency operations. Finish the current supplied-mockup verification before starting this phase. The next requested deliverable is a complete client design profile, expressed as readable brand guidelines and implementation-ready DESIGN.md files for brands, stores and websites. Carry approved decisions from intake through strategy, logo rules, typography, palette, imagery, voice, applications, storefront and website direction, production and review. Keep client approval/source provenance and unresolved decisions visible; a recipe preset is not a complete brand strategy. The design profile should be a shared durable source of truth used by generators and quality review, with editable client-specific decisions and version history. This note records requested direction, not implemented agency automation.
