# Startup and desktop polish — 21 November 2026

User authorized unattended continuation, prioritizing boot performance, map improvements, erratic sliders, music shading, 1920 × 1080 layout and the signature purple accent. Preserve inherited changes and the immutable 20 November delivery. No new dependencies or private-profile changes.

1. **Done:** Measure the instrumented native launch with fresh isolated profiles; trace real Home and bundled speech readiness.
2. **Done:** Reduce speech model load and verify exact local audio/aliases.
3. **Done:** Repair controlled sliders, scroll handoff, map camera/selection/layers, art shading and bounded purple; inspect realistic map and music at desktop and reduced viewports.
4. **Done:** Type check, production frontend build, 930 frontend tests, focused speech tests, native service tests and final no-dev-server Tauri smoke. Final no-bundle build exited0 in17m07s; current executable SHA-256 is `F0F02E3BA1BDDF983C8BC47D3F62BA8702667ACB25F762C0C2754F5DB9752F11`.
5. **Next:** If asked to distribute, use the supported Windows installer wrapper, verify fresh release provenance, stage into a new dated delivery and run the independent release audit. The 20 November delivery remains immutable.

Reference lock: existing DESIGN.md Frosted Shell geometry/materials, existing FRIDAY music dimensions, existing MapLibre/Watermelon-derived primitives. Live Refero/shadcn/Watermelon/21st tools were searched and are not callable in this session. Refero's bundled craft-details guide supplies focus and control guidance. This is a scoped repair, without a new visual direction.

The attached Edge `ERR_CONNECTION_REFUSED` screen matches the direct-Cargo/dev-URL diagnostic with no local dev server. A proper Tauri release uses packaged assets and passed a fresh-profile smoke with development/debug ports1420/49371 closed. Latest attempt6: process-to-FCP1.817s, DOM1.943s, Home controls2.927s, local speech health15.937s. Earlier samples2/5 reached Home in4.951s/2.427s; profiles/cache conditions differ, so these are not p95 or controlled cold-start data. Latest trace shows setup begins1.187s after process entry, while synchronous DB/agent/state work finishes24ms. Main decoded entry1,062,843 bytes and CSS464,194; don't broaden lazy splitting without a measured critical path. Full phase/resource evidence and limits: `scratch/startup-ui-2026-11-21/native-boot-report.json`, `native-sample-summary.json` and retained devURL failure report.

Speech loads only default Alba at worker start; `scripts/piper_server.py` lazy-loads alternate Amy aliases on their first request. The local release executable includes this change. The final fresh-profile native smoke reached Home/composer, processed the 43-byte PSD worker, and observed local speech readiness without page errors. No installer was staged/audited and no local profile was installed. Next work should compare matched launches before attempting narrower frontend or speech startup tuning.

Map tiles in Playwright returned 200 but screenshotting too early produced a blank canvas; after map-style debug showed 4,505 rendered features, 499 POIs, successful GPU state and the actual 1920×1080 city map at a 10-second settling window. It showed dense streets and boundaries, so line colors/weights were increased for legibility. Actual `queryRenderedFeatures` replaces all-tile scans. This is useful offline-rendering behavior, not proof of all regional/network map availability.

## Business discovery follow-up — 21 November

Implemented area-aware screen-space business clusters with zoom-to-expand; selected businesses and telemetry remain separate. Added matching, restrained category cues on map points, category filters and a compact legend, plus distance, source-scope labels and lead sorting (nearest, website, contact, name). Existing listing observations and map-label uncertainty remain distinct.

See `docs/plans/map-business-discovery-2026-11-21.md`. Fresh frontend build passed; the full suite reports **936 tests / 110 files**, and the focused business suites report **14**. The 1920 × 1080 browser fixture passed with four businesses, visible OpenFreeMap tiles after settling, verified sorting and map zoom clusters, and no page errors. Local test records do not verify public listing service health.

The map changes are included in the current local no-bundle Windows executable: **70,984,192 bytes**, SHA-256 `E1F23B70C53FD5DEED40752E95E42B3FDC2B7455FAD346E1D0B02F59E7CFB6DB`; build11m41s. Latest isolated native smoke: Home controls2,086ms, default local speech9,455ms, PSD worker43 bytes, zero page errors. It also opened the real Map canvas and business panel over the basemap, but returned zero business markers from the isolated live listing request. Evidence: `scratch/map-discovery-native-2026-11-21/native-boot-report.json`. This is not an audited package or installation; prior release artifacts remain unchanged.
