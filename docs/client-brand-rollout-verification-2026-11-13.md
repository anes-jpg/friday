# Client follow-ups and integrated Brand Studio — 13 November 2026

Friday now has a Today panel for existing project-owned client records, actual follow-up schedules/status, draft labels, French/Arabic text and saved DZD quotations. A separate client identity route opens the originating client. Corrupt quotations remain visible for recovery; quotations do not imply income or payment.

The existing Brand Kit has a Studio view with six static board roles: angled mobile preview, emblem, wordmark, type specimen, perceptual colors and material. The optional board metadata preserves version-1 facts and recovery, project identity and revision review. Uploaded original bytes are stored in a UUID namespace and checked by SHA-256; SVG is derived into supported safe image markup for rendering. Custom TTF/WOFF2 and local fonts work offline. One renderer draws preview and actual 2x/3x PNGs; CSS/JSON exports contain the same exact-base500color and generated11stops. No new dependencies, native command or database schema changes.

| Check | Actual evidence |
| --- | --- |
| TypeScript | `pnpm check`, exit0 on final source |
| Full frontend | 698 tests in90files passed, exit0; final JSON success=true, zero failures |
| Focused clients | 21checks/3files passed, including timezone boundaries, owned schedules, exact client selection and no fallback to another record |
| Brand/service compatibility | 34checks/3files passed, including original facts/review/recovery and stale/foreign record rejection |
| Packaging regressions | 9Python installer tests passed |
| Native asset ownership | `creative_document_assets_cycles_and_ownership`:1passed,331filtered, exit0 |
| Rendered behavior | 79checks,13screenshots,3realexports, zero browser exceptions; final actual-workspace fixture |
| Keyboard focus and narrow geometry | Both-theme shared Input/Button outer rings are neutral; activity token unchanged. French/Arabic390px document heights1208/1172px, no horizontal overflow or capture amplification |
| Exported pixels | Actual2400×1800and3600×2700PNG, correct screenshot/texture/original logo colors, decoded custom font, same content across resolutions |
| Import/download races | Held native-mock put/get, disabled reopen, cancellation followed by delayed completion, no resurrected asset or cancelled download |

Evidence is in `scratch/overnight-algeria-2026-11-13/` and `scratch/client-brand-release-2026-11-13/rendered-final/`. The latter preserves the final raw browser output and exact copies with normalized paths; previous53check folders remain historical. Root inspected all13final screenshots through a contact sheet plus full dark Studio/Arabic390captures; the visual agent inspected all final captures and real PNGs. Final verifier SHA256 is `DFCA7D9D620C8540FE4050CA42576EA04B93DBD47756D6927D41B909ACD894FA`.

The new SSR test initially used most of its5secondbudget preparing a cold UI graph. Measured import2913ms versus rendering71ms. Discarded collection warmup retains fresh seeded store evaluation, assertions and the original timeout. Full suite then passed; the initial failed JSON is retained.

Source-backed direction and rejected catalog choices are recorded in the two overnight design ledgers and JSON research files. The supplied studio document is reference material, adapted into Friday. No Nexora image was supplied. Board colors stay inside client content; Frosted Shell, activity color, voice, provider and reviewed execution contracts remain.

The first native build was deliberately stopped before packages to fix an inherited violet focus ring. The806input freeze was refreshed after the focus CSS/verifier changes. A fresh `pnpm check` passes; the corrected supported Windows wrapper exited0 in `scratch/client-brand-release-2026-11-13/windows-build-corrected.log`, with frontend40.61s/native559s. Both branded packages and MSI validation passed. Independent staging audit matched24artifacts/25checksums,806source/2627resource/86frontend/2629native-output records and all6approved icon frames. [Release downloads and evidence](releases/2026-11-13-client-brand/README.md) are available.

Installation exited0, matching the installed/release EXE SHA256`7399975821d0bb1433ed98dcc5b2faa8d71a2c51537056e448b2d42afa75b150`;6DB/WAL/SHMfiles and4078WebView files remained unchanged through installation. All2623installed payload files match their build sources. The exact installed app opened as PID8496/window7932536; native Today follow-ups, project Brand Kit and Brand Studio preview were inspected. Actual native default-board export is2400×1800PNG,2098394bytes,SHA256`660619d0b837fb7f9028602ebb97bdef461f3dfab12f879c927ecbc8887a7fdb`; root inspected its pixels. No business record was created or edited. Full uploaded-asset/import/save races and clipboard are still browser-mock scope; physical voice latency, clean-machine setup and live client communication were outside this slice. Friday remains open in Brand Studio.

Read-only final code review found no new Studio/save/asset/quotation blocker. A pre-existing same-day replacement-follow-up issue is recorded for the next bounded slice: changing an action while retaining its date preserves a completed task status. The source-backed follow-up/explicit-client-quotation plan is `scratch/overnight-algeria-2026-11-13/next-client-slices-plan.md`; no frozen source was changed for it.
