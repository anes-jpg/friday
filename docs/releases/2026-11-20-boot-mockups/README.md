# FRIDAY startup and local mockups — Windows delivery

20 November 2026. The supported Windows build, root evidence gate, immutable staging and separate audit all exited 0. The EXE and MSI are available locally; neither was installed or published.

## What changed

Startup now defers the optional spatial desktop and vector-map renderer at both eager import roots. A static, reduced-motion-safe opening status appears while the entry module loads. Initial decoded JavaScript fell from 2,700,597 to 1,434,501 bytes, a 46.9% reduction. This is a payload improvement, not a claim that every boot is 46.9% faster.

The brand workflow now imports downloaded PSDs or their ZIP into a persistent local library. Import parsing and hashing run in a cancellable worker. Each working kit includes the exact selected PSD, the current brand artwork, retained license material, hashes and editing instructions. Original PSDs stay out of finished client image sets. All five 4,000 × 3,000 PSDs in the downloaded ResourceBoy boxed-business-card collection passed import, reload and exact-byte working-kit export checks.

## Using the downloaded collection

1. Open the project's brand mockup workflow and choose **Import downloaded templates** under **Your downloaded mockups**.
2. Select the existing local archive, `scratch/resourceboy-research-2026-11-16/boxed-business-cards-official.zip`, or original PSD files. The library is stored on this device and shared across projects.
3. Add original brand artwork in Board details, choose a scene and select **Export working mockup kit**. **Download selected PSD** also retrieves the unchanged source.
4. Edit the PSD smart objects in an external PSD editor, export the finished images and import those images through the existing finished-mockup workflow.

Automatic Photoshop smart-object replacement is not implemented. The downloaded archive and working PSD kits were used only for private local verification and are not redistributed with these installers. The installed app's profile was not preloaded or modified.

## Immutable delivery

Directory: `scratch/releases-2026-11-20-boot-mockups/delivery`. It contains 38 recorded artifacts, 39 checksum entries, 30 explicitly selected original evidence files, build provenance, package validation, a full source freeze and `SHA256SUMS.txt`.

| Package | Bytes | SHA-256 |
| --- | ---: | --- |
| `friday_1.0.0_x64-setup.exe` | 366,376,727 | `03fae52f3f5919cd9be76be6fd55e72766217efd03a04823d8a8cb5345186038` |
| `friday_1.0.0_x64_en-US.msi` | 405,546,183 | `9a66d7984be50f8b3a69451bac16285d95f97d95f7c2437411cf15f4ec45c429` |

The native executable is 70,972,928 bytes with SHA-256 `54e5313eec929075373d62251e6cf5d50832472e2d410d2be5c4f67ebd2df527`. Provenance matches 864 source inputs, 2,627 resources, 106 frontend records and 2,629 native output records. The audit independently extracted and checked all six approved icon frames and rehashed 286 previous immutable artifacts totaling 7,582,781,535 bytes without finding a change.

Final audit: `scratch/releases-2026-11-20-boot-mockups/audit-20261120-202326-477650-release-verification.json`. The immutable delivery must not be edited in place.

## Verification and measurement limits

Fresh supported packaging gates passed 930 frontend tests across 109 files, 34 native tests across six selected gates, nine installer tests, 22 companion tests and integrity for 2,605 portable speech files. The final original and synthetic template workflows each passed 25 browser checks. All five original working exports matched the downloaded PSDs. Existing finished-image checks, lazy-map rendering, startup navigation, quota, cancellation, ownership, malformed input and corrupted-library boundaries also passed within their documented scopes.

Three current native launches using fresh diagnostic database/WebView profiles reached Home and successfully ran the shipped PSD module worker. Three preceding-executable launches supplied a small comparison. Median native first paint was 3,058.4 ms before versus 1,464.7 ms now; the baseline binary was renamed and cache/prefetch effects were not controlled. First paint may be the opening status and is not launch-to-interactive. In the separate four-per-target headless sample, median workspace DOM mount improved from 521.85 to 372.75 ms, while median first contentful paint regressed from 1,112 to 1,266 ms. Retain both results; neither establishes a private-profile p95 boot improvement.

See [full verification and retained negative evidence](../../boot-and-local-mockups-verification-2026-11-20.md). Computer Use's native pipe was unavailable, so native smoke checks used a verified loopback-only WebView diagnostic connection with child-only fresh-profile overrides. No private profile, microphone, paid generation or provider route was exercised. Two unsuccessful diagnostic-launch harness attempts and earlier nondeterministic test-harness failures remain recorded rather than being represented as passing product runs.

These packages are unsigned. Clean-machine installation, installer-wizard appearance, private-profile performance, hardware speech and external-editor output remain unverified. Existing Vite chunk/import warnings and four WiX ICE warnings remain in the logs. All task-owned previews and diagnostic app processes were stopped; no schedule was created or resumed. Portable handoff archives from 16 November were not rewritten: current working-tree continuity is authoritative for this update. Later application changes require a new verified build.
