# FRIDAY creative suite

Requested outcome: editable node workflows, Web Studio, a 3D model maker/editor,
a motion/video animator, and slash commands in chat. Resume of the interrupted
6 November chat. Base: `d713609`; preserve the existing native operator.

6 November scope update: the user supplied OpenCut and explicitly chose **Use
OpenCut as the foundation** for the video editor. OpenCut main is a rewrite;
its own README directs integrations to `opencut-app/opencut-classic`. Inspected
Classic at `cf5e79e919144200294fb9fed22a222592a0aeea` (MIT). Use its timeline
model, integer media time, commands, split/trim rules and snapping as the local
video editor core. Keep the existing motion/keyframe workspace as an animator.
Add a separate Video Studio with media bin, tracks, clip editing and actual
frame-timed export. Adapt persistence and rendering to FRIDAY's saved projects.
Verify split/trim continuity, undo, imported media, decoded export and reopen.

1. Versioned creative documents, project ownership, recoverable saves, import/export,
   and undo history. Check schema failures and persistence.
2. Controlled node canvas: typed connections, branches, cycle rejection, downstream
   invalidation, selected-step review through the existing chat/run path. Saving
   or connecting never runs a tool. Check graph editing and reopen.
3. Web Studio: editable source, sections and design tokens, isolated responsive
   preview, real site export and project context. Check a working interaction and
   mobile preview; retain source when a preview fails.
4. 3D editor: procedural meshes, layers, transforms, materials, GLB import/export,
   demand rendering. Motion studio: editable layers/keyframes, scrubbing/playback,
   media import and local video export. Check reopen and actual exported content.
5. Chat slash picker: keyboard/IME/draft handling, creative navigation and enabled
   plugin commands. Check with existing chat, full frontend/native checks, build,
   README and handoff. User authorized a final commit in the previous chat.

Design: existing neutral dark/bone tokens and Manrope/Consolas. Canvas is the
dominant object; compact Watermelon-derived toolbars and an inspector surround it.
Violet remains a live-work/selection signal. No decorative gradients, spring/blur
motion or idle frame loops. Heavy engines load only when their editor opens.

DeepSeek Harness public README, MIT license and `ui-commands` contract/presentation
were read on 6 November. Adapt its declarative command grouping and UI-action
separation; do not add its Cordis runtime or change FRIDAY's provider.

Publishing, external installation, paid generation, microphone/hardware proof and
an updated Windows installer are separate from local editing/export verification.
