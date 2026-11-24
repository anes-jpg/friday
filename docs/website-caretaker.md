# Website Caretaker

Open a project's **Website Caretaker** view. Save the public website URL, then choose **Check now**. Each check enters FRIDAY's existing owned execution flow; Stop in Activity cancels it. The native `website.caretaker` tool is Green and only accepts the captured project ID and its saved expected URL.

The report records the start page, up to eleven same-origin public anchor links, HTTP response statuses and timings, title/viewport metadata and up to thirty-two form actions/methods. It sends no cookies or credentials, executes no scripts and submits no forms. Query-bearing links, downloads and common state-changing paths are skipped. Redirects are bounded and remain on the same origin, except a same-host standard HTTP-to-HTTPS upgrade. Other redirects require saving the canonical destination explicitly.

Responses have a ten-second request timeout and the start-page HTML is limited to one megabyte. Link checking stops after the current bounded request once the forty-second budget is reached. Reports disclose truncation. JavaScript rendering, mobile appearance, signed-in pages, form behavior and user-perceived performance remain untested; HTTP request timing is not a browser performance score.

Twenty reports per project are retained in revisioned SQLite settings. Saving, scheduling or finishing a check verifies project identity and current URL/revision. These commits share a control lock, and scheduling increments the revision; a competing stale window must reload. Scheduling rechecks project existence and restores the prior automation if its accompanying settings update fails. Corrupt storage is retained and reported. Reports compare findings only with the previous report for the same URL. A formerly broken link is only marked no longer detected when that URL was actually checked successfully; an absent or unchecked link is not called fixed.

**Recurring checks** use FRIDAY's existing scheduler and automation history. Choose daily/weekdays, time and IANA timezone, then enable the schedule. The app must be running. Pause it before changing the website. The saved schedule captures both project and URL; it fails closed if the website changes until the user explicitly updates the schedule. No external notification is sent on every run. Stop everything retains its existing cancellation behavior.

**Prepare reviewed fixes** opens a project-owned request with the report quoted as data. It first asks FRIDAY to verify findings against the attached source, then prepare minimal fixes through the normal preview/approval/undo path. The button requires an attached source folder and a report for the currently saved website. Publication remains a separate action.

No dependencies were added. The view reuses FRIDAY's Watermelon-derived WorkspaceCard and existing shadcn form controls.

## Verification

- `pnpm check`: passed after native/UI/typed IPC implementation.
- `pnpm exec vitest run tests/website-caretaker.test.ts --maxWorkers 1 --configLoader runner`: five tests passed (URL rejection, ownership, revision/schedule payloads, malformed storage and quoted repair evidence).
- Native tests in `website_caretaker.rs` cover real local HTTP responses, saved reports, comparison, stale URL rejection, corrupt-data preservation, bounded markup extraction and avoiding false resolution claims. Run with `src-tauri/test-native.ps1 -Filter caretaker` after shared native integration is complete.
- `scripts/verify-website-caretaker.mjs` passed against Vite on port1426, using the existing Playwright package and Chromium. Its native IPC fixture covers saved reports, scheduling/pause, timezone, unsaved URL gating, revisioned save and 1440/415px layout. Both `scratch/caretaker-2026-11-10/desktop.png` and `narrow.png` were inspected; report rows and controls remain usable. Evidence: `scratch/caretaker-2026-11-10/browser-report.json`.

Native and browser results must be recorded in the final feature verification note; the commands above are not claims that pending checks have run. No real client website, provider repair request, schedule or form submission was exercised during implementation.
