# ADR 047: DeepSeek Harness as FRIDAY's broad-work workspace runtime

- **Status:** Accepted for architecture; implementation in progress.
- **Date:** 30 November 2026.

## Context

The user clarified the DeepSeek Harness request: FRIDAY should become a useful all-day workspace with Harness capabilities from small everyday tasks through substantial work, and AI assistance should span those workflows. This is not a small adapter, a coding-only feature, or a static screen that lists integrations that do not work.

FRIDAY already has real work paths for voice/chat, folders and files, terminal/code review, captures, tasks, reminders, routines, documents, research/browser, MCP connections, skills and plugins. DeepSeek Harness contributes a configurable SDK runtime, plugin-composed tools and profile-specific capabilities. Those sources should meet in one usable workspace, with a truthful status for every capability. An existing FRIDAY feature counts as real only in its own verified flow; it does not prove the equivalent Harness session integration is complete.

The official SDK is newline-delimited JSON-RPC 2.0 over stdio. Its serving profile owns agent composition, tools, persistence and provider configuration. The wire provides initialization, prompt/query, resume/wait, working-directory access and shutdown, plus session/status, approval, user-question, query-completion and some subagent notifications. It does not provide a session create/list/close/cancel method family. The upstream Python API's `start_session(id)` is a lazy handle, while `resume_session(id)` restores persisted history. FRIDAY must own a durable index and the product lifecycle around these stable session IDs.

## Decision

Integrate the upstream DeepSeek Harness SDK profile through a FRIDAY-owned native stdio process and JSON-RPC client. Do not base the design on ACP or the separate DSH Web UI. Target the standard `sdk` composition for breadth; inspect and pin its actual profile/bundle manifest. Do not call the integration complete until the enabled features in that composition have an end-to-end FRIDAY path. `sdk-minimal` is a distinct, narrower option and must not be presented as Team/subagent-capable.

Keep the workbench extensible for the user's planned later OpenDesign and OpenMotion additions. They are separate from DSH: OpenDesign's project/design MCP and OpenMotion's local motion-production MCP/Studio each need their own reviewed connector, external-project identity check, and deliverable attachment to the right FRIDAY folder. OpenDesign's own guide says its MCP follows the currently selected OpenDesign workspace; the OpenMotion connection skill requires a successful `openmotion_get_project` and documents local stdio rather than an HTTP MCP endpoint. Do not install either, configure a live connection, or claim those adapters are implemented as part of the DSH work.

The native process uses an explicit isolated `DSH_HOME` and a canonical workspace root captured from the selected FRIDAY folder. Keep stdout protocol-only, capture bounded stderr diagnostics, handle timeouts and child exit, and never inherit an accidental default Harness home. Pin the official Windows runtime artifact and verify its version, identity and hash before promoting it into the app's versioned cache or release resources. There is no `npx`, unpinned global install, implicit plugin build script, or automatic acquisition of optional Office/authoring runtimes.

Persist an application-owned binding between each DSH session ID and its FRIDAY project/folder, immutable root, configured provider/model, status, task/goal/checkpoints, events and deliverables. Session events are runtime-wide and unfiltered, so route them by session identity and recheck the captured folder/session before every result write. FRIDAY's store also owns create/select/resume/close/archive and cancellation semantics: `session/prompt` queues work and its receipt is not a completed answer; `session/query` may settle a supported command; `session/wait` waits for work and progressing descendants; `shutdown` cancels unfinished observation. Never describe these SDK calls as a complete session manager.

Use the selected FRIDAY provider and exact model ID when supported by the pinned DSH profile. Resolve provider endpoint and credential configuration through FRIDAY settings and Credential Manager; if the route is unsupported or credentials cannot be transferred without exposure, show it unavailable instead of silently switching provider/model. Never put keys in project/session metadata, diagnostics, events or logs. Keep existing configurable OpenAI-compatible endpoints available.

Organize the workspace around actual daily work: personal quick capture and follow-up; folder-specific sessions and files; plans/checkpoints; documents and Office operations; source-backed research/browser work; connected MCP services/resources; skills and plugin capabilities; background jobs/subagents; and voice interaction. Reuse the existing FRIDAY routes, models and review system. Do not duplicate every feature as a disconnected Harness tab.

Every action that changes files, invokes a connected service, starts a process or otherwise affects outside state must retain exact owning session/folder, surface the target and operation, classify risk, show the appropriate preview, ask for the right confirmation, persist result/error and cancellation state, and expose only a real FRIDAY undo or reconciliation receipt. SDK `approval/request` is opt-in; its documented request only includes `sessionId`, `toolName`, optional `callId` and optional `reason`, and `allowed-once` approves one operation. That metadata is not a complete file/action diff. Until an adapter can obtain exact details and preserve FRIDAY review/undo behavior, the corresponding DSH mutation stays unavailable; a bare Allow button is not sufficient.

