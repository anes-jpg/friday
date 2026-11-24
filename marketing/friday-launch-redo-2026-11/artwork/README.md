# Original chrome and halftone sculptures

Three related 1600×1600 transparent PNG assets were authored for the 7 November launch-film redo:

- `../assets/sculpture-ring.png`: interlaced polished and beaded loops.
- `../assets/sculpture-bloom.png`: a compact nine-petal loop bloom.
- `../assets/sculpture-petals.png`: an expanded seven-petal bloom.

All geometry is generated locally from mathematical curves and deterministic sphere placements in `sculptures.html`. The user-supplied videos inform the art direction; their imagery is not copied into these assets. Physically shaded chrome and neutral bone beads use the existing Three.js 0.186.1 package, its stock `RoomEnvironment`, and the already-installed Chrome/Playwright tools. No dependency was added. The renderer performs a single frame on demand; it has no animation loop.

Rebuild from the repository root:

```powershell
node marketing/friday-launch-redo-2026-11/artwork/render-sculptures.mjs
```

The render helper serves only this artwork folder and the installed Three.js package on an ephemeral loopback port, records browser errors in `render-report.json`, saves the three transparent canvases, then closes Chrome and the server. Final generation completed with no browser errors. Visually inspected all three assets after the final lighting revision.
