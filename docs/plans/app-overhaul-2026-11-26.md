# FRIDAY application overhaul plan — 26 November 2026

## Goal

Rebuild the FRIDAY desktop experience around a folder-first workspace at 1920×1080 while preserving the existing operator behavior. The supplied references define the visual direction and information hierarchy; the repository constitution, current implementation and user request define the product behavior.

The first implementation target is the physical 1920×1080 desktop and its Windows 125% equivalent (1536×864 CSS pixels). 1280×720 and 390×900 remain regression targets. The overhaul will be staged so every surface stays usable while the shell is being replaced.

## Evidence reviewed

### Supplied images

1. **Futuristic Dark Productivity Dashboard — 2752×1536 JPG and 1672×941 WebP.** These are two variants of the same home-dashboard direction. They use a narrow persistent left rail, a floating top command/search bar, one large task composer, a workspace/folder panel, and a right-hand stack for Now Playing, Timer and AI progress. The strongest idea to carry is the hierarchy: one primary action area with smaller instruments arranged around it. The JPG gives more breathing room; the WebP is the tighter 16:9 composition and is the better density reference.
2. **They're still white and you — 2752×1536 JPG.** This is the folder and project directory direction. The main object is a grid of visually distinct folders with file/app counts, followed by a recent-files table. A right-side sprint/task panel gives the directory an active-work context. This is the primary reference for the new Work landing surface.
3. **Remove the Nav bar with — 2752×1536 JPG.** This is the Library direction: a left contextual index, grouped cards for MCPs/plugins/apps, compact filters and a grid/list switch. Its filename is reference metadata, not a command to remove navigation. The persistent FRIDAY rail remains because it is part of the product's route, keyboard and accessibility model.

The supplied images are design evidence. Their people, metrics, service names, colors and business claims are not FRIDAY data requirements. The exact FRIDAY logo remains an approved asset and the existing violet activity signal remains bounded by `AGENTS.md` and `DESIGN.md`.

### Boot animation video

`C:/Users/anesx/Downloads/App_startup_sequence_transition_b1c9bdfc_1080p.mp4` was inspected with FFprobe and representative frame extraction.

- 1920×1080 H.264, 24 fps, 3.92 seconds, 94 frames.
- AAC stereo at 48 kHz. Audio is silent for roughly the first 0.46 seconds and the final 0.35 seconds; the active middle is a short restrained cue, not a loop.
- The visual sequence starts on a near-black atmospheric field with a centered white FRIDAY mark.
- The mark holds as the first shell traces appear, then scales down and travels toward the left rail position.
- The shell, top controls and dashboard instruments resolve in layers while the logo finishes its move into the navigation position.
- By roughly the final third, the dashboard is fully readable and the transition settles into a static idle state.

The implementation target is a one-shot boot state with a skip path and reduced-motion fallback. The video is a timing and staging reference; it is not copied into the product as a looping background. The existing `HudBootSequence` and `FullscreenReveal` remain separate behaviors: boot can introduce the normal shell, while fullscreen and spatial control-room mode remain available through the existing window-mode path.

### Existing application map

The current app already has the behavior needed for the overhaul:

- `Console` owns the shared shell and routes; `Rail` owns the primary navigation; `FridayOSShell` owns the spatial/fullscreen control-room presentation.
- `workspaceRoutes` currently groups Home, Talk, Work/Apps, Monitor, Library and Settings, with deeper routes for projects, studio, analytics, history, automations, browser, review, code search, utilities, map, cameras, recordings, activity, telemetry, memory, extensions and audit.
- `WorkbenchShell` owns project files, tabs, splits, the explorer, AI work dock, quick open, drag/drop and layout persistence.
- `CommandCenter` owns the Home command surface; `ProjectsTab` and `ProjectWorkspace` own project work; `SkillsTab` and extension components own Library; `ChatTab` and the voice components own the voice-first conversation surface.
- `useFriday`, `useWindowMode`, `useWorkbench`, `useProjects`, `useDailyWork`, settings persistence and the Tauri IPC layer already provide route state, window state, work ownership, drafts, provider configuration, native files and recovery.
- The latest verified revision includes bounded Brand Studio board history and native asset restoration. It must remain intact while the visual shell changes.