The capability board must state one of `real`, `partial`, or `missing`, with provenance. `Real` means a verified user flow is available now. `Partial` means a usable subset exists with a named limitation. `Missing` means no working FRIDAY flow exists yet. Upstream features, code-only tests, marketing copy, fixtures and successful runtime startup are not proof of a usable product capability.

## Why the SDK profile

The official Python SDK starts the bundled `dsh` runtime through `--profile sdk`, requires a selected Harness home, and communicates over newline JSON-RPC stdio. It initializes with provider/model and optional reasoning/token settings; its Python adapter can override child `DEEPSEEK_BASE_URL` and `DEEPSEEK_API_KEY`. The official docs also describe runtime configuration through selected profiles and support multiple configured model API providers. FRIDAY can implement the same published protocol in its native Rust/Tauri process and keep UI, provider ownership, folder binding, event persistence and review in its existing product architecture.

The standard `sdk` composition is the initial target because the upstream guide distinguishes it from `sdk-minimal`: the standard profile can enable Agent Teams, while `sdk-minimal` omits subagent and Team services. Profiles still vary by bundle; the UI must report what the selected, pinned composition actually enables. SDK notifications do not themselves make generic persistent job, goal, MCP, Office, browser or plugin-management workflows available.

## Capability status at decision time

The source-linked matrix in `docs/plans/deepseek-harness-workspace-2026-11-30.md` is authoritative and should be updated alongside implementation. At this checkpoint, FRIDAY's established tasks, folders, editors, research, marketplace, MCP and native review flows are real in their current product paths; the SDK process/JSON-RPC bridge is partial; durable folder-to-session bindings, a functional folder-level session workspace, verified runtime delivery, provider credential routing, mutation review/undo adaptation and unified everyday Harness workflows are incomplete. Generic long-running jobs, goal/team views, full DSH MCP/plugin/Office integrations and SDK user-question/voice mapping are missing or partial until evidenced in FRIDAY itself.

## Security and operational boundaries

An SDK-serving profile is a trusted controller/runtime boundary. Do not let imported web pages, project files, DSH-generated plans, plugin manifests, model output or notifications grant authority. Validate workspace roots, provider/profile configuration, external connection parameters and approval responses natively. DSH Windows sandboxing must not be described as FRIDAY's security boundary or as strong isolation. Keep all future web/remote access out of the first implementation unless separately reviewed and required.

## Consequences

- This is a multi-stage day-to-day workspace adoption, not a thin connector. Each broad capability requires a real cross-layer flow and a visible state.
- The application must choose and version the exact official runtime and profile composition, retain rollback and test install/repair, process death and offline behavior before release.
- FRIDAY must own durable session bindings and cannot depend on an SDK create/list/cancel/close method that the protocol does not define.
- DSH and FRIDAY provider/tool settings must interoperate without provider lock-in, secret disclosure, user-root drift or bypassed review.
- Upstream plugin/Office/MCP/Team features remain conditional on the pinned selected profile and FRIDAY adapters. No page should advertise a feature as active based only on upstream existence.
- The capability matrix is maintained in `docs/plans/deepseek-harness-workspace-2026-11-30.md`; exact checks, unresolved items and release status belong in FRIDAY's continuity handoff after implementation.

## Official sources

- [DeepSeek Harness Python SDK README](https://github.com/deepseek-ai/deepseek-harness/blob/master/python/sdk/README.md) — SDK process, stdio, profile, explicit Harness home, provider/model initialization, environment overrides, session handling and optional Office APIs.
- [Official Python SDK guide](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/python-sdk.md) — Windows setup, isolated home/workspace, profile composition, plugin configuration and `sdk` versus `sdk-minimal` Team capabilities.
- [SDK wire protocol](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/sdk/protocol/README.md) — exact JSON-RPC methods, event/approval payloads and notification semantics.
- [Provider configuration guide](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/providers.md) — provider/model catalog, endpoint configuration and credential behavior.
- [MCP subsystem guide](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/mcp.md) — opt-in MCP composition, tools and resources.
- [Harness tool catalog](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/tool-catalog.md) — profile-dependent tools and package ownership.
- [Harness sandbox boundaries](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/sandbox.md) — runtime permission and platform limits.
- [Official runtime wheel](https://pypi.org/project/deepseek-harness-runtime-bin/) — distribution identity; the locally observed SDK wheel/runtime smoke is prototype evidence, not a pinned shipping artifact.
- Existing MIT notice: `docs/notices/deepseek-harness-MIT.txt`.
