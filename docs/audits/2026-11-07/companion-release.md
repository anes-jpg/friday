# FRIDAY audit: companion, Python, release and reproducibility

Audit date: 7 November 2026. Checkout: `C:/Users/anesx/Desktop/friday`, branch `master`, application checkpoint `3af2d02` (parent audit records final Git identity). Audit only: no product code, dependencies, settings, installed app, credentials, user database, release or installer was changed. Generated evidence is confined to ignored `scratch/audit-2026-11-07/` and normal ignored Android build outputs. Existing marketing and handoff changes were preserved.

Read the repository constitution and continuity skill, current state, architecture, companion, voice/Python and command references. Actual source and callers took precedence over historical test counts.

## Confirmed findings, ordered by impact

### CR-01 — P1: non-ASCII speech can terminate the Windows recognition pipe

- **Location:** `core/stt_daemon.py:18`; native caller `src-tauri/src/voice/capture.rs:53`, reader `:71`, failure/child termination `:91-98`.
- **Trigger:** Run the supported external Python speech adapter on Windows with legacy pipe encoding (for example normal Python 3.12 with cp1252) and recognize text containing an accented character, curly punctuation, or a character outside that code page.
- **Evidence:** `emit()` prints `json.dumps(..., ensure_ascii=False)` without reconfiguring its output. The native launcher sets neither a UTF-8 environment nor `-X utf8`; Rust's `BufRead::lines()` decodes UTF-8. A subprocess importing the actual helper and emitting `café` under `PYTHONIOENCODING=cp1252` emitted byte `0xE9`; decoding its stdout as UTF-8 raised `UnicodeDecodeError`. Emitting `東京` exited 1 with `UnicodeEncodeError`. No microphone/model was needed. The native reader stops on the decode error, reports the recognizer stopped unexpectedly, and kills the child.
- **Impact:** A valid spoken transcript is lost and capture stops. Even English dictation can contain accented names or non-ASCII punctuation. This is not evidence that physical recognition accuracy or latency works.
- **Fix direction:** Establish UTF-8 for all three speech pipes before any output, as the companion gateway already does, and add a raw-byte subprocess regression that inherits a non-UTF-8 Windows encoding.
- **Confidence:** High; actual helper reproduction plus native caller trace. Reproduction script/result: `python-probes.py`, `python-probes.json` in this audit directory.

### CR-02 — P2: Android public HTTP hosts bypass the private-address requirement

- **Location:** `android-client/app/src/main/java/com/example/fridaymobile/network/CompanionEndpoint.kt:13-18`; used by pairing and WebSocket setup in `RemoteGatewayClient.kt`.
- **Trigger:** Enter an HTTP hostname such as `10.0.0.1.attacker.example` or `192.168.1.2.attacker.example` as the laptop address.
- **Evidence:** `mapNotNull` discards nonnumeric hostname labels before checking that four octets remain. A Java probe invoked the actual compiled Kotlin function with its cached OkHttp dependencies: both hostnames above were **accepted**, while `http://example.com` was rejected. The probe made no network connection.
- **Impact:** The claimed HTTPS-or-private-IP transport rule is false; pairing credentials, instructions and results may be sent in cleartext to a public hostname if such an address is supplied. This is not an automatic compromise of correctly configured private/Tailscale addresses.
- **Fix direction:** Require the original hostname to be exactly four valid decimal octets before applying private IPv4 ranges, or use a strict literal-IP parser. Add malformed mixed-label host cases to `CompanionEndpointTest`.
- **Confidence:** High. Probe source: `EndpointProbe.java`. Existing tests cover ordinary public IP/host rejection, not this case.

### CR-03 — P2: optional Python requirements cannot be installed as written

- **Location:** `core/requirements.txt:29-31`.
- **Trigger:** Provision the optional Python core using its checked-in requirements file.
- **Evidence:** The tail of the nominal UTF-8 file contains 15 NUL bytes from a UTF-16LE `pytest>=8.0.0` append. Pip's installed vendored requirement parser raises `InvalidRequirement` for lines 29, 30 and 31. Earlier dependency declarations are plain UTF-8.
- **Impact:** Dependency provisioning fails before the optional core can be made usable. This is separate from the working companion environment, which uses `scripts/companion-requirements.txt`.
- **Fix direction:** Normalize the requirements file to UTF-8, then establish a supported dependency lock/profile and a safe import-only setup check. The current lower bounds also span incompatible major versions; syntax repair alone does not certify the optional stack.
- **Confidence:** High; parser reproduction in `python-probes.json`. No packages were installed.

