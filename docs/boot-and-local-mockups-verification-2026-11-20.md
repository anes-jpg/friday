# Startup work and downloaded mockups — 20 November 2026

The current user authorized continued FRIDAY development without questions, prioritizing boot performance, finishing the brand-kit workflow and making the downloaded mockups usable. This is a bounded implementation and verification record, not a claim that native cold-start latency or automatic PSD editing is solved.

## Implemented behavior

- Home no longer eagerly imports the spatial desktop and vector-map engine. Both paths remain usable on demand. The vector map is deferred at the shared DataVisuals primitive, closing the second import path through the chat/workbench renderer. Existing Home, chat, workbench, HUD and navigation behavior are preserved.
- The initial HTML includes a small, static opening status using the existing ASCII visual convention. It is present while the application entry is deliberately blocked, has no animation, fits a 415px pane with reduced motion, and disappears when React mounts the workspace. This is acknowledgement during loading, not a fake ready screen or a launch-to-interactive measurement.
- Brand Studio → Real mockups now has a local PSD/ZIP library. Imports run in a cancellable worker; metadata and original blobs are stored separately in IndexedDB. The library lists metadata without reading hundreds of megabytes at startup. Templates are shared on the same device across projects; they do not consume the native creative document's 128 artwork slots.
- All five scenes in the existing ResourceBoy download can be imported, selected, reopened after reload, downloaded as exact original PSDs and exported in individual working kits with the current brand's exact artwork, hashes, license and editing instructions.
- Working source kits and finished client image exports remain distinct. FRIDAY does not replace PSD smart objects itself. Use a compatible PSD editor to place the artwork and export flattened images, then use the existing Import finished mockups / Export finished set workflow. The original collection is private working material and is not embedded or redistributed with the app.

Limits: 24 templates / 512 MiB per local library, 128 MiB per PSD, 256 MiB per ZIP, 128 ZIP entries and 64 megapixels per scene. Import rejects malformed headers/section bounds, unsupported formats, unsafe/duplicate paths and oversized collections before inflation. These checks are not a complete Photoshop semantic validator. SHA-256 detects changed stored originals on read/export. A failed batch transaction preserves existing entries; cancellation terminates its import worker. Reimporting the same original repairs its stored blob without duplicating its hash identity.

## Startup evidence

A frozen reconstruction of the original eager imports was built separately from the product dist. It contains the same brand-library work; only the startup import boundaries differ. No installed application was used as a benchmark baseline.

| Measure | Eager baseline | Current source |
| --- | ---: | ---: |
| Initial decoded JavaScript | 2,700,597 bytes | 1,434,501 bytes |
| Entry chunk | 2,328,081 bytes | 1,061,980 bytes |
| Median workspace DOM mount | 521.85 ms | 372.75 ms |
| Median DOMContentLoaded | 382.75 ms | 234.25 ms |
| Median total long-task duration | 385.5 ms | 326.5 ms |
| Median first contentful paint | 1,112 ms | 1,266 ms |

The last five rows come from four fresh Chrome processes per target in alternating order on this machine. This small local sample establishes reduced transfer/parse work and earlier DOM mounting, **not** a reliable cold-paint or Windows launch improvement. Cold FCP is worse in this sample and varied substantially across earlier experiments; retain that negative evidence. The opening status may itself count as FCP, so it is explicitly separated from workspace mount in the verifier. Native diagnostic launch evidence is described separately below; private-profile launch-to-interactive and hardware speech remain unverified.

An earlier broader split of chat/workbench and an eager-Home experiment were rejected after their cold-paint results failed to improve. The retained change defers the two optional spatial import roots. No arbitrary rendering delay or FCP threshold was introduced.

Final report: scratch/boot-mockups-2026-11-20/opening-state-boot/report.json. It verifies the blocked-entry opening state, Home, the actual chat composer, entering/exiting the control room, the startup JavaScript budget, no eager vector/OS/PSD worker, zero browser exceptions and zero public requests. Earlier controlled results remain in controlled-ab.json, controlled-ab-corrected.json and final-boot-current/report.json.

