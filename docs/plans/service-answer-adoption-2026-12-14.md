# Lossless saved-answer adoption — 14 December 2026

Goal: a saved FRIDAY answer must either become the exact editable deliverable or be refused before the current draft, recovery copy or saved engagement changes.

Steps:
1. Extract the existing answer-adoption behavior into the service domain and reproduce silent truncation with a focused regression. Check exact Unicode, boundary values and unchanged existing records.
2. Reject answers above the existing 40,000 UTF-16 code-unit limit before draft publication; reuse the current error surface and ownership guards. Share the limit with validation and the textarea.
3. Run focused adoption, workspace and download suites, review scoped changes, then hand browser/typecheck/build verification to the coordinating agent.

Risks: overwriting an unsaved deliverable, splitting Unicode at the limit, changing save/recovery failure behavior, or allowing a stale editor to update the wrong project. The save and delivery paths remain the existing ones. No new dependency or radius/style change is needed.

Sources checked before the UI edit:
- 21st.dev MCP: `form validation error message` returned Field Validation, Email Field with Error State and Textarea with Error. These are optional new component shells; this repair only needs the existing error message.
- Watermelon MCP: `form validation alert` returned Alert 21/22 and Form 1. They bring unrelated upload/OTP composition and react-icons/form dependencies. Reuse FRIDAY's current Button and `role="alert"` instead. No catalog component code was copied.
- Requested Color Space, Master CSS, Better Icons, Melta UI and Kokonut tools are not exposed in this session. Existing continuity records say their config entries are registered; no duplicate registration was attempted.


## Implementation and focused evidence

- adoptServiceAnswer rejects an unavailable target or text above 40,000 UTF-16 code units before change can mutate the editor/recovery. Accepted text is assigned unchanged. Textarea and saved schema share SERVICE_DELIVERABLE_TEXT_LIMIT.
- The UI retains the current-project ownership guard and existing error/dirty/recovery/save paths. Refusal explains a shorter excerpt or attaching a full saved file through Delivery.
- Red: npm test -- --run tests/service-answer-adoption.test.ts --maxWorkers=1 reproduced four failures against extracted previous behavior (three oversize inputs and missing target accepted). Receipt: scratch/service-answer-adoption-red-2026-12-14.log.
- Green: npm test -- --run tests/service-answer-adoption.test.ts tests/service-workspace.test.ts tests/service-downloads.test.ts --maxWorkers=1 passed 42/42 tests across three files. Receipt: scratch/service-answer-adoption-green-2026-12-14.log. Tests preserve Arabic/French, combining marks, emoji, bidi control, CRLF, whitespace and exact UTF-8 through recovery/save/download; exact 39,999/40,000 boundaries; oversize 40,001/80,000 and surrogate refusal; failed save/retry.
- 21st check on full changed ServiceWorkspace: 0 errors, 1 existing runtime-Motion warning, 0 suggestions. Four existing minified lines were too long to check. Motion is unchanged; no styling or new dependency.
- node --check scripts/verify-service-answer-adoption.mjs and scoped git diff --check exited 0 (existing LF/CRLF notice only).

## Browser handoff

- Opt-in hooks extend tests/fixtures/service-profile-review.tsx; existing review initialization is unchanged. Short/40,000/40,001/emoji-boundary and foreign-project answers are seeded only when the dedicated verifier calls seedAnswers.
- scripts/verify-service-answer-adoption.mjs checks refusal before editor/recovery/store mutation, no workspace save, dark/light 1440px/390px error visibility, detached editor, exact accepted text, failed-save/reload/retry, actual Markdown bytes and ZIP tail, and clean reload. Native persistence/attachment IPC are mocked.
- Invocation: node scripts/verify-service-answer-adoption.mjs C:/Users/anesx/node_modules C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe http://127.0.0.1:1478 scratch/service-answer-adoption-2026-12-14/browser-v1
- Browser execution, production typecheck/build and canonical current-state/handoff updates belong to the coordinating agent. No preview server or native build was started by this subtask.

## Final coordinated verification

The dedicated browser run passes **30/30 checks** in `scratch/service-answer-adoption-2026-12-14/browser-v1/report.json`, with four 1440px/390px dark/light refusal captures, one actual Markdown download and one actual ZIP export. Oversized and emoji-boundary refusal leaves editor/recovery/saved content unchanged; accepted text survives failed persistence, reload, retry, download and ZIP. Root inspected all four captures: the error stays within the viewport, wraps at narrow widths and introduces no clipping. Independent review read the actual files: the Markdown is 40,000 UTF-16 units / 40,032 UTF-8 bytes, preserving initial/trailing whitespace, two CRLF pairs, combining marks, Arabic and emoji; the ZIP contains that exact text after the existing heading. No runtime errors, unexpected IPC or external requests. The archived IPC array covers only the final reload; write-count assertions are made at each step and are not a cumulative command-log claim.

Adjacent `service-profile-review`, `service-profile-review-export` and `workspace-queue-recovery` suites pass **27/27** in three files (`scratch/service-answer-adoption-adjacent-2026-12-14.log`). The existing profile-review browser verifier also passes **60/60 checks**, 10 captures and one actual ZIP with zero runtime errors/unexpected IPC/external requests; receipt: `scratch/service-answer-adoption-2026-12-14/profile-regression-v1/report.json`. This confirms the opt-in fixture hooks preserve its existing review workflow.

`pnpm check` and `pnpm build --configLoader runner` pass; production build transforms 3,225 modules in 50.82s, retaining existing mixed-import and >800 kB chunk warnings. Fifteen scoped production input hashes have zero drift across build and final browser regression. Syntax and scoped diff checks pass. Independent source review found no blocking issue. Consolidated evidence: `scratch/service-answer-adoption-2026-12-14/final-verification.json`. The owned preview on 1478 is stopped, with no listener remaining.

This fix prevents future silent truncation; it cannot restore text already lost in previously saved truncated records. Native persistence/attachment IPC remain mocked in the browser fixtures. No dependency, style, native package, installation or publication was added. Existing installed Windows binaries remain stale.
