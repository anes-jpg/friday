# FRIDAY launch films

Two separately composed 36-second launch films: **1920×1080 widescreen** and **1080×1920 Instagram Reels**, with 60fps motion, real product captures and an original instrumental score.

The story moves from scattered ideas to voice, projects, creative editing, configurable models and reviewed tools. The final CTA accurately identifies FRIDAY as a Windows development preview. The vertical layout keeps essential copy clear of Instagram's usual interface overlays.

## Exports

- `renders/friday-launch-16x9.mp4`
- `renders/friday-launch-instagram-reels-final.mp4`

Both exports are verified. See `DELIVERY.md` for exact dimensions, codecs, frame counts, checksums and validation results. Decoded visual contact sheets and machine-readable evidence are saved under `qa/delivery/`. The exports and QA files are local artifacts excluded from Git.

## Editable source

- `DESIGN.md`: palette, typography, storyboard and framing rules.
- `source/scenes.html`: all seven scenes and visible copy.
- `source/film.css`: shared styling and dedicated vertical layouts.
- `source/animate.js`: deterministic GSAP choreography.
- `build.mjs`: builds both format projects, copies shared assets and creates static hero pages for layout inspection.
- `audio/generate_score.py`: original 120BPM score; uses an existing Python/NumPy environment.
- `assets/product-assets.md`: product capture provenance and feature boundaries.
- `assets/fonts/`: locally bundled Manrope/Doto fonts and OFL notices.

The generated `landscape/index.html` and `reels/index.html` are render inputs. Make shared edits in `source/`, then rebuild both:

```powershell
node build.mjs
```

The score generator writes the canonical `assets/launch-score.wav`; rebuilding copies it into each format project's assets. Large WAVs are excluded from Git. The audio cue sheet records synthesis and rights provenance.

## Check and render

Requires Node.js 22 or later, FFmpeg/FFprobe and Chrome. The authoring tool is pinned to **HyperFrames 0.9.19**, isolated from FRIDAY's application dependencies (ADR 031).

From this folder:

```powershell
npx --yes hyperframes@0.9.19 check landscape
npx --yes hyperframes@0.9.19 check reels
npx --yes hyperframes@0.9.19 render landscape --output renders/friday-launch-16x9.mp4 --fps 60 --quality high --workers 2 --strict
npx --yes hyperframes@0.9.19 render reels --output renders/friday-launch-instagram-reels-final.mp4 --fps 60 --quality high --workers 2 --strict
```

Inspect scene hero frames at **1.5, 6, 10.8, 15.5, 21, 27.5 and 33.5 seconds**, plus the scene transitions and final fade. Checks report intentional image cropping, off-canvas outgoing titles and brief cross-scene text overlap during transitions. These findings were reviewed in transition snapshots. Incoming entrance tweens begin 0.5s early so scene plates never cover the old content before the new headline appears.

Verify finished files with an existing Python/Pillow environment:

```powershell
python verify-delivery.py --landscape renders/friday-launch-16x9.mp4 --reels renders/friday-launch-instagram-reels-final.mp4
```

Supply `--ffmpeg` and `--ffprobe` with installed executable paths if they are outside PATH. This helper decodes every frame, checks dimensions/frame rate/duration/codecs and stereo audio, detects blank handoffs, and saves hero/transition contact sheets. It ignores only the intentional opening and final fade in its blank-frame sweep.

For editing in HyperFrames Studio, run the pinned CLI's `preview --background` inside a format folder, confirm it with `preview --status`, and use the Studio project URL reported by that command. Stop it with `preview --stop` when finished.

These films are marketing artifacts. They do not update the desktop application, build installers, publish a release or prove Windows hardware behavior.
