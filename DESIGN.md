# FRIDAY Design System — Frosted Shell

**Revision:** 12 November 2026. **Status:** active visual specification; shell implementation pending.

**21 November interaction accent update:** the user requested a stronger signature purple. Preserve the existing violet token for activity and restore bounded purple accents to selected navigation, selected map entities, adjustable controls and keyboard focus. Keep decorative chrome neutral. Compact Music uses one readable frosted plate with a restrained artwork wash; horizontal overflow fades must not cast dark bands across it.

The user approved the compact frosted Music widget, then supplied six references and explicitly requested a new design document that overrides existing visual features. This specification replaces Atmospheric Halftone OS as FRIDAY's visual direction. It applies to the desktop shell, navigation, chat, widgets, project workspaces, settings and reviewed work.

The product remains a Windows voice-first desktop operator. Its execution, confirmation, undo, local speech, provider configuration, request ownership and latency contracts remain governed by [AGENTS.md](AGENTS.md). Updating this document changes requirements; it does not mean that the application has already been restyled or rebuilt.

The exact previous working document, including its uncommitted changes and implementation kit, is preserved in the [historical archive](docs/design/archive/DESIGN-atmospheric-halftone-before-frosted-2026-11-12.md). That archive is historical evidence, not implementation guidance for the new design.

## 1. The visual direction

FRIDAY becomes a set of precise instruments suspended in tinted, frosted glass. A cool atmospheric field and occasional warm light give the desktop depth. Soft corners and luminous edges define the shell; sharp typography and dependable controls define the work.

Smoked glass is the primary material. The clear and heavily blurred examples in the first reference establish the range, while its balanced “Frosted” panel establishes the target. Color should appear to travel through the material from the background or actual media. It should not look like a collection of unrelated colored cards.

The activity reference supplies the main composition: one wide instrument with smaller grouped cards, rounded corners, quiet labels and dotted numerical displays. The booking/profile references supply image-to-panel continuity, inset media, thin separators and high-contrast primary actions. The amber references supply localized warm light and clearer data emphasis.

**The memorable move:** translucent instruments over an atmospheric scene, with dotted measurements and crisp, contrasting controls.

## 2. What this revision overrides

| Previous rule or feature | New requirement | Retained boundary |
| --- | --- | --- |
| Mandatory monochrome shell and 90% neutral screen budget | Tinted glass and defined cyan, amber and coral atmosphere are part of the identity | Text and controls retain reliable contrast |
| Black instrument rail and solid dark/bone canvas | Smoked or milky glass navigation/header over one continuous atmospheric field | One primary navigation rail, stable routes and native controls |
| Frost limited to Music | Shared glass material across shell and appropriate panels | Dense content receives a readable inner plate |
| Gradients limited to Orb, composer aura and logo | Static atmospheric washes, glass edge light, media tint and bounded chart fills are permitted | Violet remains an activity signal; no animated decorative gradients |
| Fixed 16px containers and 8px controls | A coherent hierarchy of 32/24/16px containers, 12/8px controls and purposeful pills/circles | 8px layout rhythm and usable hit targets |
| Halftone as the dominant surface identity | Dotted typography/instrumentation remains; halftone becomes an optional, restrained secondary texture | No dots behind dense reading surfaces or idle rendering loops |
| Large poster typography as the default opening treatment | Softer Manrope hierarchy with compact instruments and clear workspace headings | Existing bundled fonts and the exact supplied logo |

The fixed black rail, neutral-only atmosphere, blanket decorative-gradient prohibition and Music-only glass exception are superseded. This is permission to adopt this design direction, not permission to remove useful tools, change workflows, fabricate data or install dependencies without an ADR.

## 3. Reference lock

The supplied images are design evidence. Their health measurements, booking/payment controls, personal identity, verification badges and scores are not requirements for new FRIDAY functionality.

