# Individual service drafts and originals now download locally

16 November 2026, during the authorized command-center session. Each nonempty deliverable now has `Save & download`, which awaits the existing engagement save before selecting the exact returned saved deliverable by ID and exporting its unmodified text as UTF-8 Markdown. Original attachment rows now offer `Download original`, selecting saved file metadata by ID, checking size/SHA-256 through the existing managed asset store, and rechecking the saved engagement fingerprint and project root after the asynchronous read.

Changed application source: `src/components/project/ServiceWorkspace.tsx`, `src/components/project/ServiceDelivery.tsx`, `src/lib/service-delivery.ts`. Existing Button variants and `.service-actions` provide the controls; no new visual direction or dependency was introduced. Download filenames for drafts retain an ID suffix even for identical long names. Original names are retained exactly, including Unicode normalization, while unsafe names are refused rather than silently rewritten. Original Blob MIME is set from the saved metadata without changing bytes.

Blank drafts, failed or stale saves, missing/hash-corrupt originals and changed saved ownership block downloads. Leaving the service editor or changing projects suppresses late deliverable, original and existing handoff-ZIP downloads. A save already in progress remains associated with its originating project. This uses the existing shared durable save queue and in-memory ownership checks; it does not introduce atomic native SQLite compare-and-swap.

## Fresh verification

- `pnpm check`: exit 0 after final application and fixture edits.
- `pnpm exec vitest run tests/service-downloads.test.ts tests/service-workspace.test.ts --configLoader runner --maxWorkers 2`: 27 tests passed, two files. Nine focused cases cover exact Unicode/CRLF/trailing-space text, safe distinct long-name exports, blank/missing/stale drafts, exact original filename/MIME/binary bytes/hash, a legitimate empty original, missing/equal-length corruption, unsafe names, and after-read saved revision/root changes. The 18 existing workflow/integrity cases also pass.
- `scripts/verify-service-downloads.mjs`: 34 checks passed across eight actual browser scenarios; four real downloads; zero runtime exceptions. The verifier checks failed-save retention and retry, saved-before-download ordering, identical unchanged downloads without extra revisions, pending-save project switch, stale edits, same-project editor unmount, exact original bytes and Unicode filename, failed dirty save before asset reading, hash corruption, after-read concurrent record changes, and after-read project switch/editor unmount.
- The 415px reduced-motion deliverable and 415px original-attachment captures were inspected. Both controls remain reachable with their content and names visible. Evidence is under `scratch/service-downloads-2026-11-16/final/`, including `report.json`, the four downloaded files, `deliverable-narrow.png` and `attachment-narrow.png`.

The initial browser attempt reached a 30-second cold Vite `load` wait timeout on its first page; the other five scenarios passed. The final verifier waits for DOM content with a 45-second navigation budget. Its complete eight-scenario run passed. The earlier report is retained outside `final/` and is not the final gate.

The two exact draft downloads have SHA-256 `b505b141d62eea1ff4b96c0e3732425d0b75929b983307e82094593115e305f8`. Both original downloads have SHA-256 `e38c2612e736ac9ba1e79f2844bd27ecd2d6a65f2bd57789b2e5ef7f8973e714`, matching the fixture's stored original metadata.

An independent read-only source audit by the render workstream found no further defect. It checked current saved-ID lookups, awaited saves, exact original name/MIME/byte slicing, size/SHA verification and final mounted/active/project-root/fingerprint guards. It did not repeat the passing unit/browser gates.

```powershell
node scripts/verify-service-downloads.mjs '<existing-playwright-package-json>' '<chromium-executable>' 'http://127.0.0.1:1477' 'scratch/service-downloads-2026-11-16/final'
```

## Integration boundary

Browser fixture writes and asset reads mock native IPC. Installed Windows WebView download behavior, real native persistence and a production build are separate root-owned integration gates. No external send, provider request, client acceptance, publication, native API or installed release was added by this slice. The existing complete handoff ZIP remains available.

## Independent final workflow audit

The independent workflow audit reproduced an engagement metadata loss in `saveService`: rebuilding its task record discarded `priority`, `dueDate`, `sourceLinks` and `origin` on the next deliverable save. `src/lib/service-workspace.ts` now spreads the original record before applying the explicitly edited service fields. This retains provenance and scheduling while preserving the existing step-derived status and selected source IDs. The regression `retains engagement provenance and scheduling metadata when saving deliverables` in `tests/service-workspace.test.ts` failed with all four fields missing before the repair and passed afterward.

The subsequent focused command passed **51 tests across four files**: 19 service-workspace, nine service-downloads, 13 client-quotations and ten client-quotation-print tests. The earlier 27-test service count above predates this additional regression.

```powershell
pnpm exec vitest run tests/service-workspace.test.ts tests/service-downloads.test.ts tests/client-quotations.test.ts tests/client-quotation-print.test.ts --configLoader runner --maxWorkers 1
```

A fresh independent browser run after that repair exited 0 with **34 checks, eight scenarios, four actual downloads and zero runtime errors**. Exact report, downloaded bytes and the two narrow captures are retained in `scratch/service-downloads-2026-11-16/independent-final/`. The draft and original SHA-256 values match the values recorded above. This run repeats the actual save/download, failure, stale revision, project switch and editor-unmount gates; the new metadata regression is a separate unit-level proof.

```powershell
node scripts/verify-service-downloads.mjs C:/Users/anesx/package.json C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe http://127.0.0.1:1477 scratch/service-downloads-2026-11-16/independent-final
```

The same audit inspected the strict immutable quotation snapshots, escaped offline HTML, exact integer/BigInt money, source isolation, awaited saves, saved-original byte/hash checks and final mounted/project/root guards. It found no additional blocking export defect. Actual French long-print final page, Arabic boundary page and narrow service download output were visually inspected. The existing quotation UI, offline print and PDF reports were independently read; their counts remain the separately reported 43, 84 and 44 checks. No new quotation run, installed download or hardware printing is claimed by this audit. Root owns the final aggregate suite, source freeze, packaging and canonical handoff.
