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

## Brand Studio board history

In an app project's **Brand kit → Brand Studio**, use **Undo** and **Redo** for
wordmarks, board details, colors, composition, font selection, image imports and
removals, canvas edits and mockup-gallery changes. The studio keeps the last 50
edits while it stays open; adjacent typing is grouped into one step.

With focus in the studio, use **Ctrl+Z** to undo, **Ctrl+Y** or **Ctrl+Shift+Z**
to redo. **Cmd+Z / Cmd+Shift+Z** also work. Text fields retain their own native
undo. Controls lock while an import or export is running.

Undo restores retained originals; it does not delete their files or refund the
original-import limit. It changes the current draft through the existing local
recovery path. **Save draft** remains explicit, and undo does not rewind saved
revision or review metadata. Reopening a different saved draft, switching brand
owners or closing/reloading the studio starts a fresh history session. The
chosen saved board and its original files remain available after reload.

## Nodes

Connect compatible outputs and inputs, add independent branches, and edit prompts
and reviewed outputs. Cycles, duplicate/dangling connections and incompatible
types are rejected. Input edits or deletion make only dependent outputs stale;
old output remains available for comparison. **Accept this output** records a
manual review. Connecting nodes never runs a tool.

In the Windows app, **Run workflow** executes connected steps in dependency
order using the originating project and selected provider. Brief nodes supply
their text directly. Accepted outputs are reused; other steps save the native
result in their output and pass it downstream. A **Review** node pauses until
you approve its connected outputs. Native tool actions retain their own diff
previews and confirmation tiers; Red actions require typing `confirm`.

Each request is checkpointed before submission. **Resume workflow** checks the
exact recorded request before continuing. Unknown or failed outcomes require
review and an explicit **Retry step**; finished steps are retained. **Cancel
workflow** targets only its request, while **Stop All** also stops this runner.
Inputs stay locked during execution and review. File changes retain native undo
receipts under **Native runs and file undo**. Clearing a stopped checkpoint
retains node outputs and native Run history. Imported packages never inherit
executable checkpoints from the source machine.

Results are captured as node outputs; the runner does not parse model text into
Web/3D/Motion editor state or publish exports automatically. Source-file actions
still use native review. **Ask FRIDAY about this step** remains available for
individual chat work with manual output transfer. Browser preview can edit the
graph; execution requires a Windows build containing the workflow commands.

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
and source trim boundaries. Clip fade-in/fade-out controls apply to picture and
audio, and retain their original source envelope after splits and trims.

Media is limited to 32 MB and 600 seconds; timelines contain at most 64 clips
and span 1–600 seconds at 24, 30 or 60fps, up to 1920px per dimension. Exports
retain imported source offsets and muted/attenuated audio. The complete upstream
OpenCut app, cloud libraries, effects, masks, retiming and plugins are not part
of this adapted core.

Video exports use local WebCodecs: AVC/H.264 with AAC for MP4, or VP9/VP8 with
Opus for seekable WebM. Choose a format in Video Studio. **More → Import captions
(.srt)** creates editable, timed caption clips; **Export thumbnail** saves the
playhead as a PNG. Captions share the existing clip and duration bounds. Work →
Creator stores briefs, scripts, planned dates and linked Studio documents. See
[Creator Pipeline](creator-pipeline-2026-11-10.md) for decoded export evidence.
Unsupported codecs or damaged media report an error without replacing the draft. Cancellation,
navigation/unmount and hiding the window stop an export; keep FRIDAY visible
while exporting. Export renders into its own canvas so preview updates cannot
change the captured frames. The timeline canvas stays within its visible viewport
when scrolled or zoomed. Export audio is mixed in ten-second windows, and encoded
output is bounded to 128 MB.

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
