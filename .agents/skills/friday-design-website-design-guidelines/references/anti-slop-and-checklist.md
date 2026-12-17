# Anti-Slop Ban List & Pre-Ship Verification Gate

Enforce every rule below before declaring any website build or UI overhaul complete.

---

## 1. Strict Anti-Slop Ban List

Never ship any of these generic AI patterns unless explicitly requested:
1. **Cookie-Cutter Centered Hero Stack:** Centered pill badge -> centered H1 with gradient-clipped buzzword -> centered 2-line gray subtitle -> two centered buttons -> 3 identical rounded cards below.
2. **Default Indigo/Purple Neon Glow:** Never default to `#6366F1` / `#7C3AED` blurred background orbs or multi-stop rainbow gradient buttons.
3. **Double-Shadow Card Soup:** Never nest bordered cards with `box-shadow` inside other shadowed cards. Use `1px` hairlines and subtle 2–3% surface steps.
4. **Icon-In-Square Spam:** Do not cap every feature card with a generic icon inside a `40x40px` tinted square. Let real photography, live controls, numeric badges (`01`, `02`), or clean typography lead.
5. **Fake Filler & Placeholder Metrics:** Never invent fake company logos, `+124% YoY` decorative badges, or broken image URLs. Every asset must load with `naturalWidth > 0`.
6. **Raw Inline Style Sprawl:** Express layout, spacing, and color via semantic CSS variables or Tailwind tokens rather than scattered `style={{ ... }}` attributes.

---

## 2. Pre-Ship Verification Checklist

### Visual & Structural Integrity
- [ ] **Clear Above-the-Fold Anchor:** Exactly one unmistakable focal point on both `1440px` desktop and `375px` mobile.
- [ ] **Polarity & Scrim Contrast:** All body and secondary labels meet `>= 4.5:1` contrast (`>= 3:1` for large display headings); photography supporting text has a directional scrim.
- [ ] **Concentric Geometry:** Shell, card, and inner control radii match `R_outer = R_inner + padding`.
- [ ] **Numeric Stability:** Every counter, price, stat badge, and timestamp uses `font-variant-numeric: tabular-nums`.

### Responsive & Interactive Completeness
- [ ] **Zero Horizontal Overflow:** Verified `document.documentElement.scrollWidth <= window.innerWidth` at `375px`, `768px`, `1024px`, and `1440px`.
- [ ] **Interactive States Covered:** Hover, `:focus-visible` (`2px` visible ring), `:active`, `:disabled`, loading skeleton, empty state, and error fallback are implemented.
- [ ] **Keyboard Operability:** All tabs, drawers, carousels, steppers, and map pins work cleanly via `Tab`, `Enter`, `Space`, and `Escape`.
- [ ] **Motion Respect:** `@media (prefers-reduced-motion: reduce)` disables marquee loops and reduces spring motion safely.
- [ ] **Zero Runtime / Asset Errors:** Clean console output (`0` errors) and every `<img>` renders (`complete === true && naturalWidth > 0`).