| Reference | Assigned role | Adapt | Do not copy |
| --- | --- | --- | --- |
| [Frosted / Clear / Blur](docs/design/references/2026-11-12-frosted/frosted-materials.jpg) | Primary material | Balanced haze, soft depth, translucent tint and a thin illuminated rim | Literal refraction, pointer-following lens effects or the illustrated background as a shipped asset |
| [Activity instruments](docs/design/references/2026-11-12-frosted/activity-instruments.jpg) | Primary composition | Wide leading card, grouped compact instruments, Doto-like numbers and readable labels | Health values or lime markers as FRIDAY activity colors |
| [Retreat booking](docs/design/references/2026-11-12-frosted/retreat-booking.jpg) | Layering and hierarchy | Inset image, quiet separators, grouped details and a contrasting primary action | Booking/payment behavior, tall phone proportions or faded small text |
| [Profile comparison](docs/design/references/2026-11-12-frosted/profile-comparison.jpg) | Media continuity | A sharp image blending into a tinted information body, strong action contrast | The person, profile claims, follower counts or green badge |
| [Warm booking widgets](docs/design/references/2026-11-12-frosted/warm-booking-widgets.jpg) | Warm accent and data treatment | Rounded instrument groups, amber/coral light and a clear chart focal point | Oversized glowing controls, invented chart data or glow around every card |
| [Amber energy card](docs/design/references/2026-11-12-frosted/amber-energy-card.jpg) | Local color field | A coherent warm atmosphere, short labels and a strong numerical hierarchy | An energy score, health tracking or an orange coating on every screen |

Use the Frosted / Clear / Blur material comparison and Activity instruments as the foundation. Borrow specific hierarchy and lighting decisions from the others. Keep the distinction between cool atmosphere, warm light and semantic status; do not average the references into generic pastel glass.

The original reference bytes and filenames are preserved in the [reference manifest](docs/design/references/2026-11-12-frosted/manifest.json). They remain review material. Any background or portrait shipped in the app must be deliberately selected for that role; a reference is not an automatic wallpaper or user avatar.

## 4. Material system

Use one shared atmosphere beneath the shell. Panels should sample that same world rather than each introducing a separate background scene.

| Layer | Treatment | Purpose |
| --- | --- | --- |
| Atmosphere | Static image or softly blended slate/cyan field, with a bounded amber/coral light source | Establish depth and color without distracting from work |
| Glass host | Smoked or milky translucent fill, static backdrop blur and restrained saturation | Separate the instrument from its surroundings |
| Surface scrim | Theme-aware fill above the sampled background | Protect readability from bright/dark or busy imagery |
| Edge | One thin rim, brighter near the light source, plus a subtle inset highlight | Make the panel boundary visible |
| Content | Sharp, unblurred text, icons, media and controls | Make the operator dependable |

Start with 20px backdrop blur for compact widgets, 24px for panels and 32px for large shell hosts. These are visual starting points, not performance guarantees. Avoid multiple overlapping backdrop filters. Reuse the native Mica/acrylic setup where available; CSS surfaces must still work with a solid fallback.

Use at most two translucent levels in a composition: shell and a local panel/overlay. Nested code, forms and dense result tables use content plates. Never blur the foreground, animate blur strength or use backdrop transparency as the only separation between actionable controls.

### Material roles

| Role | Material |
| --- | --- |
| Rail, header, floating widget | Shared smoked/milky glass; quiet edge light |
| Dashboard instrument or summary | Tinted glass with readable content scrim |
| Chat conversation | Calm content plane; glass primarily on framing and controls |
| Source editor, terminal, diff, long table | High-opacity or solid content plate inside the glass frame |
| Palette, menu, dialog, confirmation | Higher-opacity glass with strong separation from underlying work |
| Actual album/product/media card | Sharp media with a restrained static tint derived from that same media |

Clear glass is appropriate for a small framing element with little text. Heavy blur may separate an overlay from busy content beneath it; a scrim still determines readability. Balanced frost is the everyday default.

Prominent dark dashboard cards retain the restrained depth shadow `0 20px 40px -15px rgba(0,0,0,0.6)`. Light-theme cards use the same geometry with lower opacity when needed. Smaller widgets and nested content do not each need a separate glow or deep shadow.

