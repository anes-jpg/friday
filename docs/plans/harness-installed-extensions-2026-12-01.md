# Installed extension adoption — 1 December 2026

## Scope and authority

This increment connects FRIDAY's existing declarative extension catalog to ordinary native tools. It does not install packages, run package code, enable a disabled extension, or alter the isolated Harness profile. It is one part of the user's retained full Harness adoption goal.

`src-tauri/src/tools/extensions.rs` defines:

- `extensions.list`: case-insensitive metadata search, stable ID ordering, bounded pages, saved enabled state and an exact decimal-string catalog revision.
- `extensions.read`: exact enabled package lookup at the expected revision. Its normal response contains attributed instructions and command metadata. Optional `commandIndex` returns one declaration's exact arguments, canonical registered tool, risk tier and current schema result. Applying instructions is session task guidance; any command requires a separate normal native tool request and applicable review.

All reads require the current owned FRIDAY run, use its existing database context, and check cancellation before and after reading. Reads preserve installed state. The exact revision is checked on each instruction or command load; a changed catalog requires rediscovery. The model receives neither an installation path nor executable package authority from this adapter.

The parent integration owns the shared `tools/mod.rs` edits: module declaration, default registration and the invocation arm calling `extensions::execute(self, &canonical_name, &args)`. The standard Harness host bridge then discovers and calls these tools through its existing runtime/session/project/provider generation checks and persisted native action path. Source existing on disk is not evidence that this wiring or an end-to-end call has passed.

## Contract audit

The audit reused local pinned evidence instead of repeating completed runtime probes:

- `scratch/harness-integration-2026-12-01/pinned-tool-audit.json` records the actual frozen Windows 0.2.2rc2 executable SHA-256 `a3a56fad32059c85e520d892821e50ce5fe4ebcc88eac2c48839f4207efc8e39` and extracted source excerpts.
- `probe-external-plugin-results.json` and `probe-production-host-plugin-results.json` establish the frozen external tool peer-import/registration callback shape, cancellation signal and exact production plugin behavior. They do not replace native review/execution evidence.
- `scratch/dsh-provider-probe/sdk-default.yml` is the frozen profile inventory. It contains skills, local jobs and team/subagent rows; presence does not establish an authorized FRIDAY workflow.
- `scratch/dsh-contract-2026-12-01/sdk-readme.md`, the SDK protocol/server snapshots, and bundled profile snapshots describe separate upstream lifecycle surfaces. A newer bundle snapshot names `tool-document`; the frozen executable uses `tool-office`. Use frozen contracts for execution.
- `src-tauri/src/extensions.rs` is the existing validated catalog and revision authority. Skills hold instructions; declarative plugins hold instructions and requests for registered native commands.
- `src-tauri/src/tools/mcp.rs`, `mcp_host/`, `dsh_host_actions.rs` and `dsh_host_plugin.mjs` already provide the FRIDAY route for connected MCP tool/resource/prompt discovery and reviewed calls. A second opaque SDK connection fleet is not needed to reuse those existing connections.

Office remains a separate explicit optional-resource/CLI adapter: conversion, workbook recalculation and image rendering are not SDK JSON-RPC methods. The documented API requires nonexistent output destinations and explicit resource acquisition. The frozen model-facing Office tools write a private output store outside the workspace filesystem mutation fence, which is why they remain disabled until a FRIDAY-owned operation/review/result adoption path is implemented. Recalculation does not certify business logic or spreadsheet fidelity.

Full external plugin installation, upstream skill service composition, Office output/preview/read-back, and durable jobs/team ownership still require implementation and real evidence. The 19 opaque executor rows remain disabled. This module must not be reported as full plugin/skill/Office/job parity.

## Verification checkpoint

The new module includes six focused native tests covering stable discovery and disabled state; exact instructions/source and full `u64` revision text; stale, malformed and disabled reads; exact plugin command arguments and current schema checks; bounded/corrupt input; and the owned-run requirement.

Scoped `rustfmt --edition 2021` parsing/formatting and `rustfmt --edition 2021 --check src-tauri/src/tools/extensions.rs` passed with exit 0. The implementation worker did not start Cargo, a browser, a provider request, package installation, a commit or a release build. Native compilation/tests and real host-bridge invocation remain the parent's serialized checks on this low-memory machine.