## Reference lock

**Primary direction:** folder-first frosted workspace based on the directory reference, using the compact dashboard reference for the Home command surface.

**Preserve:** the continuous atmospheric canvas, narrow persistent rail, compact floating header, folder cards with clear metadata, readable content plates, bounded instrument panels, and a distinct primary task composer.

**Borrow:** the dashboard's right-side activity stack and the Library reference's contextual left index/filter row. Adapt both to FRIDAY's real routes and state.

**Role rules:** purple is reserved for active work, selected navigation, focus and adjustable controls; cyan/slate and restrained warm light remain atmosphere/material roles; semantic success, confirmation and failure keep explicit labels/icons. Dense chat, code, diffs, tables and settings use high-opacity content plates.

**Reject:** removing navigation, deleting fullscreen, phone-sized cards in the desktop shell, decorative green activity signals, invented metrics, a separate background scene for every card, and a generic dashboard full of equal-weight tiles.

**Geometry:** retain the 8px grid and existing Frosted Shell hierarchy: 32px shell, 24px panels, 16px nested surfaces, 12px standard controls, 8px compact controls. Keep the verified compact desktop chrome as the starting point: 56px header, 64px rail, 288px AI dock, 176px project switcher, 192px Settings index and 16px content padding.

## Information architecture

The visible product model becomes:

```text
FRIDAY shell
├── Home       command composer, active work, recent folders, compact instruments
├── Talk       Heard → Plan → Doing → Result conversation and voice controls
├── Work       folder directory → folder/project hub → files, tabs, studio tools
├── Monitor    map, cameras, recordings, activity and telemetry
├── Library    extensions, memory and audit, grouped by type and workspace
└── Settings   provider, voice, appearance, shortcuts, storage and companion controls
```

Work is folder-first:

1. The Work landing surface shows folders as the primary navigation objects, with count, last activity, active apps and a compact status line.
2. Selecting a folder opens its project hub. The hub keeps the existing project identity, files, tabs, snapshots, AI work and studio actions.
3. Recent files are a secondary table/list below the folder grid, with quick open, drag/drop and existing ownership checks unchanged.
4. The right context panel is stateful: active sprint/task information when available, otherwise recovery, recent activity or the next useful folder action.
5. On small widths, folders become a single-column or horizontal snap list and the context panel becomes an explicit drawer. Essential actions stay discoverable.

Library follows the same grouping model as the reference: All, Installed, Active, Pending setup, Favorites and Updates, with status/category/sort filters and grid/list views. It keeps current MCP, plugin and app actions rather than presenting decorative marketplace cards.

## Implementation phases

### Phase 0 — inventory and visual contract

- Freeze the current verified density revision and preserve the previous executable.
- Add a component/surface inventory to the implementation plan as each route is migrated.
- Define shared tokens for shell geometry, folder cards, content plates, grid gaps, panel hierarchy and window-safe spacing before changing individual screens.
- Add a route-preservation matrix covering every `ConsoleTab`, saved route, command-palette command and keyboard shortcut.

### Phase 1 — shell and layout primitives

- Recompose the shared shell around one atmospheric field, the persistent rail, compact header and route-local navigation.
- Replace ad hoc panel sizing with reusable shell, panel, instrument and content-plate classes using the current tokens.
- Keep native minimize, maximize, close, drag, F11 fullscreen and the control-room reveal available in the header/window mode state.
- Make the boot transition mount once per launch, expose a skip action, honor reduced motion and never run an idle animation loop.

### Phase 2 — folder-first Work directory

- Rework the Projects/Work landing surface into the folder grid, recent-file list and right context panel.
- Reuse `useProjects`, `useWorkbench`, `ProjectExplorer`, snapshots and native file opening rather than creating a second project model.
- Preserve project selection ownership across async open, AI, file and save operations.
- Keep the existing project workspace as the destination after a folder is selected; do not bury files or tabs under decorative cards.

### Phase 3 — Home command dashboard

