# Work memory and controlled context — 3 December 2026

Goal: represent FRIDAY's actual tracked work as an explorable memory graph, let the user customize what the AI receives, load relevant context automatically, and compact context without losing instructions, decisions, provenance or unfinished work. This adds to the existing full-alpha objective; it does not replace the pending harness, outside-app notch, creative-studio and release acceptance work.

## Latest user clarification and live checkpoint

OpenMotion must also work inside the conversation; the folder workspace version remains. The compact chat implementation now covers regular and Harness conversations, reply-to-video briefs, exact reviewed actions, conversation-owned receipts, follow-up drafts and receipt-validated export previews. This is source implementation, not live external-service acceptance. Its focused contracts passed89 tests before the latest draft-preservation/lifecycle corrections; repeat only the affected checks after those changes and exercise the rendered chat flow.

The memory graph/context client, editable policies, native request assembly, Harness context bridge and owned compaction integration are implemented. Fresh frontend request-boundary verification passed28 tests/four files; the subsequently expanded client/graph checks passed16 tests. Source and isolated memory-fixture TypeScript checks exited0. Native `cargo check --manifest-path src-tauri/Cargo.toml --lib --tests --offline --jobs 1` exited0 in10m22s; the check is complete, session78083 harvested. It did not execute native tests.

The bounded Harness bridge verifier passed17 checks and its pinned-pure-method verifier passed4. Rebaselined goal/member/job source contracts passed27/21/20 checks respectively, with their Loader/native/compaction exclusions preserved. These do not establish real Harness acceptance. Current native inputs remain frozen. Isolated browser checks on owned1462 are next, followed by one offline LowMemory/cgu256 native test compile and focused filters, then stable frontend build and continuity updates. User1420 is untouched;1437 remains paused. Existing installers are stale.

## Requirements and evidence

- Index real persisted/loaded entities and actual provenance relationships. Include project folders, tasks, notes, captured sources, conversations and executions, plus supported routines/workflow records. Clearly disclose unavailable or unloaded records; never manufacture graph nodes or semantic relationships.
- Provide an accessible graph/list and context inspector using FRIDAY's existing Frosted Shell, components and installed graph tools. Search, scope and inspect nodes; follow their source; choose automatic, pinned or excluded context.
- Persist user context instructions and loading/compaction preferences with validation, project ownership and conflict handling. Keep global/personal context separate from another project's material.
- Wire smart selection into real AI requests, including the native Harness. Preview and explain selected/omitted records, scope, estimated budget and provenance. Metadata or imported text must not grant tool authority.
- Preserve mandatory user instructions, decisions and active work during compaction; retain source references and original records. Use the real owned Harness compaction control where applicable and report its actual receipt. Do not label truncation or a fabricated summary as completed semantic compaction.
- Verify focused selection/persistence/compaction regressions, production/fixture TypeScript, real rendered graph/context flows, native integration where required, then stable frontend build. Match completion claims to fresh evidence.

## Steps

1. Inspect existing memory UI, work records, provider assembly and Harness context/compaction paths; independently review the integration contract.
2. Implement typed work graph/selection data and durable configurable loading rules; test scope, pin/exclude, provenance, budgets, corrupt records and revisions.
3. Connect native/provider/Harness context assembly and owned compaction; test actual request content and cancellation/ownership preservation.
4. Integrate the graph and editable context inspector in Memory and the existing Context dock; exercise wide/narrow, keyboard, empty/loading/error and stale-owner states.
5. Run serial checks/builds, inspect rendered evidence, update continuity, then continue the retained full-alpha gates.

Risks: private cross-project leakage, stale roots or revisions, treating sources as instructions, silently dropping mandatory context, false token counts, compiler memory pressure, and claims stronger than native/service evidence. No new dependency is authorized or needed for the initial implementation. Preserve user port1420 and keep native acceptance1437 paused.

## Current evidence and retained work

The previous status-only goal turn made no implementation progress. Fresh inspection and the resumed serial export gate now provide new evidence: `export-state-v1` passed21/21 tests with exit0 and no tracked input drift. Evidence: `scratch/creative-studios-2026-12-03/export-state-v1/`.

Root revalidated and stopped only task-owned Vite1441 PID15728 and its captured child; session18430 was harvested terminal. Pause receipt: `scratch/creative-studios-2026-12-03/vite-1441-pause-20261203-205349-032.json`. Browser v2/v3 both failed before mount and are not passing UI evidence. An independent source review found that slicing project history to30 hid older retained exports; root removed that premature slice in `ConnectedStudios.tsx`. Its existing displayed-history cap remains, and browser regression coverage/typecheck/build remain pending.

Independent native recovery found `native-settlement-goals-v1` inactive with an unrecorded outcome, no terminal result and no current compiler/worker. It is neither passing nor a proven compiler failure. All182 bound inputs matched at recovery. Once native inputs are stable and resources permit, the next fresh tag is `native-settlement-goals-v2`; preserve v1 evidence. The epoch gate `native-settlement-order-v1` has not started. No installer or full-alpha completion is claimed.

Reconnaissance: current MemoryGraph contains only saved facts and shared-subject/source links. Native legacy retrieval already selects bounded editable/pinned facts; the Harness has a real owned `/compact` control but its general prompt path does not call that fact selector. Implementation must close this behavioral gap.

Reference search: Watermelon MCP query `knowledge graph explorer context inspector sidebar tree search filter` returned generic tables, popover and dashboard metadata, with no matching graph. Reuse the existing local memory UI, installed `@xyflow/react` where suitable, and existing shadcn/Workbench primitives; do not add a disconnected catalog widget or dependency.