### CR-04 — P2: the current release source selection strips required third-party notices

- **Location:** `scripts/prepare-preview-release.py:25-50`, `:103-140`; notice reference `src/lib/opencut/README.md:5-6` and actual notice `docs/notices/opencut-MIT.txt`.
- **Trigger:** Use the current preparation script to package the current branch's source.
- **Evidence:** Calling the read-only `source_candidates()` selected 792 files, including `src/lib/opencut/*` adaptations and their README, but omitted every `docs/notices/*` file, including OpenCut's complete MIT permission notice, DeepSeek's MIT notice, and Mediabunny's MPL notice. The adapted OpenCut source headers identify MIT but do not include its full required permission notice. The archive selection only includes selected docs subtrees (`adr`, `images`, `architecture`) and an older explicit file list.
- **Impact:** A newly prepared current source archive loses notices that are present in the repository and explicitly referenced by the included adapted source. This is a current packaging defect, not evidence that October's already-published archive contained November's OpenCut code.
- **Fix direction:** Include notices and their referenced attribution/provenance files; enforce notice inclusion whenever the corresponding adapted code is selected. Audit binary distribution notices before the next release as well.
- **Confidence:** High; actual selection result, no archive/publish operation.

### CR-05 — P2: source archives omit advertised checks and newer documentation

- **Location:** `scripts/prepare-preview-release.py:25-50`; `package.json` scripts; current README verification and Creative Studio sections.
- **Trigger:** Extract a source archive prepared from current source, then run `pnpm test:voice`, `pnpm bench:hardware`, `pnpm release:manifest`, or follow current creative verification links.
- **Evidence:** The selection includes `package.json` but omits `bench/voice-check.mjs`, `bench/hardware_bench.ps1` and `bench/generate_release_manifest.mjs`. It also excludes `scripts/verify-creative-suite.mjs`, `scripts/verify-opencut.mjs`, `docs/creative-suite.md` and other recent named docs/helpers while including current feature code and README claims.
- **Impact:** Those advertised commands/links fail from the prepared source package; recipients cannot reproduce the stated checks using the provided package alone.
- **Fix direction:** Replace the drifting allowlist with a reviewed complete source manifest, or validate all package-script entrypoints and local documentation links against the archive candidate set.
- **Confidence:** High; actual source selection result. The portable handoff packager is a separate artifact path and was not assumed to have this defect.

### CR-06 — P2: release integrity does not bind installers to their claimed source snapshot

- **Location:** `scripts/brand-windows-installers.py:98-103` (verification report creation), `scripts/prepare-preview-release.py:76-100`, `:181-227`.
- **Trigger:** Build/validate installers, change application source, then run the release preparation helper with unchanged installer bytes.
- **Evidence:** Installer verification stores package hashes/size and branding/MSI validation, but no source or embedded-frontend fingerprint. Release preparation only compares current packages to that report, then packages current working source and current `HEAD`. It cannot detect an old executable beside a newer source archive. Existing handoff/README correctly warns that local Windows packages are older; this finding concerns the preparation gate's inability to enforce that warning.
- **Impact:** Preparation can produce an internally hash-consistent upload set whose source archive does not match its binaries. The immutable October publication helper may subsequently refuse replacement assets, but that does not establish correct provenance for a new release definition.
- **Fix direction:** Record source/resource/frontend fingerprints at native build time and require unchanged fingerprints during preparation. Preserve explicit support for intentional dirty-source snapshots by hashing them, rather than treating `HEAD` alone as sufficient.
- **Confidence:** High for the missing gate; no claim that a mismatched new release was published.

### CR-07 — P2: Android signing identity in release metadata is a literal historical value

- **Location:** `scripts/prepare-preview-release.py:193-199`, `:225-226`.
- **Trigger:** Rebuild the debug APK with another machine's debug key (or otherwise change signing) and prepare the release.
- **Evidence:** APK validation checks archive format/version metadata. `androidCertificateSha256` and `Android Debug / APK v2` are emitted as constants; the script never reads/verifies the package certificate.
- **Impact:** A new manifest can assert the wrong certificate fingerprint. APK file hashing proves bytes but not the hardcoded signing assertion, and Android updates require compatible signing identity.
- **Fix direction:** Obtain the signer and schemes from Android's existing signature verification tooling, require the expected identity when publishing an update, and generate metadata from those results.
- **Confidence:** High for the preparation defect; historical certificate values may have been correct for the old release.

### CR-08 — P3: phone elapsed time freezes between desktop events

