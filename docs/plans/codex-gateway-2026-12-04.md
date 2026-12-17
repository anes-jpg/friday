# Codex-compatible gateway support — 4 December 2026

Goal: support the user's Responses gateway and additional authentication header without importing any credential from Codex or the attachment. Make FRIDAY's actual conversation prompts warmer and caring.

1. Preserve exact endpoint/model/API mode; add an optional Xingchi gateway preset and editable header names in existing provider settings.
2. Keep all header values in Windows Credential Manager, separate from settings/IPC results, logs and Harness patch files. Preserve settings revisions, rollback, endpoint-change isolation, draft edits and profile-specific routing.
3. Carry headers into regular chat, connection checks, fallback and the pinned Harness transport using its verified installed API. Bind header names to session routing; values may rotate without persisting credential fingerprints.
4. Update actual browser/native/Harness conversation instructions while preserving honest results, approval rules and two-sentence speech.
5. Verify focused settings/transport/Harness tests, typecheck and production frontend build; record native compilation/test evidence separately. No live gateway requests or credential writes during development.

Risks: secrets leaking into public settings or generated patches; fallback/profile switches redirecting credentials; old saved profiles failing migration; concurrent draft edits being overwritten. Tests must cover these boundaries.

Sources: official OpenAI custom-provider documentation confirms `wire_api`, base URL and optional `http_headers`: https://learn.chatgpt.com/docs/config-file/config-advanced#custom-model-providers. Watermelon settings-form search returned Form 6 and Form 9; neither adds a suitable secret header editor without unrelated dependencies, so reuse FRIDAY's existing Settings fields and secret inputs. No new dependencies.

Verified result: preset/secret-header settings, both native transport protocols, route-specific fallback/ping and pinned Harness integration are implemented. Headers live only in transient UI drafts, native credentials and private request state; public settings/generated Harness compositions contain names only. Settings route/secret capture is serialized with saves, old endpoint credentials cannot silently follow endpoint changes, and delayed loads cannot reinstall old settings. Conversation prompts are warmer across browser, native, recovery and Harness paths while keeping their existing output formats and approvals.

Final checks: settings15/15; TypeScript exit0; production frontend build exit0; native gateway15/15, provider14/14, header2/2, settings4/4 (30 unique native tests); actual pinned Harness loopback4/4 and plugin boundary7/7; SettingsTab browser-v5 15/15 and existing settings-races all phases passed. Desktop/narrow screenshots inspected. Evidence: `scratch/codex-gateway-2026-12-04/verification/`, `browser-v5/`, `harness-loopback/`, `browser-verifier-fix-evidence.json`; warmth checks at `scratch/friday-warm-conversation-2026-12-04/verification.json`.

The browser verifier initially imported a second Vite-timestamped Zustand store. It now uses redacted fixture-owned observations of the form's actual store and verifies synthetic drafts are present before checking separation. Earlier failures/timeouts remain evidence, not passing checks. No user key was copied/configured, no live inference ran and no Windows installer was rebuilt. Live gateway acceptance waits for the user's own credentials; broader alpha readiness remains separate.
