# Neutral map correction — 4 December 2026

Goal: remove the map's green cast and decorative purple objects while keeping real sources, selection, terrain, discovery, and navigation usable in both themes.

1. Verify current palette, route and marker inputs against `DESIGN.md`; preserve the existing MapLibre engine and real sources.
2. Add neutral dark/bright cartography and explicit active-route styling. A new focused test file first failed all five checks against the old implementation, confirming the green-biased palette, absent theme variation, partial raster saturation and always-violet route behavior.
3. Apply the saved app theme to the map, update existing route paints when state changes, and keep inactive markers neutral with a bounded selected purple treatment.
4. Run focused cartography/discovery tests. Root serializes typecheck, browser inspection, and release work after parallel source changes stabilize.

Risks: style replacement must restore current routes; theme changes must not reset the viewport or leak map/marker instances; satellite imagery must remain authentic. Preserve existing reduced-motion camera behavior.

Sources: 21st.dev Interactive Map and Map Controls search results; Map Controls retrieval returned `found:false`. Watermelon `view-on-map` source was read, but its iframe/CSS inversion and new icon dependency do not suit the existing vector map. Keep local MapLibre layers, controls and markers. Installed MapLibre 6.15.0 source/types establish `setStyle`, `style.load`, and `setPaintProperty`; Context7's version-specific documentation lookup was unavailable. Impeccable context launcher failed to fetch its engine; `DESIGN.md`, Operate/Quieter and the craft floor were read directly. No dependency or engine installation.

Verification and visual evidence: pending implementation. Browser verification is deferred to root's serialized gate; no existing URL-verification refusal is bypassed.
