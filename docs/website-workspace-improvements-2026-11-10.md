# Website workspace improvements — verified 10 November 2026

The user asked to implement the latest suggested improvements while keeping income workflows for the Algerian community as suggestions. This pass delivers saved website progress and the page/section planner. The original FRIDAY design remains; Air stays parked.

## What changed

- **Saved progress:** the attached website opens with its next steps above the creation details. Install, optional database setup, checks, build and preview retain individual attempts, native timestamps and output. Failed retries remain inspectable. The panel adapts Watermelon's Onboarding Checklist structure to existing neutral FRIDAY controls.
- **Honest evidence:** results are tied to the generated folder/receipt, saved brief, page plan, quoted evidence and an explicit file-change marker. SHA-256 identifies that saved context, not a filesystem revision. Later plan changes make checks stale; changes outside the workflow require the user to mark files changed and rerun checks. A currently running preview is distinct from a historical successful start. No delivery-readiness claim is inferred from the counter.
- **History and recovery:** versioned action storage preserves the original v1 key, keeps up to 30 recent attempts per project within a 500-record global bound, and retains unresolved requests. Late cancellation updates its original request. Storage errors withhold current evidence; a failed file-change marker survives in memory and is saved by a later successful refresh.
- **Page planning:** save up to 12 pages with up to 16 sections each; edit page titles, Unicode routes, navigation visibility/order, headings and copy; reorder by keyboard; review the quoted sources. Routes must be local and unique, with a home page. French and Arabic text retain their direction. Approval belongs to the exact plan revision, brief, language and selected evidence; later changes require review again.
- **Approved content handoff:** preparing content saves a unique snapshot and checks ownership again after persistence. The real ProjectWorkspace callback attaches only that snapshot for guided requests, preventing deselected business records and obsolete kits from being reattached. Legacy recipes keep their existing source behavior. Native byte limits include UTF-8 text and the source JSON envelope. Preparing content invalidates earlier check context and never counts as implemented pages.

Production paths: `src/lib/website-page-plan.ts`, `website-readiness.ts`, `website-actions.ts`, `better-tstack.ts`, `business-workflow.ts`; `src/components/project/WebsitePagePlanner.tsx`, `WebsiteReadiness.tsx`, `BuilderStudio.tsx`; `src/surfaces/console/ProjectWorkspace.tsx`; the three website stylesheets. No new dependency or native source change.

## Fresh verification

- `pnpm check`: passed. Log: `scratch/website-workspace-2026-11-10/typecheck.log`.
- Focused integration run: **65/65** tests across planner, progress, Builder, business workflow and prepared-request ownership before the final recovery regression. The added recovery regression was reproduced failing before the fix; its final suite passes **11/11**.
- `pnpm exec vitest run --maxWorkers 1 --configLoader runner`: **472/472 tests, 67 files**, 57.39 seconds on final source. Log: `frontend-tests-final.log` in the same evidence folder. The earlier 471-test run is superseded.
- `pnpm build --configLoader runner`: passed, **2,911 modules, 29.83 seconds**. Existing mixed-import and large-chunk warnings remain. Log: `production-build.log`.
- Compiled browser fixture: **2,062 modules, 21.26 seconds**. Configuration and log are in `scratch/website-workspace-2026-11-10/`; build command is `pnpm exec vite build --config scratch/website-workspace-2026-11-10/vite.config.ts --configLoader runner`.
- `node scripts/verify-website-builder.mjs C:/Users/anesx/node_modules C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe http://127.0.0.1:1437`: **24 checks passed**, zero browser exceptions. Covers nonempty French/Arabic copy, page/section edits and keyboard reorder, language/source approval invalidation, remount, explicit native confirmation, attachment recovery, approved-snapshot scope, retained failed/successful retries, manual staleness, inspectable history, preview failure/stop and legacy recipes. Bounds pass at 1440px, 415px and a 415px pane inside a desktop viewport.
- Final screenshots `planner-narrow.png`, `readiness-narrow.png` and `receipt-desktop.png` were visually inspected. The report and ten final screenshots are in the evidence folder. Earlier `failure.png`/`browser-failure.json` preserve resolved strict-locator and timing failures; `browser-report.json` and `browser-final.log` are the final evidence.
- Independent source review found and resolved the UTF-8 budget, excess-source attachment and failed-invalidation recovery issues. Final scoped forbidden-pattern scan found no TypeScript `any` or JSX inline styles; final diff checks passed.

Browser native IPC and website responses are mocked. These checks verify the actual frontend components and persistence/interaction flow; they do not repeat real generation, package installation, database setup, provider work or native execution. The earlier real four-preset evidence remains in [the live verification report](website-live-verification-2026-11-10.md).

## Artifact state and next work

`dist/` contains the final source. The task-owned fixture server on 1437 is stopped. No native release, installer, installed-app update, external account action, microphone use, publication, commit or push occurred. The installed Windows app still needs a separate rebuild/install to include these and the earlier source changes.

[Seven Algerian income-workflow ideas](plans/algerian-income-workflows-2026-11-10.md) remain suggestions with customer inputs, human effort, deliverables and small pilot criteria. No income is promised. Brand kits, preview feedback/comparisons, browser delivery checks and client handoff packs remain future work; select the next feature explicitly. Preserve inherited uncommitted/untracked work on `master` / `3af2d02`.
