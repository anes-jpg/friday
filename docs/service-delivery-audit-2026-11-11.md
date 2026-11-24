# Service and client delivery continuation — 11 November 2026

The user requested both remaining workspace tools and the earlier service/client-delivery ideas after the screenshot UI repairs. This audit preserves the seven existing service workflows and their reviewed native execution paths.

| Service | Existing connected work | Saved review and delivery |
| --- | --- | --- |
| Local business website | Better T Stack Builder, approved page plan and preview | Owner facts, page/viewport feedback, browser/manual checks and source/build attachments |
| Menu and catalogue | Builder and selected owner item sources | Exact supplied prices, bilingual editable descriptions and owner checklist |
| Short social video pack | Creator Pipeline and Video Studio | Editable scripts/captions, actual video/thumbnail attachments and playback evidence |
| Proposal and quotation | Client Acquisition | Integer-centime DZD calculations, editable proposal and explicit terms |
| Recurring website care | Website Caretaker | Saved observed checks, repair feedback, human verification and next-review work |
| Bilingual copy pack | Project Knowledge | Selected factual sources, aligned editable Arabic/French copy and review |
| Team reference pack | Project Knowledge | Cited procedure/FAQ/checklist, conflicts and document-owner sign-off |

All workflows already persist engagements, unfinished editor recovery, manual progress and revision-bound client acceptance. Project task entry points open the specialized service editor. Tool links reuse Builder, Creator, Clients, Knowledge and Caretaker; generated requests still enter the captured-project review flow. This audit did not send outreach, publish, collect payments or call a provider.

## Repaired evidence gaps

Three focused regressions reproduced omitted service review context, missing handoff source provenance and an acceptance race before the repair.

- `service-workspace.ts` now includes saved checks, feedback, instructions, terms, content revision and attachment metadata in the immutable prepared brief. Checks/feedback explicitly identify whether they belong to the current content revision. The request describes historical results and metadata limits.
- `selectedServiceEvidence` centralizes the existing explicitly selected, project-owned source excerpts. Each excerpt remains bounded to 12,000 characters and carries identity, source kind, date, URL and a truncation flag. Unselected and foreign sources are excluded.
- `service-delivery.ts` includes those same excerpts and source IDs in `brief.json`, binds acceptance to the delivered source evidence, and rechecks evidence after asynchronous attachment verification/export. Source changes make prior acceptance stale; concurrent changes reject the pending action. Missing/unreadable selected sources require review.
- `ServiceDelivery.tsx` subscribes to the source store's captures, readiness and error state, so acceptance display recalculates when source facts change while the delivery editor stays open. Prior asynchronous calculations are cancelled by the effect cleanup.
- Existing acceptance signatures for engagements without selected sources remain compatible. Earlier signatures with selected sources become stale because they never bound the facts to the accepted revision. No stored engagement or acceptance record is removed.

## Fresh verification

- `pnpm check`: exit 0, no TypeScript diagnostics.
- `pnpm exec vitest run tests/service-workspace.test.ts tests/client-acquisition.test.ts tests/project-request.test.ts --maxWorkers 1 --configLoader runner`: 39 tests passed in three files (5.32 seconds), including all seven service kinds, quotation arithmetic, recovery, explicit source ownership, immutable preparation, attachment ZIP bytes, stale acceptance and asynchronous source/brand changes.
- `git diff --check`: exit 0; existing Windows line-ending warnings remain.
- Final combined compiled preview on 1452: `verify-service-evidence.mjs` passed both source-change display/export-label checks; `verify-service-recovery.mjs` passed two save/recovery scenarios; `verify-integrated-services.mjs` passed 54 service/chat/DOM checks with zero browser exceptions. The scripts ran from scratch copies that changed only the output directory, preserving previous dated evidence.
- `verify-workspace-terminal.mjs` passed 11 compiled checks with zero browser exceptions: actual xterm ANSI/Unicode/prompt rendering, keyboard typing and Unicode paste/Enter, stopped input, bounded resize, live theme redraw, queued input isolation across project changes, and hidden/unmounted polling disposal. This fixture mocks native IPC; the parent coordinates real ConPTY evidence separately.
- Final Services light/narrow/workspace/quotation/feedback, stale source acceptance and terminal dark/bright screenshots were inspected. Initial narrow slash screenshots caught the normal entrance fade; settled recaptures at 415, 800 and 1440 pixels have opaque `rgb(28, 28, 28)` surfaces, opacity 1, and viewport bounds. No product change was needed for that capture timing.

The focused display regression is `scripts/verify-service-evidence.mjs`, supported by `servicesFixture.changeSource` in `tests/fixtures/services.tsx`. It checks badge invalidation and the draft export label without reopening the editor. Development servers 1447 and fresh 1450 stalled on document requests (including a 45-second DOMContentLoaded timeout); the final compiled fixture verifies the follow-up successfully. Terminal's first automation attempt used Playwright `insertText`, which xterm 6 deliberately ignores with screen-reader mode enabled; the harness now uses ordinary keyboard typing and the actual textarea paste event for Unicode. No terminal product change resulted from that harness correction.

Changed paths in this subtask are `src/lib/service-workspace.ts`, `src/lib/service-delivery.ts`, `src/components/project/ServiceDelivery.tsx`, `tests/service-workspace.test.ts`, `tests/fixtures/services.tsx`, `scripts/verify-service-evidence.mjs`, `tests/fixtures/workspace-terminal.html`, `tests/fixtures/workspace-terminal.tsx`, `scripts/verify-workspace-terminal.mjs` and this audit note. Fresh compiled evidence is in `scratch/ui-consistency-2026-11-11/final-services/` and `final-terminal/`. Full application checks, native packaging, installation and installed-app smoke are coordinated by the parent task. These focused tests do not establish live client work, account authorization or full native delivery execution.
