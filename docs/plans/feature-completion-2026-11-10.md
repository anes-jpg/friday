# FRIDAY feature completion — 10 November 2026

The user authorized working through these features one by one. Preserve the original Atmospheric Halftone OS design. Friday Air remains parked.

1. **Source implementation verified: executable Studio workflows.** Deterministic dependency ordering, captured project/provider ownership, saved results, native approvals, explicit review nodes, targeted cancellation, retry and restart recovery. See `docs/workflow-verification-2026-11-10.md`. Installed release still needs updating.
2. **Local implementation verified: portable speech provisioning.** Private bundle, owned Piper service, Settings readiness/retry and silent relocated round-trip pass. Updated Python/public redistribution, clean-machine and live voice checks remain; phone testing is deferred. See `docs/speech-verification-2026-11-10.md`.
3. MCP OAuth and guided runtime setup.
4. Browser uploads, downloads, popups and embedded frames with result verification.
5. Video MP4 output, captions, transitions and longer media.
6. Project knowledge search, optional widget drawer, interactive terminal and workspace snapshots.

## Item 1 plan

1. Add a bounded workflow checkpoint and pure execution coordinator. Verify dependency ordering, accepted outputs, review gates and persistence failures with focused tests.
2. Connect the existing native request/approval pipeline. Add request-scoped cancellation and exact request lookup so cancellation before registration and recovery do not affect unrelated conversations.
3. Integrate existing Studio controls and output inspection. Lock document mutations while executing, preserve results and undo, and reconcile interrupted requests before retry.
4. Test cancellation, resume, repeated approvals and ownership races; inspect normal and narrow layouts; run TypeScript, focused native tests and a production frontend build.

## Item 2 plan

1. Prepare an isolated offline speech bundle from exact local package/model inputs; check hashes, dependency closure, notices and relocation without user-site imports. Record the runtime decision in ADR 032.
2. Add packaged runtime discovery and explicit Whistle paths. Keep companion Python discovery separate; test packaged, missing and override cases.
3. Replace Piper's hardcoded fire-and-forget launcher with a serialized, owned service and engine/voice health checks. Show readiness and restart errors in the existing voice UI. Test failure, port conflict, retry and parent shutdown.
4. Gate packaging on bundle integrity; run focused native/Python/frontend checks and a silent relocated synthesis-to-recognition fixture. Record remaining live microphone, modern runtime/public redistribution and clean-machine checks separately.

External actions retain native previews, confirmation and undo receipts. A checkpoint is saved before submitting a step. Recovery never automatically repeats a request with an uncertain outcome. No new dependency or design system is planned. Any new source makes the installed 9 November release stale.
