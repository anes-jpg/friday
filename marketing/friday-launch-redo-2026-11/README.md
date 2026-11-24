# FRIDAY — A thought, in motion

A new 24-second launch film in widescreen and Instagram Reels, rebuilt from the user's four visual references. The first 36-second films remain preserved in the adjacent folder.

Bold Archivo typography, alternating bone/black plates, original chrome/halftone sculpture, tight detail crops of the actual product, and a new original 150 BPM score replace the earlier repeating slide layouts. Reels has its own typography, portrait crops, node-detail sequence and safe margins.

## Source

- `DESIGN.md` records the creative direction, storyboard and product boundaries.
- `source/scenes.html`, `film.css`, `animate.js` are the shared editable film.
- `build.mjs` generates both render projects and static hero pages.
- `render-films.ps1` builds and checks isolated full-motion MP4 inputs, then renders both films with the installed pinned toolchain.
- `prepare-assets.py` crops real product captures and bundles the existing fonts.
- `capture-product.mjs` creates isolated demonstration screenshots from a local FRIDAY Vite server.
- `artwork/` contains the original deterministic Three.js sculpture source and provenance.
- `audio/` contains the original synthesis source, cue sheet and actual audio checks.
- `verify-delivery.py` fully decodes finished MP4s, verifies stream properties, detects blank handoffs and saves visual contact sheets.

No reference footage, brand copy or soundtrack was copied. Product screenshots use authored demonstration data. The voice contract is an interaction illustration. Editor shots demonstrate separate capabilities; they do not claim automatic cross-editor execution. The CTA identifies the Windows development preview.

## Rebuild

Use the existing Python/Pillow environment and Node.js 22+:

```powershell
python prepare-assets.py
node build.mjs
```

The external authoring tool stays pinned to HyperFrames 0.9.19 under ADR 031. FFmpeg/FFprobe and Chrome are required. If outside PATH, the CLI supports `HYPERFRAMES_FFMPEG_PATH`, `HYPERFRAMES_FFPROBE_PATH`, and `HYPERFRAMES_BROWSER_PATH` pointing to installed executables.

```powershell
& ./render-films.ps1
python verify-delivery.py --landscape renders/friday-signal-16x9.mp4 --reels renders/friday-signal-reels.mp4
```

The render script generates `qa/render-inputs/landscape` and `qa/render-inputs/reels` using `node build.mjs --export`. Those fixed-video inputs explicitly select full motion with `data-export-motion="full"`. The ordinary `landscape` and `reels` previews continue to honor `prefers-reduced-motion`. This separation matters on Windows: Puppeteer inherits the OS preference, while Playwright's default preview uses full motion. Rendering the ordinary previews on a reduced-motion host loses the choreography and can leave near-blank staggered handoffs. On another machine, point the script's tool paths to existing installations.

See `DELIVERY.md` for final artifact status and verification. Render outputs and QA are ignored local artifacts. No application build, installer, commit/push or publication is part of this video redo.
