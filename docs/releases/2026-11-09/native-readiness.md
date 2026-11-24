# Native speech and hardware readiness — 9 November 2026

Local speech inference is usable on this development computer. This pass opened no microphone stream, played no audio, downloaded no model, changed no user setting and modified no fingerprinted application source/resource.

**Latest user direction:** “finish quick i want you to work on smth else.” Live microphone testing, audible playback, physical latency measurements and extended idle testing are deferred. The root release pass is limited to package verification and a brief installation/launch check. The procedures below are retained for a future explicitly resumed hardware pass; no further hardware tests are pending in this quick wrap-up.

## Observed machine and runtimes

`./bench/hardware_bench.ps1` passed with normal Windows CIM access: Intel Core i7-8565U (4 physical/8 logical processors), 15.79 GiB visible RAM with 3.84 GiB free at the observation, and NVIDIA GeForce MX250 with 2,048 MiB VRAM, 63°C and 0% GPU utilization. This script is an inventory, not a voice or sustained-performance benchmark. No FRIDAY/Python/Piper process was running at the process snapshots. `http://127.0.0.1:8880/v1/health` was unavailable before app launch.

The live STT discovery has no `FRIDAY_PYTHON` or `FRIDAY_STT_SCRIPT` override. The repository `.venv` is absent. Its first installed Python candidate is `C:/Users/anesx/AppData/Local/Programs/Python/Python312/python.exe`, Python 3.12.0 x64. Read-only package metadata found:

| Package | Version |
| --- | --- |
| cactus-needle | 3.1.0 |
| sounddevice | 0.5.6 |
| numpy | 2.5.2 |
| piper-tts | 1.8.0 |
| onnxruntime | 1.30.0 |

`soxr` is absent, but the active capture path already supplies 16 kHz mono audio and does not require it. The silent generated-fixture probes used in-memory linear interpolation, explicitly separate from microphone accuracy evidence. The companion virtual environment uses a different bundled Python 3.12.14; it is not the selected speech environment.

SoundDevice enumeration succeeded. Its default input is `Microphone (2- High Definition Audio Device)` through MME, and its default output is FxSound Speakers. `sounddevice.check_input_settings(channels=1, dtype="float32", samplerate=16000)` returned successfully without opening an input stream. Enumerated device entries include multiple Windows host APIs and remembered devices; their count does not establish currently connected hardware.

## Local model and helper smoke evidence

Cached active Whistle assets are present: `~/.cache/cactus-needle/whistle/2.0.0/whistle.cact` (16,919,407 bytes) and `~/.cache/cactus-needle/v3/3.1.0/libneedle.dll` (1,502,720 bytes). The probes explicitly used those paths and set `NEEDLE_TELEMETRY=0` for their child process. No fetch was necessary.

Piper voice files `models/piper/en_GB-alba-medium.onnx` and `en_US-amy-medium.onnx` are each 63,201,294 bytes and have adjacent JSON configs. A bounded Python child loaded the Alba voice using `PiperVoice.load`, called `synthesize_wav` into memory, resampled the PCM to 16 kHz mono, and passed it to `needle.Whistle(...).transcribe(..., language="en")`. It used the neutral phrase **“Friday is ready for a local speech check.”** The transcript matched exactly. Observed timings were 2,976.94 ms Piper load, 2,413.75 ms synthesis for 58,880 frames at 22,050 Hz (2.67 seconds of generated audio), 150.35 ms Whistle load and 236.10 ms recognition. The child exited 0 in 8.43 seconds under a 45-second supervisor timeout.

The actual speech adapter also ran against a newly generated temporary 16 kHz mono PCM16 WAV:

```powershell
& 'C:/Users/anesx/AppData/Local/Programs/Python/Python312/python.exe' -B core/stt_daemon.py --fixture <temporary-neutral-speech.wav>
```

It returned exit 0 and empty stderr. Its UTF-8 JSON event contained `type: fixture`, the same exact phrase, `samples: 44582`, `recognition_ms: 1101.888` and `evidence: synthesized_fixture`; process wall time was 1,902.67 ms. That fixture branch leaves language detection automatic, whereas the first direct probe forced English. The temporary fixture was removed after the bounded test. These are one-shot synthetic readiness observations, not p95 estimates, physical recognition-tail measurements or evidence that the 1.8-second voice budget is met.

