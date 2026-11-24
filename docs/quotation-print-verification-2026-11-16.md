# Prepared quotations now have a printable local handoff

16 November 2026, during the authorized command-center improvement session. Existing immutable client quotation snapshots now expose `Download printable HTML` in the saved client view and retained project history. The output opens offline in an ordinary browser for A4 printing; FRIDAY itself exports HTML.

Changed source: `src/lib/client-quotation-print.ts`, `src/components/project/ClientQuotations.tsx`, and the narrow `clientQuotationFilename` helper in `src/lib/client-quotations.ts`. The common filename helper truncates only the sanitized title, preserving language and snapshot ID for both Markdown and HTML. No native API, dependency, current-client lookup, external send or provider call was added.

The exporter validates through the actual strict snapshot schema. It preserves exact integer/BigInt DZD amounts, captured contact facts, revisions and snapshot UUID; supplied markup stays literal. Fixed CSP denies scripts, connections, media, fonts, frames, forms and base changes. Fixed embedded document CSS uses white paper, system fonts and neutral readable rules. Terms flow across pages; individual line items and totals stay together, and table headers repeat.

The reference lock and catalog evidence are in `docs/plans/command-center-quotation-finish-2026-11-16.md`. This is a finishing action in the existing client workflow, not a new workspace or redesign.

## Fresh evidence

- `pnpm check`: exit 0 after final source changes.
- `pnpm exec vitest run tests/client-quotation-print.test.ts tests/client-quotations.test.ts --configLoader runner --maxWorkers 2`: 23 passed, two files. The long-title filename regression first failed with the original helper, then passed after the narrow fix.
- Actual client browser verifier: 43 checks, five captures, six real downloads in `scratch/quotation-print-2026-11-16/client-workflow`. French/Arabic HTML equals the exact selected immutable snapshot, adds no IPC command or record mutation, remains reachable at 390px, and remains byte-identical after source edits and after client/source deletion. Existing Markdown and delayed same-name client/source ownership checks also passed.
- Offline print verifier: 84 checks over eight saved documents in `scratch/quotation-print-2026-11-16/rendered-final`. This includes two actual UI downloads plus short, safe-number-boundary and 40-line/6,000-character terms fixtures for both French and Arabic. Complete literal DOM text, isolated amounts/directions, narrow and A4 widths, no active content, no network request and no runtime exception passed.
- Physical Chromium A4 PDFs were rendered with Poppler and inspected: eight documents, 24 pages, 44 PDF checks. Both extreme long fixtures produce nine pages; all other documents produce one. All text remains within A4 margins, the last line item and final terms are present, and table-page headings repeat. First/final pages, both maximal amount tables, the actual French/Arabic downloads and all-page contact sheets were visually inspected.

Actual print QA exposed a mixed-direction rendering defect in the scratch CSS: a Latin bracketed terms line after Arabic displayed mirrored brackets. A preserved baseline `bidi-before.pdf` fails the literal extracted-line check. Each supplied terms line now has its own automatic direction and CSS isolation; the final PDFs pass that extracted-line check and show the correct literal brackets. Full original terms text still matches in browser DOM, including blank lines.

An independent read-only source audit by the render workstream found no further defect in the HTML exporter, saved-view action, actual snapshot schema/ownership or focused tests. It reviewed schema-before-Blob validation, escaped injection vectors, terms and metadata direction isolation, exact integer products, frozen selected snapshots, safe identity-preserving names, and anchor/object-URL cleanup. It did not repeat the already-passing print/browser/PDF runs.

Commands for the verifiers accept the existing Playwright package path, Chromium executable and origin. The final run used the shared Vite origin `http://127.0.0.1:1477`:

```powershell
node scripts/verify-client-quotations.mjs '<existing-node_modules>' '<chromium-executable>' 'http://127.0.0.1:1477' 'scratch/quotation-print-2026-11-16/client-workflow'
node scripts/verify-client-quotation-print.mjs '<existing-node_modules>' '<chromium-executable>' 'http://127.0.0.1:1477' 'scratch/quotation-print-2026-11-16/rendered-final' 'scratch/quotation-print-2026-11-16/client-workflow'
& '<bundled-python>' scripts/inspect-client-quotation-print.py 'scratch/quotation-print-2026-11-16/rendered-final' '<pdftoppm-executable>'
```

## Limits and next integration

Browser fixtures mock native persistence and clipboard. Existing snapshot storage behavior is covered by the unchanged quotation tests; this slice does not newly verify installed WebView downloads, a physical printer, browser settings on another machine or installation. The QA PDFs are evidence, not a shipped PDF exporter. Root owns the broader suite, command-center integration and coherent source/build checkpoint. The installed release remains unchanged until a separately authorized verified refresh.
