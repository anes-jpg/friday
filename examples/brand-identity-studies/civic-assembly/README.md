# Civic Assembly — Shared ground

An unapproved, fictional architecture-practice identity authored by Codex on 10 December 2026. The symbol and all thirteen non-space letters in **CIVIC ASSEMBLY** are manually specified vector paths in `generate.mjs`. The script reproduces artwork; it does not call an image/model service, convert a font to outlines, generate new identities from arbitrary briefs, or establish a creative score.

The exact existing v4 recipe is in `recipe.json`: Civic Assembly; independent architecture practice; community-led organizations planning shared spaces; “Places shaped together.”; “Make space for common ground.” Colors remain Ink `#202729`, Paper `#E5E3DD`, Accent `#A8BBC6`. Supporting application typography uses the exact licensed Manrope and Work Sans bytes recorded in the v4 civic matrix, embedded offline in each application SVG. Those fonts are not the source of the drawn wordmark.

## Identity idea

Two unequal rooms share a continuous ground line. The left room has a lower roof and a narrower opening; it remains a complete space inside a common structure. This directly addresses different community groups sharing a place. The stepped outer silhouette and two open counters carry the idea at small sizes without a sliced initial. The custom A, M and B use piers and beams; softened inner returns keep the long name calm and legible. The complete wordmark stays on one line with pair-specific spacing, including a full word break. It spells CIVIC ASSEMBLY, with no substituted live text or missing letters.

`studies/01-shared-ground-selected.svg` shows the chosen direction and 32/24/16 px symbol samples on both grounds. `02-four-entrances-rejected.svg` records a genuinely different discarded study: four separate corner fragments around a court. That alternative was rejected for a generic frame silhouette and weak continuity at reduced size. Neither selection nor rationale represents client approval.

## Files and reproduction

Run from the repository root:

```powershell
node examples/brand-identity-studies/civic-assembly/generate.mjs
```

The generator uses only core Node modules. Font files/licenses are included locally for reproducible regeneration. On initial creation it used the existing local typography cache; the older Work Sans cache differed, so its exact v4 bytes were recovered from the v4 civic baseline SVG and verified by hash. No dependency, purchase, remote asset fetch or provider change was needed. `source-receipt.json` records actual source hashes and font provenance.

Import **only all seven files in `import/` together**:

- `identity-study.json` with exact name `Civic Assembly`.
- `primary-symbol.svg`, `primary-wordmark.svg`, `primary-horizontal-lockup.svg` on declared Paper `#E5E3DD`.
- `reverse-symbol.svg`, `reverse-wordmark.svg`, `reverse-horizontal-lockup.svg` on declared Ink `#202729`.

The six transparent masters contain paths plus ordinary SVG grouping/metadata, no text, font, image, external resource or script. The manifest uses only the existing strict v1 keys. Preserve all source bytes and colors; a primary/reverse variant is chosen by its declared ground. The viewBox includes source padding, which is not an approved clear-space rule.

## Three actual application sets

1. `applications/report-cover.svg` and `report-spread.svg`: an architecture report with a readable cover, narrative hierarchy and an original courtyard arrangement. Room functions, entry and circulation explain the shared-ground idea. This is an illustrative spatial diagram with no real site, scale, capacity or construction dimensions.
2. `applications/site-hoarding.svg`: flat wide-format artwork with the unchanged headline, a modest practice signature and an architectural plan field. It is not a photograph, actual construction notice, measured print file or client-approved sign.
3. `applications/wayfinding-directory.svg` and `wayfinding-blade.svg`: working hierarchy for a shared court, meeting room and workshop, with explicit arrows and a ground-level identifier. Destinations/directions are fictional; they require site review before real use.

All five application files are editable SVG compositions with embedded licensed supporting fonts and exact outlined brand masters. Their text is allowed to remain live. They are not valid identity-master inputs. If the existing board application workflow requires image upload, render these as real PNGs first and retain the SVGs separately as editable sources; do not weaken the master importer or misrepresent a PNG as editable paths. `index.html` is an offline review gallery linking every source.

## Review obligations and evidence limits

- Inspect the native 32, 24 and 16 px symbol samples on both grounds at 100% device scale, with particular attention to the narrow left counter and shared pier. Rendered samples are review material, not a formally approved minimum size. Review the wordmark separately at realistic widths; a 16 px symbol result does not establish wordmark legibility.
- Inspect spelling, A/B counters, diagonal V/Y weight and the CI/IV/VI/IC/LY pairs in the large outlined sources. Keep complete signatures upright and proportional. The long single-line lockup needs sufficient placement width.
- A proposed exclusion zone is one 20-unit wall thickness around the visible symbol, increasing to a 40-unit word-space around the full lockup. This is an authored proposal for visual review, not approved metadata. Current importer/schema do not encode clear-space or minimum-size rules; engine preflight/tokens must remain unmeasured for them.
- Check master contrast internally and after actual placement. The declared grounds and preserved colors do not prove print performance, photographic contrast, material finish, fabrication, physical viewing distance or client approval.
- Run the real seven-file review/adopt/undo/redo/save/reload/export/reimport workflow in a project named exactly Civic Assembly. Review must write no draft/assets. Hash all six exported originals against `source-receipt.json`. Keep the prior `board.logo` and all project/namespace/cancellation guards. This browser round trip is assigned to the combined harness; do not infer it from successful file generation.
- The engine currently dispatches a reviewed generation request through `onAsk`; no generated-output-to-import callback is implemented by these files. This example does not depend on one model/provider. OpenAI-compatible local/remote endpoint flexibility is unchanged.

## Reference and catalog study

The supplied `wanted result/NARKA _ Brand Identity.jpg` was directly inspected for the relationship between architecture, typography, spatial rhythm and applications. Its name, mark, angular letter cuts, photographs and exact layouts were not reused. This study uses a continuous ground, unequal orthogonal rooms and open rounded lettering instead.

21st.dev search “architecture project report editorial layout” returned Editorial service list, Project Index and Editorial Column Showcase; their previews show website lists/heroes, not suitable printable report/sign sources. Watermelon search “architecture report wayfinding typography” returned hero-22, hero-7, Alert 30 and Dialog 6, likewise unsuitable. No catalog component was used, installed or restyled. The fallback is original SVG construction with the already licensed local typography. No source package or new dependency was added.

Completion of source generation, render checks or the future round trip does not establish 10/10 reference quality, autonomous engine creativity, engineering acceptance, market leadership or a credible Windows release. Record remaining optical/application weaknesses after inspecting actual output.

## Fresh review evidence

`scratch/brand-authored-studies-2026-12-10/civic-assembly/rendered-v3/report.json` records seven Chromium-rendered sheets, both embedded fonts loaded, no text outside their canvases, no parser/page errors and no external requests. Visual inspection corrected the shared-court axes crossing its label and moved the hoarding diagram away from the footer. All six import masters remain path-only; no lettering or symbol source changed during these layout refinements.

The combined `roundtrip-v3` harness passed 24 Civic Assembly checks (72 across all three examples), including real review/adopt/undo/redo/save/reload, exact six-master export hashes, reimport review and offline guidelines at 1440/390px. Its native storage is mocked; fixed baseline fonts/recipe are fixture setup. Original SVG application artwork remains editable separately from placed PNGs. The architecture drawing is still illustrative, and neither physical sign legibility nor final optical approval has been established.
