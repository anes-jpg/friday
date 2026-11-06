# OpenCut foundation in FRIDAY

Upstream: [OpenCut Classic](https://github.com/opencut-app/opencut-classic/tree/cf5e79e919144200294fb9fed22a222592a0aeea).
Pin: `cf5e79e919144200294fb9fed22a222592a0aeea`, inspected 6 November 2026.
Copyright 2025–2026 OpenCut. The complete MIT notice is in
[`docs/notices/opencut-MIT.txt`](../../../docs/notices/opencut-MIT.txt).

The main OpenCut repository is undergoing a rewrite. Its README explicitly
directs users to Classic as the current working version. FRIDAY uses this
supported source as its video editing foundation.

`compute-resize.ts`, `resize-types.ts`, `snapping.ts`, `snap-types.ts`, `ruler.ts`,
`scale.ts`, `rate.ts`, and `retime.ts` retain the upstream algorithms with local
import paths. `retime.ts` also contains the upstream source-span helper from
`retime/split.ts`. `time.ts` adapts the upstream branded integer time helpers and
Rust's 120,000 ticks/second lattice to FRIDAY's supported 24/30/60fps; conversion
does not need OpenCut's WASM initialization. Original hashes and paths are in
`provenance.json`.

`types.ts` validates the supported subset of Classic's SceneTracks and
TimelineElement model: main video, overlay video/text and audio tracks;
start/duration/source trims; transforms; mute and volume. `timeline.ts` is the
FRIDAY bridge for immutable snapshots and Classic's split/source-span rules.
The existing creative store records these snapshots for project-wide undo and
revisioned saves. `render.ts` converts the authoritative timeline into the
local canvas/WebCodecs renderer, preserving source offsets and audio gain.

This is an adapted OpenCut editing core, not the complete upstream application.
The Next.js application, accounts, remote asset services, WASM effects, masks,
retiming and upstream plugin runtime are not imported. New upstream changes
must be reviewed against the pin, imported algorithms and FRIDAY's validation
and ownership rules before updating. ADR 030 records this integration boundary.