`bench/voice-check.mjs` only checks 40 hardcoded spoken strings against persona/format rules. `tests/audio/fixtures.json` contains 50 expected utterance texts, not 50 recordings. Neither can establish device recognition quality or latency. The legacy `scripts/speech_service.ps1` opens a microphone immediately and is not the active Needle capture path; it was not run.

## Native Piper and clean-machine limits

The native Sherpa/Piper loader requires ONNX, `tokens.txt` and `espeak-ng-data` together. No tokens file or espeak data directory is present in the repository/native model locations checked, so native in-process readiness cannot be claimed. The Python Piper package supplies its own phonemizer and passed the silent synthesis test. Existing release-directory ONNX Runtime and Sherpa DLLs are present, but those older files alone do not establish the newly built/installed app's status.

The bundle currently includes legacy Whisper-style assets in `models/stt`, Piper ONNX/JSON files and `core/stt_daemon.py`. Active STT uses the external Whistle cache and installed Python packages. A clean computer does not inherit this developer's Python or cached Whistle DLL/weights. The Piper auto-spawn path also includes developer-specific Python/script candidates before relative searches. These are concrete prerequisite/portability limits; this readiness pass made no changes while the release build was frozen. Do not label clean-machine speech ready without provisioning and testing the installed resources on that machine.

## Installed app entrypoints

- **Read-only UI:** Settings → Diagnostics → **Check services** invokes `get_piper_engine_status` and `get_hardware_vitals`. It does not open the microphone or play audio. “Local speech engine: Unavailable” is expected if the native tokens/espeak assets remain absent, even if Python HTTP fallback can synthesize.
- **Read-only native status:** `get_speech_status` returns status/error/RMS/generation/startup/metrics; `get_piper_engine_status` returns native model/readiness/playback state. `get_piper_status` checks the Python HTTP health status only, so verify a nonempty voice list before treating HTTP 200 as usable synthesis. `SpeechReadiness` polls `get_speech_status` every two seconds and shows starting/ready/failed state.
- **Coordinated microphone test:** use Dictation mode (Alt+Shift+D toggles it) with a neutral agreed phrase, avoiding model/provider work. `start_mic_capture` opens the microphone; `finish_mic_capture` closes capture and preserves final recognition; `stop_mic_capture` cancels it. Events are `friday://voice-state`, `friday://voice-partial` and `friday://voice-command`. Capture metrics include `endpoint_ms`, `recognition_tail_ms`, `recognition_ms`, `queue_ms` and `capture_to_final_ms`.
- **Coordinated native audio test:** `piper_prepare` returns a single-use ticket; `piper_speak` takes `requestId`, `text`, optional `style` and `speed`; `piper_stop` cancels the current ticket/generation. Settings → Voice → **Preview saved voice** produces audible output and should be used only during the agreed playback phase. `stop_all` also changes automation state, so it is unsuitable for a read-only readiness probe.

## Bounded idle CPU check

`measure-native-idle.ps1` in this folder is a read-only sampler prepared for the installed executable. It requires an explicit FRIDAY PID, samples that process and its descendants (including WebView/Python children) for 5–30 seconds, and reports CPU time both as one-core percentage and normalized across logical processors. It does not start/stop the app, activate audio, modify settings or inspect process command lines.

```powershell
powershell -NoProfile -File docs/releases/2026-11-09/measure-native-idle.ps1 -RootProcessId <installed-friday-pid> -Seconds 15
```

For a future resumed hardware pass, let the installed app settle in idle with no microphone, playback, active task or open animation; then record its PID and run the sampler. This measurement is deferred under the latest user direction. Windows CIM access may require normal host permissions. Process topology changes or short-lived children limit attribution and should be reported. No installed FRIDAY was running during this readiness pass, so no idle CPU number is claimed. Source inspection confirms `FridayOrb` passes `paused` while idle and `orb-core.ts` starts its frame loop only when `!paused && state !== "base"`; whole-process CPU sampling cannot independently prove the Orb alone burns exactly 0% CPU.
