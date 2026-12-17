# FRIDAY reference fidelity correction — 27 November 2026

## Folder-first workspace grid refinement — 28 November 2026

The opened-folder request was refined after visual review: folders already represent the work, so the workspace must not add a second folder strip. `ProjectWorkspace.tsx` now uses the selected folder as the page context and arranges the existing work routes into a responsive bento/grid composition with a composer, real status, grouped tools, and folder-scoped recent records. `Console.tsx` suppresses the app-wide route strip while the folder is open. CSS keeps the Frosted Shell radii/material hierarchy, readable content plates, bounded violet selection, and reduced-motion rules.

MCP-first reference searches covered Inspo, Watermelon, 21st.dev, and ReUI. Their results were useful for grid/card composition but did not provide a matching folder-aware FRIDAY surface, so local primitives and actual existing routes were retained. No new dependency or fabricated metrics were used.

Validation: live browser fixture passed; focused workspace tests **9/9**; `pnpm check`; `pnpm build`; script syntax; and `git diff --check` all passed. Desktop and phone screenshots were inspected in `scratch/folder-workspace-grid-2026-11-28/`. Native embedding remains pending because no Windows rebuild was requested.

## Folder hub bento continuation — 28 November 2026

The opened-folder workspace was redesigned in place. `ProjectWorkspace.tsx` now presents a dominant next-step/work composer surface with supporting folder, sources, progress and checkpoint cards. The visible tab wall was replaced by a compact grouped workspace-tools menu that preserves every existing route and callback. `project-workspace.css` adds the responsive frosted bento grid, state treatments and mobile collapse; no new dependency or data model was introduced.

Verification: `pnpm check`, focused 56-test workspace/Home/Library/live-activity suite, `pnpm build`, and the reference fixture **136 checks / 24 captures** all passed. The fixture verifies existing-view navigation and closure by Escape or view selection. Desktop and 390px hub states were visually inspected. The Windows executable was not rebuilt and remains at its prior hash; release packaging was not requested.

## Frosted-material continuation — 28 November 2026

The user called out that the earlier result looked like tinted black panels. The final material pass strengthens the shared atmospheric field and lowers the dark pane opacity so Home cards visibly diffuse the scene beneath them. `src/styles/frosted-shell.css` owns the shared tokens; `src/styles/reference-shell.css` scopes the Home material and applies static blur/saturation to the primary panes and composer without changing handlers or data.

Evidence: browser fixture **128 checks / 24 captures** at 1920×1080, 1536×864/125%, 1280×720 and 390×900 in both themes; `pnpm check` passed; focused Home/Library/live-activity tests **54/54**; `pnpm build` passed. Native freeze and material verification live under `scratch/reference-fidelity-2026-11-27/native-glass-final-2/`; the executable is 71,114,240 bytes with SHA256 `72a5d604c7ea3efe4df3e12edea9731449e211b2f068bf01a309f8b0880054ab`. The native run passed **58 checks / six captures / zero errors**, including native blur/translucency assertions, and cleaned its owned process tree. This is ready for the next visual review; user taste acceptance is still open.

The user rejected visual similarity after the workflow continuation. This plan records the resulting reference-based correction and its completed local verification on 27 November 2026. The original images were reopened and compared before composition changes; functional tests alone were not treated as visual acceptance. The final source/dist freeze is released, with no pending build/header check or further rebuild required for this slice. User taste acceptance remains unclaimed.

## Reference lock and initial gaps

