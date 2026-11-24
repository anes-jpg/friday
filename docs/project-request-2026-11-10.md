# Prepared project request ownership — 10 November 2026

Project request review now captures the project ID/name/root, selected provider and destination, conversation mapping, source IDs, task ID (including its absence), and expanded mode before asynchronous work. The dialog displays that captured project, provider, source count and folder. Changing the current workspace or selections cannot redirect the reviewed request.

`src/lib/project-request.ts` validates existence and ownership before storage writes and after storage waits. A removed project/conversation/task/source, changed folder, remapped conversation or changed provider requires fresh review. New conversation association uses the latest project record so unrelated edits are retained. The captured folder passes through the existing `expectedProjectRoot` native request guard. A closed/replaced review cannot dispatch after a pending storage operation. Builder callbacks can supply their original folder as an optional third argument.

`ProjectWorkspace.tsx` retains the existing Creator, Clients, Knowledge, Website care and Builder routes. Parent integration in `store.ts` declares `expectedProjectRoot` and preserves an explicitly absent `taskId` instead of replacing it with a later global selection.

## Verification

- `pnpm exec vitest run tests/project-request.test.ts --configLoader runner --maxWorkers 1`: **12 tests passed**.
- `pnpm check`: passed after the helper, UI integration, fixtures and Builder callback update.
- `node scripts/verify-project-request.mjs C:/Users/anesx/node_modules C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe http://127.0.0.1:1426`: passed.
- Browser verification exercised the actual ProjectWorkspace → sendChatMessage → IPC payload. It preserved the original project/provider/conversation/source/task after selection changes, preserved an empty source list and absent task after later selections, and blocked dispatch after a root change. No page errors or narrow viewport overflow; desktop and 415px screenshots inspected.
- Evidence: `scratch/project-request-2026-11-10/browser-report.json`, `reviewed-context-desktop.png`, `changed-root-narrow.png`.
- `git diff --check`: passed (existing line-ending warnings only).

The browser IPC fixture records then refuses provider execution. No native build, real provider request, microphone capture, speech playback, dependency installation or publication was performed for this repair. Root owns the final full-suite/build and continuity update.
