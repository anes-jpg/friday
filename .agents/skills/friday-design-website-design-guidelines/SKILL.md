---
name: friday-design-website-design-guidelines
description: >-
  Friday Design: Website Design Guidelines — architect high-craft websites,
  landing pages, and responsive web applications grounded in wireframe-first
  spatial proportions, asymmetric bento grids, rhythmic light/dark section
  polarity, concentric and notched geometry, and restrained single-accent color
  systems synthesized from 188 wireframe-to-UI design carousels. Use whenever
  designing, styling, or overhauling a website, landing page, web dashboard, or
  responsive desktop-and-mobile layout.
---

# Friday Design: Website Design Guidelines

Build flagship websites and web applications that read like bespoke studio engineering—never generic template output. Every layout starts by locking structural geometry and visual hierarchy before applying surface color, photography, or motion.

> **Scope note:** Use these guidelines for websites, landing pages, marketing flows, and web applications. When modifying the native FRIDAY desktop operator shell inside the FRIDAY repository, root `AGENTS.md` and `DESIGN.md` remain the governing specification.

---

## Core Design Laws

1. **Wireframe Proportions Before Surface Skin:** Lock grid track ratios, focal anchors, and Desktop-to-Mobile collapse rules in neutral structural blocks before selecting palettes or imagery.
2. **Intentional Asymmetry Over Uniform Grids:** Break repetitive 3-card rows with weighted `5:7` or `8:4` hero splits, mixed-span bento tiles, and clear primary-vs-secondary visual anchors.
3. **Rhythmic Section Polarity:** Alternate section contrast down long pages (Deep Dark or Saturated Hero -> Crisp Light Editorial -> Kinetic Divider Strip -> Inverted Contrast Grid -> Light Utility Split -> Oversized Brand Statement Footer) so consecutive bands never blur together.
4. **Concentric & Notched Geometry:** Keep corner radii mathematically nested (`R_outer = R_inner + padding`, e.g., `28px` outer shell / `20px` panel / `14px` inner media / `9999px` pills). Use corner cutout bays to integrate top nav pills, action arrows, and spotlight cards directly into frame edges.
5. **Single-Chroma Restraint:** Dedicate 85–90% of pixels to neutral canvas, elevated surfaces, hairline borders, and crisp ink; reserve one high-chroma accent for primary CTAs, active tabs, and critical metrics.

---

## 5-Stage Website Build & Overhaul Pipeline

### Stage 1: Diagnose Weaknesses ("Before" Audit)
Before writing layout code, strip out common layout failures:
- Centered badge pill -> gradient buzzword H1 -> 2-line gray subtitle -> 3 identical rounded cards.
- Unbounded `100%` stacked white sections with no contrast shift or visual pacing.
- Heavy drop shadows nested inside drop shadows instead of `1px` hairlines and subtle luminance steps.
- Desktop bento grids that squash into unreadable slivers on `375px` mobile screens.

### Stage 2: Select a Structural Archetype
Route the screen to one of the **6 proven blueprints** in [references/layout-archetypes.md](./references/layout-archetypes.md):

| Archetype | Ideal Domain | Signature Structural Move |
|---|---|---|
| **1. Asymmetric Editorial Bento Hero** | Studios, architecture, SaaS heroes | `5:7` headline + notched visual frame + compact stat/sub-card shelf |
| **2. Modular Bento Workspace** | Web dashboards, smart controls, consoles | `56px` left icon rail + floating pill nav + heterogeneous 12-col bento grid |
| **3. Media & Showcase Deck** | Streaming hubs, galleries, audio players | Left queue rail or fanned card stack + scrimmed hero spotlight + 4-up shelf |
| **4. Long-Form Multi-Band Page** | Restaurants, commerce, product launches | 6-band light/dark polarity cadence + marquee divider + giant footer wordmark |
| **5. Telemetry & Technical Console** | IoT, energy, pipelines, analytics | `#090A0D` canvas + `1px` grid lines + arc/bar gauges + single signal accent |
| **6. Atmospheric Mobile Flow** | Mobile web, product detail, quick control | Full-bleed context photo + rounded bottom sheet (`28px`) + thumb-zone pill CTA |

### Stage 3: Lock Dual-Viewport Wireframe Skeletons
Define Desktop (`>= 1024px`) and Mobile (`375px`) tracks simultaneously:
- Use `grid-template-columns: repeat(12, minmax(0, 1fr))` on desktop with `min-width: 0` on every flex/grid child so long strings or counters never trigger horizontal overflow.
- Define explicit mobile collapse rules: slim side rails convert to bottom floating bars; multi-card shelves stack cleanly or turn into horizontal snap strips (`scroll-snap-type: x mandatory`).

### Stage 4: Apply Polarity Tokens, Typography & Tactile Craft
Load a complete palette and typography scale from [references/visual-system-tokens.md](./references/visual-system-tokens.md):
- **Typography:** Pair tight condensed/geometric display headings (`clamp()`, `letter-spacing: -0.02em` to `-0.035em`, `line-height: 0.94–1.08`, `text-wrap: balance`) with `14–16px` body copy (`max-width: 55ch`, `text-wrap: pretty`) and `font-variant-numeric: tabular-nums` on every counter, price, metric, and timestamp.
- **Photography Protection:** Always add a directional dark gradient scrim (`linear-gradient(to top, rgba(0,0,0,0.75), transparent)`) beneath foreground text over photography.
- **Tactile Controls:** Use pill tab switchers with crisp active indicators, circular `↗` action triggers inside corner bays, compact kinetic ticker strips between bands, and oversized cropped wordmarks anchored in the footer.

### Stage 5: Pre-Ship Quality Gate
Run the complete visual, responsive, and accessibility audit in [references/anti-slop-and-checklist.md](./references/anti-slop-and-checklist.md) across `375px`, `768px`, `1024px`, and `1440px` viewports before considering any website complete.

---

## Reference Map (Load On Demand)

- [references/layout-archetypes.md](./references/layout-archetypes.md) — CSS Grid blueprints, Desktop-to-Mobile collapse rules, and the Before -> After overhaul matrix.
- [references/visual-system-tokens.md](./references/visual-system-tokens.md) — Complete CSS custom property presets, section polarity cadence, concentric radius math, corner cutout CSS, and typographic rules.
- [references/anti-slop-and-checklist.md](./references/anti-slop-and-checklist.md) — Anti-slop ban list and pre-delivery responsive/accessibility audit checklist.
- [references/visual-evidence-catalog.md](./references/visual-evidence-catalog.md) — Curated map into the **188 bundled reference carousels (`779` images)** under `resources/reference-carousels/`.
- [scripts/find_reference.py](./scripts/find_reference.py) — Portable lookup script (`py scripts/find_reference.py --archetype hero` or `--post 171`) to inspect exact bundled wireframe/UI slides.
