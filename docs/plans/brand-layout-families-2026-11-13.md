# Brand layout families — reference and source audit, 13 November 2026

Status: read-only design/research contribution while root implements the board families. This document is a build target and quality gate, not a claim that the new layouts, generated files, photography or installed release are complete. No board source, original reference, dependency, account or provider configuration was edited by this audit.

## Brief and locked sources

FRIDAY's user wants commercially useful brand kits and mockups at the level of the seven supplied visual references, with varied layout families rather than one generic board. Existing portrait/landscape records and asset ownership stay intact. The artwork may carry the customer's palette; FRIDAY's shell retains DESIGN.md's Frosted Shell and activity-only violet.

All seven exact local JPEGs were opened and inspected from `C:/Users/anesx/Downloads/`. Their filenames are identifiers, not reliable art-direction descriptions:

| User reference | Concrete contribution | Limit |
| --- | --- | --- |
| `Freelancers! Did you know that your personal brand….jpg` | Tall primary personal lockup at left, horizontal wordmark top right, positive/reverse symbol panels, paired type specimens, four solid swatches across the bottom | Do not copy the Juren Ursal name, U symbol, colors or claimed font pairing |
| `Designing Feminine Luxury that Speaks.jpg` | The image actually depicts an orange/black Lyrid technology campaign: wall signage, app icon, device detail, business cards and portrait application | Do not infer a feminine luxury brand from the filename; photography and physical applications are real media requirements |
| `Fintech Brand Identity Design for a Biometric Payment Platform.jpg` | LOOT's broad wordmark hero, vertical palette stack, icon/application studies, strongly different primary/supporting type, phone detail and building sign | Green/violet belong to the pictured brand artwork; they do not authorize FRIDAY activity styling or copying LOOT's identity |
| `Typography & Color System _ Brand Identity.jpg` | Dark editorial hierarchy with laptop context, large named typeface, aligned regular/medium/semibold glyph columns, exact color fields and thin rules | PP Mori is a reference font, not an available bundled font; printed CMYK values are not permission to invent certified print conversion |
| `NARKA _ Brand Identity.jpg` | Broad identity masthead, measured geometry/clear-space studies, narrow palette strip, tight architectural application mosaic and project prose | Construction lines must explain the customer's actual mark; a decorative grid is not proof of design geometry |
| `Logo marketing agency- Tut svoi.jpg` | Full-bleed identity/material hero followed by alternating quiet mark/color studies and strongly contextual phone, tablet, card and envelope mockups | Preserve its alternating image/study rhythm, not its arrow mark, name or orange campaign |
| `Branding - Project After Cube.jpg` | A real guideline system summarized as an overview of complete cover/contents/mission/logo/color/type/application pages | A small contact sheet cannot replace complete readable guideline pages; never copy its agency contact details |

The earlier `1070167930213570549.jpg` remains the portrait emblem/mobile overview reference. A family may borrow one narrow interaction/material principle from catalog source; the relevant user composition remains dominant. Five new families must look structurally distinct at thumbnail size and provide different client content at full size.

## Catalog research and fallback

Watermelon searches:

- `brand guidelines identity case study portfolio typography showcase mockup`: Bento 1/2, career sections and Footer 14/15.
- `mockup phone device screen brand`: Onboarding Screen, Hero 6, badges/buttons/cards; no contextual phone/mockup generator.
- `portfolio creative agency brand case study`: Footer 16–21.

Full source inspected:

