# ADR 028 — Local creative editors

Date: 6 November 2026. Status: accepted for the requested creative suite.

Use `@xyflow/react` for an accessible controlled node canvas, `three` for demand-
rendered 3D scenes and GLB interchange, and `fflate` for portable project/site ZIPs.
Add `@types/three` as development-only types. Existing React, Motion, Radix, Zod
and Zustand provide the shell. Installed package versions and APIs are checked
before implementation; lockfile captures the exact resolved versions.

A hand-written graph renderer, 3D engine or archive codec would increase risk and
reduce interoperability. React Flow owns its internal positioning styles; authored
FRIDAY JSX uses classes only. Its node graph never receives operator authority.
Three rendering runs on edits/camera interaction only; animation/video playback
may run frames while explicitly active and stops when hidden/unmounted.

Documents have a bounded, versioned schema. Native metadata uses SQLite through
FRIDAY's existing workspace store; browser preview uses IndexedDB. Binary assets
are separate from document metadata and are included in portable exports. Preview
frames remain opaque and cannot call FRIDAY IPC. External/generated content is
data, and workflow execution enters the existing owned review/run path.

Canvas controls use FRIDAY tokens and 120–220ms transform/opacity transitions.
Editor content (the user's site, scene or movie) may have its own art direction.
