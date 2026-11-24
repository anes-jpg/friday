# Screenshot and Map business window repairs — 11 November 2026

The user reported screenshot issues in website preview/chat and a smaller desktop window, then clarified that the first Map business-to-website window should use a bento grid.

- `WebsiteProjectDialog.tsx` and `website-project-dialog.css`: business-first asymmetric bento grid; readable goal/direction summaries with in-card editors, language choices and stack selection. Existing business projects reopen without replacing their saved brief. The original sources/tasks/Builder flow is retained.
- `website_preview.rs`, `website-actions.ts`, `website-readiness.ts`, `BuilderStudio.tsx`: read-only installed-framework/Node setup status. Missing dependencies guide reviewed installation and block preview submission before a new thread/approval. Transient preview states and changed roots are rejected. Actual server failures remain retryable when setup is ready. Native execution still rechecks the captured root and Red approval.
- `chat-approval.ts` and `ChatTab.tsx`: saved website approvals bind to the exact native run/thread/message. Human action details replace duplicated raw JSON; technical arguments remain inspectable. Real file diffs stay expanded. Stale plans, cancellation and terminal failures cannot retain an executable old approval; ordinary JSON answers remain intact.
- `workspace-polish.css`: all five native window controls stay reachable in the top-right; secondary tools form an intentional narrow-screen row. Short windows keep Settings inside the rail.

No dependencies were added. Violet activity semantics and the existing Surface/Voice/Confirmation laws remain intact. Widgets shadows match the constitution and were retained.

## Verification

- `pnpm check`: exit 0. `pnpm exec vitest run --maxWorkers 1 --configLoader runner`: **523 tests / 71 files**, exit 0 (136.45s under concurrent fixture compilation). Logs: `scratch/screenshot-repairs-2026-11-11/typecheck.log`, `final-tests.log`.
- New preview submission/ownership regression: removing the gate reproduced **3 failures**; restoring it passed the 31-test file. Related initial focused suite passed 52 tests, followed by the final suite above.
- `src-tauri/test-native.ps1 -Filter website_preview`: **10 native tests**, exit 0, including actual Node server readiness, process cancellation, owner changes and stopping, plus read-only missing/invalid/ready setup. No real user website was installed/launched. Log: `scratch/screenshot-preview-2026-11-11/native-preview.log`.
- Compiled browser checks: **34 bento/setup**, **24 existing Builder**, **16 chat approval**, **68 native-header geometry**, no browser exceptions. Header red fixture reproduced eight failures; green header stays 56px at screenshot widths and Settings fits within a 500px window.
- Screenshots were inspected in bright/dark desktop and narrow layouts. Bento/setup/header/Builder use the combined fixture on port 1457; Chat uses a normalized isolated fixture on 1458. Browser IPC is mocked and is separate from native process evidence.
- Scoped diff and verifier syntax checks passed. Repository-wide whitespace checking finds five inherited trailing-whitespace lines in `memory/db.rs`, `store.ts`, and `theme.css`, outside this task; they were preserved.

Evidence: `scratch/screenshot-repairs-2026-11-11/browser/report.json`, `chat-approval/report.json`, `responsive-header/green/report.json`, and `scratch/website-workspace-2026-11-10/browser-report.json`. The combined fixture build passed in 37.21s with existing large-chunk warnings. Production/native artifact status is recorded in the current-state handoff after build completion.

Production frontend build passed in1m45s; log `scratch/screenshot-repairs-2026-11-11/production-build.log`. Four supplemental actual bright/dark desktop/narrow Chat geometry checks passed (`chat-approval/visual-report.json`), and corrected theme-labelled screenshots were inspected. Both task verification servers are stopped.

The supported no-bundle Windows executable build exited0 after21m44s. `src-tauri/target/release/friday.exe` is68,513,280 bytes, SHA256 `6917b6c8db992ed7d4ac4f4cf2e4dfaf56f926c0f85f29681de885b861f827c3`. The build helper captured/rechecked unchanged source/resource/frontend inputs and the parent independently compared the actual executable hash with `scratch/screenshot-repairs-2026-11-11/release-exe-verification.json`. Build log: `release-exe-build.log` in that folder. The installed copy/old installer packages were not replaced, and native UI smoke of this EXE has not run. Source/native process evidence and compiled mocked UI evidence remain distinct.

Research: FRIDAY DESIGN.md and the supplied screenshots own the visual direction; Watermelon Bento 1 owns the asymmetric grouping. Refero live style lookup returned NO_SUBSCRIPTION; its bundled craft supplied form/accessibility guidance. The plan and decision ledger are in `docs/plans/screenshot-repairs-2026-11-11.md`.