- Rebuild Home around one primary command composer and a compact, weighted bento: active work, workspace/folders, music/timer and recovery/AI status.
- Preserve the existing quick actions, command palette, voice input, mute state, wake-word state, recovery inbox and live activity widgets.
- Use actual state for all metrics and show an intentional empty state when no activity exists.
- Keep the composer aura as the only continuous active-state effect; static atmosphere and glass reflections do not animate.

### Phase 4 — Library and contextual panels

- Apply the Library reference's grouped grid, contextual index, filters and view switch to `SkillsTab` and extension surfaces.
- Keep MCP setup, sign-in, browsing, installed/active/pending states, favorites, updates and workspace filtering functional.
- Preserve dense source/result panels as readable content plates and keep keyboard focus visible.

### Phase 5 — boot and motion integration

- Implement the video-derived staged reveal with CSS transform/opacity only and the existing 120–220ms transition law for ordinary route changes.
- Use a centered logo hold, a shell trace/fade, a logo-to-rail transform and dashboard layer reveal; do not animate blur or gradients.
- Keep an explicit skip/instant path and make reduced motion land directly in the ready shell.
- Verify the boot sequence does not delay voice readiness or change the saved route.

### Phase 6 — regression and release evidence

- Run the full frontend suite, TypeScript, production build and compiled fixture checks.
- Exercise Home, Talk, Work folder selection, project file opening, Library setup, Settings, fullscreen and spatial control-room mode in a real native isolated profile.
- Capture both 1920×1080 physical and 1536×864 at 125% scaling, plus 1280×720 and 390×900, in dark and light themes.
- Check no horizontal overflow, no clipped window controls, no hidden essential actions, no focus regressions and no idle Orb/requestAnimationFrame CPU loop.
- Build a new native executable only after source/dist freeze, hash it, preserve the previous executable and update the continuity handoff.

## Behavior preservation matrix

| Area | Must remain functional during and after overhaul |
| --- | --- |
| Voice | Local speech, mic mute, wake word/push-to-talk, editable Heard text, Plan/Doing/Result contract, cancellation and barge-in behavior |
| AI | Configurable OpenAI-compatible endpoints and exact model names, provider selection, streaming, approvals, confirmation tiers, result ownership and recovery |
| Workspaces | Project identity, folders/roots, files, native open/drop, tabs, splits, explorer, quick open, snapshots, layout persistence and drafts |
| Studios | Brand, web, video, motion, scene, node and utility workflows, including current Brand Studio history and original asset retention |
| Library | MCPs, plugins, apps, memory, audit, setup/sign-in, active/pending/favorite/update states and workspace filters |
| Monitoring | Map, cameras, recordings, activity, telemetry and inspector mode |
| Window | Minimize, maximize/restore, close, drag, F11 fullscreen, exit fullscreen, spatial/control-room reveal and saved presentation state |
| Safety/accessibility | Confirmation tiers, undo receipts, keyboard shortcuts, focus visibility, reduced motion, readable contrast and narrow-pane behavior |

## Acceptance gates for the overhaul

The overhaul is ready for release review when all of the following are true:

1. At 1920×1080 the Home and Work directory show the primary task/folder content without the large unused bands visible in the old layout.
2. At 1536×864 with 1.25 DPR the same layout remains legible and the first useful folder/action row is visible above the fold.
3. At 1280×720 the shell remains usable through compact spacing, scroll or drawers; no essential action is removed.
4. F11 still enters and exits fullscreen, Escape/Alt+Enter exits the spatial surface where supported, and maximize/restore stays separate from fullscreen.
5. The boot animation is one-shot, skippable, reduced-motion safe and settles into the same saved route without changing application behavior.
6. Folder selection is the primary Work path, files and recent activity remain real, and project/workbench behavior remains reachable in one clear step.
7. Full tests, TypeScript, production build, compiled browser checks and native smoke checks pass with no new dependency or schema change.

## Next implementation slice