## 5. Color and token contract

Production styles continue to consume semantic tokens in `src/styles/theme.css`. The tables below declare the new targets. They are specification values, not a claim that those tokens have already been implemented.

Existing `--canvas`, `--surface`, `--surface-raised`, `--ink`, `--muted` and `--line` are consumed through `hsl(var(...))` in current code. `--line` already includes its alpha after a slash; the other listed tokens contain HSL channels. When migrating, translate these target colors into that existing representation or migrate all consumers deliberately. Do not paste a hex value into an HSL-channel token or apply alpha twice.

| Existing semantic role | Dark target | Light target | Use |
| --- | --- | --- | --- |
| `--canvas` | `#101C23` | `#DEE8E8` | Fallback atmospheric world |
| `--surface` | `#192127` | `#F1F5F3` | Readable base beneath frost |
| `--surface-raised` | `#283138` | `#F7F8F4` | Menus, input plates and elevated content |
| `--ink` | `#F4F6F2` | `#172126` | Primary text and neutral action contrast |
| `--muted` | `#BAC4C7` | `#49585E` | Secondary text; still checked against the composite |
| `--line` | Light neutral at 18% opacity | Dark slate at 16% opacity | Separators, distinct from the decorative edge |
| `--color-acid` | `oklch(68.5% 0.205 285.5)` | Same existing value | Activity, selected navigation/map entities, adjustable controls and keyboard focus (21 November user update) |

| New material role, declared for implementation | Starting value | Constraint |
| --- | --- | --- |
| `--glass-fill` | Dark `rgb(25 33 39 / .68)`; light `rgb(247 248 244 / .76)` | Increase opacity until actual composite contrast passes |
| `--glass-scrim` | Theme surface at 35–55% opacity | Apply above the atmosphere/media layer, below foreground content |
| `--glass-edge` | Dark white at 22%; light white at 72% | Decorative rim, never the only control boundary |
| `--glass-highlight` | White at 8–14% | Static inset edge or broad reflection; no shimmer loop |
| `--atmosphere-cool` | `#79AEBF` | Background atmosphere; no connected/success meaning |
| `--atmosphere-warm` | `#D5A16C` | Local amber illumination; no approval meaning |
| `--atmosphere-coral` | `#CC806F` | Restrained warm media/category light; no error meaning |
| `--content-plate` | Dark `#172126`; light `#F4F6F2` | Dense reading/editing and transparency fallback |

### Color roles are distinct

- Signature purple identifies actual FRIDAY activity and bounded selected interaction states: navigation, map entities, adjustable controls and keyboard focus (21 November user update). Static decorative glass edges remain neutral.
- Cyan, amber and coral may color the atmosphere and identified service/category surfaces. They do not imply connection, execution, safety or completion.
- Amber confirmation and coral/red failure treatments require explicit labels, recognizable structure and icons. A warm background is never a risk indicator.
- Completion remains readable neutral text/checkmarks unless the user requests a separate semantic change. Do not copy the green badge or lime indicators from the references into activity styling.
- Real media and the exact supplied logo retain their original colors. Their palette does not authorize unrelated decorative violet in shell chrome.

Static gradients are allowed for atmospheric washes, glass reflection, bounded media tint and restrained chart area fills. Keep one leading hue and one light source per composition. Avoid gradient text, multicolor CTA buttons and independent rainbow surfaces.

## 6. Geometry and density

| Role | Target |
| --- | --- |
| Layout rhythm | 8px; 4px allowed for optical alignment or tightly grouped controls |
| Shell corners | 32px |
| Standard panel | 24px |
| Nested content plate, compact widget, inset media | 16px |
| Standard control | 12px |
| Compact control | 8px |
| State chip / grouped selector | Pill when the role benefits from it |
| Isolated icon action | Circle allowed; preserve a clear label and boundary |
| Normal spacing | 8 / 16 / 24 / 32 / 48px |
| Normal panel padding | 16 or 24px; compact widget padding 8px |
| Normal desktop control target | At least 36px; preserve existing larger targets |
| Verified compact Music transport | 24px minimum, with distinct boundaries and accessible labels |
| Touch-oriented target | At least 44px |

