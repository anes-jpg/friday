# Voice and optional Python

## Voice-first requirements

Read the full voice/latency rules in root `AGENTS.md`. Heard → Plan → Doing → Result must remain visible for a spoken turn. `say` is at most two sentences with no markdown, paths or URLs; `show` carries detailed results. The latency numbers are engineering budgets, not measurements established by a UI test.

Recognition and synthesis remain local. Do not introduce cloud speech or a paid voice endpoint to make a test pass. Preserve barge-in and cancellation across capture, inference and playback. The idle Orb must not schedule `requestAnimationFrame`; animation should represent actual activity.

## Find the active path

- UI: `src/lib/voice.ts`, `src/lib/piper.ts`, `src/components/voice/VoiceBar.tsx`, `VoiceContract.tsx`, `SpeechReadiness.tsx`, `src/components/orb/`, plus `src/App.tsx` event integration.
- Native: `src-tauri/src/voice/mod.rs`, `capture.rs`, `silero_vad.rs`, `piper.rs`, `playback.rs`, `discovery.rs`, `normalize.rs`, `directives.rs`, phrase/hotword/wakeword modules.
- Helpers: `core/stt_daemon.py`, `scripts/piper_server.py`, `scripts/speech_service.ps1` and `core/tools/piper_tts.py`.
- Existing latency/hardware tools: `bench/voice-check.mjs`, `bench/hardware_bench.ps1`; inspect what they actually measure before presenting their output as hardware evidence.

Multiple historical paths and names coexist (including Kokoro, Whisper and wake-word modules). Trace the live caller before replacing one. README currently marks wake-word activation unavailable and some spatial/telemetry behavior as demonstration code. A module's existence or a readiness label does not prove a feature works.

## Runtime discovery

`src-tauri/src/voice/discovery.rs` implements:

- `FRIDAY_PYTHON`: existing override to an installed Python executable, validated as a file.
- Local `.venv/Scripts/python.exe`, installed Python locations and PATH discovery; WindowsApps aliases are skipped.
- `FRIDAY_STT_SCRIPT`: existing speech-adapter override.
- Packaged speech script candidates `core/stt_daemon.py` and `_up_/core/stt_daemon.py`; development checkout fallback is debug-only for the script.

Inspect the current discovery code before changing it; avoid binding a release to a particular developer directory. Local STT needs the packages imported by `stt_daemon.py` (including needle, sounddevice and numpy in the current implementation). Piper needs compatible local voice/model files and the relevant runtime. `models/` weights are intentionally excluded from Git.

Speech and companion can have different Python environments. A successful companion import does not establish speech readiness, and a successful speech import does not establish gateway dependencies.

## Optional Python agent/tool stack

`core/main.py` exposes MCP tools and uses `core/agent/graph.py`; `core/agent/`, `core/tools/`, `core/memory/`, `core/gateway/` and `core/observability/` include optional integrations. `src-tauri/src/agent/mcp_client.rs` is a native bridge entrypoint to inspect. These files are not proof that every integration is provisioned or the primary execution path for every desktop request.

Read `core/requirements.txt` and the actual import before installing anything. Avoid provisioning every optional cloud SDK for a narrow UI task. Optional tools may need external services or credentials; report that boundary. Never put those credentials in the continuity package.

## How to verify honestly

Separate syntax/import checks, local helper protocol checks, device recognition, audible playback, interruption and measured timing. Use a known test utterance and explicit microphone/playback setup for hardware checks. Do not record private conversation audio unnecessarily. Report the measured scenario, hardware and p95/sample basis when making latency claims.