The separate lazy-map browser test confirms the raster view does not import FridayMapCanvas or MapLibre; choosing Vector imports and renders the actual canvas; returning to raster disposes it. Public map-tile origins are blocked in that test. Evidence: lazy-map-final/report.json.

### Real Windows application check

The actual newly built executable was launched three times with separate diagnostic SQLite and WebView profiles, alongside three launches of the preceding compiled executable. Its Home DOM loaded, the opening status retired, the context was secure and the actual shipped module worker inspected a 43-byte synthetic PSD on each current launch. The unopened vector/OS/PSD modules stayed off native startup. No browser exception was observed after diagnostic attachment. Native screenshots were inspected. No prompt, generation, physical speech or user-data edit was exercised.

| Fresh-profile native observation | Preceding executable | Current executable |
| --- | ---: | ---: |
| Samples | 3 | 3 |
| Median process start → first paint | 3,058.4 ms | 1,464.7 ms |
| Observed first-paint range | 2,756.6–6,276.9 ms | 1,436.4–2,518.4 ms |
| Median process start → DOMContentLoaded | 1,866 ms | 1,499.4 ms |

Evidence: native-boot-all-samples.json, native-boot-first-success.json, native-boot-report.json and native-current-5/6/7.png. These are small local smoke samples, **not a controlled percentage or p95 boot claim**. The preceding executable was renamed for coexistence and shared the same resource directory; filename/prefetch and warm-cache effects limit attribution. First paint can be the new opening status, and the observed-Home upper bound includes debugger connection overhead and the first-run guide. The earlier headless regression is retained rather than replaced by this more favorable sample.

The Computer Use native pipe was unavailable. A scoped, loopback-only WebView diagnostic connection was used instead, with its owning process tree verified before attachment. Database and WebView paths were fresh scratch folders; no installed/private profile was launched. Two early PowerShell launch attempts timed out on inherited output handles; those reports are retained. The successful harness launches the executable directly with closed standard handles, and each diagnostic process tree is shut down after inspection. Microsoft WebView2's reference was checked for its environment overrides before using them. These overrides exist only in the child diagnostic process, not user/system settings.

## Original-template and workflow evidence

Source: scratch/resourceboy-research-2026-11-16/boxed-business-cards-official.zip. The original ZIP is unchanged. Its offline CRC check passes, and SHA-256 is 2ba19ccda3083d5519a3def1849e8f36907dc74b97dbfc7b4afc468d5ac88e28. It contains five 4000 × 3000, 8-bit PSD scenes, approximately 76 MiB each, plus source previews and a license. The product imports PSDs and a license; unrelated archive entries are excluded.

Exact PSD lengths/hashes are recorded in scratch/boot-mockups-2026-11-20/original-template-hashes.json. Every final working ZIP was decoded independently and its PSD SHA-256, exact logo bytes and retained license checked against the originals.

Final actual-download run: local-template-deterministic-originals/report.json — **25 checks, five exact working ZIP exports, zero browser exceptions and zero public requests**. The synthetic collection independently passes the same 25 checks at local-template-deterministic-synthetic/report.json. They cover invalid input, cancellation and worker termination, persistence, simulated quota failure and atomic rollback, a 415px pane, dark/light styles and cancelling an export when its owner unmounts. IPC and quota failures are mocked; browser IndexedDB, workers, ZIPs and the downloaded PSD bytes are real.

The first final rerun failed the unmount check because the fixture's single-read gate could catch an asynchronous preview instead of the export. Investigation reproduced that race; the fixture now holds all reads until release and asserts the library is detached before releasing them. A tiny synthetic reimport could also finish before a Playwright Cancel click, so the cancellation test now intercepts the real worker's completed message, cancels at that boundary and verifies actual worker termination before storage. No speculative application lifecycle change was retained. Both corrected collections pass. Earlier failed reports remain in local-template-final/, local-template-unmount-fix/ and local-template-synthetic-repeat/.

