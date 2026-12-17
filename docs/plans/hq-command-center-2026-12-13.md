# FRIDAY HQ Home replacement — 13 December 2026

## Goal
Replace the rejected Home dashboard composition with a usable everyday workbench: command entry, live/review queue, recent output, and workspace wayfinding in one clear flow. Preserve the real FRIDAY execution, review, ownership, persistence, cancellation, and undo paths.

## Direction and source review
The two supplied Home screenshots are anti-references: discard their oversized prompt, disconnected multi-column cards, duplicate activity widgets, and bottom dock. Keep the FRIDAY shell's current Frosted Shell materials, one-signal semantics, type, and motion rules from `AGENTS.md`. Use one compact workspace navigator beside one primary work surface; show the active instruction contract and review queue before recent output and small workflow links.

21st.dev search surfaced approval/task queue components, but source retrieval was quota-limited. Watermelon's closest hits were navigation menu blocks, which do not match this surface. Inspo and broader catalog checks in the preceding continuation did not yield a complete HQ layout. Use existing FRIDAY primitives and a local implementation; no dependency or provider installation.

## Steps and checks
1. Replace the stale Home composition in `DESIGN.md` with the new structure and the `AGENTS.md` radius hierarchy — check the document records the anti-reference decision, responsive order, source review, and scope accurately.
2. Recompose `CommandCenter.tsx` as a persistent workspace navigator and one main work lane — check command, voice, Heard/Plan/Doing/Result, work review, files, snapshots, history, workflows, and owner-safe actions stay reachable. Remove duplicate Home widgets already surfaced in the app shell.
3. Rewrite the scoped Home CSS with nested radii of 32/24/16/12/8px, readable row density, one border per surface, accessible focus, and small-screen stacking — check dark/light themes and 1440/1024/800/390px captures.
4. Update the isolated browser verifier for the new structure and exercise command ownership, confirmation review, files/snapshots, empty/error/loading states, motion preference, and horizontal fit — check a fresh report and inspect rendered screenshots.
5. Run focused tests, `pnpm check`, the production build, and `git diff --check`; update `FRIDAY_HANDOFF.md` and `skills/friday-continuity/references/current-state.md` with exact evidence and limitations.

## Risks
The layout is deeply scoped by `.friday-workspace`; test the real fixture at narrow widths to catch parent/container interactions. Do not let project switching reroute a live result or undo receipt. Browser fixture IPC and speech are mocks and cannot establish Windows/native behavior.

## Historical first-pass result — 13 December 2026

The rejected Home layout has been replaced with a workspace navigator and a single work lane centered on Ask FRIDAY, the four-row instruction contract, active/review work, recent results, files, snapshots and complete workflows. Existing command, microphone, review, ownership, cancellation, document-opening and undo paths remain in use. The scoped radius/border hierarchy, dark/bright themes, keyboard focus and reduced-motion behavior were checked in the rendered fixture.

That first pass passed 31/31 focused Command Center and ownership tests across three suites; `pnpm check`; `pnpm build --configLoader runner` (3,223 modules, with existing mixed-import and large-chunk warnings); `node --check scripts/verify-command-center.mjs`; scoped `git diff --check`; and 57 browser checks with 17 captures in `scratch/hq-command-center-2026-12-13/final-verifier-v4/`. Those results predate the final queue/output board, HQ heading, file selection fix and composer focus repair; the newer replacement checkpoint supersedes them. Browser IPC and speech are mocked, so Windows/native runtime, microphone hardware and live provider behavior remain unverified. No dependencies were added or changes staged/committed/published.

## Final replacement checkpoint — 14 December 2026

Use [the final replacement plan](hq-command-surface-replacement-2026-12-13.md) and the current entries at the top of both handoffs. Final receipts are `scratch/hq-home-2026-12-13/replacement-verifier-v5/report.json` (73 checks, 18 captures, 0 errors) and `scratch/hq-home-2026-12-13/shell-search-v10/report.json` (57 checks, 16/16 scenarios, 10 captures, 0 page errors/unexpected IPC). Final source passes 36 command/ownership and 8 search tests, fresh `pnpm check`, production build (3,223 modules), verifier syntax and scoped diff checks. Existing build warnings and mocked-native limits remain; the six captured production hashes have zero drift. QA server on port 1478 is stopped and Windows installation still predates this source.
