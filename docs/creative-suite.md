# FRIDAY creative workspace

Open **Work → Studio**, or type `/nodes`, `/web`, `/3d`, `/motion` or `/video`
in chat. Slash commands open an editor locally. They do not send a model request.
The picker supports arrows, Enter/Tab, Escape and IME input. Enabled plugin
commands also appear and enter FRIDAY's existing reviewed execution pipeline.

Create a project, edit it, and use **Save**. New Studio projects opened from Work
retain the selected FRIDAY project identity; independent projects need no folder.
Saved Windows documents and binary assets use SQLite. Browser preview uses
IndexedDB; unsaved drafts recover through WebView/browser IndexedDB. Revision
checks reject conflicting saves. Editing while a save is pending retains the
later draft. Undo/redo keeps the current storage revision.

Use **Export project** for a `.friday.zip` package containing the document and
its binary assets. Import creates a separate project without attaching it to
another user's source folder. Packages are bounded to 64 MB; individual assets
are limited to 32 MB. Save a dirty draft before opening/importing another project.
Deleting scene objects or clips does not delete their imported source assets.

## Nodes

Connect compatible outputs and inputs, add independent branches, and edit prompts
and reviewed outputs. Cycles, duplicate/dangling connections and incompatible
types are rejected. Input edits or deletion make only dependent outputs stale;
old output remains available for comparison. **Accept this output** records a
manual review. Connecting nodes never runs a tool.

**Ask FRIDAY about this step** saves the originating document and sends its
brief, upstream context and current artifact through the configured provider
and owned project conversation. Review the answer and paste the accepted output
into the step. This is a reviewed, editable workflow; there is no automatic
whole-graph execution or automatic model-output application.

## Web Studio

Edit sections, text, action links, typography and colors, or switch to full HTML,
CSS and JavaScript source. The opaque preview supports interactions and desktop/
390px mobile widths. Double-click a structured section to select it. Imported
HTML replaces source only if the draft has not changed while reading it.

**Export website** creates an independent `index.html`. Reading an attached
project's `index.html` is available in the native app; source-folder writes
continue to use FRIDAY's existing review flow. Export does not publish a site.

## 3D Studio

Add procedural box/sphere/cylinder/torus/plane objects or import an embedded GLB.
Edit position, rotation, scale, material color, roughness and metalness. Use the
viewport gizmo and camera controls; **Frame scene** centers the visible work.
GLB export contains visible geometry, transforms and materials. External GLB
resources are rejected; imports are bounded to 2,048 nodes and one million vertices.
The viewport redraws on edits/camera changes and has no idle animation loop.

## Motion Studio

Build text, shape and image/video/audio layers. Set start/end times, interpolate
editable keyframes, scrub and play. Duplicate/reorder layers and export a WebM
from the starting draft snapshot. Duplicate media layers use independent playback
positions. Preview scrubbing waits for the requested video frame.

## Video Studio — OpenCut foundation

Video Studio uses the [MIT-licensed OpenCut Classic editing core](../src/lib/opencut/README.md).
Its timeline model, frame ruler, snapping and bounded trim algorithms are integrated
with FRIDAY's saved documents. It remains a separate workspace from Motion Studio.

Import local video, image or audio into the media bin, select a compatible track,
then add a clip at the playhead. Main video, overlay video, title and audio tracks
have independent mute/visibility controls. Use **More** to add tracks. Move clips,
drag their edges to trim, split at the playhead, or edit precise timing in the
inspector. Same-track overlaps are rejected; use an overlay for simultaneous clips.
Text, transforms, opacity and audio volume are editable. Undo/redo restores clips
and source trim boundaries.

Media is limited to 32 MB and 120 seconds; timelines contain at most 64 clips
and span 1–120 seconds at 24, 30 or 60fps, up to 1920px per dimension. Exports
retain imported source offsets and muted/attenuated audio. The complete upstream
OpenCut app, cloud libraries, effects, masks, retiming and plugins are not part
of this adapted core.

Video exports use local WebCodecs VP9/VP8 and Opus in a seekable WebM. Unsupported
codecs or damaged media report an error without replacing the draft. Cancellation,
navigation/unmount and hiding the window stop an export; keep FRIDAY visible
while exporting. Export renders into its own canvas so preview updates cannot
change the captured frames.

## Verification and artifact status

`scripts/verify-creative-suite.mjs` checks keyboard/IME slash navigation, GLB
content and import, keyframed WebM pixels and audio, interactive responsive HTML,
node editing, recovery and portable packages. `scripts/verify-opencut.mjs` imports
isolated test footage and verifies source trimming/splitting, undo/redo, overlap
rejection, playback, decoded output pixels, −6dB audio RMS, cancellation, reopened
tracks and portable media. Both use an existing Playwright/Chromium installation
and the Vite development server; they install no browser dependency in FRIDAY.
Evidence is saved in ignored `scratch/workbench-qa/creative` and `opencut`.

Native tests use isolated in-memory SQLite data and the Common Controls manifest
helper. Browser checks prove local editing and exports; they do not prove the
installed Windows app, physical audio/speech hardware, or clean-machine setup.
A new frontend `dist/` is separate from an updated Windows EXE/MSI.

Dependencies added for the suite are React Flow, Three.js, fflate, Mediabunny and
Three.js development types (ADRs 028/029). Mediabunny 1.65.2 is unmodified MPL-2.0
code; its license is in `docs/notices/mediabunny-MPL-2.0.txt` and its corresponding
source is available in the [published package](https://www.npmjs.com/package/mediabunny/v/1.65.2).
OpenCut and DeepSeek command-contract attribution retain their MIT notices.
