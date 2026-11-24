# ADR 031 — Isolated HyperFrames launch-film tooling

6 November 2026. Accepted for the user's explicit HyperFrames launch-video request.

Author the FRIDAY launch in `marketing/friday-launch-2026-11/`, with independent 16:9 and 9:16 HTML compositions. Use the HyperFrames CLI through npm's external tool cache, its GSAP timeline contract and local FFmpeg/Chrome rendering. Record resolved tooling versions with delivery evidence. This does not add runtime dependencies to the FRIDAY desktop application.

Reuse locally bundled Manrope/Doto fonts and preserve OFL notices. Use actual FRIDAY UI captures from isolated demo data. The original synthesized soundtrack is authored locally; no stock music license, paid voice generation or remote media service is required. User-requested gradients and cinematic timing apply to the marketing artifact, not application UI changes. Keep large renders and tool caches out of application packaging. Include editable sources and clear render commands with the final MP4s.
