# Harness, companion and setup repairs

Goal: Research produces a useful cited answer with OpenUI where appropriate, the companion exposes private Tailscale access, and Windows setup carries FRIDAY's visual identity.

1. Reproduce empty-answer and scrape-dump failures. Reserve a synthesis turn, pass bounded relevant evidence, deduplicate repeated read-only calls, and reject legacy placeholder cache entries. Check native regressions and provider fixtures.
2. Improve page extraction and research fallback. Keep source text as evidence; if synthesis fails, show a short failure and source links, never a wall of scraped navigation. Verify article selection, table preservation, source URLs and OpenUI output.
3. Discover LAN and Tailscale independently, report readiness and access errors, and allow private tailnet IPv4 addresses in Android. Verify boundaries, missing services, stale config and status serialization.
4. Brand the actual NSIS and WiX wizards with bundled fonts and monochrome halftone artwork. Preserve install identity and upgrade behavior; compile and inspect embedded assets.
5. Run frontend, Python, Android and native checks; rebuild current source and packages once. Refresh release metadata and publish through the existing authorized workflow where access permits.

Risks: Model synthesis can fail or sources can be blocked. Existing conversation data and credentials must remain intact. Never configure public Funnel or replace another service's Tailscale Serve route. Sandbox and automatic-review failures may block live network and wizard inspection; record those limits explicitly.

## Continuation checkpoint — 30 October 2026

Implemented and checked:

- Fetched HTML/plain-text bodies now reach the model as bounded readable evidence; binary PDF streams are withheld with an explicit extraction limitation. A new regression failed before the fix and passed afterward. Fetch truncation no longer slices through a UTF-8 character.
- Missing credentials or a failed first model call preserve any research receipts already collected. Empty structured answers use the failure fallback with source links. Mixed action/research fallbacks retain completed action receipts without dumping scraped pages or claiming that raw PDF data was indexed and verified.
- Setup compilation stages both packages before promoting them. A failed MSI build leaves the previous EXE/MSI pair intact. Release preparation requires matching branded-installer validation hashes, includes the WiX artwork and build sources, and no longer reports historical hardcoded test counts.
- MSI progress text has an explicit light font on its dark surface. Both WiX source files compile, and the branded NSIS EXE compiled successfully in `scratch/installer-build/packages`. That setup preview uses the previously built desktop payload; it is not a fresh app release.
- `scripts/build-windows-installers.ps1` includes the frontend, Python packaging/companion and focused native regression checks. PowerShell 7 and Windows PowerShell 5.1 syntax checks pass. See `src-tauri/windows/README.md` for the build and inspection workflow.

Current verification:

- 19 focused native tests passed across OpenUI/harness, fetched evidence, semantic cache, PDF/browser fallbacks, mixed research/actions, provider setup and companion ownership. The combined legacy research/sandbox/crew test reaches a remaining crew-delegation failure. Earlier broad harness checks also failed on Desktop writes and Git access denied by this execution environment; the full native suite is not green.
- 21 Python companion tests and 2 installer packaging tests passed. Source archive selection includes the required setup sources, artwork and tests.
- Android unit tests (10), lint and both debug APK assemblies passed. Lint reports 0 errors and 33 warnings. Physical phone behavior was not exercised.
- An initial TypeScript check passed. Subsequent frontend test and production-build commands fail with `EPERM` reading Vitest/TypeScript files under `node_modules/.pnpm`; no current frontend test pass or fresh Windows app build is claimed.

Remaining blockers and next steps:

1. Run the checked `scripts/build-windows-installers.ps1` from an authorized normal PowerShell session, resolving dependency read access first if still needed. WiX link validation currently fails with `LGHT0217` because the Windows Installer service is inaccessible. The escalation was not executed: automatic approval review returned HTTP 403 for `codex-auto-review`. Do not bypass validation.
2. Inspect both real setup wizards and the live app. Computer Use initialization currently reports an unavailable native pipe. Tailscale's live CLI status times out here; fixture tests prove discovery behavior but not this PC's remote connection.
3. Resolve the remaining environment-dependent legacy native checks. Verify the live configured model, Tailscale connection and phone flow before claiming end-to-end behavior.
4. Refresh release files only after the current app and both validated packages are ready. The existing preview is already published, and the publisher intentionally rejects changed bytes under existing asset names; a follow-up preview needs a new release identity. No new release was prepared or published in this continuation.