- Folder reference: `C:/Users/anesx/Downloads/They're_still_white_and_you_73968af5_2K.jpg`. Open center, compact four-column layered/tinted folders, recent-files table below, one bounded task context column. The initial flat, tall folder silhouettes and two competing right columns did not reproduce it.
- Home reference: `C:/Users/anesx/Downloads/Futuristic Dark Productivity Dashboard (1).webp`. Left command hero/composer and central workspace occupy the upper band; four outcomes sit only under those two columns. A weighted Music/Timer/AI stack spans the right side. The initial equal widget rows and outcomes spanning under them broke the hierarchy.
- Library reference: `C:/Users/anesx/Downloads/Remove_the_Nav_bar_with_e7b3bb05_2K.jpg`. One contextual index, compact lifecycle/filter toolbar and grouped compact cards. Preserve primary rail/fullscreen as explicitly required; filename does not authorize removal.
- Shared reference chrome is floating search/instrument groups over charcoal atmosphere, not a filled full-width bar or multiple boxed navigation bands. Root DESIGN.md/AGENTS.md still govern geometry, selected violet, local speech, reviewed execution and real data. The exact supplied app logo remains.

Watermelon searched `dark frosted productivity dashboard workspace file folders music timer command`: Astrix, Demostack, Jobtracker, Tallie and Agndex results are unrelated production dashboards and add no close folder/material match. Reuse existing local components and author scoped CSS/markup from the supplied references; no dependency or unrelated replacement dashboard.

## Executed scope

1. Correct shared shell/material/chrome on Home, Work directory and Library, preserving saved pane visibility/routes/native window actions and narrow behavior.
2. Recompose Home, folder directory and Library in separate owned files; preserve all actual handlers, ownership, statuses and local data.
3. Render compiled actual components with representative synthetic fixtures (clearly test-only), compare 1920 and1536@125% directly with originals, inspect dark and bright/narrow regressions. Iterate composition before another native build.
4. Run only checks justified by changed files, TypeScript and production build. Record actual outcomes. Refresh local native binary only after visual QA; do not install or touch private profiles.

## Implemented and verified

- Shared overview chrome is now floating search/actions plus a compact native route-tools menu. The primary rail, native window actions, saved workbench visibility and explicit file actions remain. Workbench children stay mounted across directory/hub changes; asynchronous file actions retain route ownership.
- Home uses hero/workspace across the upper left/center, four outcomes below those columns, and a weighted Music/Timer/AI stack spanning the right. Compact desktop removes redundant workspace decoration and recovers dock space. Idle and active labels derive from actual state.
- Directory uses compact4×2 layered tab/paper/pocket folders on the open canvas, actual service icons/counts, a bounded recent table and one selected-project/task context. Library uses a contextual index, one lifecycle/sort/layout toolbar, compact3-of-N group previews and actual category/setup actions.
- Completed pre-header-CSS behavior gates: TypeScript0; production build0/41.74s;1071tests/120files;128unique visual/navigation checks and24captures;53Library workflow checks;76directory persistence checks;13file continuity checks in6cases. Syntax/CSS/scoped diff checks also passed. Evidence lives under `scratch/reference-fidelity-2026-11-27/`.
- Reference-composition captures before the late-CSS-order follow-up: `browser-verified/` at1920×1080,1536×864/125%,1280×720 and390×900, both themes. `browser-qualified.json` combines those completed stages with the targeted390 rerun after fixing a verifier lazy-mount race. The1280 short window is verified to scroll to its dock;1536 and1920 keep it fully visible. Earlier failed reports are retained, not overwritten.
- First fidelity native build completed9m53s,715source+100dist matched, EXE71,114,240bytes/SHA256 `1456ed2d2a9b74ba8e2eec1681580f9a9710d5505dbd2c06c6b12a6d2af12c2e`;116native checks/16captures passed in `native/fidelity-native-1795799582646/`. Real directory/reload, retained exact Xbox favorite, extension registry and Library preferences were verified. All owned process identities and49390 listener cleaned up.

## Production-order visual follow-up

Native image QA found a real cascade difference hidden by the fixture import order: old global Home rules overrode the new shared header (399px search/384px action shelf instead of353.28/480 at1536). Released the first native freeze. Only `src/styles/reference-shell.css` changes: approved-route specificity beats old Home rules; wrapper decoration is cleared; desktop shelves receive the full480px column so a previously narrow shelf cannot remain trapped by reserved arrow columns. Narrow scrolling controls remain.

