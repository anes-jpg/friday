# ADR 030 — OpenCut video editing foundation

6 November 2026. Accepted following the user's explicit choice of OpenCut as
the video editor foundation.

OpenCut main is a rewrite and its README directs current users to OpenCut
Classic. Pin Classic at `cf5e79e919144200294fb9fed22a222592a0aeea` (MIT).
Vendor its integer media-time discipline, frame/neighbor bounded group resize,
snapping and ruler utilities. Use its SceneTracks/TimelineElement model and
snapshot/split command behavior through an injected FRIDAY storage adapter.
Record original paths, hashes and adaptations in `src/lib/opencut/README.md`.
Preserve the full copyright/license notice. No additional package is introduced.

The imported core is the basis of a separate local Video Studio: main video,
overlay and audio tracks, source trims, split, move, mute, visibility and undo.
FRIDAY's project schema retains these tracks and managed media assets. A renderer
adapter converts supported clips to the existing canvas/WebCodecs pipeline;
source offsets and audio gain must agree between preview and exported frames.
Motion Studio continues as a separate animator.

Classic's Next.js application, accounts, remote libraries, cloud generation,
WASM effects, masks, retiming and plugin runtime are outside this integration.
Do not describe this adapted core as the complete upstream OpenCut application.
UI surfaces retain FRIDAY's design laws. No arbitrary source file execution,
publishing or paid rendering is added. Verify actual imported video/audio,
trim/split continuity, undo, persisted tracks and decoded export content.
