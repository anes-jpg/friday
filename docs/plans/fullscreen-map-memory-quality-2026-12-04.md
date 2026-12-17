# Fullscreen, map, and work-memory quality — 4 December 2026

Goal: Keep FRIDAY's familiar workspace layout in fullscreen, make transitions feel deliberate, remove unrelated purple/green map decoration, and make work memory a useful interactive 3D file graph.

1. Keep one Console/navbar mounted through normal and control-room modes; remove the fullscreen curtain and repeated route entrance — verify stable element identity, controls and reduced-motion/browser checks.
2. Make the map palette achromatic by default while preserving violet only for genuinely selected/active records — verify map-style and marker regressions.
3. Render saved work-memory nodes and relationships in Three.js with deterministic groups, selection/source details, keyboard node navigation, file opening and a clear 2D fallback — verify graph layout, component tests and a live local browser.
4. Run focused tests, full type check/build, inspect dark/bright and desktop/narrow layouts, and report native/Windows checks that still need the release runner.

Risks: Existing work-memory source-opening policy and path ownership must remain authoritative; map colors are user data and cannot change its underlying places/actions; no files outside the workspace or user's port 1420 are used for previews.
