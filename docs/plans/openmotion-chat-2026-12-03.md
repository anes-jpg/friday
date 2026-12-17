# OpenMotion in conversations — 3 December 2026

The user requested Open Design and OpenMotion within FRIDAY. This slice makes the existing OpenMotion integration usable inside a conversation while retaining the folder studio. It introduces no dependency or second execution engine.

## Implementation

- `/openmotion [brief]` uses the existing chat composer and opens a compact video brief. Reply actions can seed the brief from the displayed answer. `/motion` keeps its local-editor meaning and stages a temporary studio artifact through the shared chat artifact API.
- `OpenMotionChat` creates, inspects and links projects; stages exact file edits and MP4 exports; renders native approval previews; and explicitly refreshes original request receipts and remote export status. All actions use `useCreativeServices`, the existing adapter builders and the native reviewed `mcp.call` path.
- Entries optionally retain a conversation origin. Visible history matches the exact chat/session kind, conversation ID, owning folder and captured root. Existing folder entries remain valid. A unique persisted `project.threadId` supplies normal-chat ownership; unbound conversations require an explicit folder choice. Harness sessions retain their saved project/root. Conflicting, unavailable, changed or archived destinations fail closed.
- Export validation receives **all** retained predecessor entries, including originless workspace checks. Conversation filtering applies only to displayed history. A newer unknown or invalid predecessor removes stale video media.
- Video media appears only after the existing export resolver validates the actual remote completion receipt. It uses `preload="none"`, never autoplays, and identifies the artifact as a remote file not downloaded to this PC.
- Follow-up video work appends identity and instructions to the same chat draft. Harness video follow-ups accept only the visible independent prompt destination; active goals receive a visible Goal inputs explanation and retain their brief rather than writing into the hidden independent draft.
- Local owner changes clear pending UI/review state and ignore late UI completion without cancelling, rebinding or replaying the original service request.
- Normal chat and Harness replies can be kept as temporary artifacts. Document, code, CSV, Mermaid, JSON and text commands use the shared artifact store and conversation shelf; editor/work/service commands stage the same shared cards. Existing plugin and navigation routes remain intact. Harness command interception retains the existing fresh independent-input and selected-session admission before consuming its prompt.

## Source and UI choices

The existing reviewed engine and folder studio are authoritative. Existing shadcn Button/Input/Textarea and FRIDAY Frosted Shell tokens supply the controls; no catalog component or new visual system is needed for this compact operation view. Native MCP discovery is already registered by `src-tauri/src/tools/mcp.rs` as `mcp.tools` and Red-reviewed `mcp.call`; the Harness capability bridge retains the same path. Direct conversational MCP activity remains native chat/Harness activity, and is not fabricated as panel-originated service history.

Ultimate Frontend routing and Impeccable guidance were read. The Impeccable context launcher could not obtain its engine; existing `DESIGN.md` and the craft-floor reference were read directly. No engine/dependency installation or unrelated visual redesign was performed.

## Verification boundary

The isolated `open-motion-chat.html` fixture mounts the production panel, composer, adapters and styles with synthetic service/IPC state. Its verifier covers command briefs, exact review, stale previews, chat/session/folder ownership, owner changes during pending work, preserved drafts, active-goal refusal, queued versus completed video receipts, cross-surface predecessor invalidation, narrow layout, and absence of external downloads. It does not prove remote-account/provider or packaged-app behavior.

Parent coordinates the final TypeScript/build, sequential browser run and native tests. No independent native build or user-server restart is part of this slice.

The focused Vitest run after slash/artifact integration passed 101 tests across `creative.test.ts`, `creative-chat.test.ts`, `creative-services.test.ts`, `creative-export-state.test.ts` and `creative-studios.test.ts` on 3 December 2026 (exit 0). This is model/store evidence; final compilation and rendered artifact-shelf verification remain part of the coordinated parent gates.

The isolated browser run at `artifacts/open-motion-chat/2026-12-03-v3/report.json` passed all 24 panel behavior and geometry assertions. Its desktop creation and 390px light export screenshots were visually inspected: controls, labels, receipts and remote-file notices fit without clipping. The final fixture-route guard found only the omitted harmless `get_active_thread` startup mock; the fixture now explicitly returns `null` for that read. Invalid synthetic remote project IDs were also corrected to UUIDs accepted by the existing production protocol schema.

The clean rerun at `artifacts/open-motion-chat/2026-12-03-v4/report.json` did not reach the UI: navigation timed out after 120 seconds despite preceding HTTP 200 checks for both the HTML and the current transformed fixture. Its runtime, console, unexpected-native-route, external-request and download error arrays were empty. Chromium closed in the verifier's `finally` block. The bounded Vite recovery was stopped there and the exact owned 1462 server was handed to the parent for a static-fixture fallback. This is not a clean browser acceptance pass or remote-service validation.
