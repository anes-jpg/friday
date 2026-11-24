# Real Better T Stack workflow verification — 10 November 2026

The user explicitly renewed authorization for real generation, dependency installation and local application validation. Previous approval-service failures are historical; they are not a reason to stop the newly authorized work. Preserve the original FRIDAY UI and all inherited work.

Plan:
1. Exercise pinned official 3.49.0 generation through FRIDAY's real Red review, durable receipt and attachment path, using isolated scratch projects and databases.
2. Run installation, database setup where applicable, checks and builds through the existing reviewed project-command runner. Diagnose real failures before changing the integration.
3. Start each framework through managed preview, inspect the actual rendered applications and verify shutdown. Record generator, native, framework and browser evidence separately.
4. Run focused regressions, update the handoff and suggest further workflow features without silently implementing those suggestions.

`better_tstack_live_tests.rs` adds an ignored, explicitly opted-in native integration fixture. `src-tauri/test-native.ps1 -Filter better_tstack_live_native_workflow -IncludeIgnored` runs it. Set `FRIDAY_WEBSITE_SMOKE_PRESET` to business/portal/dashboard/content, `FRIDAY_WEBSITE_SMOKE_PHASE` to generate/install/database/check/build/preview and optionally `FRIDAY_WEBSITE_SMOKE_MANAGER` (default npm). The fixture stores project files, SQLite data, approval previews and results only in `scratch/bts-live/<preset>-<manager>/`; failures and generated files are retained. Generation refuses an existing destination. Ordinary tests never perform these network/install operations.

Preview optionally holds for `FRIDAY_WEBSITE_SMOKE_HOLD_SECONDS` (at most 600 seconds) to allow browser inspection; its status JSON identifies the exact stop marker. No user account, provider call, cloud provisioning, deployment or installed FRIDAY update is part of these checks.

## Final verified result

All four real official scaffolds completed native generation/attachment, installation, checks, builds, managed preview, browser verification and shutdown. Portal and Dashboard also completed `db:push`. No browser/native responses were mocked. The exact successful phase directories and HTTP/Stop results are indexed in `scratch/bts-live/verification-summary.json`.

| Preset | Manager | Install / check / build | Local schema | Browser at 1440px / 415px | HTTP / Stop |
| --- | --- | --- | --- | --- | --- |
| Business | npm | Passed | Not applicable | 3 checks, passed | Web 200; port closed |
| Portal | pnpm | Passed | Passed | 8 checks, passed | Web 200; port closed |
| Dashboard | npm | Passed | Passed | 8 checks, passed | Web and backend 200; both ports closed |
| Content | npm | Passed | Not applicable | 3 checks, passed | Web 200; port closed |

The 18 screenshots are in `scratch/bts-live/browser/{business-final,portal-fixed,dashboard-final,content-final}/`; all were visually inspected, and the reports have zero runtime exceptions or failing local HTTP resources. Account forms were tested for navigation and client validation; no account was created and successful sign-in remains untested.

Visual follow-up: the official Dashboard auth forms use `text-indigo-600 hover:text-indigo-800` for their small form-switch links. Screenshot review found those links hard to read on the dark background. Navigation works, but template contrast polish and a complete accessibility audit remain outside this workflow verification; no production-readiness claim is made for the upstream starter UI.

Final source checks: **448 frontend tests / 65 files** (164.43s), TypeScript, frontend production build (**2,905 modules, 55.43s**, existing import/chunk warnings), and **21 distinct focused native tests**: 10 Better T Stack, 8 preview, 3 project-command. Logs are `scratch/product-workflows-2026-11-10/live-*`. The extra ignored native fixture is explicitly run per live phase; it is not counted as a normal skipped success. Final diff checks passed, and no task-owned native test or generated-site Node process remained.

After the final shared preview-path correction, Business, Portal and Content repeated their native HTTP/start/Stop checks with no hold and passed in 5.31s, 21.52s and 9.36s respectively. Dashboard's final full browser/HTTP/Stop run already used that correction. The summary JSON points to these latest preview receipts; browser screenshots remain tied to their separately saved inspected sessions.

The following sections retain the actual failures and repairs. Generation receipts were inherited from the preceding live run; the later layout adaptation was verified against the exact saved official layouts, applied to the three scratch sites with separate diff evidence, then rebuilt and browser-checked. No existing site was regenerated. `dist/` is current. No new native release, installer, installed-app update, account/provider/microphone call, publication, commit or push. The installed EXE still hashes to `6f821a1c3a9ad0313a36bfbf54c87217e86703355f8c1cbf180e8410fd23e0e2`.

All four official cached 3.49.0 `create-json` preflights succeeded in `scratch/bts-live/preflight/{business,portal,dashboard,content}` with application installation, Git, cloud setup and deployment disabled. Per-preset config, CLI logs and `*-report.json` files record the actual metadata/scripts. These are real official scaffolds; they do not replace the separate FRIDAY native creation/attachment check.

All four actual `bts.jsonc` files contained a trailing comma before the final brace. The former strict reader could not accept them. The bounded JSONC lexer now preserves strings/escapes, separates comment-adjacent tokens and rejects malformed JSON after comment/trailing-comma normalization. Eight focused Better T Stack regressions passed (one live test intentionally ignored in the ordinary run). Source review found no confirmed blocker.

## First observed native failure

