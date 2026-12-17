# Structural Layout Archetypes & Wireframe Blueprints

Lock structural proportions in neutral grayscale blocks before adding color or photography. Every archetype specifies both desktop grid geometry and mobile collapse behavior.

---

## 1. Asymmetric Editorial Bento Hero
**Best for:** Architecture/interior studios, SaaS flagships, creative agencies, portfolio sites.

```text
+---------------------------------------------------------------+
| [Brand]           ( Pill Navigation )           [Primary CTA] |
+-----------------------------+---------------------------------+
|  DISPLAY HEADLINE           |                                 |
|  Tight -0.03em tracking     |   HERO MEDIA FRAME              |
|                             |   [thumb][thumb][thumb]         |
|  Concise 2-line subcopy     |                 [Corner Bay ->] |
|  [CTA Pill]   [250+] [15+]  +----------------+----------------+
|                             | Sub-Card A     | Sub-Card B     |
+-----------------------------+----------------+----------------+
```

- **Desktop (`>= 1024px`):** `grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); gap: 16px;`
  - Left column: upper micro-pill badge + `clamp(2.5rem, 4.4vw, 4.25rem)` headline + 2-line max description (`max-width: 44ch`) + action pill + 2–3 compact `tabular-nums` metrics.
  - Right column: framed hero visual (`aspect-ratio: 16/11` or `4/3`) with optional floating thumbnail cluster or bottom-right corner bay, seated above a 2-up or 3-up micro-card row (`gap: 12px`).
- **Mobile (`< 768px`):** Stack headline -> primary CTA -> framed hero visual -> 2-column compact metric grid -> horizontal snap strip (`grid-auto-flow: column; grid-auto-columns: 78%`) for sub-cards.

---

## 2. Modular Bento Workspace
**Best for:** SaaS web apps, smart-home controllers, creator studios, interactive dashboards.

```text
+----+----------------------------------------------------------+
|    |  ( Pill Tab 1 | Pill Tab 2 | Pill Tab 3 )      [Action]  |
| R  +------------------------------+---------------------------+
| A  |                              |  Context Panel / Toggles  |
| I  |   PRIMARY HERO VIEWPORT      |  [ Toggle ]   [ Toggle ]  |
| L  |   (Canvas / Preview)         +---------------------------+
|    |                              |  Secondary Chart / Wheel  |
| 56 +--------------+---------------+---------------------------+
| px | Tile 1 (4c)  | Tile 2 (4c)   | Tile 3 (4c)               |
+----+--------------+---------------+---------------------------+
```

- **Desktop:** Outer shell `grid-template-columns: 56px minmax(0, 1fr); gap: 12px;`. Main canvas uses a `12-column` grid (`gap: 12px`) with a top pill bar (`height: 44px; border-radius: 9999px`), dominant `col-span-8` primary viewport, `col-span-4` right-hand control stack, and `3 x col-span-4` bottom modules.
- **Mobile:** Left `56px` rail converts into a pinned bottom floating dock; top pill bar scrolls horizontally cleanly without visible scrollbars; tiles stack `1fr` in priority order (Primary Viewport -> Quick Controls -> Secondary Telemetry).

---

## 3. Media & Showcase Deck Shell
**Best for:** Streaming platforms, audio libraries, editorial lookbooks, digital catalogs.

```text
+---------------------------------------------------------------+
|  [Search / Filter Pill]       ( Categories )        [Profile] |
+-------------------+-------------------------------------------+
|  Queue / Trending |                                           |
|  [item]           |   FEATURE SPOTLIGHT HERO                  |
|  [item]           |   Full-bleed art + bottom-left dark scrim |
|  [item]           |   Title + [ Play / Open ] [ Save ]        |
+-------------------+-------------------------------------------+
|  Continue List    |   4-UP DISCOVERY SHELF                    |
|  [row] [row]      |   [Card 1] [Card 2] [Card 3] [Card 4]     |
+-------------------+-------------------------------------------+
```

- **Rules:**
  - Left column (`240px–280px`) holds a dense vertical list or 3 tilted overlapping cards in an interactive stack.
  - Spotlight hero MUST include a bottom-left directional scrim (`linear-gradient(25deg, rgba(9,10,13,0.92) 0%, rgba(9,10,13,0.35) 55%, transparent 100%)`) to guarantee `>= 4.5:1` text contrast over photography.
  - Bottom shelf cards maintain strict aspect-ratio parity (`3/4` for vertical posters, `1/1` for square covers).

