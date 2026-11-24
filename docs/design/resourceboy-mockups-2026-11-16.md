# Resource Boy mockup research — 16 November 2026

The user rejected the earlier mockups and supplied Resource Boy. This research supplies actual creator-made PSD templates and a usable path for finished brand applications. FRIDAY's existing Frosted Shell remains the editor design; the templates supply the photographed/rendered material scenes.

## Catalog searches and reference lock

- Watermelon search `brand identity mockup photographic business card stationery mockup gallery` returned Card 15 (joined image gallery), Activities Card, Budget Card, Card 1 and Card 10. These are UI components, not photographic mockup templates.
- 21st search `brand identity mockup business card stationery` returned Color Palette (7806), MetallicBusinessCard (8723) and Giant Wordmark Footer (35508). The procedural metallic card does not satisfy the request for actual mockup assets. No paid component retrieval was needed.
- Refero style search `branding portfolio mockup stationery photography` returned `NO_SUBSCRIPTION`. The installed Refero methodology was read; direct research uses the user's supplied Resource Boy reference and actual creator pages.
- The primary asset direction is the boxed-card source: believable paper edges, correctly mapped faces and directional shadows. The other templates extend this to complete stationery, packaging and outdoor signage. Do not approximate these with a logo floating over a stock photo.

## Individually verified sources

| FRIDAY entry | Resource Boy page | Original creator page | Verified format and use |
| --- | --- | --- | --- |
| Business cards on podiums | [Boxed Business Card](https://resourceboy.com/mockups/boxed-business-card-mockup/) | [Mockups Design](https://mockups-design.com/boxed-business-card-mockup/) | Five PSD files, 3.5 × 2 inch cards, smart-object edits, multiple faces/angles. Best first choice for a brand presentation. |
| Complete stationery scene | [Six Stationery Corporate Identity Mockups](https://resourceboy.com/mockups/six-stationery-corporate-identity-mockups-from-different-angles/) | [Free corporate identity mockup](https://mockups-design.com/free-corporate-identity-mockup/) | The **creator confirms three PSD files**, two perspective and one top view; the top-view objects can be moved/hidden. Resource Boy's six-in-title is not the file count. |
| Cube packaging | [Cube Shaped Single Box](https://resourceboy.com/mockups/cube-shaped-single-box-mockup/) | [Mockups Design](https://mockups-design.com/cube-shaped-single-box-mockup/) | Four PSD files, front/top/side editable, square faces, board texture and adjustable shadows/floor. Exact artwork pixels must come from the chosen smart object. |
| Roadside billboard | [Roadside Nature Billboard](https://resourceboy.com/mockups/roadside-nature-billboard-mockup/) | [Mockups Design](https://mockups-design.com/roadside-nature-billboard-mockup/) | Three PSD files, wide horizontal panel, straight-on and two perspective views, existing foliage and light. No verified physical/pixel panel size on the page. |

An additional [Business Cards Stationery Mockup](https://resourceboy.com/mockups/business-cards-stationery-mockup/) links to Pixelbuddha. It was not selected because the four entries above have consistent, independently inspected creator terms and provide the needed categories.

## Rights and integration decision

[Resource Boy's license](https://resourceboy.com/license/) applies only to its own Exclusive products, identified by both the badge and Resource Boy creator credit. It permits client outputs and customization but forbids redistributing originals/modified source assets in bundles or repositories. Third-party products follow their creator's terms.

The four selected products are by Mockups Design. Its [license](https://mockups-design.com/license/) permits any commercial/client purpose and explicitly permits distributing a **flattened output after replacing the sample design with one's own**. It prohibits distributing editable/open-format mockup files (PSD/TIF) and stock/microstock redistribution. Attribution is not required, but FRIDAY keeps clear creator/source attribution.

Therefore the shipped catalog contains source-page links and instructions, not preview bytes or third-party PSDs. Download originals from the creator for local editing, place original brand artwork in smart objects, and import the finished flattened PNG/JPEG back into the board. An artwork handoff ZIP may include the user's artwork and source links, but not the creator's template or font files.

The creator's **optional online editor is not entirely free**: the observed free tier exports at 1000px with a watermark; full resolution/no watermark requires paid access. The PSD files are advertised as free. This distinction is included in the catalog instructions. No purchase, sign-in, uploaded private artwork, or watermark removal occurred.

## Download evidence

The first direct browser download reached a `Download started` page but timed out without returning a file. A bare direct request produced an access-denied HTML page because the creator's flow is session/referrer dependent. A subsequent ordinary HTTP session navigated the actual creator detail page, followed its displayed download link, and followed the displayed manual-download link with the session and referring page. This completed normally; no hidden/private endpoint, payment control or security warning was bypassed.

- Archive: `scratch/resourceboy-research-2026-11-16/boxed-business-cards-official.zip`
- Bytes: **222,561,700**
- SHA-256: **2ba19ccda3083d5519a3def1849e8f36907dc74b97dbfc7b4afc468d5ac88e28**
- `zipfile.is_zipfile`: true; `ZipFile.testzip()`: no CRC failure.
- Contents: five PSD files (~79–81MB each), five matching JPEG previews, `license.pdf`.
- Only `Business_Card_Mockup_1.psd` (80,245,664 bytes), its JPEG and the license PDF were extracted, to conserve disk. The archive is local research material and must not be included in a shipped application or handoff source bundle.
- Early files named `boxed-business-cards.zip` and the first partial `boxed-business-cards-official.zip` were HTML errors; the latter was replaced by the verified real archive. Do not treat the former as a usable ZIP.

The browser editor successfully displayed the real five-scene kit but controls inside its iframe reported stale targets. A direct visit to the observed embed URL redirected to the creator detail page. This is a tool/embedded-editor limitation, not evidence of an app-integrated PSD editor. A finished custom-artwork sample is still a separate verification step.

## Decision ledger

| Decision | Source | Reason |
| --- | --- | --- |
| Real template workflow first | User rejection + Resource Boy reference | Source-made smart-object scenes preserve real material/shadow detail. |
| Keep quick photo compositions separate | Existing FRIDAY behavior | They remain useful but should not be presented as equivalent to PSD mockups. |
| Four source-linked entries, no bundled previews | Creator terms + verified asset pages | Supports genuine templates without redistributing source materials. |
| Preserve complete artwork instead of stretching a logo | Creator smart-object design surfaces | A card, carton and billboard need different aspect ratios and information hierarchy. |
| Import flattened result | Creator license + FRIDAY board asset storage | The board receives a finished presentation image, with existing project ownership and persistence. |
| Disclose online-editor free limits | Observed editor UI | Avoid implying watermark-free full-size output is free. |

The source catalog is `src/lib/brand-mockup-sources.ts`. Root owns the FRIDAY workflow, export/import checks and final visual verification.