The original Phase1+Work slice is now present in the inherited working tree, alongside the Home/widgets, grouped Library and startup reveal. The27November continuation implements the bounded Library lifecycle/favorites/display slice described in [library-adoption-2026-11-27.md](library-adoption-2026-11-27.md). Earlier compiled evidence includes53Library workflow checks,64shell checks and the existing connection/app flows. The first native run exposed a caught frontend validation defect: the new folder `directory` route was absent from the daily-preference enum. Its initial14-check failure and intermediate16-check harness failure remain diagnostics. A continuation on the older1bc8831c…cc8e6EXE then passed37native Library checks with zero page exceptions/listeners, including native extension enablement and retained package/AppID favorites. Those37checks do not certify the later directory repair, and earlier counts are not added together as one run.

The narrow frontend directory-enum repair now has final TypeScript/production-build exit 0 (Vite 42.82s), **1,071/1,071 tests in 120 files**, an isolated fixture-build exit 0 and **76 compiled directory checks** across 1920×1080, 1536×864@1.25 DPR, 1280×720 and 390×900. The new checks cover actual directory→hub→Folders/Today navigation and the frontend preference save/reload path, including caught project/enum banners and unexpected-action checks; their native IPC is synthetic. Reports and retained diagnostic captures are in `scratch/library-adoption-2026-11-27/`.

**Historical native build completed; final directory smoke was not executed.** The local no-bundle build started 27 November 2026 at 13:50:04 UTC (root exec session 2721) and completed in **11m40s**, SHA256 `fba38e49c7038152c89e897df801d617048e3611666ad2a029c500569d909fe2`. Hash verification confirmed 714 source/config/public files and 100 dist files remained immutable and unchanged under `scratch/library-adoption-2026-11-27/final-native/`. The prior 1bc EXE is preserved as `friday-before-library-directory-fix-20261127.exe`. The user rejected visual fidelity before the final isolated directory/persistence smoke ran, so that build has no passing final native smoke report. The freeze was released for the requested visual corrections; active work is now governed by [reference-fidelity-2026-11-27.md](reference-fidelity-2026-11-27.md), superseding this plan's prior native-finalization state. At that handoff, no native build or native pass for those corrections had been claimed; the later fidelity build is recorded separately below. Preserve the frontend results, older native reports and diagnostic failures above as historical evidence rather than combining their gates. At that historical handoff, this slice and the whole overhaul remained incomplete, with no installer/installed-app update. The prepared smoke helper was intended to reuse the proven scratch profile without reinstalling/re-enabling/re-favoriting its existing data when native verification resumed. Native execution/provider/speech behavior and private profiles remain outside this slice. Exact recent-record/task navigation in the folder directory and its contextual panel remains a subsequent product task, preserving the existing project/workbench model.

**Later reference-fidelity builds — native header correction verified locally:** The first local **9m53s** build produced a **71,114,240-byte** EXE, SHA256 `1456ed2d2a9b74ba8e2eec1681580f9a9710d5505dbd2c06c6b12a6d2af12c2e`, with **715 source + 100 dist hashes matched**; it passed **116 native checks with 16 captures**. Visual review then found legacy global Home CSS overriding the production header. Only `src/styles/reference-shell.css` specificity and wrapper resets changed. The final late-style-order guard passed **77 checks with 18 captures**, and the fresh production CSS build exited **0 in 52.40s**. The corrected local no-bundle native build exited **0 in 12m22s**, with **715 source/config/public + 100 dist hashes matched**, EXE **71,114,240 bytes**, SHA256 `f4b3fc4f67d1a76e05d9c65b3159c41406f4ffa6208f794aea444c0124415c13`. Its focused native header check passed **56 checks / six captures / zero page errors** in `scratch/reference-fidelity-2026-11-27/native-header-fix/header-native-1795801352207/report.json`; bright theme was restored, the helper's captured processes were gone, and CDP **49392** had zero listeners. These are separate stages, not a combined test count. The CSS-only hash guard retains the completed JavaScript/lifecycle evidence without repeating it. See [reference-fidelity-2026-11-27.md](reference-fidelity-2026-11-27.md) for canonical final evidence and scope; no installed-app replacement, private-profile change, or whole-overhaul/user-acceptance claim follows from this local verification.