The initial authorized native generation reached npm and failed with `Maximum call stack size exceeded`. The npm 11.13.0 Arborist trace recurses in `realpathCached` at the Windows verbatim drive root: Rust's canonical `\\?\` paths were passed directly as `--prefix` and `--cache`. Source now converts external-tool paths to ordinary Windows form only after canonicalizing the candidate back to the exact reserved entry. Canonical ownership paths and directory guards remain unchanged. The original failure/staging output is retained in `scratch/bts-live/business-npm/`; no website destination was created by that attempt.

The opt-in fixture also validates resumed project/receipt identity against its exact scratch `site` directory, refuses an inherited `DATABASE_URL`, and bounds its extra preview HTTP request to 30 seconds. These checks keep test infrastructure failures from producing misleading product evidence.

The next real native download passed the path failure but reached the five-minute deadline while npm logged successful slow registry transfers. The deadline was retained. Generator installation now reuses npm's standard cache with `--prefer-offline`, while keeping the installed tooling and resolved lockfile in the reserved attempt folder. The retry still runs official generation and native receipt/attachment validation.

## Resumed execution and integration fixes

The continuation found all four successful native generation/attachment receipts already saved: Business/npm, Portal/pnpm, Dashboard/npm and Content/npm. Business's inherited first install reached the unchanged 900-second limit while registry tarballs were still downloading. Its warmed-cache retry passed in 112.55 seconds. No generated destination was replaced or regenerated.

Portal exposed a real setup gap: `pnpm config get ignore-scripts` returns `true` on this machine, so installation succeeded without the template's root lifecycle code generation. `check-types` then failed with TS2307 for `apps/web/src/env.server.ts` importing missing `./env`. The reviewed install command now explicitly runs the receipt-declared `env:generate` script only after successful installation. It does not change package-manager settings or enable arbitrary dependency lifecycle scripts. Portal's repeated install and check passed. Frontend coverage passed 23 focused tests, then **448/448 tests across 65 files** in 164.43 seconds. Three native project-command tests passed, including both failure exit codes and suppression of generation after failed installation.

Business, Portal and Content production builds passed. Dashboard installation, database setup and type checking also passed; its build and all actual browser/preview checks are still in progress at this checkpoint. Portal's first real preview failed with `--eval= is not allowed in NODE_OPTIONS`. Installed Next 16.4.5 merges `process.execArgv` into the child environment, so it inherited FRIDAY's bootstrap `--eval`. `NODE_GATE` now clears only its own bootstrap arguments before importing the framework, preserving `NODE_OPTIONS`, captured application arguments and execution-after-EOF ownership. A real Node diagnostic reproduced exit 9 before and exit 0 after; the new native fork regression and fresh real previews remain to be run.

`scripts/verify-generated-websites.mjs` checks actual starter pages and local API health, navigation, auth-form validation, desktop/narrow bounds, screenshots and runtime failures without browser/native mocks or account creation. The opt-in native preview phase now records web/backend HTTP status and requires both ports to be closed when Stop returns. Build evidence, browser evidence, schema setup and successful account flows remain separate claims.

The actual Portal browser check then caught the official starter's implicit grid column expanding a 415px page to 455px. Business/Portal `apps/web/src/app/layout.tsx` and Dashboard `apps/web/src/routes/__root.tsx` now receive the single `grid-cols-1` class during generation, with known-template structure checks and full recorded before/after diffs; unexpected templates fail before modification. The creation review explicitly describes this adjustment. Astro needs no change. The three already-generated scratch sites received the exact same patch with preserved source evidence in `scratch/bts-live/layout-repair-2026-11-10/`, and all three production builds passed again afterward. This is a documented post-generation scratch repair, not a claim that the original generation receipts contained the newer adaptation. Ten focused Better T Stack tests passed, including both new launcher and layout regressions; the network fixture remains deliberately ignored in ordinary test runs.

Business, Portal and Content browser reports now pass at 1440px and 415px, with zero runtime/local HTTP failures and inspected screenshots. All three real managed previews also completed their HTTP/Stop/closed-port assertions. Portal's eight browser checks include API health, protected-route redirect, both form switches and client validation without creating an account.

Dashboard's first preview correctly refused readiness when only Vite was available and cleaned up that web listener. TSX's child failed with `EISDIR: ... lstat 'C:'` because its source argument still used a Windows verbatim path. Preview now reuses the same checked canonical-to-ordinary conversion for framework entries and the TSX source argument, preserving canonical ownership and the stdin/Job Object start gate. The final eight-test preview run passed in 24.89 seconds, including all frameworks, spaces/Unicode, matching path identity and missing files. Dashboard's actual final preview/browser run passed; its saved `http-and-stop.json` records both HTTP 200 responses and both ports closed after Stop.

## Suggested follow-ups (not implemented)

1. **Saved readiness checklist:** retain install, content, check, build and preview results by project revision and highlight the next useful action. Current action storage retains only the latest action per project.
2. **Page and section planner:** arrange pages/navigation and approve page copy before implementation; the current brief has fixed section choices and sends one content request to Chat.
3. **Reusable client brand kit:** structured logos, imagery, typography, contact facts and tone shared across website and Creator work.
4. **Preview feedback and comparisons:** attach comments to a page/viewport, prepare a scoped change and inspect before/after screenshots with a restore option.
5. **Browser delivery checks:** extend Caretaker with saved mobile-overflow, navigation, keyboard, form-validation and basic SEO evidence. Its current HTTP/HTML checks do not cover these.
6. **Client approval and handoff pack:** bind approval to a website revision and package screenshots, the page checklist, source/build files, run instructions and unresolved decisions.

The readiness checklist and page planner are the recommended next additions. These remain suggestions, not authorization to implement the whole list.
