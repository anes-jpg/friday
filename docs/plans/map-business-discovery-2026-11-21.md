# Map business discovery — 21 November 2026

## Goal

Make businesses easier to spot on FRIDAY's existing MapLibre map and make the nearby lead list quicker to scan. Keep the current source providers, website workflow, approved Frosted Shell, and restrained business-category color palette.

## Changes

- Color map points and nearby-category filters with the same quiet category cues: food, shops, beauty, health, hotels, services, and leisure. Show the categories present in the results in a compact key, including a separate cluster cue.
- At area and city zooms, merge adjacent business results into count markers based on their projected screen positions. Keep the selected business and non-business markers separate; a cluster click zooms into its center. Individual businesses return at close zoom. Reconcile markers after camera, viewport, or layout changes and retain marker DOM between updates.
- Sort business leads by distance, a listed website, contact details, or name. Show distance only for records with precise coordinates.
- State record scope beside website observations: an OpenStreetMap listing, a map label, or an area-level search result. A missing website remains an observation about the source.

## Verification

- `npm run build` — passed (TypeScript and Vite production build). Existing mixed-import and large MapLibre chunk warnings remain.
- `npm test -- --run` — **936 tests across 110 files passed**.
- `npm test -- --run tests/business-discovery-map.test.ts tests/business-workflow.test.ts` — **14 focused tests passed**.
- `scripts/verify-business-map-discovery.mjs` — nine checks passed in a 1920 × 1080 Chromium window against four local fixture businesses: category key, lead ordering, contact/website sort, distance, zoom clusters, and individual markers. The actual OpenFreeMap basemap became visible after the tiles settled. The browser recorded zero page exceptions; successive zooms canceled some no-longer-visible tile requests.
- `pnpm tauri build --no-bundle` passed in11m41s; the resulting executable passed isolated fresh-profile native Home and Map-route smokes. Native Map opened the real canvas/business panel over the basemap but got zero nearby listing markers from the live isolated request. See `scratch/map-discovery-native-2026-11-21/native-boot-report.json` and screenshots.
- Inspected `scratch/map-business-discovery-2026-11-21/1920x1080-clustered.png`, `1920x1080-individuals.png`, and `report.json`.

## Boundaries

The browser route uses four fixture business records; the independent nearby/business and map tile services remain network-dependent. Native route coverage proves the packaged map opens, not that its public listing request succeeds in every session. No installer, saved profile, or immutable delivery changed.
