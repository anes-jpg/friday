# Client Acquisition implementation

Goal: turn saved business research and website projects into a durable client pipeline with useful editable drafts and visible follow-up/delivery work.

1. Add bounded lead records, source-based draft creation and recoverable local editing. Check persistence, stale revisions, source ownership and unsafe URLs.
2. Add native per-project lead storage using the existing SQLite workspace table, project existence checks and atomic revision updates. Check isolated database scenarios.
3. Compose the existing Watermelon workspace card, shadcn fields and tabs into the client view. Keep project/lead identity captured across asynchronous saves; link existing website projects without creating duplicates.
4. Create follow-up tasks through the existing durable task path and expose a manual delivery checklist. Check idempotent follow-ups and source association.
5. Run focused tests and coordinate the app integration, full checks and visual verification with the parent task.

No new dependencies. The UI prepares drafts and records the user's progress; it does not send outreach or publish websites. Native records are authoritative; unfinished field edits are separately retained in versioned local drafts. A corrupt draft store is preserved and reported rather than silently reset.

UI source: Watermelon `card-10` (https://ui.watermelon.sh/components/card), adapted through FRIDAY's existing `WorkspaceCard` and tabs. Existing project tokens and controls remain the styling foundation.

## Implemented behavior

`src/lib/client-acquisition.ts` provides bounded records and recoverable editor drafts, source selection, business-fact seeding, locally generated proposal/outreach text, optimistic revision protection and idempotent dated follow-up tasks. Existing business sources and website projects are reused. Editing a lead does not change the selected project. Unknown contacts, pricing and timelines remain empty or explicitly to be agreed.

`src-tauri/src/client_acquisition.rs` stores records under `workspace_records.kind = 'client-lead'`, validates project/source ownership, rejects invalid URLs/dates and stale saves, and commits revision updates transactionally. Parent task owns module/command registration and the project-deletion cascade. Native commands: `list_client_leads`, `save_client_lead`, `delete_client_lead`.

`src/components/project/ClientAcquisition.tsx` and its dedicated stylesheet provide the searchable stage list, editable brief/evidence/drafts, Markdown download/copy, linked website preview, dated task action and manual delivery checklist. Optional parent callbacks open the existing reviewed project conversation and website preview. A stale record requires an explicit comparison before applying retained edits over the newer version.

## Verification observed

- `pnpm check`: exit 0 with no TypeScript diagnostics.
- `pnpm exec vitest run tests/client-acquisition.test.ts --maxWorkers 1 --configLoader runner`: 9 tests passed. Covers saved-source seeding, honest draft content, editing/restart recovery, save failures, corrupt-draft preservation, removed/foreign sources, repeat follow-up tasks, validation and native save ownership after a project switch.
- Isolated production fixture built with `pnpm exec vite build --config scratch/client-acquisition-2026-11-10/vite.config.ts --configLoader runner`: exit 0, 1,743 modules; final build 14.13 seconds.
- `node scripts/verify-client-acquisition.mjs C:/Users/anesx/node_modules C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe http://127.0.0.1:1436`: exit 0. Browser interactions passed at 1440px and 415px, including remount/save-failure recovery, repeated follow-up task creation and explicit conflict comparison. No page errors. All three final screenshots were inspected.
- Browser evidence: `scratch/client-acquisition-2026-11-10/browser-report.json`, `drafts-desktop.png`, `delivery-narrow.png`, `compare-narrow.png`.
- The first browser run exposed a comparison dialog extending outside a narrow viewport because the shared textarea grew to its entire content and the dialog had no scroll bound. The feature now uses bounded textareas and a viewport-limited opaque dialog; the same scenario passes with an explicit dialog-bounds assertion.

Native test filter `client_acquisition::tests` contains four isolated SQLite regressions and is left to the parent task's coordinated native test run. Full-application production build, native binary integration and installed-app delivery are also parent-task checks. The browser fixture uses IPC mocks; it is not a native provider or hardware test. No external messages, publication, installation or new dependency occurred.
