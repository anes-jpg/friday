# Verified delivery — 7 November 2026

| Film | Final file | Resolution | Duration / rate | Size |
| --- | --- | --- | --- | --- |
| Widescreen | `renders/friday-signal-16x9.mp4` | 1920×1080 | 24.000s / 60fps | 9,193,369 bytes |
| Instagram Reels | `renders/friday-signal-reels.mp4` | 1080×1920 | 24.000s / 60fps | 10,838,950 bytes |

Both contain H.264/YUV420p video and stereo 48kHz AAC audio. Each has **1,440 fully decoded frames**, no decoder errors and **zero blank frames in 0.2–23.7s**. The final fade is intentional. Decoded audio is exactly 24s, peaks at −1.489dBFS and has zero clipped or nonfinite samples. The original score includes edit sweeps, impacts and metallic accents; see `audio/CUE-SHEET.md`. The user supplied the local SJC SFX Pack Vol 1 (Giveaway) as an optional resource; no samples from it were needed or incorporated.

Final landscape verification exited 0. The combined `verify-delivery.py --reuse-verified` run then exited 0: it reconfirmed landscape's unchanged SHA-256 and fully verified Reels. Evidence, FFprobe metadata and decoded hero/transition sheets are in `qa/delivery/verification.json` and its format subfolders. Both final hero and transition sheets were visually inspected, including the restored portrait node pan.

## Render correction

Default Puppeteer inherits Windows reduced motion here; Playwright's default preview does not. The first exports therefore collapsed spatial animation and left four near-blank frames at 3.900/3.917/6.300/6.317s in both formats. `qa/runtime-puppeteer-check.json` confirms the preference difference; direct GSAP and runtime seeks agree under the same preference.

`build.mjs --export` now creates isolated `qa/render-inputs/` capture pages with `data-export-motion="full"`. Ordinary previews still honor reduced motion. `render-films.ps1` builds and checks those exact inputs before rendering. Independent Puppeteer verification passed all four export/interactive cases: exports retain 24s/97 leaf tweens at 200ms and portrait node x=−1120px at 10s; reduced-motion previews collapse movement. Evidence: `qa/runtime-export-check.json`.

A full-motion first pass exposed one remaining dark frame at 6.333s: the incoming plate covered outgoing content before its staggered foreground was bright enough. Generic foreground entrances in scenes 2–11 now begin 100ms earlier, preserving scene transitions, specific detail animations, music and duration. Official engine snapshots at the failing moments were reviewed in `qa/runtime-entrance-fixed/`. Final full decoding confirms zero blank frames. Failure evidence remains in `qa/delivery-first-pass/` and `qa/delivery-full-motion-first-pass/`; `*-first-pass.mp4` files are excluded from delivery.

## Verification and reproduction

Both final composition checks exited 0: no lint/runtime/layout/motion/audio errors, 6/6 contrast checks per format and 4/6 informational layout findings for intentional crops/layering. Each has one craft warning: the two-word closing line “Make it.” has a 1.8s hold against a 2s heuristic. Original beat timing was retained after reviewing the legible final tagline and CTA.

Toolchain: HyperFrames **0.9.19**, Node **24.16.0**, Chrome **152.0.7977.30**, FFmpeg/FFprobe **9.0**. Final high-quality, 60fps, two-worker, strict renders exited 0 in **1m26.1s** and **1m29.8s**. Changed animation/build scripts passed `node --check`; `git diff --check` passed. No application source/build/dependency, installer, installation, commit/push or publication was part of this delivery.

SHA-256:

```text
d9f4126e411fae72d8b3dd7e43e49a3431f85a574eb468b11cb48946c7bcad54  friday-signal-16x9.mp4
a21fc61b27e6492dce9ee00109d8d640750ea6db1ce4049149ad35ffb1c23a7e  friday-signal-reels.mp4
```

Use `README.md` for editable sources and render/verification commands. Previous 36s films remain preserved in the adjacent `friday-launch-2026-11` folder.
