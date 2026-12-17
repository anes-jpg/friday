# 052 — Offline preparation of supplied PSD mockup scenes

Date: 2026-12-09

The user supplied premium editable mockup archives under `wanted result/mockups` and asked the Ultra Brandkit Maker to use them. The existing stock-photo compositor cannot reproduce those source scenes.

Use `psd-tools==1.27.0` (MIT) in an isolated scratch Python environment for development-time inspection and preparation of selected supplied PSD layers. Its pinned environment and installed inventory belong to the evidence folder. Do not add Python packages to FRIDAY's speech environment or a production runtime. Preserve the original archives and associated licenses.

Prepare bounded scene plates, exact placement metadata and source hashes from the supplied layers, then use FRIDAY's existing browser Canvas and editable SVG artwork pipeline for live previews and exports. Audit each prepared scene visually against its source. Keep the original PSD available to the user for full smart-object editing. Derived scene plates are project-provided assets; this decision does not assert redistribution rights or authorize publishing third-party source templates.

This introduces no application dependency or runtime service. Generic PSD editing, unsupported distortion and automated remote editing remain outside this bounded implementation.