| Source | Carry only | Reject/fallback reason |
| --- | --- | --- |
| [Watermelon Bento 1](https://registry.watermelon.sh/r/bento-01.json), `src/components/blocks/bento-01/index.tsx` | Explicit unequal column spans and grouped visual roles | It's a SaaS feature block, not a brand kit. Reject workflow/security claims, sample people, Hugeicons dependencies, decorative states and animated width/height/blur/beam loops |
| [Watermelon Hero 6](https://registry.watermelon.sh/r/hero-6.json), `src/components/watermelon-ui/hero-6.tsx` | Image as the leading editorial field, legible layered title, bounded text measure | Reject sample trusted brands, remote stock photo as customer proof, generic marketing copy, borrowed logo, long blur/stagger animations and new react-icons dependency |
| [Watermelon Footer 16](https://registry.watermelon.sh/r/footer-16.json), `src/components/watermelon-ui/footer-16.tsx` | Scale contrast between oversized wordmark, small details and material image | Reject its generic navigation/services, copied contact claims, inline styles, slow blur entrances and remote imagery. It is not a stationery or sign mockup asset |

21st searches:

- `brand identity case study guidelines portfolio mockup`: Portfolio Showcase Grid 29523, Glassmorphism Portfolio 10616, Mascot Portfolio Hero 30994, Portfolio Hero 9037, Portfolio Gallery 7517 and other unrelated portfolio items.
- `brand guidelines typography color palette`: Color Palette 7806, Color Palette Card 5402, Badge, Pixel Logo Grid and a gradient background.

`get_usage` reported a free tier with two free source retrievals remaining, AI disabled and zero AI credits. Both available free retrievals were used for source research; no purchase or hosted generation was made:

- [Portfolio Showcase Grid 29523](https://21st.dev/@uiable/components/block-portfolio-9): full component/demo source uses a 12-column grid with alternating 7/5 and 5/7 image-led spans, bounded overlay copy and actual mockup images. Carry the rhythm of dominant/supporting application fields. Reject its sample customer projects/quotes, fixed colors, remote sample images and transition-all/500ms hover effects. It consumes source quota but provides no new image generation.
- [Color Palette 7806](https://21st.dev/@ravikatiyar162/components/color-palette): full source defines category/title/subtitle/display-element hierarchy above a full-width swatch strip. Carry the independent type specimen and exact swatch labels. Reject its framer-motion import, inline background styles, fluid entrances and small generic branding card as a complete client kit.

ReUI search `brand identity showcase design guidelines portfolio mockup` returned weak matches: Design Inspector c-color-picker-12, Design-token theme c-code-block-19, Brand Colors c-icon-tile-17 and unrelated identity-verification/toggle examples. The server explicitly reported missing identity/guidelines/portfolio/mockup terms and gated premium icon hits. These are controls, not suitable board/mockup sources; no premium retrieval or install was attempted.

Earlier Refero research in this development slice returned `NO_SUBSCRIPTION`. Its installed typography and craft-details references were read as fallback: real font hierarchy, consistent weights, thin meaningful separators, clear labels and keyboard focus. Catalogs supply implementation structure but none supplies a ready, source-backed generator for the user's contextual branding photographs. Build the composed artwork with existing local Canvas/SVG/HTML and verified original assets; don't force a weak catalog match.

## Seven distinct compositions

Dimensions below follow root's current planned canvas sizes. These are role/area targets; final coordinates belong to root's implementation and must be checked through rendered output. Preserve normal aspect ratios and text shaping. Make deliberate crop choices for context images; never stretch a wordmark or place a flat uploaded screenshot into a purportedly photographed 3D scene.

| Family | Composition and relative area | Required content/media and client use |
| --- | --- | --- |
| `portrait`, 1200×1500 | Existing asymmetric overview: angled device at upper left; dominant emblem upper right; wide wordmark/palette mid-left, type mid-right; real material field across the foot | Original logo, a real screenshot when depicting an actual app, actual texture/photo. Missing media remains named as concept work. Useful identity overview, not comprehensive guidelines |
| `landscape`, 1200×900 | Retain saved six-tile landscape geometry. Broad horizontal reading, compact digital/mark/type/palette studies and wide material foot | Legacy records without layout remain this size. Do not silently turn them into portrait or treat placeholder line art as photography |
| `personal`, 1200×1500 | Upper 50%: tall primary lockup takes approximately 48% of width at left; wide wordmark and two contrasting symbol treatments share right. Middle approximately 28%: two type/weight specimens. Foot approximately 20%: a flat segmented palette strip | Personal wordmark/symbol variants, declared primary font and supporting role/fallback, exact colors, name and supplied descriptor. Avoid a handset hero. Export actual avatar/email-signature/card/portfolio-header applications when generated and checked |
| `campaign`, 1200×1800 | Top approximately 32%: full-width identity plus real contextual/media field. Middle approximately 25%: alternating mark/pattern/type/icon studies. Lower approximately 40%: large application pair/mosaic, with one photographic scene visually dominant | Actual campaign/sign/phone/card media when available, original lockup and campaign copy from the brief. A handset frame with a screenshot is a digital mockup; a wall/billboard/held-phone scene requires real supplied/generated pixels. Pattern/logo studies are useful source deliverables, not fabricated photograph replacements |
| `typography`, 1200×1800 | Top approximately 26%: wide editorial/application image or honest rendered page. Central approximately 40%: very large type name/specimen at left plus three aligned weight/glyph columns. Lower approximately 30%: generous solid color fields, exact values and a slim neutral strip | Actual primary/supporting font roles, available weights, Latin/Arabic sample text, alphabet/numerals, heading/body/caption scale, HEX and correctly computed RGB. The mark is subordinate. Do not insert a compulsory emblem pill or phone. Avoid unsupported font/licensing and CMYK certification claims |
| `architecture`, 1200×1800 | Top approximately 26%: broad wordmark/mark and quiet metadata rule. Narrow approximately 5% palette strip. Middle approximately 28%: actual mark construction/clear-space studies on precise linear grids. Foot approximately 38%: architectural image and stationery/signage application mosaic | Original identity, real supplied project/material photograph, project-sheet/brochure/sign applications. Geometry is explanatory and tied to the mark. For a raster logo without editable geometry, show proportional bounds/clear-space as proposed rules; do not invent its path construction or true fabricated architectural project |
| `guidelines`, 1200×1600 overview | Quiet title/edition area followed by a consistent 3-column, 4-row module/contact sheet: introduction/positioning, logo, lockups/variants, clear space, minimum size, misuse, palette, type roles/scale and applications. Uniform miniature page framing makes the system recognizable | The board is an overview. Separate generated printable `brand-guidelines.html` must contain full readable chapter pages, contents and page numbers. Missing positioning facts, client approval, tested minimum sizes and actual mockup media stay explicit. No footer copied from an agency reference |

The paired type specimens in `personal` or `typography` do not authorize inventing an imported secondary font. Existing `theme.css` declares Manrope variable 200–800 and bundled Archivo Black; Segoe UI is a system fallback and imported custom font bytes are validated. The generation brief's free-text typography can propose a font role, but client output may use only actual available/licensed font assets or an honestly labelled fallback.

The board's base color/ramp is a preview color system; user-specified free-text palette is a separate captured brief. Don't imply that same-hue tints constitute an approved multi-color primary/supporting palette. Always list which values are supplied and which are proposed. A single customer's asset must not transfer to another project through a layout change.

## Existing media/generation capabilities

Source audit found `BrandBoardMedia` validates stored size/hash, decodes uploaded original logo/screenshot/texture pixels and loads an optional imported TTF/WOFF2. `renderBrandBoard` and `exportBrandBoardPng` produce real local Canvas PNG pixels. Original downloads retain checked bytes. These are reliable composition/export primitives, not generative raster models.

No FRIDAY native image-generation tool, image-generation IPC command or `/images/generations` integration was found in the inspected application/native/tool/provider sources. Configurable OpenAI-compatible chat endpoints and a reviewed request to create SVG/HTML files do not establish a raster image API. A user's configured connected MCP server could expose such a tool, but only real discovered schema, provider compatibility, approval and returned pixels would establish that capability; this audit did not log in, connect or call one.

The current tool inventory exposes no built-in `image_gen`. The installed imagegen skill names it as the default path; its API/CLI fallback requires explicit fallback authorization and `OPENAI_API_KEY`. No key was read and the CLI was not run. 21st's hosted AI is disabled/zero-credit in this environment. Source retrieval is available, but it does not generate photographs. Do not attempt a paid/external image provider, silently change models, create a custom SDK runner or install a tool to hide this gap.

Root's newer `brand-generation.ts` now dispatches the selected family and requests real editable studies, variants, lockups, guidelines and contextual applications with source ownership/read-back checks and explicit media limitations. This is a stronger reviewed production request, not evidence that a native agent already created those files or that pixels exist.

## Anti-slop and verification gate

1. At thumbnail size, each new family has a different silhouette/leading content role. Recoloring the same six rounded tiles, emblem pill or phone does not pass.
2. At full size, names, literal supplied copy, key glyphs, exact color labels and diagram annotations remain readable. Replace `fillText(..., maxWidth)` horizontal text squeezing with measured fit/wrap for strong identity text; bounded excerpts may be labelled as excerpts, but full generated guideline pages cannot silently omit the source copy.
3. Existing uploaded logos retain aspect ratio and original color unless the user explicitly chooses monochrome. A new concept mark is labelled proposed until reviewed. No reference names, logos, agency contacts, source-only mockup pixels or invented business claims enter client output.
4. Separate identity studies from contextual imagery. Lack of a real mockup photograph is named on the affected preview and in README. A procedural gradient, abstract lines, generic rectangle or repeated photo crop cannot masquerade as a completed physical application.
5. Guideline output includes complete readable pages and actual source files. The overview/contact sheet does not count as those pages. Clear space/minimum size/contrast claims have actual checks or remain proposed/unverified; no invented certification or print profile is claimed.
6. Layout selection preserves board metadata/hash/namespaces/custom font/draft/ownership and old landscape dimensions. Update every family's hit targets and accessible canvas description so uploads/edits reach the displayed role. Long French/Arabic names, missing assets and cancelled exports remain recoverable.
7. Verification needs actual PNG renders for all seven families, 2×/3× exports, visual inspection at full size and narrow panes, legacy round-trip tests, zero idle animation loop and real per-family generation-context assertions. Broaden to full suite/build only after root source is stable. No release/install proof arises from this audit.

Audit handoff: root owns implementation, generation/runtime verification, source freeze and combined release. This document records the inspected sources and limits; no frontend/native tests were rerun against root's mid-edit board files.
