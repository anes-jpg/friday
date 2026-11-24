# Owned client follow-up Update — source-backed plan, 13 November 2026

Status: **native/frontend implementation authorized after root released the application freeze**. The quotation release was built, staged, independently audited, installed, payload-verified and inspected before this next slice. The investigation below remains its source-backed contract. Native ownership is limited to `client_acquisition.rs` and one `lib.rs` registration; root coordinates compilation/testing. Preserve the immutable quotation delivery, drafts, private data and existing generic task behavior.

Goal: make the explicit Add/Update follow-up action compare its exact saved client and observed owned task inside a native transaction, so a delayed follow-up cannot overwrite a task/client change it has not observed. Keep the existing same-date replacement fix: changed generated title/date reopens `todo`; an identical completed or in-progress follow-up retains its status.

## Verified current path and failure

| Source | Observed behavior |
| --- | --- |
| `src/lib/client-acquisition.ts:112`, `clientFollowUpTask` | Validates the lead and deterministic `client-follow-up-{lead.id}` task ID/project. Derives title, description, date and evidence from the lead; preserves priority. Retains status only when both due date and exact generated title match. It currently does not reject a colliding non-task or wrong-tag record and omits existing `origin`/extra metadata from its returned object. |
| `src/lib/client-acquisition.ts:210`, `saveClientFollowUp` | Checks saved lead equality, captures the existing task, computes a replacement immediately, then calls `saveDurableItem`. No checks run again after waiting for the shared write queue. A different retained draft can exist when a caller passes the older saved lead directly. |
| `src/lib/projects.ts:119`, `saveDurableItem` | Checks project readiness/existence before queuing; desktop calls generic `workspace_save` and later replaces the store item after acknowledgement. It has no task checkpoint, native client check, or project/task check before publication. |
| `src/lib/workspace-native.ts:29,58` | `queueWorkspaceWrite` and `durableWorkspaceWrite` serialize writes within this frontend process. They do not protect a candidate captured before queue entry or another process. Durable writes return their own failure and recover the chain for later writes. |
| `src/lib/workspace-record.ts:5,10` | Existing service/brand editor checks run inside the shared queue. `recordFingerprint` includes the ordinary task fields but excludes `origin`; generic native `workspace_save` still has no CAS. Reuse the queue pattern, not its incomplete fingerprint. |
| `src-tauri/src/workspace_commands.rs:134` and `memory/workspace.rs:106` | Generic `workspace_save` holds the database mutex, validates broad item identity/type/status/size and performs an unconditional upsert. It does not inspect the saved client or expected task content. |
| `src-tauri/src/client_acquisition.rs:108,139` | Dedicated lead save checks revision/project/source ownership. Dedicated client deletion removes the lead and its deterministic, project-owned, tagged follow-up; explicit project removal cascades items. No task source/revision-safe Update command exists. |
| `src/components/project/ClientAcquisition.tsx:50,106,179` | The project-keyed editor disables Add/Update while dirty/busy and calls `saveClientFollowUp`. Same-project route-driven client selection can still change during an asynchronous action; notice/error publication needs the captured editor identity. |
| `src/surfaces/console/TodayView.tsx:38,58`, `ProjectWorkspace.tsx:140,223` | Today Complete/Start/Pause/Undo, the generic item editor and item/project deletion continue through generic durable or optimistic queued writes. These callers are not silently upgraded by this slice. |

Concrete failure: Update captures a completed task and old saved client at time A. While it waits, an earlier queued/native task or client write changes the saved content at time B. The old candidate then reaches unconditional `workspace_save` at time C and can restore stale status/title/priority/evidence, or publish a task after its owner was removed. The prior title/date comparison fixes replacement semantics, not this delayed-writer race.

The `ProjectItem` schema in `projects.ts:19` strips unknown native fields on hydration. Requiring an exact opaque raw task string unavailable to this frontend would block legitimate inherited metadata. Root approved a native merge and an exact **known-field projection**, including `origin`, instead. Unknown metadata is preserved but is outside the compared checkpoint.

## Proposed bounded API — not an existing command

Add one dedicated registered command, `save_client_follow_up`, returning the saved item JSON. Proposed request:

```text
{ request: {
    lead: ClientLead v1,
    expectedTask: ClientFollowUpCheckpoint | null
} }
```

`lead.revision` is the expected saved client revision; no duplicate revision field or lead-schema migration is needed. Require a saved positive revision, exact client/project IDs, the existing valid v1 client shape and the existing 250,000-byte lead bound. Compare the complete typed saved lead with the submitted typed checkpoint, including revision, timestamps, fields and array ordering; use semantic typed/JSON-value equality, not object-key order or revision alone. No client field is changed by this command.

`expectedTask` is **required**: null means the deterministic task was absent when the user chose Add. Otherwise it is a strict typed or allowlisted normalized projection of every supported item field:

```text
id, projectId, type:'task', title, description, status,
priority, dueDate, tag:'client-follow-up', sourceIds, sourceLinks,
origin:{threadId,messageId}|null
```

Normalize exactly as the frontend reads/fingerprints supported values: absent description becomes `""`; absent priority/date/origin becomes null; absent source arrays become empty arrays. Trim title with ECMAScript whitespace rules, matching `itemSchema`; do not change meaningful internal spaces or array order. Validate known field types/status/priority and required task ID/project/type/tag. Optional metadata must not be forged into a different identity. Include both known `origin` members in the checkpoint; preserve unknown members of the actual native origin object when merging. Apply the existing item storage bound to the request/current/merged record (2,000,000 UTF-8 bytes) and existing native ID/title bounds (200/1,000 bytes). Do not silently truncate or clear oversized/corrupt data.

A known-field mismatch is a reviewable conflict, including completion, priority, description, evidence, date, origin or ownership changes. Null-versus-existing and non-null-versus-missing are conflicts, so a queued Add cannot replace an unseen task and a queued Update cannot recreate a deleted one.

## Native implementation and merge policy

Keep the implementation in the owning `src-tauri/src/client_acquisition.rs`, where all ClientLead fields/validation are already available; register the one command narrowly in `lib.rs`. No dependency, new SQL table, general task revision column or mass migration is required.

1. Acquire the existing database mutex and an **immediate** SQLite transaction, using the installed/verified rusqlite API already used by `client_quotations.rs`. Validate the request before mutation.
2. Verify the originating project exists. Load the exact `client-lead` row by submitted client ID; enforce both SQL row owner/ID and payload project/ID, valid v1 content, saved positive revision and full equality with `request.lead`. Reject missing, corrupt, stale or moved clients without touching the client/task/draft.
3. Check every selected lead source still identifies an owned capture or note in this project, reusing the existing dedicated lead-save source policy. Removed/unowned source references must produce an actionable retained-data error. Keep saved website/preview URLs as source links after existing HTTP/HTTPS validation; perform no network call.
4. Load the exact deterministic `item` row. Check row and payload ID/project, payload type `task`, tag `client-follow-up`, valid supported fields and consistent SQL/payload title. Unknown native fields do not authorize a different record. Reject wrong-type/tag collisions instead of overwriting them.
5. Build the actual normalized known-field projection and compare it to `expectedTask` inside the same transaction. Never silently rebase a stale expected completion or priority onto current content.
6. Derive the same task fields as today's generator from the **saved** client: deterministic ID/project/type/tag; `${name}: ${nextAction.trim()}`; the current English stage label/description format; follow-up date; exact saved `sourceIds`; nonempty saved website/preview links. Maintain the current description/evidence policy rather than unioning removed or unowned sources. The eight stage-label strings must match `clientStageLabels` exactly. ECMAScript trim/BOM behavior must mirror the frontend.
7. Merge these derived fields onto a clone of the actual native row. Preserve existing valid priority, `origin`, unknown top-level/nested metadata and fields that the follow-up generator does not own. Use `medium` only for a new task or missing priority. Preserve current status iff both normalized existing title and due date equal the generated title/date; otherwise use `todo`. Do not parse a colon-containing action/name, change the lead stage, send a message or create any monetary state.
8. Validate the merged item with existing workspace validation plus the dedicated ownership checks. Use insert for an expected-absent task and an owned update for an expected-present task; check the affected row count. Commit before returning the saved JSON. Errors roll back the task write; the lead is never rewritten. Do not call a general writer that loses the native merge.

