# Website starter expansion — 5 December 2026

Goal: make the existing website gallery more useful with three distinct reusable starters and an explicit HTML download, while preserving selected-layout persistence and exact page-plan approval.

1. Extend the existing typed catalog with nonprofit, software and editorial/community starters. Keep their HTML original, responsive and self-contained, with unknown business details represented by explicit placeholders.
2. Add a download in the existing full preview using the repository's download utilities. Export the real starter source, not the preview's example business.
3. Verify selection, filtering, save/reload, exact-context approval, inert previews and downloaded bytes. Inspect desktop and narrow renders using the existing Builder fixture.
4. Run focused tests, typecheck and the frontend production build; record the actual outcome and a scoped GitHub checkpoint.

References already researched through Inspo: Ecologi (https://ecologi.com), Novu (https://novu.co), and ProPublica (https://propublica.org). Use their composition only. The catalog carries the corresponding captured reference links; screenshots, trademarks, trust claims and site source are not part of starter output.

Watermelon search returned generic footer blocks rather than suitable complete source. Additional 21st searches for nonprofit campaign heroes and software bento features returned generic marketing/stat-heavy sections rather than these sector structures. No result code is reused. Original dependency-free HTML fits the existing local sandbox and reusable-source contract.

Risks: shared template CSS is included in exact approval context, so changes require renewed approval; previews must never run scripts or fetch assets; download placeholders must stay explicit. Browser/fixture checks cannot prove native Windows installation or live website generation. The inherited dirty tree and all earlier evidence must be preserved.

Verification completed: catalog now contains 15 starters. `pnpm check` passed; focused `website-design-templates`, `website-page-plan` and `better-tstack` tests passed 48/48. The existing isolated Builder fixture compiled successfully, and the expanded Chromium verifier passed with zero page errors in `scratch/website-starter-expansion-2026-12-05/browser-v2/`. It checked real downloaded HTML bytes, placeholder retention, selection preservation, search/industry/keyboard reset, each new starter's exact approved source and remount, plus existing reviewed creation/history/preview flows. New desktop and narrow captures were visually inspected. Final frontend `pnpm build --configLoader runner` exited 0 with existing import/chunk-size warnings. No native rebuild or live generator/service request ran. Browser-v1's failed exact-label select lookup is retained; inspected accessibility proved the correct combobox name and v2 uses role/name selection.
