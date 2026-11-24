# Website creation, behavior and stack — 21 November 2026

## Goal

Make FRIDAY's existing guided website builder explain what each foundation will let the finished site do, make the technology choices legible, and keep the decision easy to change before reviewed creation.

## Research lock

- **Primary product reference:** the current Frosted Shell in `DESIGN.md`; retain FRIDAY's real controls, semantic neutrals, saved four-step draft, and explicit native review.
- **Journey reference:** Refero's bundled flow/screen guidance. Live Refero MCP research is unavailable in this session, so no unsupported product claims are attributed to it.
- **Component reference:** the bundled Watermelon Stepper and COSS Stepper sources. Adapt their active/completed stage hierarchy to the existing four-step control instead of importing another primitive or dependency.
- **Functional reference:** `websitePresets`, `betterTStackConfig`, `WebsitePagePlanner`, and the actual native generator/preview receipts. Describe only capabilities the selected preset configures; no service, database, login, or live site is fabricated.
- **Motion:** selection changes update the real saved draft immediately; no new decorative animation.

## Steps

1. Inspect existing builder, preset/config data, plan and approval ownership, and browser fixture. **Done.**
2. Make one website-type choice, then explain its behavior and stack in the next step; provide one clear path back to change it.
3. Exercise all four types, preserved brief/pages and approval invalidation, review summary, and desktop/narrow layouts in the production-compiled browser fixture.
4. Run typecheck, production build, focused and full tests; update this evidence and the cross-assistant handoff.

## Boundaries

No generator, install, database setup, deployment, service account, dependency or provider changes. The fixture's native results are mocks; the earlier approval-path limits in `docs/website-builder-2026-11-10.md` still apply.

## Implementation and verification

- **One choice:** the type is selected once in `Purpose`; the next step has a direct **Change website type** action that returns to that choice. The saved brief, page copy and route order remain intact.
- **Understand the behavior:** plain language summarizes public business pages, private client sign-in, interactive operations or editorial publishing; the exact configured framework/database/sign-in/API stays visible alongside it.
- **Review and ownership:** the final review repeats the foundation and stack. Changing the type changes the saved plan context: old approval no longer authorizes content generation. Changing back to the original unchanged context restores the matching approval.
- **Generated-folder integrity:** once a native creation receipt exists, its foundation and folder name stay locked to that receipt; the UI explains that a separate website is required for a different framework.
- **Real component source reviewed:** bundled Watermelon/COSS stepper patterns; adapted to the existing native-looking four-step control. No added library or dependencies. Frosted Shell neutral materials remain.
- **Research limits:** Refero's bundled craft and flow guidance informed direct build; its live MCP catalog was unavailable. `ultimate-frontend`'s installed Watermelon bundle was searched, and the two stepper source variants were inspected. The current website flow and actual Better T Stack preset/config data remain the business behavior source.
- `pnpm check` and the app production `pnpm build` exited0. Vite still reports the repo's existing mixed static/dynamic imports and >800KB application/map bundles.
- Focused workflow regression: **62 tests** across four files. Full frontend suite: **930 tests / 109 files passed**.
- The actual compiled BuilderStudio fixture was built and opened in a Chromium browser. Its full run passed at **1920×1080, 1440px, 415px, and a 415px pane**, with zero page errors. It exercises all four changes via the single back path, preserved brief/pages, correct approval invalidation/recovery, receipt-locked foundation, creation review, attachment, local action readiness, mocked preview and saved history. Native IPC, generator and preview HTTP are mocked; no real website was scaffolded or installed.
- Inspected screenshots are in `scratch/website-creation-2026-11-21/`, including `foundation-1920.png`, `foundation-narrow.png`, `receipt-desktop.png` and the complete browser report. The selected local Tauri application was not installed.
- `pnpm tauri build --no-bundle` exited0 after11m53s. Local `src-tauri/target/release/friday.exe` is70,979,584 bytes, SHA-256 `9B9D4FE9E36D880E1E4861DE8E7AC1E500BE5836B7352FE6F6CA89C41148F53C`. A fresh-profile attempt10 with development/debug ports1420/49371 closed reached Home/composer, processed the bundled43-byte PSD worker and observed speech ready; FCP1,577ms, DOM1,678ms, process-to-Home-controls performance mark2,726ms, speech worker10,919ms, zero page errors. Trace: `scratch/startup-ui-2026-11-21/native-boot-report.json`. The native smoke covers startup and PSD-worker integration; the production-compiled browser fixture covers the website wizard interactions.
- The no-bundle build is not a release provenance/staging/audit. No installer was staged or audited, the new EXE was not installed, and the 20 November immutable delivery and `build-provenance.json` remain untouched.
