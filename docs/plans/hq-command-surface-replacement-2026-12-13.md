# FRIDAY HQ command surface replacement — 13 December 2026

## Goal
Replace the two rejected Home layouts with a compact operations cockpit that uses the user’s workflow-editor, command-composer, workspace-navigation, and precise-inspector references while preserving FRIDAY’s real task and review behavior.

## Evidence and direction
The attached Home screenshots are anti-references: the oversized headline, detached multi-column card dashboard, wasted canvas, and repeated large empty states are to be removed. The other supplied screens contribute a narrow persistent navigation/workspace lane, a compact command-first entry surface, dense actionable rows, and a clear properties/inspector hierarchy. 21st.dev returned approval queue, workspaces, command palette and project-switcher patterns, but its code fetch is unavailable at today’s allowance. Watermelon returned navigation patterns and dashboards, not a command/task workbench. Inspo’s best matches were generic dark SaaS marketing screens, so they are not a product UI source. The implementation will adapt FRIDAY’s existing primitives and handlers; no dependency or new functionality is needed.

## Plan
1. Preserve the command, voice, workspace, history, ownership, review, cancellation, file, snapshot and undo logic; recompose the JSX into a compact workspace navigator, short HQ header/composer, current instruction, and one queue/output board with workflows after it. Check existing focused tests and DOM hooks remain valid.
2. Replace the scoped Home CSS with an intentionally dense, full-width control surface; define concentric 32/24/16/12/8px radii, one border per surface, readable content plates, distinct active/review states, keyboard focus and reduced motion. Check 1440/1024/800/390px dark/bright layouts.
3. Update the isolated Home verifier for the new layout, states, keyboard reachability, no horizontal overflow, and exact radius/border rules. Inspect fresh desktop, tablet and mobile captures.
4. Run focused Command Center/ownership tests, `pnpm check`, the production build, and scoped `git diff --check`; record exact results in `DESIGN.md` and continuity notes.

## Risks
The new layout must not redirect an in-flight turn or undo to the currently selected workspace. Narrow panes must preserve access to every workspace view without clipping. Browser mocks cannot prove native Windows execution, speech hardware, or provider behavior.

## Implemented replacement — 14 December 2026

Home now uses the compact 224px workspace navigator, short HQ header/search, bounded composer, conditional instruction/recovery region, and one queue/output board. The wider output area retains completed requests even when documents are open; workflow links follow it. Desktop and narrow themes use the 32/24/16/12/8px hierarchy with one separator per row and rounded outer-composer focus. The rejected greeting, detached dashboard cards, duplicate media widgets and bottom dock are removed. Exact-file navigation selects the document after changing routes.

Review also found stale project context in conversation navigation. Search and Home queue/result/review links now derive context from the destination conversation's saved project association, clear prior source/task selection, and clear personal context for unassociated conversations. They preserve dirty main/side files, side selection, exact message targets and in-flight request ownership. Four new Home cases and four new search cases reproduced the defects before repair. Focused Command Center/turn/approval suites pass 36/36 across three files; search passes 8/8. Red/green Home receipts are `scratch/hq-command-center-2026-12-13/hq-navigation-{red,green}.log`.

The final isolated Home run and full-shell run pass on the repaired source; exact receipts are below. The earlier 73-check `replacement-verifier-v4` and original 57-check `final-verifier-v4` are historical.

Requested Color Space (`color-space@3.5.0`), Master CSS (`@master/css-mcp@2.1.10`), Better Icons, Melta UI (`melta-ds-mcp@1.9.1`) and Kokonut UI (`https://kokonutui.com/mcp`) entries are present in the local Codex configuration, verified on 14 December. Their tools were not exposed in this session. Available 21st.dev, Watermelon and Inspo catalogs were searched; no suitable complete HQ implementation was available, so existing local components were composed without a new runtime dependency.

## Final verification — 14 December 2026

- `scratch/hq-home-2026-12-13/replacement-verifier-v5/report.json`: 73 checks, 18 captures, 0 page errors; isolated dark/bright 1440/1024/800/390px, multiline/focus/radii, instruction/review/undo and truthful empty/error states.
- `scratch/hq-home-2026-12-13/shell-search-v10/report.json`: 57 checks across 16/16 passing scenarios, 10 captures, 0 page errors/unexpected IPC; full-shell dirty files, exact conversation/message search, chooser/drop fixtures, project setup, restoration and late hydration. Desktop and 390px dark/light captures plus isolated 1024px/contract/review captures were visually reviewed.
- Focused command/turn/approval 36/36 and search 8/8 tests pass. Home red/green logs remain in `scratch/hq-command-center-2026-12-13/hq-navigation-{red,green}.log`; final search log is `final-search-2026-12-14.log`.
- Fresh `pnpm check` and `pnpm build --configLoader runner` exit 0; 3,223 modules, Vite 51.71s. Existing mixed-import and >800 kB chunk warnings remain. Logs are `final-{typecheck,build}-2026-12-14.log` in the same evidence folder.
- Both verifier syntax checks and scoped `git diff --check` pass; six production hashes have zero drift (`final-source-after-build-2026-12-14.json`).

The final 21st code review of the three primary UI files reports 0 errors, 1 warning and 1 suggestion. The warning is existing autofocus on the user-opened search dialog, retained so keyboard search starts in its input; the suggestion concerns the static composer shadow color, which follows the approved material treatment. Two long JSX lines were outside that checker's line limit; browser and TypeScript gates cover their behavior. No source edits followed the passing build.

Earlier failed shell attempts are preserved. Their obsolete overview assertions, stale no-watch fixture and route-exit/subscription timing are superseded by v10; native drop now waits for a live callback through the fixture rather than a fixed sleep or event retry. Owned QA server on port 1478 is stopped. Browser IPC/speech mocks do not certify native Windows, microphone, live providers or latency. No dependency, commit, native package, installation or publication occurred; installed Windows artifacts predate this source. The final checkpoint is also near the top of both continuity handoffs.