- **Location:** `scripts/companion_protocol.py:144-148`; `android-client/app/src/main/java/com/example/fridaymobile/ui/components/UtteranceContractView.kt:209`.
- **Trigger:** A request spends time in a long-running desktop step without another run event.
- **Evidence:** `elapsedMs` is computed only when a queued/running event is processed and the UI prints that fixed number. The periodic telemetry task sends telemetry, not refreshed session elapsed time. There is no Android elapsed-time ticker in the active contract component.
- **Impact:** The Doing elapsed-time indicator does not advance during a wait, weakening the voice contract's progress signal.
- **Fix direction:** Carry a stable step/run start timestamp and compute visible elapsed time locally while active, respecting lifecycle/reduced-motion behavior.
- **Confidence:** High from the full gateway/protocol/UI trace; no physical-phone timing test.

## Experimental Python inventory — do not confuse these with the native default path

The current README explicitly labels `agent-workspace/`, `plugins_and_skills/` and `desktop/` as preserved experiments. `core/main.py` is an optional adapter. `HarnessKernel::boot()` exists in `src-tauri/src/agent/machine.rs:39`, but a fresh search found no `.boot()` caller in `src-tauri/src`; `lib.rs:2237-2238` says initialization should be lazy. Native tools commonly use their own fallbacks. The following code defects/gaps should be resolved before enabling the Python experiments, but are **not presented as active unreviewed native execution vulnerabilities**:

| Location | Observed issue | Consequence if invoked / suggested direction |
| --- | --- | --- |
| `core/agent/crew_orchestrator.py:63-65` | `crew.kickoff()` is commented out, yet returns “CrewAI finished delegating tasks”. | False success, including when CrewAI is unavailable. Return unavailable or actually execute and verify before claiming completion. |
| `core/memory/graphiti_store.py:19-32` | No client, writes or queries; returns canned ingestion/query statements. | No persistent knowledge graph. Distinguish a stub from stored/retrieved data. |
| `core/agent/pydantic_agent.py:26-35` | Extraction is commented out; fixed confidence/entities/actionability. | Not semantic extraction. Surface explicit unavailability. |
| `core/tests/test_deepeval.py:15-35` | All evaluation calls commented out; unconditional `assert True`. | No answer quality/hallucination evidence. Do not count this as a model evaluation. |
| `core/tools/sandbox_e2b.py:30-43` | Any missing/failed E2B path runs the code with the user's Python in the temp directory. | A timeout/temp cwd is not isolation. Native has a separately disclosed reviewed local fallback; do not describe this optional helper as a protected sandbox. |
| `plugins_and_skills/fastmcp_host.py:133-146` | User-controlled skill name is appended to a path without containment or registry check. | `../../core/main` escapes the skill tree; a provisioned host could execute another existing Python file. Resolve paths/allowlist registered skills before execution. Not executed during audit. |
| `plugins_and_skills/fastmcp_host.py:137-138`, `:184-190` | “Blackout” only blocks skill names containing the word `network`, while claiming all external traffic is isolated. | Other network-capable scripts are not blocked by that name test. Enforce actual network policy or narrow the claim. |
| `plugins_and_skills/fastmcp_host.py:162-168` | Imports `UnifiedTTSEngine` and calls `speak`/`active_engine`; `core/tts_engine.py:209` defines `TTSEngine` with other methods. | The voice-notify tool always reaches its fallback for this source tree. Align it with verified APIs. |
| `core/tts_engine.py:365-381` | Missing engines create a silent WAV and return its path. | A path is not evidence of audible speech. Make unavailable status explicit. |
| `core/agent/graph.py:41-102` and `core/tools/piper_tts.py` print statements | Diagnostic text is emitted to stdout by code called from the MCP stdio server. | A provisioned adapter can mix diagnostics with JSON-RPC. Send all diagnostics to stderr and add raw stdio protocol tests. |

The installed local vendor SDK defines `mcp.server.MCPServer`; it would be incorrect to flag that name itself as nonexistent based on older MCP v1 documentation. The requirements currently permit SDK majors without a lock, however. Core tests were **not run**: they import broad optional integrations, may inspect the desktop, synthesize audio or invoke services. All 49 Python files in `core/`, `plugins_and_skills/` and `scripts/` passed AST syntax parsing without imports.

## Reproducibility and rollout gaps, distinguished from confirmed regressions