---

## 4. Long-Form Multi-Band Conversion Website
**Best for:** Restaurants, retail brands, hospitality, SaaS marketing sites, product launches.

Compose pages as **6 distinct alternating polarity bands**:
1. **Band 1 — Saturated / Dark Notched Hero:** Oversized condensed uppercase display headline + centerpiece product/brand image + corner-bay nav + floating callout card.
2. **Band 2 — Light Editorial Intro:** Warm cream or crisp white surface with asymmetric or flanked micro-thumbnails, concise brand statement, and primary story pill CTA.
3. **Band 3 — Full-Bleed Kinetic Ticker Divider:** Narrow high-contrast horizontal marquee (`height: 38px`, `11px` uppercase `0.1em` tracking) separating brand story from catalog.
4. **Band 4 — Numbered Showcase Grid / Carousel:** `01`, `02`, `03`, `04` indexed cards (`tabular-nums`) paired with category filter pills, ingredient/spec breakdowns, and interactive quantity/action controls.
5. **Band 5 — Social Proof + Split Location / FAQ Band:** Photo-split testimonial cards (`7:5` text-to-photo card grid) followed by a `6:6` interactive street map / FAQ split.
6. **Band 6 — Statement Brand Footer:** Clean 3-column navigation + signup input + live status strip seated above a full-bleed oversized cropped brand wordmark (`clamp(3.6rem, 16vw, 14.5rem)`).

---

## 5. Telemetry & Technical Console
**Best for:** EV/battery systems, network monitors, IoT devices, infrastructure dashboards.

- **Layout:** Dense `12-column` grid (`gap: 10px`) on an obsidian `#090A0D` ground with `1px solid rgba(255,255,255,0.09)` hairlines and zero blurred outer shadows.
- **Data Anchors:** Directed SVG flow diagrams (`1.5px` strokes), radial arc meters (`tabular-nums` percentage readout), and vertical equalizer bar charts.
- **Color Budget:** 90%+ monochrome obsidian/slate neutrals with **exactly one** sharp signal accent (`#FF4D1C` international orange or `#38BDF8` sky cyan) highlighting live energy/data flow.

---

## 6. Atmospheric Mobile Flow & Product Detail
**Best for:** Mobile web apps, ordering flows, smart-device companion screens.

- **Vertical Ergonomics:**
  - Top 15%: Translucent minimal bar (`Back`, `Screen Title`, `Bag / Action`).
  - Middle 45%: Full-bleed atmospheric photograph or studio product shot.
  - Bottom 40% (Thumb Zone): Elevated rounded control sheet (`border-radius: 28px 28px 0 0`) containing pill category selectors, inline `- 01 +` numeric stepper, concise 2-line summary, and full-width primary pill CTA.

---

## Before -> After Overhaul Matrix

| Weak "Before" Pattern | Root Structural Failure | Friday Overhaul Fix |
|---|---|---|
| Centered H1 + gray subtitle + 3 identical cards | Flat hierarchy; zero focal dominance | Switch to Archetype 1 (`5:7` split) or promote Card 1 to `col-span-8` hero status |
| Repeating pure white sections end-to-end | Scroll monotony; weak section separation | Enforce Band Polarity Alternation (Saturated Hero -> Cream Story -> Ticker -> Dark Proof -> Statement Footer) |
| Floating white text over bright imagery | Unreadable `< 3:1` contrast | Add directional dark gradient scrim (`>= 70%` stop at text edge) or recessed notched badge |
| Desktop multi-column grid shrunk onto mobile | Horizontal scrollbars and clipped text | Pair rails -> bottom dock pills; convert 3–4 column shelves to `1fr` stacks or snap carousels |
| Heavy blurry shadows inside nested cards | Muddy depth and visual noise | Replace drop shadows with `1px` hairline borders and 2–3% surface luminance deltas |
| Unaligned counters and shifting KPI widths | Numeric jitter during updates | Apply `font-variant-numeric: tabular-nums` and cap type scale to 4 distinct tiers |
