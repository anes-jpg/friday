# Research and workspace reliability

Goal: Keep web research readable and grounded in retrieved sources, prevent project headers from accumulating, and make project setup accessible and flexible.

1. Reproduce the recorded Surface research failure and unsafe price parsing. Replace fabricated product and retailer templates with source excerpts, exact URLs, and explicit empty/error results. Verify with regression tests for dollar prices, Unicode, missing sources and duplicate tool outcomes.
2. Render only retrieved images. Remove keyword-selected stock-photo substitutions and keep a clear unavailable state when a source has no image.
3. Stop repeated research sections and map reloads. Keep display parsing lossless, stabilize component identity, and verify that unrelated UI updates do not rebuild the map.
4. Give each selected project one render identity. Reproduce repeated project switching and verify exactly one project heading remains.
5. Audit project setup against the UI guidelines. Keep presets optional, preserve custom drafts, provide usable folder selection and provider choices, and check labels, focus, errors, draft retention and small-window layout.
6. Run focused tests, type checks and builds. Exercise the updated app in a real browser/WebView, then rebuild the desktop executable and verify the companion still starts.

Risks: Existing project and conversation data must remain intact. Research sources may be blocked or empty; report that state instead of manufacturing findings. Restarting the desktop revokes companion credentials, so use a fresh pairing code afterward.
