# Local speech completion checkpoint — 10 November 2026

The second feature now has a portable **local validation bundle** and verified source changes. It is not a new installed release or a clean-machine/hardware certification. The first feature (Studio workflows) remains verified; Friday Air remains parked.

## Implemented

- `scripts/prepare_speech_runtime.py` assembles a new isolated Windows Python environment from existing local inputs. It checks exact package versions, installed RECORD hashes, pinned model/C++ runtime hashes, and the complete resulting file inventory. It preserves Python/package notices and the installed Microsoft Redist.txt pointer. It never downloads, installs into system Python, or overwrites an existing output.
- `resources/speech/` contains 2,605 verified files: Python 3.12.0, eleven pinned speech packages, Whistle/Needle assets, Alba/Amy voices and matching private Microsoft C++ runtimes. This generated directory is ignored by Git. The first bundle is preserved under `scratch/speech-2026-11-10/initial-bundle-preserved/` and is superseded.
- `voice/runtime.rs` selects packaged resources in release mode. Explicit `FRIDAY_PYTHON` remains supported; companion provisioning retains separate system Python discovery. Managed capture receives explicit Whistle model/library paths, disables telemetry/downloads, and avoids the user package path. No release fallback points into the developer checkout.
- `voice/service.rs` replaces Piper's hardcoded background launcher. It owns and serializes the worker, verifies its engine/instance/PID/default voice, detects port conflicts, supports retry after failure, and terminates its own child on exit. Parent-pipe EOF stops Piper after parent termination. An arbitrary HTTP/TCP listener is not readiness evidence.
- Settings → Voice shows speech file availability, voice output readiness, actionable failures and a retry button. This does not record or play audio. Diagnostics includes the bundled service when native Sherpa models are absent. Existing design and native playback cancellation are retained.
- Tauri packages the complete speech directory. The Windows packaging wrapper verifies it before building, and uses the manifest-aware native test helper to avoid the earlier Common Controls popup.

## Verification

- `pnpm check` passed.
- **381 frontend tests / 57 files passed** with `pnpm exec vitest run --configLoader runner --maxWorkers 1 --reporter json --outputFile scratch/speech-2026-11-10/vitest.json`. The focused speech/cancellation group passed 25 tests first.
- **29 native voice tests passed** using `./src-tauri/test-native.ps1 -Filter voice::`. This includes the actual owned Piper process, idempotent startup, simulated crash/retry, port-conflict ownership, packaged discovery, and existing cancellation tests. No audio device was opened. One initial discovery assertion compared equivalent Windows separator spellings as strings; it now compares paths. A Tauri async command signature was corrected to return `Result` before the passing run.
- **14 Python speech protocol/integrity tests and 9 installer regression tests passed**. These cover corrupt/missing/unexpected files, changed locks, escaping paths, no overwrite, UTF-8 pipes and health without usable voices.
- Production frontend build passed: `pnpm exec vite build --configLoader runner`, 24.19 seconds, with the existing mixed-import/large-chunk warnings. Default esbuild config loading intermittently failed with parent-directory access denied in the sandbox. Vite's documented runner loader worked; the config now derives its directory from `import.meta.url` so both loaders can read it. The test and production settings are otherwise unchanged.
- `scripts/verify-speech-setup.mjs` passed at 1440px and 415px against compiled Settings. Screenshots were inspected: `scratch/speech-2026-11-10/setup-desktop.png` and `setup-missing-narrow.png`. Missing files stay unavailable after retry; there are no page errors or horizontal overflow. These are mocked IPC layout/interaction tests, not native UI evidence.
- `scripts/verify_speech_runtime.py` copied the final bundle to a path containing spaces and ran with an empty user profile, invalid `PYTHONHOME`/`PYTHONPATH`, and PATH restricted to Windows System32. Pip and Hugging Face Hub were absent. Piper synthesized “Friday is ready for a local speech check.” and the real STT adapter transcribed it exactly. The live process loaded all four inspected C++ DLLs from the relocated bundle, and exited successfully when its parent pipe closed. Bundle integrity still passed afterward. Evidence: `scratch/speech-2026-11-10/relocation-final/report.json`.

After promoting the final bundle, its full integrity check, the 3 native service lifecycle tests, typecheck and 14 Python speech tests passed again. Final diff checking passed. The installed executable still has SHA-256 `6f821a1c3a9ad0313a36bfbf54c87217e86703355f8c1cbf180e8410fd23e0e2`. The temporary UI fixture server was stopped through its owned terminal session; no task-owned speech/preview service is left running.

The synthetic report contains one observed cold startup and one recognition duration. These are **not** p95 voice latency measurements, microphone accuracy, audible playback or barge-in measurements.

## Reproduce the bundle

Read [ADR 032](adr/032-portable-local-speech.md) and `scripts/speech-runtime-lock.json`. Use a full compatible 64-bit Python with the locked speech packages and existing asset inputs:

```powershell
python scripts/prepare_speech_runtime.py prepare --output resources/speech --whistle <existing-whistle.cact> --needle-library <existing-libneedle.dll> --piper-models models/piper --vc-runtime <existing-x64-Microsoft.VC145.CRT-directory> --vc-redist-notice <existing-Visual-Studio-Redist.txt>
python scripts/prepare_speech_runtime.py verify
python scripts/verify_speech_runtime.py --output scratch/speech-check-new
```

`prepare` and the relocation check require new destination directories. Preserve an earlier bundle before replacing it; never copy a partly prepared bundle into a release. The lock intentionally omits Needle's download-only Hub stack. All included runtime dependencies are checked.

## Remaining boundaries

The available interpreter is **Python 3.12.0**. Select a maintained Python 3.12 patch and revalidate before public distribution. Reading the official download page could not be authorized because the automatic approval reviewer returned HTTP 403; no network workaround or download was performed. This is an approval-service failure, not a finding that Python downloads are unsafe.

Public distribution also needs current upstream source/license materials for Piper/eSpeak, model notices, and Microsoft redistribution terms. Local installed-package hashes do not authenticate an upstream release or establish redistribution rights. The bundled third-party package notices and Microsoft pointer are preserved; they do not close those release requirements.

Physical microphone, audible playback, interruption/latency and clean-machine installation remain unverified. Android hardware remains deferred because the user's phone is broken. No provider request, real microphone recording, new installer, installation, publication, commit or push was performed. The installed executable and 9 November delivery are unchanged and do not contain the new workflow/speech source. `dist/` includes the current frontend; a new native release must be built from the final sources.