- A plain Git clone lacks the ignored local `vendor/sherpa-onnx/sherpa-onnx/rust/sherpa-onnx` path required by `src-tauri/Cargo.toml:95` (`.gitignore:37`). The named October source bundle deliberately adds wrapper sources. Root README's normal clone path therefore remains insufficient for native builds without additional provisioning; models and Python environments are also excluded intentionally. No new clone/build/download was performed by this agent.
- No checked-in GitHub/GitLab/Azure/Jenkins CI definition was found. Verification currently relies on developer-run commands and dated evidence. Python requirements are range-based rather than locked; Android wrapper has a checked SHA-256 and Java/SDK configuration, and pnpm/Cargo lockfiles exist.
- Root project license is absent and explicitly disclosed in README. New third-party notices exist in the repository, Android includes the three font OFL notices, and OpenCut source has provenance. This audit does not certify all model/font/library distribution rights. Choose a root project license separately if desired; do not invent one during a repair.
- Windows packages remain unsigned; Android uses debug signing; no updater delivery configuration/clean-machine release certification was established by this audit. These are openly documented preview limits.
- Published October downloads are deliberately older than the November source features. README currently says this plainly; do not report it as a hidden discrepancy or treat the existing installed app as evidence for current source.
- Android remains foreground-only, local answer history is bounded in process memory, and on-device dictation requires Android 12+ and installed offline recognition. These are intentional current boundaries. Lower Android versions support typed requests.
- No hardware verification of phone pairing, microphone/dictation, real Wi-Fi/hotspot/Tailscale, screenshot capture, revocation across networks, playback, interruption, voice latency or clean Windows installation was attempted. No installer wizard or device installation was launched.
- The gateway's HTTP body cap is checked after `await request.body()` (`companion_gateway.py:153-154`). Thus it bounds accepted JSON, not network-body memory consumption. Treat bounded streaming reads/rate limits as a networking-hardening follow-up, not a load-test result.
- Android lint's 18 warnings include missing modern backup-rule wiring, unused sample rules, an unused legacy component's API-30 haptic constant, modifier conventions, icon monochrome resources and version-catalog suggestions. Credentials are encrypted with Android Keystore and `allowBackup=false`; no plaintext-token leak was established from the lint warning.

## Fresh checks and coverage

| Check | Observed result | What it establishes |
| --- | --- | --- |
| `.companion-venv/Scripts/python.exe -m unittest discover -s tests -p 'companion*_test.py' -v` | **21 passed**, 8.173s, exit 0 | Pairing/ownership/expiry, terminal ordering, undo checks, address discovery, authenticated sockets and real managed Uvicorn/private pipes. FastAPI emitted an httpx deprecation warning. |
| `.companion-venv/Scripts/python.exe -m unittest discover -s tests -p 'installer*_test.py' -v` | **2 passed**, exit 0 | Existing package integrity/failed-MSI-compilation behavior. Not actual installer execution or source provenance. |
| `gradlew.bat :app:testDebugUnitTest :app:lintDebug --console=plain --offline` | Exit 0, 5m23s; 6 tasks executed, 27 up-to-date | Fresh lint analysis: **0 errors, 18 warnings**. Unit result was initially reused, so explicitly rerun below. |
| `gradlew.bat :app:testDebugUnitTest --console=plain --offline --rerun-tasks` | Exit 0, 3m31s, **24 tasks executed; 10 tests / 4 classes**, 0 failures/errors/skips | Fresh Android unit test XML timestamps `2026-11-07T09:56:58Z` onward. Kotlin daemon access to AppData was denied by sandbox; Gradle's built-in compiler fallback completed. |
| AST parse of `core/`, `plugins_and_skills/`, `scripts/` | **49 Python files parsed, 0 syntax errors** | Syntax only; no dependency/service/hardware initialization. |
| Actual compiled Kotlin endpoint probe | Public dotted-numeric hostnames accepted | CR-02 reproduction, no network request. |
| Python cp1252 subprocess, dependency parser and release selection probes | Reproduced CR-01/03 and omitted candidates for CR-04/05 | See `python-probes.py` and JSON result. No archive generated or published. |

Reviewed: Android navigation/lifecycle, pairing/settings/dashboard, endpoint and transport, Keystore preferences, answer history/rendering, local dictation and voice contract; Python gateway/protocol/network configuration and test coverage; Python active STT output path and native pipe reader; optional Python agent/tool declarations and their native initialization boundary; installer builder/branding/preview preparation/publication guard; manifests/resources/ADRs and README claims. Native orchestration/security and frontend UI are audited independently by sibling agents. The native auditor owns the confirmed post-run-creation preview-error path that can strand both native and companion requests; avoid duplicating its primary finding here.

No product fixes, dependency installations, paid/external model calls, real user-record writes, installer execution, commit, push, release preparation or publication occurred.
