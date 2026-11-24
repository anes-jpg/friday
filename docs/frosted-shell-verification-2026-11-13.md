# Frosted Shell release verification — 13 November 2026

The approved material migration is packaged as a frozen Windows preview in `scratch/releases-2026-11-12-frosted/delivery/`. This checkpoint covers the three final material sheets imported by `src/main.tsx`, the preserved compact Music widget and the inherited application features captured in its build provenance. Subsequent client-panel and Brand Studio work is outside this release.

## Recorded implementation and build evidence

The existing root verification records were read directly during the independent delivery audit. They were not rerun after new-feature editing began.

| Check | Observed evidence |
| --- | --- |
| TypeScript | `typecheck.log`: `tsc --noEmit`; release gate records success |
| Full frontend suite | `frontend-tests-final-results.json`: `success=true`, 672 passed, zero failed; log confirms 87 files and 199.80 seconds |
| Workspace loader correction | Cold Today module preparation moved to collection; behavior assertions, resets and 15s/5s limits preserved; final focused file passed both tests |
| Production visual fixture | Final fixture build and frozen-input verification passed; `rendered-final/report.json` records 235 checks, 50 contrast probes, 52 screenshots and no browser exceptions |
| Native compile | Shipping-bin check finished in 2m41s |
| Native activity tests | Eight passed, zero failed, one ignored live-session inspection; a real WinRT thumbnail-stream check passed |
| Packaging regressions | Nine passed in 53.658 seconds |
| Windows wrapper | Frontend 133 seconds; optimized native 715 seconds; two branded packages; MSI validation passed |
| Original provenance gate | `provenance-final.log` confirms source, resources, frontend and native payload matched at release staging |

The final CSS repairs give the actual block-code wrapper a readable content plate while preserving block layout and preformatted newlines; EditorCN's scrolled toolbar retains its hit target. Recorded bright/dark code contrast is 15.06:1/15.20:1. Root's current-state note records inspection of all 52 screenshots; this audit verified the preserved screenshots' bytes and did not repeat the visual inspection.

## Fresh independent delivery audit

`scratch/frosted-shell-release-2026-11-12/frozen-delivery-audit-2026-11-13.json` records a fresh read-only audit at `2026-11-13T00:01:28.578975+00:00`:

- All 60 delivery artifacts and 61 UTF-8 checksum entries match their recorded hashes and sizes, including filenames containing `×`.
- Staged installer validation contains exactly the staged frozen build provenance; branded status and MSI validation pass. Both package fingerprints match the installer metadata and delivery manifest.
- The frozen release executable matches SHA-256 `f656b304f3baf7ca6804dafc6c61088faa50a5476aaf0ca3638d6eb903bae21f`, 68,810,752 bytes. Its saved icon inspection reports six exact approved image payloads, and the source ICO hash matches that evidence.
- All 2,627 resource records and 2,629 native-output records still matched the frozen provenance at audit time. This includes actual WiX payload sources and generated packaging inputs. Later builds can replace these working outputs; staged packages and evidence remain the checkpoint.
- Current source equality is intentionally not claimed after authorized feature editing. The current frontend directory was not revalidated during active new development; the release's embedded frontend is represented by frozen build evidence.

The staged setup is 364,402,761 bytes/SHA-256 `d1c96c2cefcc93b19b9b985b4c11dda173482482abc5571d9495ff7e47305032`; the MSI is 403,596,487 bytes/SHA-256 `cb779407e75b4ee83ea5ecb2fd7dadccfc9588cf428be467e0283fde8173e340`. [Download links](releases/2026-11-12-frosted/README.md) point to the staged files.

## Installation and private-state boundary

Fresh installed-executable inspection found the preceding icon release: 68,791,808 bytes/SHA-256 `26ecbd0e83a7ce90e397ec9a9404aec811ca3868b8fe66257262b737f927e9cd`. It does not equal the Frosted Shell payload. This audit did not install, launch, send native input or mutate application data.

The read-only command `.companion-venv/Scripts/python.exe scratch/frosted-shell-release-2026-11-12/backup-install.py verify --generation scratch/frosted-shell-release-2026-11-12/private-before-frosted-2026-11-12` exited 1: **“Live database files since backup changed. The preserved generation is retained; create a new backup before installing.”** The earlier generation remains preserved; it cannot certify current pre-install state.

Before the next authorized update, freeze and build coherent current source, verify the resulting packages, create a new private generation with the existing helper, reverify it and perform the installation. The helper's `verified_packages()` calls the strict current-source provenance gate before and after installation. Do not relax that gate to pretend later source is part of this frozen release. Installed payload and launch checks remain pending.

## Limits

Unsigned preview status and existing Vite mixed-import/large-chunk and WiX ICE03/40/57/61 warnings remain. Setup-wizard appearance and clean-machine installation are unverified. The visual fixture records four caught unmodeled read-only startup/status queries per theme and a cramped writing area in stacked 800px/390px editor panes. Packaging and browser mocks do not prove native UI, physical speech/latency, live player controls or Android hardware behavior.