The current dedicated client-delete SQL checks tag/project but not `type`. A narrowly related ownership hardening can add `json_extract(data,'$.type')='task'` so deleting a client cannot remove a wrong-type collision that Update now correctly refuses. Test this explicitly; do not broaden deletion behavior or quotation retention policy.

## Frontend implementation and publication

Keep `saveClientFollowUp(lead)`'s caller-facing signature and update its internals in `src/lib/client-acquisition.ts`. Keep `clientFollowUpTask` as the mirrored pure generator/preview and strengthen its existing-task check to require type/tag. Preserve `origin`/supported unchanged metadata in its preview merge.

At user intent, clone the full saved lead, the normalized existing task checkpoint or absence, and the owning project's fingerprint/removal generation. Reject a different retained draft, unreadable client/project state, revision-zero lead, bad date/empty action or wrong task identity/type/tag. Do not infer the owner from selected/active project later.

Inside `durableWorkspaceWrite`, repeat the project/client/draft/task checks against those captured values, then invoke the dedicated command; stop routing this action through `saveDurableItem`/generic `workspace_save`. Keep this originating failure attached to the returned promise. Do not globally clear the queue's unrelated error or change the behavior of other writers.

Parse and validate the returned item; verify exact deterministic task identity, project/type/tag, derived date/title/evidence, expected status/priority and retained known origin. After native acknowledgement, recheck the captured owner generation, supported live task checkpoint and saved client/draft before publishing. If the project disappeared or a newer optimistic edit exists, do not overwrite it or navigate another editor. Report that the task **may already have been saved** and that the user should reload/compare; a post-commit conflict is not a rollback. Retain every draft and do not auto-retry a stale Update.

Publish only the returned owned task into the current global item collection, preserving other projects and active navigation. In `ClientAcquisition.tsx`, scope async notice/error changes to the captured project/client/editor generation (including unmount). A different client must not receive an old action's success message. Existing busy controls, layout and Add/Update labels remain.

For browser preview, perform fresh persisted ClientLead v1 and workspace-v2 checks inside the shared queue immediately before the synchronous storage write. Compare the full saved client and known task projection, merge onto the actual stored task so unknown metadata/unrelated rows survive, then publish acknowledgement to the store. A corrupt/storage-error original must remain unchanged. Avoid calling `saveItem` again after writing, which would repeat a generic whole-workspace replacement. Browser storage has no cross-tab SQLite transaction: state this limit rather than claiming native isolation.

## Meaningful checks after the freeze is released

Native in-memory tests in `client_acquisition.rs` should exercise:

- Absent task creates exactly one owned task; identical done/in-progress updates retain status; changed action on the same date, changed name or date reopens todo; outer action/title whitespace and French/Arabic text match frontend semantics.
- Stale client revision **and same-revision changed client content** refuse without task/client changes; mismatched SQL/payload client/project IDs, removed owner/client, corrupt client or removed/unowned evidence fail closed.
- A task completion, priority, description, date, evidence or known-origin change after its checkpoint refuses without replacement; expected-null collision and expected-present deletion refuse.
- Wrong type/tag/project/ID cannot be replaced. Native unknown fields and nested origin extras survive successful updates; an unknown-metadata-only change is retained even though not CAS compared. Full original corrupt/oversized task bytes remain unchanged on error.
- Existing native title/size limits are respected without truncation; successful commit does not modify ClientLead v1 or any quotation. If the narrow deletion guard is included, wrong-type/tag collisions survive client removal while its actual owned follow-up is removed.

Frontend focused tests should extend `tests/client-acquisition.test.ts` and `tests/client-follow-ups.test.ts` rather than replacing the existing 21-test evidence. Hold an earlier shared-queue operation, request Update, then change/complete/remove the task, alter/save the client, create a different draft, or remove/recreate the owner before releasing it. Assert no stale native call or publication, and retained drafts. For delayed native responses, test selection of another client/project, task optimistic edits, owner removal and malformed/incorrect returned identity. Check the dedicated request contains the captured lead and full known checkpoint including origin; generic `workspace_save` must not be used for this action. Browser tests should change actual persisted client/task content independently of the in-memory store and assert rejection/preservation.

