# Verified delivery — 6 November 2026

| Film | Final file | Resolution | Duration / rate | Size |
| --- | --- | --- | --- | --- |
| Widescreen | `renders/friday-launch-16x9.mp4` | 1920×1080 | 36.000s / 60fps | 26,459,563 bytes |
| Instagram Reels | `renders/friday-launch-instagram-reels-final.mp4` | 1080×1920 | 36.000s / 60fps | 26,508,922 bytes |

Both contain H.264 video in YUV 4:2:0 and stereo 48kHz AAC audio. Each has **2,160 decoded frames**, no decoding errors, and **zero blank frames in 0.2–35.7s**. The opening and final fade are intentional. Decoded audio is exactly 36s, peaks at −1.315 dBFS, and has no clipped or nonfinite samples. The original instrumental score is documented in `audio/CUE-SHEET.md`.

Final `verify-delivery.py` exited 0 with both files passing. Widescreen evidence was reused only after its SHA-256 was reconfirmed. Machine-readable metadata, audio measurements and decoded hero/transition contact sheets are in `qa/delivery/verification.json` and its format subfolders. Both final hero and transition sheets were visually reviewed.

HyperFrames **0.9.19**, Node **24.16.0**, managed headless Chrome **152.0.7977.30**, FFmpeg/FFprobe **9.0**. Final renders used high quality, 60fps and two workers with strict lint-error handling; widescreen completed in **4m40.4s**, Reels in **4m14.9s**. Full composition checks exited 0 for both; 30/30 widescreen and 13/13 Reels contrast checks passed. The remaining 2/5 layout warnings concern temporary cross-scene text overlap in reviewed transitions, with additional informational crop/outgoing-text notices.

The decoded first export revealed delayed incoming content during transitions. All entrance tweens for scenes 2–7 now begin 0.5s earlier, retaining the storyboard, music and total duration. Windows subsequently blocked replacing the old Reels filename; the final video was rendered to the separate `-final.mp4` filename. The old `friday-launch-instagram-reels.mp4` and zero-byte `(2)` copy are excluded from this delivery. Failed first-pass evidence remains in `qa/delivery-first-pass/`.

SHA-256:

```text
af387b6999a1051a1d37b5ddd3d6185a4993ae02cbf1151f82a5f30a3983f521  friday-launch-16x9.mp4
aed0cd101f80c36331074e4417195ed833dc5d047d2dfd175566700f407e98a0  friday-launch-instagram-reels-final.mp4
```

Editable sources and reproduction commands are in `README.md`. These artifacts remain local; no upload or publication was performed. Application source, the installed app and Windows installers were not changed by this video work.
