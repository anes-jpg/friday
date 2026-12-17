# Field Notes — Second look

An original, manually authored **fictional identity concept**, dated 10 December 2026. This study develops the existing Field Notes brief; it is not a real client, an approved mark, an autonomous engine result or a reference-quality score.

The brief stays exact: independent creative studio; artists and cultural organizations with a story to tell; “Ideas worth paying attention to.”; “Look again. Find something new.” Palette: paper `#F6F1E6`, ink `#292330`, accent `#E6AC66`. Existing recipe remains Signal / directional / ribbon variation 2 / board fonts. The authored masters are a separate reviewed import.

## Work plan and rationale

1. Preserve the v4 board, digital and campaign baseline and its exact font sources.
2. Draw two symbol studies; choose an idea shared by the symbol and lettering.
3. Package primary/reverse role-specific path-only masters through the strict v1 contract.
4. Develop cards, a cultural-programme poster and an editorial cover/spread as actual editable vector artwork.
5. Inspect native symbol samples and destination-size lettering in Chromium. The coordinating agent verifies the real review/adopt/history/save/reload/export round trip.

**Second look** uses two opposing open frames to hold a shared empty field. The diagonal openings return in the terminals of F and t. Round counters keep the broad geometric lettering approachable. The same frame can hold programme information or editorial content. Expressive crops are application artwork; complete signatures retain their proportions.

The rejected **Page tab** study reads too literally as stationery. Its ruled inset becomes noise at small sizes and offers a less useful relationship to the lettering. Both original constructions remain in `sources/` for review.

## Authorship and files

`generate.mjs` is an editable construction source using only core Node modules. Its glyph coordinates are drawn for the actual words **Field Notes**; they do not trace, convert or outline an installed typeface. The symbol, wordmark and complete horizontal lockup are separate masters. All six imported SVGs contain plain paths/groups and no live text, images, scripts or remote assets. Reverse paths use the exact paper color, on the declared ink ground; primary paths use ink on the declared paper ground.

Select **only the seven files in `import/`** together in FRIDAY’s identity-study importer. The `identity-study.json` file uses the existing v1 contract. It does not claim measured minimum sizes or approved clear space.

`sources/` contains two concept studies and these three application sets:

- Business cards: actual front and reverse vector sources, 1004 × 591; all contact details are fictional.
- Cultural programme: an original poster with event hierarchy and mark-derived artwork, 1188 × 1680; all events/dates are fictional.
- Editorial case study: After Hours cover and two-page spread, 1100 × 1420 and 2200 × 1420; the project and copy are fictional.

All supporting text remains SVG text. Exact Syne and Work Sans variable-font bytes are embedded in the application SVGs and supplied with their original OFL licenses under `fonts/`. Font originals come from Google Fonts commit `83c62e30d87daa70216dab6b984d00d20d96d585`, not a substituted system font. `provenance.json` records SHA-256 values, source links, recipe, artifact hashes and unchanged baseline hashes. `construction.json` records the original glyph geometry and spacing.

Run `node examples/brand-identity-studies/field-notes/generate.mjs [font-root]`. The optional font root must contain the exact `syne/` and `worksans/` originals and OFL files. By default the generator prefers its bundled `fonts/` originals and licenses; it uses the existing FRIDAY font library only when a bundled file is absent. An explicit argument selects that font root. Generation rejects unexpected font/license hashes, including a changed bundled copy. It also refreshes the exclusive scratch gallery and preserves baseline copies under `scratch/brand-authored-studies-2026-12-10/field-notes/`. No dependencies are added.

## Reference use and fallback

The actual supplied `wanted result/INOVA Brandscape _ Modern Blue Brand Identity & Logo Desig.jpg` informed the relationship between a symbol, drawn name and different applications. Its blue palette, loop/U mark, specific glyphs and layouts are not copied.

Catalog searches preceded artwork: 21st’s editorial creative-studio/case-study query and Watermelon’s editorial portfolio/type query. The [21st editorial service list](https://21st.dev/@ibrandify/components/editorial-service-list) offered a useful hierarchy reference; its source fetch was quota-locked, so no component code was used. [Watermelon hero-14](https://ui.watermelon.sh/block/hero-14) was retrieved and rejected as a luminous website hero unsuitable for print identity. These screen catalogs did not supply an appropriate original mark/print composition; the fallback is original SVG geometry with the existing exact licensed fonts.

## Optical limits and review

The review sheet includes both symbol grounds at native 32, 24 and 16 CSS pixels and drawn lettering at 260 and 720 pixels wide. The 16px symbol has 4px bars; screen samples do not establish a 16px wordmark minimum. Letter spacing is optically adjusted for the specific name, not an alphabet or a complete font. The primary F remains a strongly geometric form, and the broad lowercase counters warrant further human review beside the reference.

First browser inspection found the programme headline exceeded its artboard and the mobile gallery retained a desktop image width; both are corrected. Independent review then found the d–N word boundary read as “FieldNotes” in smaller placements. Word spacing was increased from 48 to 72 construction units without changing any glyph or symbol. The final sources and previews include that optical correction.

One bar thickness of clear space is a **proposal only**. Engine minimum-size/clear-space metadata stays unmeasured. Small contact copy needs a physical print proof. Warm screen color is not a specified CMYK/spot conversion. No print bleed, printer profile, substrate, trademark clearance, actual photography or physical mockup is supplied. SVG application concepts are labeled as such. Acceptance requires human review of the individual artwork, not just structural checks or a contact sheet.

The coordinating agent owns current importer validation and browser workflow evidence. Until its actual report exists, this README does not claim that import/adopt/export passed.
