# Scrollable activity shelf — 12 November 2026

Goal: keep crowded header tools reachable with wheel/drag scrolling and faded edges; expand Music in place with real Windows album artwork.

Latest steering: user says the widget is too large and explicitly authorizes a small design-system exception for a frosted Music widget, scoped only to Music. This continuation makes the header 264px by64px, with40px artwork and24px transport targets. The drawer uses the same compact grid at up to296px wide. A static blurred layer of actual artwork gives the translucent glass its color; the primary playback button uses neutral contrast. The explicit three-row grid keeps the timeline within the cover height, including unavailable-timeline states. Keep the shell unchanged. No whole-app redesign, additional dependency or invented cover imagery.

Music refinement plan: (1) unify the compact geometry and frosted surface using existing MusicWidget/data, (2) verify header/drawer dimensions, controls, cover errors, missing timelines and both themes in the actual rendered fixture, (3) run typecheck, focused activity tests and production frontend build, then record evidence and installed-build status. Native source is inherited and is outside this aesthetic-only change.

Fresh research: Refero `frosted glass compact audio player translucent layered album artwork` returned NO_SUBSCRIPTION. Watermelon compared Task Widget Disclosure, Inline Disclosure Menu, Inline Overflow and Floating Disclosure. MCP Floating Disclosure source retrieval failed with a transport error; bundled Floating Disclosure and Dock source were read instead. Borrow the grouped controls/compact disclosure anatomy only; retain existing finite motion and avoid their demo data, extra dependencies, spring/blur animations and oversized floating container. The user's frosted Music request is the primary visual direction.

1. Trace current header/popover and Windows media paths. Preserve essential window controls outside the bounded rail.
2. Add a reusable action shelf with conditional edge fades, scroll buttons, mouse/trackpad/touch access and focus reveal. Verify dragging does not activate controls or move the window.
3. Replace Music's popup/automatic opening with a compact inline player that pushes neighboring items. Retrieve bounded optional artwork from the same Windows media session; retain controls and truthful absent-art states.
4. Verify real browser interactions, both themes, narrow/desktop headers, reduced motion, artwork changes/errors and native image/stream handling. Run typecheck, tests, production frontend and shipping native compilation.
5. Record actual changes/evidence and installed/source distinction. The user deferred the window/taskbar icon and prior native editor smoke; do not refresh the shell or repeat installation for that task.

Reference lock: supplied Yanko coffee-machine photo's compact rounded horizontal instrument, image/content hierarchy and layering; existing Atmospheric Halftone OS tokens, 16px containers/8px controls, 8px spacing, violet only for activity. No decorative multicolor gradients, spring overshoot or fabricated covers. Edge masks are an opacity fade requested by the user, not a painted gradient surface.

Research: Refero style search `compact dark media player hardware controls` returned NO_SUBSCRIPTION. Watermelon catalog compared Dock, Expandable Event/Profile Cards, Scroll Island and Activities Card; retrieved Dock and Activities Card source. Adapt the dock's grouped icons and the disclosure's compact expansion; custom scrolling is needed because those sources have no bounded draggable overflow and the event card opens a modal. Motion layout documentation search confirms transform-based layout/position animation; installed APIs and FRIDAY's 180ms easing/reduced-motion helper govern implementation. Existing dependencies suffice.

| Decision | Source | Purpose |
|---|---|---|
| Inline compact Music disclosure | User request/photo, Watermelon Activities Card | Keep controls in context and push adjacent icons |
| Bounded rail with conditional fade/arrows | User requested scrolling/drag, existing header | Prevent collisions without hiding tools permanently |
| Actual session thumbnail only | Windows media properties | Display the playing album without invented imagery/network lookup |
| No automatic music expansion | User says click music icon | Playback updates must not steal space/focus |
| Instant native scroll, finite transform/opacity reveal | AGENTS Sub-Frame Law, Motion guidance | Remain responsive and respect reduced motion |
