# Visual System Tokens, Geometry & Surface Craft

Apply **one** cohesive surface polarity system after locking the wireframe skeleton. Never mix competing palettes on the same viewport.

---

## 1. Curated Theme Systems (CSS Custom Properties)

### Preset A: Daylight Editorial Canvas
Crisp neutral paper canvas paired with pure white elevated cards and a single sharp signal accent.
```css
:root[data-theme="daylight-editorial"] {
  --bg-canvas: #F4F4F6;
  --bg-surface: #FFFFFF;
  --bg-subtle: #EAEAEF;
  --bg-contrast: #111215;

  --border-hairline: rgba(17, 18, 21, 0.09);
  --border-strong: rgba(17, 18, 21, 0.18);

  --ink-primary: #111215;
  --ink-secondary: #52525B;
  --ink-muted: #71717A;
  --ink-inverse: #FAFAFA;

  --accent: #FF4D1C; /* Alternative accents: #0284C7 Cobalt or #E11D48 Crimson */
  --accent-ink: #FFFFFF;
  --accent-soft: rgba(255, 77, 28, 0.10);
}
```

### Preset B: Obsidian Technical Cockpit
Deep matte carbon canvas with subtle top-edge specular highlights and crisp hairline separations.
```css
:root[data-theme="obsidian-cockpit"] {
  --bg-canvas: #090A0D;
  --bg-surface: #121318;
  --bg-subtle: #1A1C23;
  --bg-contrast: #F4F4F6;

  --border-hairline: rgba(255, 255, 255, 0.08);
  --border-strong: rgba(255, 255, 255, 0.16);
  --edge-specular: inset 0 1px 0 0 rgba(255, 255, 255, 0.08);

  --ink-primary: #F8FAFC;
  --ink-secondary: #A1A1AA;
  --ink-muted: #71717A;
  --ink-inverse: #090A0D;

  --accent: #FF5500; /* Alternative accents: #38BDF8 Sky or #10B981 Emerald */
  --accent-ink: #FFFFFF;
  --accent-soft: rgba(255, 85, 0, 0.14);
}
```

### Preset C: Warm Brand Contrast (Hospitality, Food, Lifestyle)
Warm cream canvas paired with rich espresso/crimson structural bands and butter-gold highlights.
```css
:root[data-theme="warm-contrast"] {
  --bg-canvas: #FBF8ED;
  --bg-surface: #FFFFFF;
  --bg-subtle: #F3EEDB;
  --bg-contrast: #8B1115; /* Or #3F160A Espresso */

  --border-hairline: rgba(139, 17, 21, 0.14);
  --border-strong: rgba(139, 17, 21, 0.35);

  --ink-primary: #1A120E;
  --ink-secondary: #5F5249;
  --ink-muted: #8C7B70;
  --ink-inverse: #FBF8ED;

  --accent: #8B1115;
  --accent-highlight: #FBE06B;
  --accent-ink: #FBF8ED;
}
```

### Preset D: Atmospheric Frosted Glass (Media & Device Control)
Translucent tinted glass panels layered cleanly over rich atmospheric backdrops.
```css
:root[data-theme="atmospheric-glass"] {
  --glass-bg: rgba(18, 20, 26, 0.68);
  --glass-bg-hover: rgba(28, 31, 40, 0.80);
  --glass-border: rgba(255, 255, 255, 0.14);
  --glass-blur: blur(20px) saturate(140%);
  --ink-primary: #FFFFFF;
  --ink-secondary: rgba(255, 255, 255, 0.76);
  --accent: #FFFFFF;
  --accent-ink: #0B0C0F;
}
```

---

## 2. Concentric Corner Radius Scale

Always maintain `R_outer = R_inner + padding` so nested boxes share identical visual curvature:

| Layer | Radius Token | Typical Use |
|---|---|---|
| Page Shell / Hero Frame | `28px` (`--r-shell`) | Main container framing hero or dashboard |
| Bento Card / Grid Tile | `20px` (`--r-card`) | Grid cards inside `8px` outer padding (`20 + 8 = 28`) |
| Inner Media / Inset Row | `12px–14px` (`--r-inner`) | Product thumbnails, nested panels inside `6–8px` card padding |
| Pills, Chips, Corner Actions | `9999px` (`--r-pill`) | Navigation pills, price badges, circular `↗` triggers |

---

## 3. Signature Structural Craft Patterns

### A. Inverted Corner Cutout Bay
Anchor logo plates, cart buttons, or spotlight cards cleanly into frame corners using the parent canvas color (`var(--bg-canvas)`) instead of letting detached boxes float arbitrarily over borders:
```css
.hero-shell {
  position: relative;
  border-radius: var(--r-shell);
  overflow: hidden;
  background: var(--bg-contrast);
}

.corner-notch-left {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 12px 20px 12px 16px;
  background: var(--bg-canvas);
  border-bottom-right-radius: 22px;
}

.corner-notch-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 12px 16px 12px 18px;
  background: var(--bg-canvas);
  border-bottom-left-radius: 22px;
}
```

### B. Precision Typographic Scale & Optical Tracking
```css
.type-display {
  font-size: clamp(2.5rem, 5vw, 5.25rem);
  font-weight: 700;
  letter-spacing: -0.025em;
  line-height: 0.94;
  text-wrap: balance;
}

.type-section {
  font-size: clamp(1.5rem, 2.5vw, 2.5rem);
  font-weight: 600;
  letter-spacing: -0.02em;
  line-height: 1.12;
}

.type-body {
  font-size: 0.9375rem; /* 15px */
  line-height: 1.55;
  max-width: 52ch;
  text-wrap: pretty;
}

.type-micro {
  font-size: 0.6875rem; /* 11px */
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.tabular {
  font-variant-numeric: tabular-nums;
}
```

### C. Kinetic Section Divider Strip & Oversized Statement Footer
- **Kinetic Marquee Strip:** Use a narrow horizontal band (`padding: 10px 0`) in a contrasting accent (`var(--accent-highlight)` or `var(--bg-contrast)`) between hero and story sections. Pause animation on hover and disable under `@media (prefers-reduced-motion: reduce)`.
- **Statement Footer Wordmark:** Anchor long-form pages with a giant full-width brand wordmark (`font-size: clamp(3.6rem, 16vw, 14.5rem); line-height: 0.88`) slightly clipped (`translate-y-[10%]`) along the bottom frame edge.
