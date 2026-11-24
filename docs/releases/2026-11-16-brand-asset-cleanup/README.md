# FRIDAY brand asset cleanup — local Windows delivery

16 November 2026. The updated EXE/MSI delivery is built and independently audited. Installation and publication were not performed.

Cancelled or failed brand-image imports now release only their unpublished asset IDs after the underlying write settles. Failed batches roll back their new images; saved/recovery artwork remains protected. Explicit draft refusal cleans up, while accepted or uncertain partial publication retains potentially referenced artwork. Historical orphan rows and replaced/removed published originals are preserved.

The immutable delivery is `scratch/releases-2026-11-16-brand-asset-cleanup/delivery`. Its provenance, validation, source freeze, 46 original evidence files and `SHA256SUMS.txt` bind both packages. Independent audit verified 54 recorded artifacts / 55 checksums, all six exact approved icon frames, and 230 older immutable files unchanged.

| Package | SHA-256 |
| --- | --- |
| `friday_1.0.0_x64-setup.exe` | `94cb507bd0f3acaab0c6df8e566b877c72c3fba80caa5cf9e4b098dee8d30aec` |
| `friday_1.0.0_x64_en-US.msi` | `6d046fbdb1649fec303b8c3ff58592d5df8618b19dc3a7fb6783fc67dd0250e7` |

The built application hash is `f5236967a54457723ff9d7fee717619002576b1c82555c860be825747fec18b2`. Build provenance matches 856 source inputs, 2,627 resource records, 94 frontend records and 2,629 native output records. Only eight known build inputs differ from the preceding command-center delivery: seven cleanup implementation paths and its new verifier.

Verification includes 918 frontend tests / 108 files, 16 focused import tests, seven creative/native tests, shipping-bin compilation and 47 browser checks / eight inspected captures / six exact-byte exports on unchanged source. Fresh packaging gates passed 34 native tests, nine installer tests, 22 companion tests and integrity for 2,605 portable speech files. The supported wrapper rebuilt TypeScript/frontend in 44.42 seconds and the optimized native application in 10 minutes 19 seconds, then built and validated both branded installers. Root gate, staging and independent audit exited 0. Earlier command-center evidence is background; its historical 80 native tests are not represented as rerun for this update.

See [cleanup behavior and original evidence](../../brand-asset-cleanup-verification-2026-11-16.md) and [preceding command-center delivery](../2026-11-16-command-center/README.md). Final audit is `scratch/releases-2026-11-16-brand-asset-cleanup/audit-20261116-174940-147940-release-verification.json`.

These are unsigned local packages. Browser IPC/quota are mocked, while IndexedDB and isolated native SQLite boundaries retain their documented scopes. Installed/private-profile, hardware speech, clean-machine behavior and finished external custom PSD artwork remain separate checks. Existing Vite chunk/import and four WiX ICE warnings remain recorded. No user profile, business records, provider settings or earlier delivery was modified. No schedule was created or resumed. Source freeze is released after preserving this delivery; later source edits require a fresh verified package.