Keep the current compact Music proportions: 264×64px inline, up to 296×64px for the drawer card, 40px cover and 24px transport targets. A larger radius or softer surface is not a reason to enlarge the widget again.

Start navigation/header sizing from the existing working layout. A 64px header is a starting target, with additional rows or bounded shelf scrolling when needed. Preserve native minimize/maximize/close and exit controls outside clipped tool rails. Do not imitate phone-sized cards inside a crowded Windows header.

Pane widths matter independently of window width. Continue using existing container-query boundaries for chat, workspace routes and project panes. At narrow sizes, reduce columns, reveal overflow controls and preserve the active reading/editing surface; do not hide essential actions permanently.

## 7. Typography, instrumentation and iconography

Keep locally bundled Manrope for interface/body text. Use locally bundled Doto for selected measured values and compact instrumentation. Keep Cascadia Mono/Consolas for code, logs and precise timestamps. Archivo Black becomes an occasional display asset rather than the default workspace voice. Preserve the exact supplied FRIDAY logo.

| Role | Size / line height | Weight |
| --- | --- | --- |
| Opening/page title | 28 / 34px | 600 |
| Section title | 18 / 24px | 600 |
| Card title | 14 / 20px | 600 |
| Body | 14 / 21px | 400–500 |
| Control label | 12 / 16px | 500–600 |
| Supporting label | 11 / 16px | 500 |
| Large measured value | 32 / 36px, Doto or tabular Manrope | Appropriate to the bundled font |
| Compact Music labels | Existing verified 11px title / 10px artist | Preserve its specialized compact hierarchy |

Use sentence case and precise labels. Dotted numbers may show actual timer, duration or system measurements; captions and units remain sharp regular text. Avoid turning every label into uppercase monospace. Do not add remote font loading.

Continue using the existing icon set and shared primitives. Match optical weight, use 16–20px ordinary icons, and reserve 24px icons for larger actions. A circular chart arrow or plus button is a geometry reference, not a reason to make every action a floating orb.

## 8. Surface-by-surface direction

### Shell and navigation

Replace the rigid black rail/header requirement with quieter tinted glass. Keep one primary rail, existing navigation names/order, window modes and saved workspace layouts. The selected item uses a readable content plate with a bounded purple tint, rim and rail indicator (21 November user update). Activity continues to use explicit working/listening states.

Use one static atmospheric field beneath the shell. Soft cyan/slate is the main direction; amber/coral light can appear in a bounded area or actual media. Inspect existing bundled atmosphere assets before reuse. The six supplied images remain reference material, not automatically installed backgrounds.

### Chat and composer

Keep the conversation as the dominant object. Use glass for the shell, composer frame, source cards and compact work status, with a calm high-opacity reading plane for message text. Avoid a new blurred box around every paragraph.

Preserve the current composer controls, durable drafts, sources, attachments, submit/stop behavior and conversation navigation. The approved composer aura remains active only while focused/listening/working and follows its existing pause/reduced-motion rules. It may harmonize with the new material without becoming a permanently animated background.

Code, Markdown source, generated UI source and research receipts remain sharp, selectable and readable. Unsupported generated UI and failed research keep their honest source/error treatment.

### Heard → Plan → Doing → Result

Present each spoken turn as a clear sequence of instruments:

1. **Heard:** live editable transcript on a reliable reading plate.
2. **Plan:** steps with explicit risk dots/labels and the existing review requirements.
3. **Doing:** current step, elapsed time and restrained violet activity.
4. **Result:** actual change summary, evidence and undo when supported.

Glass may frame the sequence; it must not obscure a preview, imply completion early or collapse a required confirmation into a decorative status card.

### Widgets and measured data

