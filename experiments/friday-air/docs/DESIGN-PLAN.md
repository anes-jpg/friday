# Friday Air — a separate design playground

This is an isolated, frontend-only demo. Original FRIDAY source, native commands, provider settings and personal storage are not imported. It borrows the product's purpose and existing dependency toolchain, with copied font assets. All new files live in this directory; builds emit only its own dist/. Demo interactions use sample data and an air-specific browser storage key.

## Directions

- Daylight: frost #f3f5f9, paper #ffffff, ink #253343, blue #526ded, lavender #e7e5fa, sage #dce9d0. A sidebar and spacious work hub; a graphic floating paper ribbon is the distinctive motif.
- Nightfall: navy #101720, panel #19232e, blue-white #d9e8f4, ice #92c9eb, steel #72859a. A compact navigation rail, technical captions, canvas-led workflows and full-bleed map.
- Bloom: shell #e9dcda, glass #fff9f4, ink #483c46, dusty coral #a75f56, lilac #d9cbe9. Floating rounded navigation and translucent creative panels.

Manrope handles headings; IBM Plex Sans is the body face; IBM Plex Mono provides restrained numerical/technical captions. Transitions are 180ms, transform/opacity only, with reduced motion honored. Native actions, voice and exports are simulated or local demo file downloads and are labeled accordingly.

The comparisons share stateful screens: Overview, Ask Friday, Projects, Studio, Flows, Explore and Library. Direction switcher and review/export controls sit outside the core app shell. Important controls must work, not merely toast placeholders. Three navigation treatments, density and background treatments distinguish directions beyond palette swaps.

## Component evidence

Watermelon Demostack Dashboard informed the organization selector, sidebar groups, project grid/list and discovery cards. Its source was read through MCP, then adapted to Air's own content, visual identity and accessibility. Watermelon compose_page was consulted but its hero-heavy recommendations were rejected as unsuitable for a working dashboard. shadcn dialog composition and existing FRIDAY primitive source informed isolated Button/Modal copies; Radix Dialog behavior was checked through Context7. Route-specific sources are in adjacent files. 21st was consulted for complementary metadata inspiration; no paid source was retrieved or published.

## Checks

Build/typecheck the demo, inspect Daylight/Nightfall/Bloom at desktop and compact widths, exercise navigation, search, projects, assistant cancellation, flow execution and editor controls, check keyboard dialog focus and reduced motion. Verify original FRIDAY release provenance before and after. Package a local demo copy with reproduction instructions and open the browser for review. Approval is a local review decision, not publication.
