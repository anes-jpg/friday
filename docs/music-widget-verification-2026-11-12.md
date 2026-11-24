# Compact frosted Music widget — 12 November 2026

The user requested a smaller, more aesthetic frosted Music widget and explicitly permitted a local departure from FRIDAY's monochrome system. This continuation changes Music only; `DESIGN.md` records the scoped exception. Preserve all inherited dirty/untracked work on master/3af2d02.

`src/styles/live-activities.css` now keeps the inline player at264×64px, with40px artwork and24px transport targets. The drawer's shared MusicWidget uses the same compact three-row layout, up to296px wide. Track progress/time stays within the cover height; absent timelines occupy a bounded “No timeline” slot. A static20px blurred layer of the existing Windows album image, a theme surface scrim, translucent surface, thin highlight and neutral primary playback control give it the frosted treatment. No added dependency, artwork lookup, native source change or whole-shell redesign.

`LiveActivities.tsx` only changes the missing-timeline label and its styling hook in this continuation; preserve its inherited real-session artwork/control/focus implementation. `verify-activity-shelf.mjs` adds brief-driven dimension/target checks, standalone drawer/shared-widget states and extreme-cover screenshots. Its failure record now survives an unavailable screenshot. The existing `mode=widget` fixture subscribes to media state so the artwork/timeline changes actually rerender.

Research: Refero's frosted audio-player style query returned NO_SUBSCRIPTION. Watermelon compared Task Widget Disclosure, Inline Disclosure Menu, Inline Overflow and Floating Disclosure. Its Floating Disclosure source request failed with a transport error; bundled Floating Disclosure and Dock source were read as fallback. Borrowed traits are grouped controls and compact disclosure anatomy. Existing local references and the user's frosted request govern the surface; their demo data, extra dependencies and spring/blur animations were not copied.

Fresh verification:

- `pnpm check`: exit0.
- `pnpm exec vitest run tests/live-activities.test.ts --maxWorkers 1 --configLoader runner`: seven tests passed, one file,4.70s.
- `pnpm exec vite build --configLoader runner --logLevel warn`: exit0, current production `dist/`. Existing mixed-import and large-chunk warnings remain.
- `pnpm exec vite build --config scratch/music-frost-2026-11-12/vite.config.ts --configLoader runner`: exit0,3,018 modules,5m1s. Log: `scratch/music-frost-2026-11-12/fixture-build.log`.
- `node scripts/verify-activity-shelf.mjs <existing-runtime-node_modules> <existing-chromium-1248> http://127.0.0.1:1468 scratch/music-frost-2026-11-12/rendered-final`: **123 checks, zero browser exceptions**, exit0. Includes both themes,1440/1000/800/390px headers, control-room context, real fixture session ownership, collapse/focus, artwork errors/recovery, absent artwork/timelines, overflow access and reduced motion. IPC is isolated fixture data.
- Script syntax and changed-source whitespace checks passed. Git's inherited LF/CRLF notices remain.

The dark/light standalone cards, dark-white-cover/light-black-cover extremes,1440px header and390px header screenshots were inspected. Text and controls remain legible; narrow headers reveal transport through the existing scrollable shelf. All images and the full report are in `scratch/music-frost-2026-11-12/rendered-final/`. The displayed cover is synthetic fixture artwork; production continues to use the actual Windows media session image.

The first development preview on1467 timed out on both browser navigation and a plain HTTP request, before any checks ran. Its initial error capture also timed out; the improved diagnostic retains the retry's zero-check failure in `rendered-dev-retry/failure.json`. The compiled preview resolved verification without changing product logic or timeouts. The first provisional production build was stopped before the final theme scrim, then the stable final source built successfully. No native UI input, Windows release rebuild, installer run or physical music-player control occurred during this task. The installed icon-release EXE and installers remain stale relative to this Music styling and inherited activity changes.