Additional evidence: library-boundaries.json verifies corruption detection, deduplicated repair and exact original download; production-worker.json exercises the built module worker; existing-mockup-workflow/report.json verifies 23 checks, four captures and three downloads through the pre-existing finished-image workflow. Final dark/light/narrow captures and the slow-load/Home/chat screenshots were inspected.

## Commands and results

- pnpm exec vitest run — **930 tests / 109 files passed**, with the final full packaging gate rerun on current app sources in 36.99s. Log: windows-build-project-env.log. The earlier 46.37s standalone run is final-tests.log.
- pnpm build — TypeScript and Vite production build passed. Last packaging build: 39.08s, windows-build-final.log. Existing large-chunk/mixed-import warnings remain; no warning budget was increased.
- scripts/verify-local-mockups.mjs with the original ZIP and golden hashes — 25 checks / five working exports passed; the synthetic collection also passes 25 checks.
- scripts/verify-lazy-map.mjs — four checks, zero exceptions.
- scripts/verify-boot-performance.mjs with the separate frozen baseline — opening-state verification plus eight process samples, zero exceptions/public requests.
- Full packaging gates — **34 native tests across six filters**, **nine installer tests**, **22 companion tests** and integrity for **2,605 speech files** passed. The generic Python runtime initially lacked psutil; the existing project environment was used instead, without installing anything. This does not represent the full 387-test native suite.
- Native launch/worker harness — six fresh diagnostic launches; all three current launches passed their shipped module-worker and secure-context checks. Timing limitations are described above.

All browser verifiers take an existing Playwright node_modules path, Chrome executable and local origin as their first three arguments. The local-template verifier optionally takes an original ZIP and golden-hash JSON after its evidence directory. No browser package was installed. There is no lint script in this repository.

Nineteen primary application/test/verifier paths are frozen at scratch/boot-mockups-2026-11-20/final-source-inputs.json, and the full build source selection was independently captured in full-frozen-source-inputs.json. The project-environment wrapper passed all gates before it was stopped to refine the cancellation verifier; only that verifier changed afterward. The supported ResumePackaging path then exited 0, rebuilt the frontend, compiled the optimized application in 10m22s and built both branded EXE/MSI packages. Its exit record is windows-build-final-exit.json. Source/resource/frontend/native provenance binds **864 / 2,627 / 106 / 2,629 records**. The four existing WiX ICE warnings remain; installer wizard visual inspection, signing and public distribution are not claimed.

Validated EXE SHA-256: 03fae52f3f5919cd9be76be6fd55e72766217efd03a04823d8a8cb5345186038. Validated MSI SHA-256: 9a66d7984be50f8b3a69451bac16285d95f97d95f7c2437411cf15f4ec45c429. Final staging/audit details belong in docs/releases/2026-11-20-boot-mockups/README.md. Do not distribute the private original-PSD working ZIPs as application evidence.

## Continuity and boundaries

At entry: master / 3af2d02, 247 modified and 488 untracked paths plus one deletion. Preserve inherited work. No branch, commit, dependency, model/provider change, remote upload, publication, installation or schedule was created. The original downloaded templates and private profile are preserved.

Previous context was recovered from repository continuity and local FRIDAY session records on 16 November. The available app chat listing supplied only a greeting/provider-error FRIDAY chat, no archived Codex chats and no readable ChatGPT history. Recovered user intent emphasized real mockups, a coherent command center and finished results. No private transcript was copied into the repo.

Design reference: DESIGN.md's approved Frosted Shell, the existing RealMockupLibrary/BrandMockupStudio and AsciiLoader. Relevant live component catalogs were not callable in this session; configuration alone was not treated as access. No replacement visual framework, asset or dependency was introduced. The full capabilities inventory is scratch/capabilities-2026-11-20.md: seven configured MCP servers, two directly callable MCP namespaces, 13 enabled plugins and 47 available skills including repository continuity.

Next performance work should add precise native phase timings and a controlled comparison that removes renamed-binary/prefetch effects, then target the measured pre-WebView or rendering bottleneck. Private-profile latency, p95 and physical voice remain separate. Do not call DOM-mount or payload reductions a completely solved boot issue, and do not change speech/provider behavior or the user's profile to improve a benchmark.
