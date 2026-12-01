# ADR 048: Pinned official Windows Harness runtime delivery

- Status: Accepted for the native provisioning implementation; app wiring and release verification remain separate.
- Date: 1 December 2026.

## Context

ADR 047 requires an explicit, isolated SDK runtime and truthful installation state. A global Python/Node installation, an unpinned package command, or a single copied executable does not supply a reproducible runtime with its companion resources and license notices.

## Decision

Pin the official PyPI `deepseek-harness-runtime-bin` distribution **0.2.2rc2**, Windows x64 wheel `deepseek_harness_runtime_bin-0.2.2rc2-py3-none-win_amd64.whl`. Official version metadata reports 86,959,936 bytes and SHA-256 `a791af95a97be205a73354c6819e95b5fe2ff40a57ef8a78d53c188ee33e9aea`. Use the exact HTTPS file URL from that version record, disable redirects, cap streamed bytes and time, and verify exact length and SHA-256 before extraction.

Retain all twelve wheel files, including the SDK executable, ripgrep sidecar, platform downloads catalog, Python resource metadata, wheel distribution records, MIT license and third-party notices. Pin every individual file's length and SHA-256 in the native module. The wheel's inner `deepseek-harness-runtime.json` says `0.0.0-dev`; that is not authoritative release identity. Distribution metadata and the externally verified wheel pin are authoritative.

Use existing dependencies only. Windows CNG supplies SHA-256 through the project's established `BCryptHash` pattern. A fixed, hidden Windows PowerShell/.NET `ZipArchive` program handles extraction; managed paths are passed as environment data, never interpolated into shell source. The program preflights the whole directory before writing: traversal, rooted paths, Windows device/ADS/invalid names, case-insensitive duplicate entries, file/directory conflicts, symbolic/reparse entries, entry count, per-entry size and expanded-total bounds are rejected. Extraction writes into a fresh exclusively owned staging directory, limits actual bytes, and uses exclusive file creation. No package scripts execute.

Store immutable installations under the app cache's `deepseek-harness/installs/<version>-<uuid>`. Verify the exact extracted inventory and file hashes, write the install record, then promote the directory and atomically replace a small `active.json` pointer. Keep the prior installation until after promotion and retain it for rollback/recovery; a failed download, verification, extraction or pointer replacement must leave its pointer and persistent data intact. Only the operation's exclusively created staging directory is automatically removed. Do not sweep old or user-owned files.

Serialize install/repair and launch-path resolution through one application-managed runtime manager. Polling reports lightweight structural installation state and operation progress without hashing 148 MB on every poll. A successful full verification records file lengths and modification times; polling downgrades the integrity flag when that snapshot changes or disappears. This is a cached indication, not a replacement for the full inventory and hash check on every launch. Starting the runtime rechecks the exact pinned inventory, paths, install records and file hashes off the async worker before returning an executable path. Reject links/reparse points. Never trust a mutable install manifest as the source of expected hashes. A separately persistent app-data `harness/deepseek` home is supplied explicitly by the caller as `DSH_HOME`; install and repair do not erase it, discover `~/.dsh`, access credentials, contact a model provider, or start the runtime.

## Consequences and limits

This establishes reproducible delivery of one official Windows x64 SDK runtime, not complete Harness feature parity. Profile composition/provider compatibility, launch ownership, review/undo, optional Office/browser/authoring dependencies, plugin/MCP setup, Team workflows and native UI remain separately verified product paths. No optional runtime or package manager is implicitly acquired. PowerShell constrained-language or enterprise policy can reject extraction; report that failure and preserve the previous runtime. All failures use bounded safe messages instead of forwarding process stderr or environment contents.

The extracted runtime occupies about 154 MB and an in-flight wheel about 87 MB. Repair temporarily needs space for both the old and new installation. There is no automatic previous-version deletion policy in this slice.

## Primary sources

- [Official pinned release metadata](https://pypi.org/pypi/deepseek-harness-runtime-bin/0.2.2rc2/json).
- [Official SDK launch/home requirements](https://github.com/deepseek-ai/deepseek-harness/blob/master/python/sdk/README.md).
- [Rust filesystem rename semantics](https://doc.rust-lang.org/std/fs/fn.rename.html).
- [Microsoft ZipArchiveEntry API](https://learn.microsoft.com/en-us/dotnet/api/system.io.compression.ziparchiveentry).

## Verification evidence — 1 December 2026

The final source compiled directly against the application's cached Cargo dependencies. The focused suite passed **10 tests, 0 failures**, with the official-wheel fixture intentionally ignored in the regular run. An explicit second run of `pinned_official_archive_roundtrip` passed **1 test, 0 failures**, extracting and checking all twelve pinned members without launching the runtime or initializing its home. The fixtures cover corrupted packages/resources, cached integrity invalidation, idempotent installation, preserved prior installations after failed repair or pointer activation, serialized operations, path/link/duplicate/resource-bound rejection, and unexpected inventory.

Local evidence is retained at `scratch/dsh-runtime-provision-tests/compile.log`, `tests.log`, and `pinned.log`. These focused checks do not establish app-level Cargo wiring, the live official HTTP download path, process launch/provider compatibility, native UI behavior, or a release build.
