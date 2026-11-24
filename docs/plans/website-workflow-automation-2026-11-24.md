# Website workflow automation — 24 November 2026

## Goal

Make FRIDAY's approved website content handoff trigger a complete research/build/verify loop, improve post-delivery reports with safe static markup signals, and add a portable coding skill for autonomous FRIDAY and website work.

## Research and decisions

- Reviewed the existing guided builder, approved page-plan snapshot, local reviewed-command/preview actions, Website Caretaker and continuity references. Reuse their ownership and approval gates.
- Checked current primary guidance: [WCAG 2.2](https://www.w3.org/TR/WCAG22/) for page language, text alternatives and keyboard use; [Google's snippet guidance](https://developers.google.com/search/docs/appearance/snippet) for meta descriptions; [Google's sitemap overview](https://developers.google.com/search/docs/crawling-indexing/sitemaps/overview) for conditional sitemap use; [Core Web Vitals](https://web.dev/articles/vitals) for field percentile thresholds; and [Playwright visual comparisons](https://playwright.dev/docs/test-snapshots) for reviewed visual testing.
- Kept Website Caretaker's persisted report format backward-compatible using defaulted native fields and optional frontend schema properties. Its findings are limited to the initial HTML; it does not run JavaScript, certify accessibility or measure Core Web Vitals.
- The automated page-build request now requires inspection of the real stack/scripts, evidence-preserving implementation, reviewed local preview, desktop/narrow route checks, local interaction tests, verified fixes and exact reporting. Deployment, cloud setup, live form submissions and new dependencies remain outside this workflow.
- Added `.agents/skills/friday-automatic-development` for reusable self-directed FRIDAY changes and website delivery, with three prompt eval cases.
- Installed project-local Taste and Impeccable guidance for the overnight design workflow. Their downloaded third-party payloads stay ignored and outside the product commit; the FRIDAY automatic-development skill records how to apply them without overriding the repository constitution.
- Added Magic UI's official registry endpoint to `components.json`, available through the already-configured shadcn MCP/CLI path without adding a runtime dependency or redundant server.
- Added the [brand reference lock](../design/brand-reference-lock-2026-11-25.md) for the seven `hub/` videos and the seven attached identity boards. It records the reusable lessons, rejects copying source brands, and defines the existing Brand Studio layouts and PSD boundary.

## Implementation

- Extend the native static caretaker inspection with start-page meta description, document language, H1 presence and image missing-alt observations. Empty `alt` remains valid and is not reported. Findings explain their evidence scope.
- Surface those recorded fields in Website Caretaker while keeping old saved reports readable.
- Strengthen the approved website content request to build, inspect and fix the generated site using the project's actual commands and local preview.
- Add the portable automatic-development skill and prompt eval set.
- Keep the Brand Studio output grounded in the reference lock: usable layout families, role-based tokens, real application images and an honest external PSD-editor handoff.
- Follow-up: Brand Studio now records and optionally imports a supporting typeface, verifies the original font bytes, renders the exact imported face in the supporting specimen, and exports its asset metadata; legacy boards retain the local fallback.

## Verification

Focused frontend tests passed **39 tests across 2 files** (`tests/website-caretaker.test.ts` and `tests/better-tstack.test.ts`). Browser caretaker verification passed with `scratch/caretaker-2026-11-24/browser-report.json`. Final handoff checks still include `pnpm check`, the manifest-aware native caretaker filter, the skill validator and a staged-diff review; their results are recorded in the continuity reference after this checkpoint.

## Limits

Native caretaker observations are from static initial HTML and public HTTP. The expanded page-build brief asks for local runtime testing, but the generated site still needs an actual user-reviewed local preview action and a model/provider capable of using it. Nothing in this change publishes or deploys a site.
