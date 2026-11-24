# Brand rendering, recovery and real mockups — 16 November 2026

The authorized improvement session prioritized broken brand-kit rendering and a useful mockup workflow grounded in Resource Boy. This continuation recovered the unfinished 16 November checkpoint on `master` / `3af2d02`, preserved inherited dirty/untracked work, and independently audited the existing repairs. Only the recovery browser verifier needed additional coverage during this continuation; no additional application defect was reproduced.

## Resulting behavior

- `BrandStudio.tsx` and `brand-board.ts` prepare only the media used by the selected composition. Missing unused images no longer blank a valid board. Missing visible images clear stale pixels, block incomplete PNG export and expose retry. Text/color edits reuse decoded media; typeface and media changes invalidate preparation. Aborted/disposed reads cannot publish late images.
- `BrandKit.tsx`, `brand-kit.ts` and `brand-recovery.ts` wait for workspace hydration, validate record/project ownership, preserve unfinished drafts and compare exact recovery bytes before changing or clearing them. A successful delayed save retains a newer recovery and explains the conflict. Closing the editor cannot redirect its completion or leak a notice into another screen.
- `BrandMockupStudio.tsx`, `RealMockupLibrary.tsx`, `brand-mockup-kit.ts` and `brand-mockup-sources.ts` provide four verified source-linked stationery, packaging and signage templates. Users export original artwork with source/editing instructions, edit PSD smart objects externally, and import finished PNG/JPEG/WebP images. The original image gallery, individual downloads and ordered finished-set ZIP preserve exact bytes. Existing quick photographic overlays remain a separate option.
- `phrasebank.ts` and `store.ts` no longer warm speech merely because a workspace is imported. Optional active-voice warmup is local, bounded and owned; cold native phrases use the ticketed Piper path. Existing acknowledgement and cancellation paths remain covered.

The approved Frosted Shell and existing dependencies are retained. Reference searches, exact creator links, license distinctions and download evidence are in [Resource Boy research](design/resourceboy-mockups-2026-11-16.md) and the [implementation plan](plans/brand-repair-resourceboy-2026-11-16.md). Third-party PSDs stay in ignored scratch research, outside application/source delivery.

## Fresh verification

| Gate | Result | Evidence |
| --- | --- | --- |
| `pnpm check` | exit 0 | `scratch/brand-repair-2026-11-16/resumed-final/typecheck.log` |
| Full Vitest with runner loader and two workers | 845 passed, 100 files, no failed/pending tests; exit 0 | `resumed-final/frontend-results.json` and `frontend-tests.log` |
| Focused voice/mockup regressions | 35 passed, five files; exit 0 | `resumed-final/focused-voice-mockup.log` |
| Independent recovery/persistence/generation tests | 33 passed; exit 0 | recovery auditor's fresh run |
| Independent renderer tests | 28 passed; exit 0 | renderer auditor's fresh run |
| Real mockup browser workflow | 23 checks, four inspected captures, three actual downloads; exit 0 | `resumed-final/mockup-workflow/report.json` |
| Rendering recovery browser workflow | 13 checks, four inspected captures, one actual PNG; exit 0 | `scratch/brand-render-repair-2026-11-16/resumed-audit/report.json` |
| Real browser decode/cancellation/disposal boundaries | five checks, no exceptions; exit 0 | `scratch/brand-render-repair-2026-11-16/resumed-boundaries/report.json` and `browser-boundaries.mjs` |
| Expanded recovery browser workflow | 19 checks, three inspected captures, one actual draft export, no exceptions/speech requests; exit 0 | `scratch/brand-recovery-2026-11-16/resumed-final/report.json` |
| Seven-family browser workflow | Final isolated rerun: 35 checks, 14 captures and eight downloads; exit 0 | `resumed-final/layout-families/report.json` and `layout-families.log` |
| Supported native asset ownership regression | one passed, zero failed; exit 0 | `resumed-final/native-asset-ownership.log` |
| `pnpm build` | exit 0; Vite build 38.14 seconds | `resumed-final/production-build.log` |
| `git diff --check` | exit 0, existing LF/CRLF notices only | root fresh command |

Paths abbreviated as `resumed-final/` above are under `scratch/brand-repair-2026-11-16/`. Focused counts overlap the full frontend total. Browser fixtures mock native IPC; the native regression uses isolated data. Actual downloaded ZIP members were checked for CRC, safe paths and original-byte equality. Root inspected the rendered desktop/narrow workflow, actual board PNG and recovery-conflict capture; independent auditors inspected the remaining exports and states.

Earlier recovery/family attempts hung during Chromium lifecycle cleanup and were stopped with exit 1 after preserving evidence. The final exact recovery verifier and isolated family rerun both exited 0. Those earlier interrupted commands are not counted as passing gates.

## Limits and artifact status

No installed Windows UI, private-profile write, physical speech/latency, connected account, provider generation or external PSD editing was exercised. Fixture photos and synthetic applications prove composition/import/retention; they do not prove a finished custom-artwork PSD scene. FRIDAY does not edit PSD layers. The verified original third-party PSD archive remains local research only; no template is redistributed.

Cancelled or unpublished uploads may leave unreachable asset blobs. Native storage enforces its physical 128-row cap per namespace, but `assetImports` can undercount these blobs, causing earlier quota exhaustion; browser IndexedDB has no equivalent physical row quota. Cleanup is a separate bounded improvement, not a completed change.

The production frontend contains the current source. No new Windows installer, installation or publication occurred, and previous immutable deliveries are preserved. Existing mixed-import and large-chunk build warnings remain; this is not a performance certification. The original four-hour window ended at 11:30 Africa/Lagos. Its heartbeat was already `PAUSED` when freshly inspected; this manual continuation finishes the immediate checkpoint without extending the schedule.

Next concrete work: complete one external custom-artwork PSD sample, then consider orphan-asset cleanup with native/browser regression evidence. A new local Windows package requires a coherent source freeze and the supported wrapper; any later installation requires fresh private-data backup and authorization.