Use the activity image's wide leading card plus compact supporting instruments when real data warrants that hierarchy. Music remains the verified compact design. Timers, widgets and existing work summaries keep their current controls and source ownership.

Every value needs a real source, units and a truthful missing/stale state. Use a dash or explanation when unavailable. The health/energy/booking values in the references must never become invented FRIDAY metrics.

### Charts

Adapt the warm booking image's thin grid, clear focal marker and short period labels. Use an amber/coral/cyan series only when its series role is stated. A bounded translucent area fill is allowed. Labels, axes, selected data and legends remain readable without color or glow. Do not smooth, fabricate or exaggerate actual measurements for aesthetics.

### Projects, services, connectors and media cards

Use the booking/profile images' hierarchy: deliberate inset media, grouped factual details, quiet separators and one clear primary action. Show real source-attributed images, exact provider names, connection states and owned project data. Preserve existing apps/connectors/plugin setup and reviewed actions. Reference portrait/profile verification and payment controls do not create new behavior.

### Editors, terminal, review and settings

Frame dense surfaces in glass but retain a near-opaque content plate. Preserve exact text/source files, owned dirty drafts, delayed-result routing, disk conflicts, reviewed saves, diff selection and cancellation. Configuration pages keep their existing sections and controls; appearance changes do not change endpoints, models or credentials.

Red confirmations keep full readable diffs/details and require explicit confirm. Amber previews keep their spoken confirmation/timeout contract. Green execution keeps truthful past-tense narration. The new material cannot alter those tiers.

### Menus, palette and overlays

Use elevated, higher-opacity frost with a restrained shadow and visible boundary. Respect existing portals, collision positioning, focus return, Escape and native hit testing. Avoid transparent layers that leave two active-looking forms or menus visually competing.

## 9. Motion and rendering

The Sub-Frame Law is unchanged: transitions are 120–220ms, transform and opacity only, using `cubic-bezier(0.22, 1, 0.36, 1)`. An animation that cannot maintain 60fps is removed.

Blur, gradients, media tint, reflections and shadows are static material properties. Do not animate filters, backdrop filters, background position, gradient stops, shadows, refraction or panel dimensions. A source library's tilt, spring bounce, shimmer or slow reveal is not authorized by these reference images.

Reduced motion collapses transitions to instant or opacity-only fades. Pause the existing composer aura when idle, hidden, off-screen or reduced motion is active. The 2D Canvas Orb has no idle requestAnimationFrame loop. Preserve all existing voice latency and barge-in budgets.

If a surface cannot render reliably, simplify its material or use the solid content plate. The complete interface must work without the atmospheric image, blur, transparency or animation.

## 10. Accessibility and desktop quality gates

- Check contrast against the final composited result, including pure white, pure black, busy imagery and high saturation. Minimum 4.5:1 for ordinary text, 3:1 for large text and required non-text control boundaries.
- Increase scrim/fill opacity or switch to a solid plate when contrast fails. Do not solve a failing reading surface only by adding text glow.
- Use neutral, visible keyboard focus and semantic labels. All icon controls have accessible names. Status includes words/icons beyond color.
- In forced-colors/unsupported-transparency modes, remove atmospheric decoration and blur; preserve system-readable text, control boundaries and focus.
- Verify light and dark themes, short windows, narrow panes and Windows scaling at 100/125/150/200%. Essential content and controls remain reachable.
- Retain tab order, text selection, screen-reader status announcements, Escape/focus return and native drag-region exclusions.
- Backgrounds and artwork never trigger external uploads, account changes or a hidden network image search.
- Static material may change. Product truth, user data and approval requirements do not.

## 11. Component and source strategy

Reuse existing FRIDAY primitives and Watermelon-derived implementations. Search the relevant catalogs first when working from supplied references. Inspect real source and installed versions before adapting a component. New dependencies still require an ADR.