**Completed targeted CSS guard:** `scripts/verify-reference-header-order.mjs` deliberately appended the legacy stylesheet last across three desktop sizes, two themes and three routes: **77 checks / 18 captures passed** in `header-order-final/`. The fresh production build exited **0 in 52.40s**. The build wrapper verified that only `src/styles/reference-shell.css` differed from the prior source inputs; no JavaScript/Rust/dependency change was introduced. The already completed **1,071 tests / 120 files** and **116 native lifecycle checks / 16 captures** were retained, not repeated.

**Final local native build:** `native-header-fix/` build exec **29260** exited **0 in 12m22s**; all **715 source/config/public + 100 dist hashes matched**. Current `src-tauri/target/release/friday.exe`: **71,114,240 bytes**, SHA256 `f4b3fc4f67d1a76e05d9c65b3159c41406f4ffa6208f794aea444c0124415c13`. The preceding 1456 executable remains preserved.

**Final focused native header check:** `native-header-fix/header-native-1795801352207/report.json` passes **56 checks / six captures / zero page errors**. Actual native DPR was **1.25**. Final visual review inspected the 1536 Home and 1920 Folders/Library captures: the header fits all five actions and Home retains its full footer. Failed targeted reports `header-native-1795801129936` (transient Skip intro click) and `header-native-1795801213272` (deferred Library route) remain intact; only scratch-helper timing/navigation fixes preceded the passing run. These failures are not passing counts and did not cause product-source workarounds.

**Final closeout:** `native-header-fix/final-verification.json` and `native-build-state.json` record **complete / freeze RELEASED at 17:44:55 UTC, 27 November 2026**. Bright theme was restored. All **nine captured process identities** were gone, with **zero survivors**, ports **1507 / 49390 / 49392** at zero listeners, and no FRIDAY/cargo/rustc process remaining. No current freeze, build or header verification is pending; do not rebuild or repeat completed JavaScript/lifecycle stages for this slice.

## User-requested transformation continuation — 27 November

The user rejected the previous delivery. Compare the current Home, folder directory and Library captures against the exact supplied references again; the header-only correction did not address the remaining composition, widget use of space, folder tint/layering, or category-card density. Adjust the real screens while preserving their real data, workflows, narrow behavior and existing saved preferences.

1. Home: restack the workspace with compact real destinations and enlarge media/timer instruments without inventing playback, timer or task progress.
2. Folder directory: retain the reference's four-column landscape geometry and warm/cool translucent paper pockets; render only the user's real folders, files and tasks.
3. Library: use the contextual index and compact grouped card rows for genuinely available catalog results; keep saved grid/list state.
4. Review actual built fixtures with clearly synthetic seeded records at1920×1080,1536×864/125%,1280 and390; inspect dark and bright screenshots and preserve native handlers.
5. Run focused verification, the type check and production build; rebuild and verify the local Windows executable only after source/screens stabilize.

Catalog fallback evidence: existing Watermelon searches found unrelated dashboards and no music-player or folder-directory implementation suitable for FRIDAY. Adapt its existing local components and current Frosted Shell tokens; do not add dependencies or copy demo data into production.

## Verification limits

The final six captures are a short production-header check, not a full Windows inventory audit. Library retains the saved list layout and its short capture can still show inventory loading. The separate 116-check native journey verified the exact retained Xbox favorite, extension registry and saved Library preferences; it does not broaden this header check into full inventory coverage. Browser fixtures contain clearly synthetic projects/native IPC. No voice/speech performance, live media/account connectivity, installed-app replacement, private-profile/provider/account change, whole-overhaul perfection or user taste acceptance is claimed.

## Historical proof

The earlier Library/enum slice passed1071tests,76compiled directory checks,53Library and64shell checks plus existing connection/app scenarios. Prior local no-bundle compile completed11m40s with714+100unchanged input hashes, SHA256 `fba38e49c7038152c89e897df801d617048e3611666ad2a029c500569d909fe2`. Freeze released because user requests visual rework. Its final native directory smoke was not executed and is not a pass. All prior reports/failures and backups remain intact. No installed-app replacement or user taste acceptance is claimed.
