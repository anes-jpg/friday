# Harness work links — 1 December 2026

1. Add durable task/capture references with native session, folder and record ownership checks. Remove links when records are deleted or reassigned; guard attachment against a stale candidate.
2. Expose attach, remove, exact-record open and explicit context selection through a small existing-theme session panel. Capture session identity before every asynchronous action.
3. Resolve selected context from current native records into bounded, visibly quoted text, then let the user review it in the normal prompt draft. Preserve the original prompt/history path.
4. Verify focused native ownership/persistence tests through the parent, frontend IPC/late-result tests and TypeScript checking. Parent owns shared command/render wiring and canonical handoff.

## Review follow-through

1. Preserve dismissed/new/edited Quick Capture drafts when opening a linked source; resume same-record edits and reject replacement conflicts. Verify the regression fails before the fix and passes afterward.
2. Give the conversation and work-link sibling components distinct stable keys; retain the expanded link panel's bounded height. Verify one transcript and one panel through polling and session switches in the compiled browser fixture.
3. Run the affected frontend tests, existing conversation verifier and final production build after the source freezes. Keep native evidence separate from synthetic browser behavior.

Risks: late IPC can race current typing or navigation; duplicate sibling keys can retain stale DOM; disk remains constrained, so do not start another native build or remove user data.

## Browser verification completed — 1 December 2026

- The fixture builds the actual production `HarnessPanel`, uses the real project, daily-work and navigation stores, and simulates owned native IPC. The synthetic native records are cloned when seeding frontend stores so native updates cannot silently mutate local saved records.
- `node scripts/verify-dsh-work-links.mjs C:/Users/anesx/node_modules C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe` exited 0 after compiling 1,955 modules. All nine browser checks passed. A subsequent script-only reachability assertion passed against that compiled output with `--reuse-compiled`.
- `npx tsc --project scratch/harness-daily-2026-12-01/tsconfig.fixture.json --noEmit` exited 0 after the fixture update.
- The browser verifies collapsed-by-default links, bounded task/source lists, one transcript, personal/folder ownership, explicit context selection, UI reload persistence, current source provenance, latest-draft preservation, the prompt length guard, late-result isolation, validated navigation, unsaved Quick Capture preservation, same-record draft resumption, clean/project-only draft opening and unlink without record deletion.
- At 390px, there is no horizontal overflow. The context button passes a real browser actionability check and the composer accepts focus after scrolling below expanded linked work. Fresh desktop, linked-panel, narrow and narrow-composer images were visually inspected.
- Report and images: `scratch/harness-daily-2026-12-01/verification.json`, `workspace-desktop.png`, `work-links-desktop.png`, `work-links-narrow.png`, `workspace-narrow.png` and `workspace-narrow-composer.png`.
- No page errors, external requests, unexpected IPC, automatic prompts, runtime starts or tool execution occurred. Browser reload persistence is synthetic LocalStorage evidence only. Native database persistence, provider/runtime operation and the final app production build remain the parent's verification scope; this browser fixture does not claim those passed.
