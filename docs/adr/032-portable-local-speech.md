# ADR 032: Portable local speech runtime

Accepted for local implementation, 10 November 2026.

Speech currently starts an arbitrary installed Python, fetches missing Whistle assets into a user cache, and starts Piper using a developer-specific path. A packaged app cannot rely on those prerequisites.

Bundle a private CPython runtime, the exact installed speech dependency closure, Whistle 2.0.0 weights / Needle 3.1.0 engine, and the existing Alba/Amy Piper voices. Keep the Python module path isolated with `python312._pth`; do not include pip, user packages, optional agent SDKs or an end-user package installer. The offline preparation tool validates installed package RECORD hashes, pins package versions and model hashes, preserves package/Python notices, and records every resulting file. It assembles a new directory atomically and never changes the source Python or model cache.

The first local validation bundle uses the available Python 3.12.0 interpreter. This is old and is **not the runtime selection for public distribution**. Downloading an updated official runtime was blocked by the approval service (HTTP 403). Before a public release, use a maintained Python 3.12 patch with matching ABI, refresh the lock deliberately, retain the upstream source/license materials for GPL Piper/eSpeak and model licenses, and verify on a clean machine. A local file hash is integrity evidence, not upstream authentication or a redistribution license. No installer is published by this decision.

Native speech prefers packaged resources; release mode never searches the developer checkout or arbitrary installed Python unless `FRIDAY_PYTHON` is explicitly supplied. Companion provisioning keeps its separate system-Python discovery. Managed recognition receives explicit local asset paths with Needle telemetry and Hub downloads disabled. Missing files produce repair guidance instead of a hidden model download.

The offline runtime deliberately excludes `huggingface_hub` and its network/downloader dependencies. Needle 3.1.0 imports Hub only inside download helpers (`needle/agent/fetch.py`); explicit `NEEDLE3_LIB_PATH` and `NEEDLE_WHISTLE_WEIGHTS` bypass those helpers. A first preparation exposed an unrelated broken Click requirement in the installed Hub stack. Instead of copying that unused stack, the lock records this single offline exclusion. All included dependency version and RECORD checks remain enforced, and actual synthesis/recognition must pass with Hub absent.

`dumpbin /dependents` also identified ONNX Runtime's MSVCP140/MSVCP140_1 imports. Include the matching installed x64 Microsoft VC145 CRT redistributable (14.52.36725.0) privately beside Python, with exact hashes and its shipped Redist.txt pointer. The relocation check inspects the live child process's loaded DLL paths to reject fallback to system C++ runtimes. Verify current Microsoft redistribution terms together with the other public-release prerequisites above.

Piper is an owned, hidden child process. Readiness requires a successful engine/voice health response for the owned instance; an arbitrary listener on port 8880 is not ready. Startup is serialized, failure is reported, retry can restart a failed child, and exiting FRIDAY reaps it. Closing the parent's control pipe also stops the service after abnormal parent termination. Existing native playback/cancellation remains intact.

Verification separates bundle integrity/imports, synthetic Piper-to-Whistle recognition, service lifecycle, physical microphone/playback and clean-machine behavior. Only the first three can be verified unattended here. No frontend/npm or Cargo dependency is added; the newly bundled Python package versions are listed in `scripts/speech-runtime-lock.json`.