Use the existing owned acquisition/browser fixture and verifier for a bounded rendered scenario: complete a task, save a replacement action on the same date, hold a queued Update while another task status changes, observe a reviewable conflict, reload, then explicitly retry against the new checkpoint. Verify one stable task, its authoritative Today/Due state, retained evidence/priority/origin and correct editor notices. Browser fixture proof remains separate from native installed behavior.

Run root-coordinated `pnpm check`, the focused acquisition/follow-up tests, rendered checks, and the supported `src-tauri/test-native.ps1` acquisition filter after application sources stabilize. Broaden testing/build at the next coherent milestone; never start a competing Cargo/package build or edit frozen inputs.

## Precise scope and limits

This is source/known-content protection for the explicit client Add/Update action. It is not a general task history, universal revision system, payment workflow or native undo receipt.

Today Complete/Start/Pause/Undo, the generic ProjectWorkspace editor, generic `saveDurableItem`, optimistic project/item deletion, legacy `workspace_save` callers, the local `saveWorkspaceRecord` pattern and older app binaries keep their existing guarantees. A **later generic writer** that captured old task fields can still overwrite a successful dedicated follow-up Update; the new command prevents its own stale write, not the reverse write. Upgrading those writers is a distinct bounded follow-on, not an implicit promise of this slice.

Unknown metadata/raw JSON formatting is intentionally not CAS compared, because it is unavailable in the hydrated ProjectItem contract; the native merge preserves its actual latest value. Content-identical delete/recreate or changes that return to an identical checkpoint do not constitute historical identity proof without a later durable generation/history contract. Browser cross-tab writes and client/project deletion through unsupported generic routes remain separate limitations.

The quotation release under packaging remains immutable. This plan records source investigation and proposed APIs only; no new follow-up transaction or runtime behavior has been implemented or verified at this planning checkpoint.

## Native implementation checkpoint after freeze release

Root completed the quotation installation and native UI inspection, then released the application freeze. The native portion is now implemented only in `src-tauri/src/client_acquisition.rs` and one command registration in `lib.rs`. The confirmed IPC shape is `save_client_follow_up({request:{lead,expectedTask}})`, returning the full saved item JSON. Every checkpoint member is required; `expectedTask`, priority, dueDate and origin use explicit required-null deserialization. Input omission cannot masquerade as observed absence.

The implementation compares full typed ClientLead v1 content/revision and SQL/payload ownership, the complete known task projection including origin, and selected capture/note source identities in an immediate SQLite transaction. It validates the complete typed request within 2,000,000 UTF-8 bytes and validates the original raw task with existing workspace bounds **before** trimming/projecting it. The raw merge retains actual unknown metadata and origin extras. The client-delete predicate now additionally requires task type, preserving a wrong-type collision. Neither ClientLead v1 serialization nor quotation/generic writer behavior changed.

There are **17 new follow-up tests plus four inherited client tests** in the native acquisition filter. Cases include required-null omission, optional normalization, identical completion/activity, same-day replacement/whitespace/name/date behavior, known-field conflicts and unknown-only merge, full same-revision client edits, missing/corrupt/foreign owners and sources, raw byte retention, aggregate request and raw padded-title limits, explicit note collision retention, client/quotation immutability, and two SQLite connections exercising the immediate lock/current checkpoint.

Independent native source audit reported no production blocker. Nonmutating `rustfmt --emit stdout` parsed the module successfully; scoped `git diff --check` passed. Root subsequently ran the supported native acquisition helper: **21 passed, zero failed/ignored**, 1.41s after a 1m47s compilation. The native owner independently reread `scratch/follow-up-ownership-2026-11-13/native-tests.log` and confirmed unchanged source hashes. Native files remain stable for remaining frontend/browser/release work:

- `client_acquisition.rs`: `A618FA818C5DEC58C9A2B6F32E50626ED28D72E971481DB59EF93FCB3207F05A`.
- `lib.rs`: `151798457A87ADA611B95E6CE1100C821ADB1012E53E16E53EB58425D66D994C`.

The native reply deliberately preserves inherited raw `origin:null`; the frontend must normalize this optional supported field for its ProjectItem publication while keeping checkpoint origin null and native stored metadata intact. This source slice is newer than the immutable installed quotation delivery. No native build/test runner, installation, private-data access or shared continuity edit was started by the native implementation agent.