| Search/source | Evidence | Decision |
| --- | --- | --- |
| Refero: frosted translucent atmospheric desktop style | `NO_SUBSCRIPTION` | The supplied images and bundled craft references form the visual lock |
| Watermelon: frosted bento/instrument cards | Activities Card, Bento 1/2, Budget Card, Card 1/10 | Structural analogues; no exact material match |
| Watermelon: blurred profile/media cards | Expandable Profile Card, Profile Card, Swap Currency Card, Card 4/12/15 | Image/detail grouping only; no demo identity or account claims |
| Watermelon Budget Card | Full source retrieved | Grouped metric/details anatomy; reject its square geometry, mock transactions and slow/width animations |
| Watermelon Profile Card | MCP source transport failed; bundled source inspected | Not the supplied portrait comparison; reject unrelated branding, green metrics and spring behavior |
| 21st: frosted dashboard/card | Frosted Card #8112, Glass Card #28259, Adjustable Glass Dashboard #44682, plus shine/glow variants | Relevant material analogues, metadata only; pointer refraction, tilt and perpetual shine are rejected |
| 21st: supplied-profile pattern | Three profile variants returned | No verified exact match; no paid source retrieval needed for this document |

The new shell is an adaptation of the user's reference material and existing product. No component was installed or copied into runtime code during this specification task. Source libraries are implementation candidates, not additional design authorities or proof that a feature works.

## 12. Implementation map and rollout

The following files are starting points, not a replacement component kit or permission to overwrite current work.

| Slice | Existing paths | Verification focus |
| --- | --- | --- |
| Shared material/tokens | `src/styles/theme.css`, `workspace.css`, `operator-refinement.css` | Composite contrast, fallback, light/dark and import-order collisions |
| Shell and tool rail | `src/surfaces/console/Console.tsx`, `src/surfaces/os/OSStatusBar.tsx`, `src/components/activities/ActionShelf.tsx` | Native controls, overflow, focus reveal, compact/short windows |
| Composer/chat | `src/components/chat/FridayComposer.tsx`, `src/surfaces/console/ChatTab.tsx` | Draft/source ownership, submit/stop, readability and scrolling |
| Widgets | `src/components/activities/LiveActivities.tsx`, `WidgetDrawer.tsx` | Preserve compact Music, real state, absent data and reachable controls |
| Dense work surfaces | `src/components/workbench/`, `src/surfaces/console/ReviewTab.tsx`, `SettingsTab.tsx` | Exact text/diffs, approvals, pane sizing and keyboard operation |
| Project/media surfaces | `src/components/project/`, existing research/source cards | Real source imagery, state labels and existing workflows |

Implement in small coherent slices after the user requests the shell migration:

1. Establish shared tokens/material and solid fallback. Preserve the approved Music proportions as the first existing specimen.
2. Migrate rail, header and one representative workspace together so the material feels coherent.
3. Migrate chat/composer framing, widgets and meaningful summary cards while preserving behavior.
4. Adapt dense editors/review/settings with content plates; finish remaining project/service surfaces.
5. Check native rendering/performance and the actual workflows, then freeze source before building updated Windows artifacts.

No shell slice is migrated by this document-only revision. Existing runtime source, installed app and release artifacts keep their current appearance until an implementation/build is performed. Do not repeat unrelated build/tests just to verify Markdown changes.

## 13. Acceptance checklist for implementation

- The shell visibly follows balanced frost, atmospheric tint and illuminated rims from the locked references.
- Dotted instrumentation and local typography retain FRIDAY's identity without dominating every surface.
- Cool atmosphere and warm light are coherent; semantic status remains explicit and distinct.
- Music is still compact; the redesign has not restored large header widgets or clipped essential actions.
- Dense text/code/diffs remain readable, selectable and faithful to the source.
- Full voice/approval/undo, ownership, draft and provider contracts remain intact.
- White/black/busy backdrop checks, both themes, forced colors, scaling and narrow/short windows pass.
- Finite motion respects the exact easing/budget, reduced motion and idle rendering requirements.
- Runtime verification covers real behavior; a browser mock is reported separately from native evidence.
- Before/after screenshots and current build provenance identify what was actually shipped.
